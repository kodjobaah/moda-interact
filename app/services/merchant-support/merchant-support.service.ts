import { randomUUID } from "node:crypto";

import { Prisma } from "@prisma/client";
import {
  AuthoredSupportBodySchema,
  MERCHANT_COMMUNICATIONS_JOB_NAMES,
  MERCHANT_COMMUNICATIONS_QUEUE_NAME,
  MERCHANT_COMMUNICATIONS_SCHEMA_VERSION,
  PLATFORM_SUPPORT_LANGUAGE_TAG,
  requiresMerchantTranslation,
} from "@modainteract/moda-interact-shared/merchant-communications";
import { canonicaliseLanguageTag } from "@modainteract/moda-interact-shared/internationalization";
import { createTranslationDispatchJobId } from "@modainteract/moda-interact-shared/merchant-communications/node";
import { Queue } from "bullmq";

import prisma from "../../db.server";
import {
  recordMerchantSupportQueueFailure,
  recordMerchantSupportReadFailure,
  recordMerchantSupportAcknowledgementFailure,
  recordMerchantSupportTranslationDispatchFailure,
} from "./merchant-support-observability.server";

const MAX_PAGE_SIZE = 50;

type SupportQueue = Pick<Queue, "add">;

type TransactionClient = {
  $queryRaw<T>(query: Prisma.Sql): Promise<T>;
  $executeRaw(query: Prisma.Sql): Promise<number>;
};

type DatabaseClient = {
  $queryRaw?<T>(query: Prisma.Sql): Promise<T>;
  $transaction<T>(
    callback: (transaction: TransactionClient) => Promise<T>,
  ): Promise<T>;
};

type MessageRow = {
  id: string;
  kind: "ADMINISTRATIVE" | "SYSTEM" | "MERCHANT";
  state: "PROCESSING" | "AVAILABLE" | "FAILED";
  originalBody: string;
  sourceLanguageTag: string;
  displayLanguageTag: string | null;
  systemCode: string | null;
  systemVersion: string | null;
  checkoutRecoveryId: string | null;
  translatedBody: string | null;
  translationLanguageTag: string | null;
  translationStatus: "AVAILABLE" | null;
  createdAt: Date;
  readAt: Date | null;
};

const MERCHANT_VISIBLE_MESSAGE_PREDICATE = Prisma.sql`
  (
    m."kind" = 'MERCHANT'
    OR (m."kind" IN ('ADMINISTRATIVE', 'SYSTEM') AND m."state" = 'AVAILABLE')
  )
`;

let queue: Queue | null = null;
let queueUrl: string | null = null;

function clampPage(value: number): number {
  return Number.isInteger(value) && value > 0 ? value : 1;
}

function clampPageSize(value: number): number {
  return Math.min(
    Math.max(Number.isInteger(value) ? value : 25, 1),
    MAX_PAGE_SIZE,
  );
}

export function trustedSupportLanguageTag(
  value: string | null | undefined,
): string {
  if (!value) return PLATFORM_SUPPORT_LANGUAGE_TAG;
  try {
    return canonicaliseLanguageTag(value);
  } catch {
    return PLATFORM_SUPPORT_LANGUAGE_TAG;
  }
}

async function getQueue(): Promise<SupportQueue | null> {
  const redisUrl = process.env.REDIS_URL?.trim();
  if (!redisUrl) return null;
  if (queue && queueUrl === redisUrl) return queue;
  if (queue) {
    await queue.close();
    queue = null;
    queueUrl = null;
  }
  queue = new Queue(MERCHANT_COMMUNICATIONS_QUEUE_NAME, {
    connection: {
      url: redisUrl,
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 2_500,
      commandTimeout: 2_500,
    },
  });
  queue.on("error", (error) =>
    recordMerchantSupportQueueFailure(
      MERCHANT_COMMUNICATIONS_QUEUE_NAME,
      error,
    ),
  );
  queueUrl = redisUrl;
  return queue;
}

export async function enqueueTranslationBestEffort(
  translationId: string,
  injectedQueue?: SupportQueue | null,
): Promise<void> {
  try {
    const targetQueue =
      injectedQueue === undefined ? await getQueue() : injectedQueue;
    if (!targetQueue)
      throw new Error(
        "Support translation queue configuration is unavailable.",
      );
    await targetQueue.add(
      MERCHANT_COMMUNICATIONS_JOB_NAMES.TRANSLATION_DISPATCH,
      { schemaVersion: MERCHANT_COMMUNICATIONS_SCHEMA_VERSION, translationId },
      { jobId: createTranslationDispatchJobId(translationId) },
    );
  } catch (error) {
    // Durable translation state is committed before this best-effort hint.
    recordMerchantSupportTranslationDispatchFailure(translationId, error);
  }
}

export type ComposeMerchantMessageInput = {
  shopId: string;
  body: string;
  shopifyUserId?: string | number | bigint | null;
  database?: DatabaseClient;
  queue?: SupportQueue | null;
};

export async function composeMerchantMessage(
  input: ComposeMerchantMessageInput,
) {
  const body = AuthoredSupportBodySchema.parse(input.body);
  const database = input.database ?? (prisma as unknown as DatabaseClient);
  const messageId = randomUUID();
  const result = await database.$transaction(async (transaction) => {
    const shopContext = await transaction.$queryRaw<
      [{ defaultLanguageTag: string | null }]
    >(Prisma.sql`
      SELECT "defaultLanguageTag"
      FROM "commerce"."Shop"
      WHERE "id" = ${input.shopId}
    `);
    const displayLanguageTag = trustedSupportLanguageTag(
      shopContext[0]?.defaultLanguageTag,
    );
    const needsTranslation = requiresMerchantTranslation(
      displayLanguageTag,
      PLATFORM_SUPPORT_LANGUAGE_TAG,
    );
    const now = new Date();
    const threadId = randomUUID();
    const thread = await transaction.$queryRaw<[{ id: string }]>(Prisma.sql`
      INSERT INTO "support"."MerchantSupportThread" (
        "id", "shopId", "createdAt", "updatedAt", "lastMessageAt", "lastMerchantMessageAt", "merchantMessageVersion", "needsAdminResponse"
      ) VALUES (${threadId}, ${input.shopId}, ${now}, ${now}, ${now}, ${now}, 1, true)
      ON CONFLICT ("shopId") DO UPDATE SET "updatedAt" = ${now},
        "lastMessageAt" = ${now}, "lastMerchantMessageAt" = ${now},
        "merchantMessageVersion" = "MerchantSupportThread"."merchantMessageVersion" + 1,
        "needsAdminResponse" = true
      RETURNING "id"
    `);
    const persistedThreadId = thread[0]?.id;
    if (!persistedThreadId)
      throw new Error("Unable to create merchant support thread.");

    await transaction.$executeRaw(Prisma.sql`
      INSERT INTO "support"."MerchantSupportMessage" (
        "id", "threadId", "kind", "state", "originalBody", "sourceLanguageTag",
        "displayLanguageTag", "shopifyUserId", "availableAt", "createdAt", "updatedAt"
      ) VALUES (
        ${messageId}, ${persistedThreadId}, 'MERCHANT', 'AVAILABLE', ${body},
        ${displayLanguageTag}, ${displayLanguageTag},
        ${input.shopifyUserId == null ? null : String(input.shopifyUserId)},
        ${now}, ${now}, ${now}
      )
    `);

    if (!needsTranslation) return { translationId: null };
    const translationId = randomUUID();
    await transaction.$executeRaw(Prisma.sql`
      INSERT INTO "support"."MerchantMessageTranslation" (
        "id", "messageId", "direction", "sourceLanguageTag", "targetLanguageTag",
        "status", "createdAt", "updatedAt"
      ) VALUES (
        ${translationId}, ${messageId}, 'MERCHANT_TO_ADMIN',
        ${displayLanguageTag}, ${PLATFORM_SUPPORT_LANGUAGE_TAG}, 'PENDING', ${now}, ${now}
      )
    `);
    return { translationId };
  });

  if (result.translationId) {
    await enqueueTranslationBestEffort(result.translationId, input.queue);
  }
  return { messageId, translationId: result.translationId };
}

export type MerchantSupportPage = {
  page: number;
  pageSize: number;
  total: number;
  unread: number;
  totalPages: number;
  items: Array<{
    id: string;
    kind: MessageRow["kind"];
    state: MessageRow["state"];
    originalBody: string;
    displayBody: string | null;
    isTranslated: boolean;
    sourceLanguageTag: string;
    displayLanguageTag: string | null;
    systemCode: string | null;
    systemVersion: string | null;
    checkoutRecoveryId: string | null;
    createdAt: string;
    readAt: string | null;
  }>;
};

export async function readMerchantSupportMessages(input: {
  shopId: string;
  page?: number;
  pageSize?: number;
  view?: "conversation" | "updates" | "archived";
  systemUpdateLanguageTag?: string;
  database?: DatabaseClient;
}): Promise<MerchantSupportPage> {
  const page = clampPage(input.page ?? 1);
  const pageSize = clampPageSize(input.pageSize ?? 25);
  const database = input.database ?? (prisma as unknown as DatabaseClient);
  const offset = (page - 1) * pageSize;
  const viewFilter =
    input.view === "updates"
      ? Prisma.sql`AND m."kind" = 'SYSTEM' AND m."archivedAt" IS NULL`
      : input.view === "archived"
        ? Prisma.sql`AND m."kind" = 'SYSTEM' AND m."archivedAt" IS NOT NULL`
        : input.view === "conversation"
          ? Prisma.sql`AND m."kind" IN ('MERCHANT', 'ADMINISTRATIVE')`
          : Prisma.sql`AND m."archivedAt" IS NULL`;
  const direction = input.view ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  const systemUpdateLanguageTag = input.systemUpdateLanguageTag ?? null;
  let rows: { messages: MessageRow[]; total: number; unread: number };
  let operation = "read_support_page";
  try {
    rows = await database.$transaction(async (transaction) => {
      const messages = await transaction.$queryRaw<MessageRow[]>(Prisma.sql`
      SELECT m."id", m."kind", m."state", m."originalBody", m."sourceLanguageTag",
        m."displayLanguageTag", m."systemCode", m."systemVersion", m."createdAt", m."readAt",
        tr."translatedBody", tr."targetLanguageTag" AS "translationLanguageTag",
        tr."status" AS "translationStatus",
        CASE WHEN m."kind" = 'SYSTEM' AND m."state" = 'AVAILABLE'
          AND m."systemCode" = 'RECOVERY_INITIAL_OUTREACH_SENT' AND m."systemVersion" = '1'
          AND r."id" IS NOT NULL THEN r."id" ELSE NULL END AS "checkoutRecoveryId"
      FROM "support"."MerchantSupportMessage" m
      INNER JOIN "support"."MerchantSupportThread" t ON t."id" = m."threadId"
      LEFT JOIN "commerce"."CheckoutRecovery" r
        ON r."id" = m."checkoutRecoveryId" AND r."shopId" = t."shopId"
      LEFT JOIN LATERAL (
        SELECT "translatedBody", "targetLanguageTag", "status"
        FROM "support"."MerchantMessageTranslation"
        WHERE "messageId" = m."id"
          AND ("targetLanguageTag" = m."displayLanguageTag"
            OR (m."kind" = 'SYSTEM' AND "targetLanguageTag" = ${systemUpdateLanguageTag}))
          AND "status" = 'AVAILABLE'
        ORDER BY ("targetLanguageTag" = ${systemUpdateLanguageTag}) DESC NULLS LAST,
          "createdAt" DESC
        LIMIT 1
      ) tr ON true
      WHERE t."shopId" = ${input.shopId}
        AND ${MERCHANT_VISIBLE_MESSAGE_PREDICATE}
        ${viewFilter}
      ORDER BY m."createdAt" ${direction}, m."id" ${direction}
      LIMIT ${pageSize} OFFSET ${offset}
    `);
      operation = "read_support_aggregate";
      const [{ count, unread }] = await transaction.$queryRaw<
        [{ count: bigint; unread: bigint }]
      >(Prisma.sql`
      SELECT COUNT(*)::bigint AS "count",
        COUNT(*) FILTER (WHERE m."kind" IN ('ADMINISTRATIVE', 'SYSTEM') AND m."state" = 'AVAILABLE' AND m."readAt" IS NULL)::bigint AS "unread"
      FROM "support"."MerchantSupportMessage" m
      INNER JOIN "support"."MerchantSupportThread" t ON t."id" = m."threadId"
      WHERE t."shopId" = ${input.shopId}
        AND ${MERCHANT_VISIBLE_MESSAGE_PREDICATE}
        ${viewFilter}
    `);
      return { messages, total: Number(count), unread: Number(unread) };
    });
  } catch (error) {
    recordMerchantSupportReadFailure(input.shopId, error, operation);
    throw error;
  }

  const messages =
    input.view === "conversation" ? rows.messages.reverse() : rows.messages;
  return {
    page,
    pageSize,
    total: rows.total,
    unread: rows.unread,
    totalPages: Math.max(1, Math.ceil(rows.total / pageSize)),
    items: messages.map((message) => {
      const displayLanguageTag =
        message.translationLanguageTag ?? message.displayLanguageTag;
      const translationRequired = displayLanguageTag
        ? requiresMerchantTranslation(
            message.sourceLanguageTag,
            displayLanguageTag,
          )
        : false;
      return {
        id: message.id,
        kind: message.kind,
        state: message.state,
        originalBody:
          !translationRequired || message.translationStatus === "AVAILABLE"
            ? message.originalBody
            : "",
        displayBody: translationRequired
          ? message.translationStatus === "AVAILABLE"
            ? message.translatedBody
            : null
          : message.originalBody,
        isTranslated:
          translationRequired &&
          message.translationStatus === "AVAILABLE" &&
          message.translatedBody !== null,
        sourceLanguageTag: message.sourceLanguageTag,
        displayLanguageTag,
        systemCode: message.systemCode,
        systemVersion: message.systemVersion,
        checkoutRecoveryId: message.checkoutRecoveryId,
        createdAt: message.createdAt.toISOString(),
        readAt: message.readAt?.toISOString() ?? null,
      };
    }),
  };
}

export async function readMerchantSupportUnreadCount(input: {
  shopId: string;
  database?: DatabaseClient;
}): Promise<number> {
  const database = input.database ?? (prisma as unknown as DatabaseClient);
  try {
    const query = Prisma.sql`
      SELECT COUNT(*)::bigint AS "unread"
      FROM "support"."MerchantSupportMessage" m
      INNER JOIN "support"."MerchantSupportThread" t ON t."id" = m."threadId"
      WHERE t."shopId" = ${input.shopId} AND m."kind" IN ('ADMINISTRATIVE', 'SYSTEM')
        AND m."state" = 'AVAILABLE' AND m."readAt" IS NULL
    `;
    const rows = database.$queryRaw
      ? await database.$queryRaw<[{ unread: bigint }]>(query)
      : await database.$transaction((tx) =>
          tx.$queryRaw<[{ unread: bigint }]>(query),
        );
    return Number(rows[0].unread);
  } catch (error) {
    recordMerchantSupportReadFailure(input.shopId, error, "read_unread_count");
    throw error;
  }
}

export async function archiveReadMerchantSystemUpdates(input: {
  shopId: string;
  database?: DatabaseClient;
}): Promise<number> {
  const database = input.database ?? (prisma as unknown as DatabaseClient);
  return database.$transaction((tx) =>
    tx.$executeRaw(Prisma.sql`
    WITH eligible AS MATERIALIZED (
      SELECT m."id"
      FROM "support"."MerchantSupportMessage" m
      JOIN "support"."MerchantSupportThread" t ON t."id" = m."threadId"
      WHERE t."shopId" = ${input.shopId}
        AND m."kind" = 'SYSTEM' AND m."state" = 'AVAILABLE'
        AND m."readAt" IS NOT NULL AND m."archivedAt" IS NULL
      ORDER BY m."id" ASC FOR UPDATE OF m
    )
    UPDATE "support"."MerchantSupportMessage" m
    SET "archivedAt" = NOW(), "updatedAt" = NOW()
    FROM eligible e
    WHERE m."id" = e."id" AND m."archivedAt" IS NULL
  `),
  );
}

export async function markMerchantSupportMessagesRead(input: {
  shopId: string;
  messageIds: readonly string[];
  database?: DatabaseClient;
}): Promise<{ marked: boolean }> {
  const ids = input.messageIds;
  if (
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > 50 ||
    ids.some((id) => typeof id !== "string" || !id.trim() || id.length > 191) ||
    new Set(ids).size !== ids.length
  )
    return { marked: false };
  const database = input.database ?? (prisma as unknown as DatabaseClient);
  try {
    return await database.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<[{ marked: boolean }]>(Prisma.sql`
        WITH eligible AS MATERIALIZED (
          SELECT m."id", m."readAt"
          FROM "support"."MerchantSupportMessage" m
          INNER JOIN "support"."MerchantSupportThread" t ON t."id" = m."threadId"
          WHERE t."shopId" = ${input.shopId} AND m."id" IN (${Prisma.join(ids)})
            AND m."kind" IN ('ADMINISTRATIVE', 'SYSTEM') AND m."state" = 'AVAILABLE'
          ORDER BY m."id" ASC FOR UPDATE OF m
        ), changed AS (
          UPDATE "support"."MerchantSupportMessage" m
          SET "readAt" = NOW(), "updatedAt" = NOW()
          FROM eligible e
          WHERE m."id" = e."id" AND e."readAt" IS NULL AND m."readAt" IS NULL
            AND (SELECT COUNT(*) FROM eligible) = ${ids.length}
          RETURNING m."id"
        )
        SELECT ((SELECT COUNT(*) FROM eligible) = ${ids.length}) AS "marked"
      `);
      return { marked: rows[0]?.marked === true };
    });
  } catch (error) {
    recordMerchantSupportAcknowledgementFailure(input.shopId, error);
    throw error;
  }
}

export async function markMerchantSupportMessageRead(input: {
  shopId: string;
  messageId: string;
  database?: DatabaseClient;
}): Promise<boolean> {
  return (
    await markMerchantSupportMessagesRead({
      ...input,
      messageIds: [input.messageId],
    })
  ).marked;
}

export async function resetMerchantSupportQueueForTests(): Promise<void> {
  if (queue) await queue.close();
  queue = null;
  queueUrl = null;
}
