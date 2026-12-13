import type { Prisma, PrismaClient } from "@prisma/client";
import { lockCustomerErasure } from "@modainteract/moda-interact-shared/customer-erasure/node";
import { findPendingCustomerErasure } from "./intake.server";

export async function lockShopifyCustomerErasureScope(tx: Prisma.TransactionClient, shopId: string) {
  const shop = await tx.shop.findFirst({
    where: { id: shopId, platform: "SHOPIFY" },
    select: { shopifyShopId: true },
  });
  const shopifyShopId = shop?.shopifyShopId?.replace(/^gid:\/\/shopify\/Shop\//, "");
  if (!shopifyShopId) throw new Error("CUSTOMER_ERASURE_SHOP_ID_UNAVAILABLE");
  await lockCustomerErasure(tx, { shopId, source: "SHOPIFY", installationId: null, shopifyShopId });
}

export async function isRecoveryErasurePending(
  db: Pick<PrismaClient, "checkoutRecovery" | "customerErasure">,
  shopId: string,
  recoveryId: string,
): Promise<boolean> {
  const recovery = await db.checkoutRecovery.findFirst({
    where: { id: recoveryId, shopId },
    select: { customerId: true },
  });
  return Boolean(recovery?.customerId && await findPendingCustomerErasure(db, shopId, recovery.customerId));
}
