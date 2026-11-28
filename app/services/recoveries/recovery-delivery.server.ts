import type { PrismaClient } from "@prisma/client";
import prisma from "../../db.server";
import { deliveryOwnerSelect, readOwnedRecoveryDelivery, RecoveryDeliveryIntegrityError } from "./delivery-read.js";
import type { RecoveryDeliveryProjection } from "./delivery-projection.js";

// Match the WooCommerce delivery endpoint's identifier contract without
// narrowing the existing Shopify detail and cursor identifier contracts.
function validDeliveryId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,191}$/.test(value);
}

/** Internal server reader. The merchant route must use requireRecoveryHistory
 * and pass its authenticated shopId, never a browser-provided tenant ID.
 * The existing recovery detail loader remains unchanged until the UI patch. */
export async function readRecoveryDelivery(input: { shopId: string; recoveryId: string },
  db: Pick<PrismaClient, "$transaction"> = prisma): Promise<RecoveryDeliveryProjection | null> {
  if (!validDeliveryId(input.shopId) || !validDeliveryId(input.recoveryId)) return null;
  return db.$transaction(async tx => {
    const owner = await tx.checkoutRecovery.findFirst({ where: { id: input.recoveryId, shopId: input.shopId,
      shop: { platform: "SHOPIFY", status: "ACTIVE" } }, select: deliveryOwnerSelect });
    if (!owner) return null;
    if (owner.id !== input.recoveryId) throw new RecoveryDeliveryIntegrityError();
    return readOwnedRecoveryDelivery(tx, { shopId: input.shopId, platform: "SHOPIFY", owner, now: new Date() });
  }, { isolationLevel: "RepeatableRead" });
}
