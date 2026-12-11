// Keep Shopify identifiers as strings, including IDs supplied as decimal strings.
/** @param {unknown} value */
function shopifyId(value) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return null;
  const id =
    typeof value === "number" || typeof value === "string" ? String(value) : "";
  return /^[1-9][0-9]{0,19}$/.test(id) ? id : null;
}

/**
 * @param {{ data_request?: { id?: unknown }, customer?: { id?: unknown, email?: unknown }, orders_requested?: unknown } | null | undefined} payload
 */
export function parseShopifyDataRequest(payload) {
  if (!payload) return null;
  const requestId = shopifyId(payload.data_request?.id);
  const rawCustomerId = payload.customer?.id;
  const shopifyCustomerId = shopifyId(rawCustomerId);
  const email =
    typeof payload.customer?.email === "string"
      ? payload.customer.email.trim().toLowerCase()
      : "";
  const customerEmail =
    !shopifyCustomerId && email.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(email)
      ? email
      : null;

  if (
    !requestId ||
    (rawCustomerId != null && !shopifyCustomerId) ||
    (!shopifyCustomerId && !customerEmail) ||
    !Array.isArray(payload.orders_requested)
  ) {
    return null;
  }

  /** @type {Set<string>} */
  const orderIds = new Set();
  for (const value of payload.orders_requested) {
    const orderId = shopifyId(value);
    if (!orderId) return null;
    orderIds.add(orderId);
  }
  return {
    requestId,
    shopifyCustomerId,
    customerEmail,
    orderIds: [...orderIds],
  };
}

/**
 * @param {Pick<import("@prisma/client").Prisma.TransactionClient, "shop" | "shopifyCustomerDataRequest">} db
 * @param {string} shop
 * @param {NonNullable<ReturnType<typeof parseShopifyDataRequest>>} data
 */
export async function storeShopifyDataRequest(db, shop, data) {
  const shopRecord = await db.shop.findFirst({
    where: { domain: shop, platform: "SHOPIFY" },
    select: { id: true },
  });
  if (!shopRecord) return null;

  await db.shopifyCustomerDataRequest.upsert({
    where: {
      shopId_requestId: { shopId: shopRecord.id, requestId: data.requestId },
    },
    create: { shopId: shopRecord.id, ...data },
    update: {},
    select: { requestId: true },
  });
  return shopRecord.id;
}
