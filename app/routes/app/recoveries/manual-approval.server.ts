import type { PrismaClient } from "@prisma/client";

type Database = Pick<PrismaClient, "$queryRaw">;
const PAGE_SIZE = 25;

export async function readManualApprovals(
  db: Database,
  shopId: string,
  page: number,
) {
  const [settings, rows] = await Promise.all([
    db.$queryRaw<{ enabled: boolean }[]>`
      SELECT "manualRecoveryApproval" AS enabled FROM "commerce"."Shop"
      WHERE id = ${shopId} AND status = 'ACTIVE'
    `,
    db.$queryRaw<
      {
        id: string;
        detectedAt: Date;
        amount: string | null;
        currency: string | null;
        lineItems: unknown;
      }[]
    >`
      SELECT id, "detectedAt", "totalPrice"::text AS amount, currency, "lineItems"
      FROM "commerce"."CheckoutRecovery"
      WHERE "shopId" = ${shopId} AND status = 'DETECTED'
        AND "manualApprovalRequestedAt" IS NOT NULL AND "manualApprovalGrantedAt" IS NULL
      ORDER BY "detectedAt" DESC, id DESC
      LIMIT ${PAGE_SIZE + 1} OFFSET ${(page - 1) * PAGE_SIZE}
    `,
  ]);
  if (!settings.length) return null;
  return {
    enabled: settings[0]!.enabled,
    page,
    hasNext: rows.length > PAGE_SIZE,
    items: rows.slice(0, PAGE_SIZE).map(({ lineItems, ...row }) => ({
      ...row,
      detectedAt: row.detectedAt.toISOString(),
      titles: Array.isArray(lineItems)
        ? lineItems
            .flatMap((item: unknown) => {
              if (
                !item ||
                typeof item !== "object" ||
                !("title" in item) ||
                typeof item.title !== "string" ||
                !item.title.trim()
              )
                return [];
              const quantity = "quantity" in item ? item.quantity : null;
              const name = item.title.trim().slice(0, 160);
              return [
                typeof quantity === "number" &&
                Number.isSafeInteger(quantity) &&
                quantity > 0
                  ? String(quantity) + " × " + name
                  : name,
              ];
            })
            .slice(0, 100)
        : [],
    })),
  };
}

export async function setManualApprovalMode(
  db: Database,
  shopId: string,
  enabled: boolean,
) {
  const rows = await db.$queryRaw<{ id: string }[]>`
    UPDATE "commerce"."Shop" SET "manualRecoveryApproval" = ${enabled}
    WHERE id = ${shopId} AND status = 'ACTIVE'
    RETURNING id
  `;
  return rows.length === 1;
}

export async function approveManualRecovery(
  db: Database,
  shopId: string,
  recoveryIds: readonly string[],
) {
  const rows = await db.$queryRaw<{ id: string }[]>`
    WITH requested AS (
      SELECT DISTINCT jsonb_array_elements_text(${JSON.stringify(recoveryIds)}::jsonb) AS id
    ), eligible AS (
      SELECT r.id
      FROM "commerce"."CheckoutRecovery" r
      JOIN requested ON requested.id = r.id
      JOIN "commerce"."Shop" s ON s.id = r."shopId"
      WHERE r."shopId" = ${shopId} AND s.status = 'ACTIVE' AND r.status = 'DETECTED'
        AND r."manualApprovalRequestedAt" IS NOT NULL
      ORDER BY r.id
      FOR UPDATE OF r
    )
    UPDATE "commerce"."CheckoutRecovery" r
    SET "manualApprovalGrantedAt" = COALESCE(r."manualApprovalGrantedAt", CURRENT_TIMESTAMP)
    WHERE r.id IN (SELECT id FROM eligible)
      AND (SELECT count(*) FROM eligible) = (SELECT count(*) FROM requested)
    RETURNING r.id
  `;
  return rows.length;
}
