import { suggestedReplyLanguage } from "./recovery-translation.server";
import { CheckoutRecoveryStatus, Prisma } from "@prisma/client";
import prisma from "../../db.server";
import {
  detailCursor,
  detailCursorScope,
  InvalidRecoveryDetailQuery,
  parseDetailNavigation,
  validDetailId,
  type DetailBoundary,
} from "./detail-cursor.server";
import {
  projectConversationDeliveryParts,
  projectConversationImage,
} from "./conversation-delivery-preview.server";
import { recoveryMessageDto, type RecoveryMessageRow } from "./detail-message";
import { readConversationTemplatePreviews } from "./conversation-template-preview.server";
import { projectRecoveryBasket } from "./recovery-basket";
import { recoveryWasResumed } from "./recovery-visibility.server";
import {
  configuredFollowUpIsDue,
  customerServiceWindow,
} from "./recovery-service-window";
import { resolveMerchantOutreach } from "./merchant-outreach.server";
import { outreachHistorySql } from "./outreach-history-query.server";
import {
  decodeOutreachHistory,
  type OutreachHistoryRow,
} from "./outreach-history-wire";

import { contactNamesAndEmail, contactPhone } from "./recovery-contact.server";
import { merchantReplyMaxLength } from "./merchant-reply-limit.server";

export type RecoveryDetailDatabase = {
  $queryRaw<T>(query: Prisma.Sql): Promise<T>;
  whatsAppConversationWrapperActiveSlot?: Pick<typeof prisma.whatsAppConversationWrapperActiveSlot, "findMany">;
};
type Identity = { shopId: string; recoveryId: string };
type PageInput = Identity & { cursor?: unknown; window?: unknown };
type OwnedRecovery = {
  id: string;
  customerId: string | null;
  conversationId: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone?: string | null;
  cycle?: number;
  checkoutResumed?: boolean;
  status: string;
  totalPrice: Prisma.Decimal | null;
  currency: string | null;
  lineItems?: unknown;
  checkoutUrl?: string | null;
  shopDomain?: string;
  brandName?: string | null;
  merchantLanguageTag?: string | null;
  controlMode?: string | null;
  controlRevision?: number | null;
  lastCustomerInboundAt?: Date | null;
  humanRestriction?: string | null;
  outreachHistory: OutreachHistoryRow[];
  conversationLanguageTag?: string | null;
  conversationLanguageSource?: string | null;
  initialTemplateContent?: string | null;
  latestCommandId?: string | null;
  latestCommandState?: string | null;
  latestCommandKind?: string | null;
  latestCommandModeration?: string | null;
  detectedAt: Date;
  messageSentAt: Date | null;
  engagedAt: Date | null;
  completedAt: Date | null;
  expiredAt: Date | null;
};
type RelatedRow = Pick<
  OwnedRecovery,
  "id" | "status" | "totalPrice" | "currency" | "detectedAt"
>;

const emptyPage = <T>() => ({
  items: [] as T[],
  previousCursor: null as string | null,
  nextCursor: null as string | null,
});
function terminalRecovery(status: string) {
  return ["COMPLETED", "CANCELLED", "EXPIRED"].includes(status);
}
function statusDto(value: string) {
  return Object.values(CheckoutRecoveryStatus).includes(
    value as CheckoutRecoveryStatus,
  )
    ? (value as CheckoutRecoveryStatus)
    : null;
}
function valueDto(row: RelatedRow) {
  return {
    amount: row.totalPrice?.toString() ?? null,
    currency: row.currency,
    incomplete: row.totalPrice === null || row.currency === null,
  };
}
function boundary(id: string, date: Date): DetailBoundary {
  return { id, at: date.toISOString() };
}

async function ownedRecovery(
  db: RecoveryDetailDatabase,
  { shopId, recoveryId }: Identity,
  now = new Date(),
): Promise<OwnedRecovery | null> {
  if (!validDetailId(shopId) || !validDetailId(recoveryId)) return null;
  const rows = await db.$queryRaw<OwnedRecovery[]>(Prisma.sql`
    SELECT r."id", c."id" AS "customerId", v."id" AS "conversationId",
      ${contactNamesAndEmail}, r."status", r."totalPrice", r."currency", r."lineItems",
      r.generation AS cycle, ${recoveryWasResumed} AS "checkoutResumed",
      r."checkoutUrl", shop."domain" AS "shopDomain",
      shop."defaultLanguageTag" AS "merchantLanguageTag", brand."brandName",
      ${contactPhone} AS phone,
      v."controlMode"::text AS "controlMode", v."controlRevision", v."languageTag" AS "conversationLanguageTag",
      v."languageSource"::text AS "conversationLanguageSource",
      (SELECT m."content" FROM "commerce"."RecoveryOutreachAttempt" a
        JOIN "whatsapp"."ConversationMessage" m ON m."id"=a."outboundMessageId"
        WHERE a."checkoutRecoveryId"=r."id" AND a."trigger"='INITIAL'
          AND m."conversationId"=v."id" AND m."direction"='OUTBOUND'
          AND m."senderType"='AUTOMATION' AND m."providerMessageId" IS NOT NULL
          AND m."sentAt" IS NOT NULL AND m."failedAt" IS NULL
        ORDER BY m."sentAt" DESC, m."id" DESC LIMIT 1) AS "initialTemplateContent",
      restriction."status"::text AS "humanRestriction",
      (SELECT m."createdAt" FROM "whatsapp"."ConversationMessage" m
        WHERE m."conversationId"=v."id" AND m."direction"='INBOUND'
          AND m."senderType"='CUSTOMER' AND m."providerMessageId" IS NOT NULL
          AND m."createdAt" <= ${now}::timestamp
        ORDER BY m."createdAt" DESC, m."id" DESC LIMIT 1) AS "lastCustomerInboundAt",
      ${outreachHistorySql} AS "outreachHistory",
      recent."id" AS "latestCommandId", recent."state"::text AS "latestCommandState",
      recent."kind"::text AS "latestCommandKind",
      (SELECT a."decision"::text FROM "whatsapp"."ConversationModerationAssessment" a
        WHERE a."merchantSendCommandId"=recent."id" ORDER BY a."createdAt" DESC LIMIT 1) AS "latestCommandModeration",
      r."detectedAt", r."messageSentAt", r."engagedAt", r."completedAt", r."expiredAt"
    FROM "commerce"."CheckoutRecovery" r
    JOIN "commerce"."Shop" shop ON shop."id" = r."shopId"
    LEFT JOIN "commerce"."ShopBrand" brand ON brand."shopId" = r."shopId"
    LEFT JOIN "commerce"."Customer" c ON c."id" = r."customerId" AND c."shopId" = r."shopId"
    LEFT JOIN "whatsapp"."Conversation" v ON v."checkoutRecoveryId" = r."id"
      AND v."type"='RECOVERY' AND (v."shopId" IS NULL OR v."shopId"=r."shopId")
    LEFT JOIN "commerce"."ShopHumanMessagingRestriction" restriction ON restriction."shopId"=r."shopId"
    LEFT JOIN LATERAL (SELECT "id", "kind", "state" FROM "whatsapp"."MerchantConversationSendCommand"
      WHERE "conversationId"=v."id" AND "shopId"=r."shopId" ORDER BY "createdAt" DESC, "id" DESC LIMIT 1) recent ON true
    WHERE r."shopId" = ${shopId} AND r."id" = ${recoveryId}
      AND NOT EXISTS (
        SELECT 1 FROM commerce."CustomerErasure" e
        WHERE e."shopId" = r."shopId" AND e.source = 'SHOPIFY'
          AND e.status IN ('PENDING', 'RUNNING')
          AND e.selectors->>'resolvedCustomerId' = r."customerId"
      )
    LIMIT 1`);
  return rows[0] ?? null;
}

/** Internal server readers: callers MUST authenticate/resolve shopId and enforce RECOVERY_HISTORY.
 * Never pass a browser-provided shopId. Public entry points independently resolve ownership.
 */
export async function readRecoveryDetail(
  input: Identity,
  db: RecoveryDetailDatabase = prisma,
) {
  const now = new Date();
  const row = await ownedRecovery(db, input, now);
  return row ? projectOwnedDetail(db, row, input.shopId, now) : null;
}

async function projectOwnedDetail(db: RecoveryDetailDatabase, row: OwnedRecovery, shopId: string, now: Date) {
  const detail = projectDetail(row, shopId, now);
  const conversation = detail.conversation;
  const slots = db.whatsAppConversationWrapperActiveSlot;
  if (!conversation || conversation.controlMode !== "HUMAN" ||
      !conversation.windowExpiresAt || Date.parse(conversation.windowExpiresAt) <= now.getTime() ||
      conversation.humanMessagingStatus === "SUSPENDED" || !row.shopDomain || !slots) {
    return { ...detail, conversation: conversation
      ? { ...conversation, merchantReplyMaxLength: undefined }
      : null };
  }
  const limit = await slots.findMany({
    where: { audience: "SHARED" },
    include: { definition: { include: { locales: true } } },
  }).then((published) => merchantReplyMaxLength({
    shopId,
    conversationId: conversation.id,
    shopDomain: row.shopDomain!,
    brandName: row.brandName ?? null,
    checkoutUrl: row.checkoutUrl ?? null,
    customerFirstName: row.firstName,
    conversationLanguageTag: conversation.languageTag,
    merchantLanguageTag: row.merchantLanguageTag ?? null,
    slots: published,
  })).catch(() => 0);
  return { ...detail, conversation: { ...conversation, merchantReplyMaxLength: limit } };
}

function projectDetail(row: OwnedRecovery, shopId: string, now: Date) {
  const replyLanguageTag = suggestedReplyLanguage(
    row.conversationLanguageTag ?? null,
    row.conversationLanguageSource ?? null,
    row.initialTemplateContent ?? null,
  );
  const attempts = decodeOutreachHistory(row.outreachHistory);
  const evidence = row.conversationId
    ? resolveMerchantOutreach(
        {
          shopId,
          recoveryId: row.id,
          conversationId: row.conversationId,
          platform: "SHOPIFY",
        },
        attempts,
        now,
      )
    : null;
  const contact = evidence?.replyAnchor;
  const initial = evidence?.initial;
  // The SQL reads the latest provider-verified inbound no later than now;
  // apply the exact historical contact anchor after resolving retry lineage.
  const window = customerServiceWindow(
    contact?.sentAt,
    row.lastCustomerInboundAt,
    now,
  );
  const followUpEligible =
    !!initial &&
    !evidence?.followUpUsed &&
    !window.open &&
    contact?.recipient === initial.recipient &&
    configuredFollowUpIsDue(initial.sentAt, initial.followUpDueAt, now) &&
    !terminalRecovery(row.status) &&
    row.humanRestriction !== "SUSPENDED" &&
    /^\+?[0-9]{7,20}$/.test(initial.recipient);
  // Preserve historical send timestamps when no successful retry exists;
  // display the effective confirmed retry timestamp when one does.
  const historical = attempts.find(
    (attempt) => attempt.sequence === 1 && attempt.trigger === "INITIAL",
  );
  const initialSentAt = initial?.sentAt ?? historical?.sentAt ?? null;
  const recipient = historical?.recipient ?? row.phone;
  const phone = recipient && /^\+?[1-9]\d{6,14}$/.test(recipient)
    ? (recipient.startsWith("+") ? recipient : "+" + recipient)
    : null;
  return {
    id: row.id,
    status: statusDto(row.status),
    ...(row.cycle ? { cycle: row.cycle } : {}),
    ...(row.checkoutResumed ? { checkoutResumed: true as const } : {}),
    value: valueDto(row),
    customer: row.customerId
      ? { firstName: row.firstName, lastName: row.lastName, email: row.email, ...(phone ? { phone } : {}) }
      : null,
    hasConversation: row.conversationId !== null,
    // Both timestamps are persisted; neither is inferred from current Shopify cart data.
    initialOutreachSentAt: initialSentAt?.toISOString() ?? null,
    basket: projectRecoveryBasket(
      row.lineItems,
      row.currency,
      row.totalPrice?.toString() ?? null,
    ),
    conversation: row.conversationId
      ? {
          id: row.conversationId,
          controlMode:
            row.controlMode === "HUMAN" ? ("HUMAN" as const) : ("AI" as const),
          controlRevision: row.controlRevision ?? 0,
          languageTag: row.conversationLanguageTag ?? null,
          ...(replyLanguageTag ? { replyLanguageTag } : {}),
          lastInboundAt: window.lastInboundAt?.toISOString() ?? null,
          windowExpiresAt: window.expiresAt?.toISOString() ?? null,
          followUp: {
            used: evidence?.followUpUsed ?? false,
            initiatedBy: evidence?.initiatedBy ?? null,
            eligible: followUpEligible,
            hasApprovedTemplate: false,
          },
          humanMessagingStatus:
            row.humanRestriction === "SUSPENDED"
              ? ("SUSPENDED" as const)
              : ("ACTIVE" as const),
          latestCommand: row.latestCommandId
            ? {
                commandId: row.latestCommandId,
                state: row.latestCommandState ?? "UNKNOWN",
                kind: row.latestCommandKind ?? "HUMAN_TEXT",
                moderation: row.latestCommandModeration ?? "PENDING",
              }
            : null,
        }
      : null,
    milestones: {
      detectedAt: row.detectedAt.toISOString(),
      messageSentAt: row.messageSentAt?.toISOString() ?? null,
      engagedAt: row.engagedAt?.toISOString() ?? null,
      completedAt: row.completedAt?.toISOString() ?? null,
      expiredAt: row.expiredAt?.toISOString() ?? null,
    },
  };
}

type OwnedSection = Pick<OwnedRecovery, "id" | "customerId" | "conversationId">;
type SectionNavigation = { cursor?: unknown; window?: unknown };

async function sectionOwner(
  db: RecoveryDetailDatabase,
  { shopId, recoveryId }: Identity,
): Promise<OwnedSection | null> {
  if (!validDetailId(shopId) || !validDetailId(recoveryId)) return null;
  const rows = await db.$queryRaw<OwnedSection[]>(Prisma.sql`
    SELECT r."id", c."id" AS "customerId", v."id" AS "conversationId"
    FROM "commerce"."CheckoutRecovery" r
    LEFT JOIN "commerce"."Customer" c ON c."id" = r."customerId" AND c."shopId" = r."shopId"
    LEFT JOIN "whatsapp"."Conversation" v ON v."checkoutRecoveryId" = r."id"
      AND v."type"='RECOVERY' AND (v."shopId" IS NULL OR v."shopId"=r."shopId")
    WHERE r."shopId" = ${shopId} AND r."id" = ${recoveryId}
      AND NOT EXISTS (
        SELECT 1 FROM commerce."CustomerErasure" e
        WHERE e."shopId" = r."shopId" AND e.source = 'SHOPIFY'
          AND e.status IN ('PENDING', 'RUNNING')
          AND e.selectors->>'resolvedCustomerId' = r."customerId"
      )
    LIMIT 1`);
  return rows[0] ?? null;
}

/** Bound methods retain server-resolved ownership and accept navigation only. */
export async function createRecoveryDetailReader(
  identity: Identity,
  db: RecoveryDetailDatabase = prisma,
) {
  const trusted = { shopId: identity.shopId, recoveryId: identity.recoveryId };
  const now = new Date();
  const owned = await ownedRecovery(db, trusted, now);
  if (!owned) return null;
  return {
    detail: await projectOwnedDetail(db, owned, trusted.shopId, now),
    readMessages: async (navigation: SectionNavigation = {}) => {
      const scope = detailCursorScope([
        "messages",
        trusted.shopId,
        trusted.recoveryId,
      ]);
      return messagesForOwner(
        trusted,
        db,
        owned,
        scope,
        parseDetailNavigation(scope, navigation),
      );
    },
    readRelated: async (navigation: SectionNavigation = {}) => {
      if (navigation.window !== undefined)
        throw new InvalidRecoveryDetailQuery();
      const scope = detailCursorScope([
        "related",
        trusted.shopId,
        trusted.recoveryId,
      ]);
      return relatedForOwner(
        trusted,
        db,
        owned,
        scope,
        parseDetailNavigation(scope, navigation),
      );
    },
  };
}

// Exported for actual-query EXPLAIN validation. These builders are not authorized readers.
// Read both provider-visible messages and merchant attempts which failed (or are
// waiting) before any provider message existed. Each arm is bounded to 51 rows;
// linked commands are excluded so no merchant reply can appear twice.
export function recoveryMessagePageSql(
  shopId: string,
  conversationId: string,
  navigation: ReturnType<typeof parseDetailNavigation>,
) {
  const descending =
    navigation.direction === "latest" || navigation.direction === "previous";
  const key = navigation.boundary;
  const comparison = descending ? Prisma.sql`<` : Prisma.sql`>`;
  const order = descending ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  return Prisma.sql`SELECT * FROM (
      (SELECT m."id", m."createdAt", m."direction"::text AS "direction", m."senderType"::text AS "senderType",
        m."status"::text AS "status", m."contentType"::text AS "contentType", m."content", m."dispatchProviderAccountId",
        m."transcriptionStatus"::text AS "transcriptionStatus", m."sentAt", m."deliveredAt", m."readAt",
        (SELECT a."decision"::text FROM "whatsapp"."ConversationModerationAssessment" a
          WHERE a."conversationMessageId"=m."id" ORDER BY a."createdAt" DESC LIMIT 1) AS "moderationDecision",
        CASE WHEN m."senderType"='HUMAN' AND m."direction"='OUTBOUND' AND m."status"='PENDING'
          THEN (SELECT cmd."state"::text FROM "whatsapp"."MerchantConversationSendCommand" cmd
            WHERE cmd."outboundMessageId"=m."id" AND cmd."conversationId"=m."conversationId")
          ELSE NULL END AS "humanCommandState",
        FALSE AS "commandOnly", NULL::text AS "commandKind", NULL::text AS "templateName",
        CASE WHEN m."direction"='OUTBOUND' THEN (
          SELECT jsonb_agg(jsonb_build_object(
            'ordinal', p."ordinal", 'state', p."state", 'payload', p."payload",
            'sentAt', p."acknowledgedAt", 'deliveredAt', p."deliveredAt", 'readAt', p."readAt"
          ) ORDER BY p."ordinal")
          FROM "whatsapp"."ConversationDeliveryPart" p WHERE p."messageId"=m."id"
        ) END AS "deliveryParts",
        CASE WHEN m."direction"='OUTBOUND' AND m."providerMessageId" IS NOT NULL
          THEN m."outboundPresentation" END AS "sentPresentation"
      FROM "whatsapp"."ConversationMessage" m
      WHERE m."conversationId"=${conversationId}
      ${key ? Prisma.sql`AND (m."createdAt", m."id") ${comparison} (${new Date(key.at)}::timestamp, ${key.id})` : Prisma.empty}
      ORDER BY m."createdAt" ${order}, m."id" ${order} LIMIT 51)
    UNION ALL
      (SELECT cmd."id", cmd."createdAt" AT TIME ZONE 'UTC' AS "createdAt",
        'OUTBOUND'::text AS "direction", 'HUMAN'::text AS "senderType", NULL::text AS "status",
        CASE WHEN cmd."kind"='HUMAN_TEXT' THEN 'TEXT' ELSE 'UNSUPPORTED' END::text AS "contentType",
        cmd."textBody" AS "content", NULL::text AS "dispatchProviderAccountId", 'NOT_REQUIRED'::text AS "transcriptionStatus",
        NULL::timestamp AS "sentAt", NULL::timestamp AS "deliveredAt", NULL::timestamp AS "readAt",
        NULL::text AS "moderationDecision", cmd."state"::text AS "humanCommandState",
        TRUE AS "commandOnly", cmd."kind"::text AS "commandKind", cmd."templateName", NULL::jsonb AS "deliveryParts", NULL::jsonb AS "sentPresentation"
      FROM "whatsapp"."MerchantConversationSendCommand" cmd
      WHERE cmd."shopId"=${shopId} AND cmd."conversationId"=${conversationId} AND cmd."outboundMessageId" IS NULL
      ${key ? Prisma.sql`AND (cmd."createdAt", cmd."id") ${comparison} (${new Date(key.at)}::timestamptz, ${key.id})` : Prisma.empty}
      ORDER BY cmd."createdAt" ${order}, cmd."id" ${order} LIMIT 51)
    ) thread
    ORDER BY "createdAt" ${order}, "id" ${order} LIMIT 51`;
}

export async function readRecoveryMessages(
  input: PageInput,
  db: RecoveryDetailDatabase = prisma,
) {
  const scope = detailCursorScope(["messages", input.shopId, input.recoveryId]);
  // Validate syntax independently of resource existence, so missing/foreign IDs behave identically.
  const nav = parseDetailNavigation(scope, input);
  const owned = await sectionOwner(db, input);
  if (!owned) return null;
  return messagesForOwner(input, db, owned, scope, nav);
}

async function messagesForOwner(
  input: Identity,
  db: RecoveryDetailDatabase,
  owned: OwnedSection,
  scope: string,
  nav: ReturnType<typeof parseDetailNavigation>,
) {
  if (!owned.conversationId)
    return emptyPage<ReturnType<typeof recoveryMessageDto>>();
  const fetched = await db.$queryRaw<
    (RecoveryMessageRow & { dispatchProviderAccountId: string | null })[]
  >(recoveryMessagePageSql(input.shopId, owned.conversationId, nav));
  const rows = fetched.slice(0, 50);
  if (nav.direction === "latest" || nav.direction === "previous")
    rows.reverse();
  if (!rows.length) return emptyPage<ReturnType<typeof recoveryMessageDto>>();
  const first = boundary(rows[0].id, rows[0].createdAt),
    last = boundary(rows[rows.length - 1].id, rows[rows.length - 1].createdAt);
  // Both event types participate in the same cursor; a failed preflight remains
  // navigable even after subsequent messages arrive.
  const [edges] = await db.$queryRaw<
    { before: boolean; after: boolean }[]
  >(Prisma.sql`
    SELECT (
      EXISTS (SELECT 1 FROM "whatsapp"."ConversationMessage" WHERE "conversationId" = ${owned.conversationId}
        AND ("createdAt", "id") < (${new Date(first.at)}::timestamp, ${first.id})) OR
      EXISTS (SELECT 1 FROM "whatsapp"."MerchantConversationSendCommand" WHERE "shopId" = ${input.shopId} AND "conversationId" = ${owned.conversationId}
        AND "outboundMessageId" IS NULL
        AND ("createdAt", "id") < (${new Date(first.at)}::timestamptz, ${first.id}))
    ) AS "before", (
      EXISTS (SELECT 1 FROM "whatsapp"."ConversationMessage" WHERE "conversationId" = ${owned.conversationId}
        AND ("createdAt", "id") > (${new Date(last.at)}::timestamp, ${last.id})) OR
      EXISTS (SELECT 1 FROM "whatsapp"."MerchantConversationSendCommand" WHERE "shopId" = ${input.shopId} AND "conversationId" = ${owned.conversationId}
        AND "outboundMessageId" IS NULL
        AND ("createdAt", "id") > (${new Date(last.at)}::timestamptz, ${last.id}))
    ) AS "after"`);
  const previews = await readConversationTemplatePreviews(
    db,
    rows,
    input.shopId,
  );
  return {
    items: rows.map((row) => {
      const preview = previews.get(row.id);
      const text = preview
        ? [
            preview.headerText,
            preview.body,
            preview.footer,
            ...preview.buttons.map((button) => button.label),
          ]
            .filter(Boolean)
            .join("\n")
        : preview;
      return recoveryMessageDto(
        text === undefined ? row : { ...row, content: text },
        preview,
        projectConversationDeliveryParts(row.deliveryParts, input.shopId),
        projectConversationImage(
          row.sentPresentation,
          row.content,
          input.shopId,
        ),
      );
    }),
    previousCursor: edges.before
      ? detailCursor(scope, "previous", first)
      : null,
    nextCursor: edges.after ? detailCursor(scope, "next", last) : null,
  };
}

export async function readRelatedRecoveries(
  input: PageInput,
  db: RecoveryDetailDatabase = prisma,
) {
  if (input.window !== undefined) throw new InvalidRecoveryDetailQuery();
  const scope = detailCursorScope(["related", input.shopId, input.recoveryId]);
  const nav = parseDetailNavigation(scope, input);
  const owned = await sectionOwner(db, input);
  if (!owned) return null;
  return relatedForOwner(input, db, owned, scope, nav);
}

async function relatedForOwner(
  input: Identity,
  db: RecoveryDetailDatabase,
  owned: OwnedSection,
  scope: string,
  nav: ReturnType<typeof parseDetailNavigation>,
) {
  if (!owned.customerId)
    return emptyPage<{
      id: string;
      status: CheckoutRecoveryStatus | null;
      value: ReturnType<typeof valueDto>;
      detectedAt: string;
    }>();
  const ascending = nav.direction === "previous",
    key = nav.boundary;
  const predicate = Prisma.sql`"shopId" = ${input.shopId} AND "customerId" = ${owned.customerId} AND "id" <> ${owned.id}`;
  const fetched = await db.$queryRaw<RelatedRow[]>(Prisma.sql`
    SELECT "id", "status", "totalPrice", "currency", "detectedAt" FROM "commerce"."CheckoutRecovery"
    WHERE ${predicate}
    ${key ? Prisma.sql`AND ("detectedAt", "id") ${ascending ? Prisma.sql`>` : Prisma.sql`<`} (${new Date(key.at)}::timestamp, ${key.id})` : Prisma.empty}
    ORDER BY "detectedAt" ${ascending ? Prisma.sql`ASC` : Prisma.sql`DESC`}, "id" ${ascending ? Prisma.sql`ASC` : Prisma.sql`DESC`} LIMIT 6`);
  const rows = fetched.slice(0, 5);
  if (ascending) rows.reverse();
  if (!rows.length)
    return emptyPage<{
      id: string;
      status: CheckoutRecoveryStatus | null;
      value: ReturnType<typeof valueDto>;
      detectedAt: string;
    }>();
  const first = boundary(rows[0].id, rows[0].detectedAt),
    last = boundary(rows[rows.length - 1].id, rows[rows.length - 1].detectedAt);
  const [edges] = await db.$queryRaw<
    { before: boolean; after: boolean }[]
  >(Prisma.sql`
    SELECT EXISTS (SELECT 1 FROM "commerce"."CheckoutRecovery" WHERE ${predicate}
      AND ("detectedAt", "id") > (${new Date(first.at)}::timestamp, ${first.id})) AS "before",
    EXISTS (SELECT 1 FROM "commerce"."CheckoutRecovery" WHERE ${predicate}
      AND ("detectedAt", "id") < (${new Date(last.at)}::timestamp, ${last.id})) AS "after"`);
  return {
    items: rows.map((row) => ({
      id: row.id,
      status: statusDto(row.status),
      value: valueDto(row),
      detectedAt: row.detectedAt.toISOString(),
    })),
    previousCursor: edges.before
      ? detailCursor(scope, "previous", first)
      : null,
    nextCursor: edges.after ? detailCursor(scope, "next", last) : null,
  };
}
