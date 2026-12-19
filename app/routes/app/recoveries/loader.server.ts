import { recordRecoveryFailure } from "../../../services/recoveries/recovery-observability.server";
import type { LoaderFunctionArgs } from "react-router";
import { Prisma } from "@prisma/client";
import db from "../../../db.server";
import { requireRecoveryHistory } from "./access.server";
import {
  normalizeRecoveryQuery,
  decodeRecoveryCursor,
  RecoveryQueryError,
  recoveryHasSentMessage,
} from "../../../services/recoveries/recovery-query.server";
import { readRecoveryPage } from "../../../services/recoveries/recovery-readers.server";
import { type ListFilters, type RecoveryListData } from "./recovery-list-state";
import { readPendingRecoveries } from "../../../services/pending-recovery/pending-recovery-reader.server";

export async function loadRecoveryList({
  request,
  context,
}: LoaderFunctionArgs): Promise<RecoveryListData> {
  const { shopId, merchantUi, embed } = await requireRecoveryHistory(
    request,
    context,
  );
  const url = new URL(request.url);
  if (!url.searchParams.has("delivery"))
    url.searchParams.set("delivery", "confirmed");
  const now = new Date();
  const defaults = normalizeRecoveryQuery(
    new URLSearchParams({ delivery: "confirmed" }),
    merchantUi,
    now,
  );
  const shift = (days: number) =>
    new Date(Date.parse(`${defaults.to}T00:00:00Z`) - days * 86400000)
      .toISOString()
      .slice(0, 10);
  const view = (query: ListFilters): ListFilters => ({
    from: query.from,
    to: query.to,
    status: query.status,
    q: query.q,
    pageSize: query.pageSize,
    cursor: query.cursor,
    delivery: query.delivery,
  });
  const result: RecoveryListData = {
    merchantUi,
    filters: view(defaults),
    embed,
    today: defaults.to,
    presets: { today: defaults.to, week: shift(6), month: defaults.from },
    page: { items: [], previousCursor: null, nextCursor: null },
    state: "ready",
    error: null,
  };
  let query;
  try {
    query = normalizeRecoveryQuery(url.searchParams, merchantUi, now);
    result.filters = view(query);
    decodeRecoveryCursor(query, shopId);
  } catch (error) {
    if (!(error instanceof RecoveryQueryError)) throw error;
    // Keep bounded user input editable; never echo arbitrary query parameters or cursors.
    const input = url.searchParams;
    if (!query) {
      result.filters = {
        ...result.filters,
        from: (input.get("from") ?? defaults.from).slice(0, 10),
        to: (input.get("to") ?? defaults.to).slice(0, 10),
        q: (input.get("q") ?? "").slice(0, 100),
      };
    }
    result.filters = { ...result.filters, cursor: null };
    result.state = "invalid";
    result.error =
      error.code === "invalid_cursor"
        ? "cursor"
        : error.code === "invalid_search"
          ? "search"
          : ["invalid_filter", "invalid_page_size"].includes(error.code)
            ? "filter"
            : "date";
    return result;
  }
  try {
    result.page = await readRecoveryPage(shopId, query);
    if (query.delivery === "pending") {
      const firstSendPage = url.searchParams.get("firstSendPage") ?? "1";
      result.firstSends = await readPendingRecoveries({
        shopId,
        shopDomain: embed.shop,
        page: /^[1-9][0-9]{0,3}$/.test(firstSendPage) ? Number(firstSendPage) : 1,
        initialMarketingOnly: true,
      });
    }
    if (!result.page.items.length) {
      if (query.delivery !== "confirmed") {
        result.state = "empty";
        return result;
      }
      // A single indexed existence lookup distinguishes no history from an empty range.
      const [history] = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT r."id" FROM commerce."CheckoutRecovery" r
        WHERE r."shopId" = ${shopId} AND ${recoveryHasSentMessage}
        LIMIT 1`);
      result.state = history ? "empty" : "never-used";
    }
  } catch (error) {
    recordRecoveryFailure("read_list", shopId, error);
    // Recovery errors keep filters/embed context, without exposing raw DB/provider data.
    result.state = "error";
  }
  return result;
}
