// Keep Shopify identifiers as strings, including IDs supplied as decimal strings.
/** @param {unknown} value */
function shopifyId(value) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return null;
  const id =
    typeof value === "number" || typeof value === "string" ? String(value) : "";
  return /^[1-9][0-9]{0,19}$/.test(id) ? id : null;
}

// The Shopify SDK parses with JSON.parse, which rounds 64-bit numeric IDs.
// Node 20 does not expose the original numeric token to a JSON reviver.
// The signed body has already passed the SDK's JSON parse. Match quoted strings
// as complete tokens to keep digits inside names, emails and quoted IDs intact.
/** @param {string} body */
export function readShopifyDataRequestBody(body) {
  return JSON.parse(
    body.replace(
      /"(?:\\[\s\S]|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
      (token) =>
        /^[1-9][0-9]{15,19}$/.test(token) &&
        !Number.isSafeInteger(Number(token))
          ? JSON.stringify(token)
          : token,
    ),
  );
}

/**
 * @param {{ data_request?: { id?: unknown }, customer?: { id?: unknown, email?: unknown }, orders_requested?: unknown } | null | undefined} payload
 */
export function parseShopifyDataRequest(payload) {
  const requestId = shopifyId(payload?.data_request?.id);
  if (!requestId) return { reasonCode: "INVALID_REQUEST_ID" };

  const rawCustomerId = payload?.customer?.id;
  const shopifyCustomerId = shopifyId(rawCustomerId);
  if (rawCustomerId != null && !shopifyCustomerId)
    return { reasonCode: "INVALID_CUSTOMER_ID" };

  const email =
    typeof payload?.customer?.email === "string"
      ? payload.customer.email.trim().toLowerCase()
      : "";
  const customerEmail =
    !shopifyCustomerId && email.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(email)
      ? email
      : null;
  if (!shopifyCustomerId && !customerEmail)
    return { reasonCode: "MISSING_CUSTOMER_IDENTITY" };

  const orders = payload?.orders_requested ?? [];
  if (!Array.isArray(orders)) return { reasonCode: "INVALID_ORDER_LIST" };

  /** @type {Set<string>} */
  const orderIds = new Set();
  for (const value of orders) {
    const orderId = shopifyId(value);
    if (!orderId) return { reasonCode: "INVALID_ORDER_ID" };
    orderIds.add(orderId);
  }
  return {
    data: {
      requestId,
      shopifyCustomerId,
      customerEmail,
      orderIds: [...orderIds],
    },
  };
}

/**
 * @param {Pick<import("@prisma/client").Prisma.TransactionClient, "shop" | "shopifyCustomerDataRequest">} db
 * @param {string} shop
 * @param {NonNullable<ReturnType<typeof parseShopifyDataRequest>["data"]>} data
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
