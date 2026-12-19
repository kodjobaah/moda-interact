import { CheckoutRecoveryStatus, Prisma } from "@prisma/client";
import prisma from "../../db.server";
import { projectRecoveryBasket } from "./recovery-basket";
import {
  recoveryErasurePending,
  recoveryWasResumed,
} from "./recovery-visibility.server";
import {
  detailCursor,
  detailCursorScope,
  parseDetailNavigation,
  validDetailId,
} from "./detail-cursor.server";
import type { RecoveryDetailDatabase } from "./recovery-detail.server";

const PAGE_SIZE = 5;

export async function readEarlierCheckoutCycles(
  input: { shopId: string; recoveryId: string; cursor?: string },
  db: RecoveryDetailDatabase = prisma,
) {
  const { shopId, recoveryId } = input;
  if (!validDetailId(shopId) || !validDetailId(recoveryId)) return null;
  const scope = detailCursorScope(["checkout-cycles", shopId, recoveryId]);
  const nav = parseDetailNavigation(scope, input);
  const [owner] = await db.$queryRaw<
    { checkoutToken: string; generation: number }[]
  >(
    Prisma.sql`SELECT r."checkoutToken", r.generation
      FROM commerce."CheckoutRecovery" r
      WHERE r.id = ${recoveryId} AND r."shopId" = ${shopId} AND NOT ${recoveryErasurePending}`,
  );
  if (!owner) return null;
  const base = Prisma.sql`r."shopId" = ${shopId}
    AND r."checkoutToken" = ${owner.checkoutToken}
    AND r.generation < ${owner.generation} AND NOT ${recoveryErasurePending}`;
  const backwards = nav.direction === "previous";
  const relation = backwards ? Prisma.sql`>` : Prisma.sql`<`;
  const order = backwards ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const seek = nav.boundary
    ? Prisma.sql`AND (r."detectedAt", r.id) ${relation}
        (${new Date(nav.boundary.at)}::timestamp, ${nav.boundary.id})`
    : Prisma.empty;
  const raw = await db.$queryRaw<
    Array<{
      id: string;
      cycle: number;
      status: CheckoutRecoveryStatus;
      checkoutResumed: boolean;
      detectedAt: Date;
      lineItems: unknown;
      totalPrice: string | null;
      currency: string | null;
    }>
  >(Prisma.sql`SELECT r.id, r.generation AS cycle, r.status,
     r."detectedAt", r."lineItems", r."totalPrice"::text AS "totalPrice", r.currency,
     ${recoveryWasResumed} AS "checkoutResumed"
    FROM commerce."CheckoutRecovery" r WHERE ${base} ${seek}
    ORDER BY r."detectedAt" ${order}, r.id ${order} LIMIT ${PAGE_SIZE + 1}`);
  const hasMore = raw.length > PAGE_SIZE;
  const rows = raw.slice(0, PAGE_SIZE);
  if (backwards) rows.reverse();
  const items = rows.map(
    ({ lineItems, totalPrice, currency, detectedAt, ...row }) => ({
      ...row,
      detectedAt: detectedAt.toISOString(),
      basket: projectRecoveryBasket(lineItems, currency, totalPrice),
    }),
  );
  const first = items[0];
  const last = items.at(-1);
  return {
    items,
    previousCursor:
      first && (backwards ? hasMore : nav.boundary !== null)
        ? detailCursor(scope, "previous", {
            id: first.id,
            at: first.detectedAt,
          })
        : null,
    nextCursor:
      last && (backwards ? nav.boundary !== null : hasMore)
        ? detailCursor(scope, "next", { id: last.id, at: last.detectedAt })
        : null,
  };
}

export type EarlierCheckoutCycles = NonNullable<
  Awaited<ReturnType<typeof readEarlierCheckoutCycles>>
>;
