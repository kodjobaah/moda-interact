import { data, type LoaderFunctionArgs } from "react-router";
import prisma from "@/db.server";
import { isRecoveryErasurePending } from "@/services/customer-erasure/fence.server";
import { requireRecoveryHistory } from "../recoveries/access.server";
import {
  normalizeRecoveryQuery,
  decodeRecoveryCursor,
  RecoveryQueryError,
} from "../../../services/recoveries/recovery-query.server";
import {
  createRecoveryDetailReader,
  readRecoveryMessages,
  readRelatedRecoveries,
} from "../../../services/recoveries/recovery-detail.server";
import { readCurrentFollowUpTemplates } from "../../../services/recoveries/recovery-follow-up-catalogue.server";
import { InvalidRecoveryDetailQuery } from "../../../services/recoveries/detail-cursor.server";
import { recordRecoveryFailure } from "../../../services/recoveries/recovery-observability.server";
import type { DetailData, Section } from "./state";
import { readRecoveryDelivery } from "../../../services/recoveries/recovery-delivery.server";

async function section<T>(
  read: () => Promise<T | null>,
  shopId: string,
  kind: string,
  recoveryId: string,
): Promise<Section<T>> {
  try {
    const page = await read();
    return { state: page === null ? "unavailable" : "ready", page };
  } catch (error) {
    if (!(error instanceof InvalidRecoveryDetailQuery))
      recordRecoveryFailure(`read_${kind}`, shopId, error, false, recoveryId);
    return {
      state: error instanceof InvalidRecoveryDetailQuery ? "invalid" : "error",
      page: null,
    };
  }
}
async function readExportPages<T>(
  read: (navigation?: { cursor?: string; window?: "latest" }) => Promise<{
    items: T[];
    previousCursor: string | null;
    nextCursor: string | null;
  }>,
  direction: "previousCursor" | "nextCursor",
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  let page = await read(
    direction === "previousCursor" ? { window: "latest" } : undefined,
  );
  const pages = [page.items];
  const seen = new Set<string>();
  while (page[direction]) {
    signal.throwIfAborted();
    const cursor = page[direction];
    if (seen.has(cursor)) throw new Error("Recovery export cursor repeated");
    seen.add(cursor);
    page = await read({ cursor });
    pages.push(page.items);
  }
  if (direction === "previousCursor") pages.reverse();
  return { items: pages.flat(), previousCursor: null, nextCursor: null };
}

export async function loadRecoveryDetail({
  request,
  params,
  context,
}: LoaderFunctionArgs) {
  const access = await requireRecoveryHistory(request, context);
  const { shopId, merchantUi, embed } = access;
  const paramsFromUrl = new URL(request.url).searchParams;
  const exportView = paramsFromUrl.get("view") === "pdf";
  const headers = exportView
    ? { "Cache-Control": "private, no-store" }
    : undefined;
  let query = normalizeRecoveryQuery(new URLSearchParams(), merchantUi);
  try {
    const candidate = normalizeRecoveryQuery(paramsFromUrl, merchantUi);
    decodeRecoveryCursor(candidate, shopId);
    query = candidate;
  } catch (error) {
    if (!(error instanceof RecoveryQueryError)) throw error;
  }
  const { from, to, status, q, pageSize, cursor, delivery } = query;
  const result: DetailData = {
    merchantUi,
    embed,
    ...(exportView ? { exportView } : {}),
    filters: { from, to, status, q, pageSize, cursor, ...(delivery ? { delivery } : {}) },
    detail: null,
    templates: [],
    state: "ready",
    messages: { state: "ready", page: null },
    related: { state: "ready", page: null },
    delivery: { state: "ready", page: null },
  };
  const identity = { shopId, recoveryId: params.recoveryId ?? "" };
  let reader;
  try {
    reader = await createRecoveryDetailReader(identity);
    result.detail = reader?.detail ?? null;
  } catch (error) {
    recordRecoveryFailure(
      "read_detail",
      shopId,
      error,
      false,
      identity.recoveryId,
    );
    result.state = "error";
    return data(result, { status: 503, headers });
  }
  if (!result.detail || !reader) {
    result.state = "unavailable";
    return data(result, { status: 404, headers });
  }
  const recoveryReader = reader;
  [result.messages, result.related, result.delivery] = await Promise.all([
    section(
      () =>
        exportView
          ? readExportPages(
              recoveryReader.readMessages,
              "previousCursor",
              request.signal,
            )
          : recoveryReader.readMessages({ window: "latest" }),
      shopId,
      "messages",
      identity.recoveryId,
    ),
    section(
      () =>
        exportView
          ? readExportPages(
              recoveryReader.readRelated,
              "nextCursor",
              request.signal,
            )
          : recoveryReader.readRelated(),
      shopId,
      "related",
      identity.recoveryId,
    ),
    section(
      () => readRecoveryDelivery(identity),
      shopId,
      "delivery",
      identity.recoveryId,
    ),
  ]);
  if (
    !exportView &&
    result.detail.conversation?.followUp.eligible &&
    !result.detail.conversation.followUp.used
  ) {
    try {
      result.templates = await readCurrentFollowUpTemplates(
        shopId,
        result.detail.conversation.languageTag,
        undefined,
        access.merchant.shop,
      );
    } catch (error) {
      recordRecoveryFailure(
        "read_templates",
        shopId,
        error,
        false,
        identity.recoveryId,
      );
      result.templates = []; // History stays available; never guess a template when sender/config is unavailable.
    }
  }
  if (result.detail.conversation)
    result.detail.conversation.followUp.hasApprovedTemplate =
      result.templates.length > 0;
  const partialExport =
    exportView &&
    [result.messages, result.related, result.delivery].some(
      (part) => part.state === "error" || part.state === "invalid",
    );
  if (await isRecoveryErasurePending(prisma, shopId, identity.recoveryId)) {
    return data({
      ...result, detail: null, templates: [], state: "unavailable" as const,
      messages: { state: "unavailable" as const, page: null },
      related: { state: "unavailable" as const, page: null },
      delivery: { state: "unavailable" as const, page: null },
    }, { status: 404, headers });
  }
  return data(result, { headers, ...(partialExport ? { status: 503 } : {}) });
}
export async function loadRecoverySection(
  args: LoaderFunctionArgs,
  kind: "messages" | "related",
) {
  const { shopId } = await requireRecoveryHistory(args.request, args.context);
  const query = new URL(args.request.url).searchParams;
  const input = {
    shopId,
    recoveryId: args.params.recoveryId ?? "",
    cursor: query.get("cursor") ?? undefined,
    window: query.get("window") ?? undefined,
  };
  const result =
    kind === "messages"
      ? await section(
          () => readRecoveryMessages(input),
          shopId,
          "messages",
          input.recoveryId,
        )
      : await section(
          () => readRelatedRecoveries(input),
          shopId,
          "related",
          input.recoveryId,
        );
  return data(result, {
    status:
      result.state === "unavailable"
        ? 404
        : result.state === "invalid"
          ? 400
          : result.state === "error"
            ? 503
            : 200,
  });
}
