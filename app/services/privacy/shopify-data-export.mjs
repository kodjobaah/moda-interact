/** @typedef {Pick<import("@prisma/client").Prisma.TransactionClient, "customer" | "whatsAppConsentEvidence" | "checkoutRecovery" | "conversation">} ExportDatabase */
/** @typedef {Pick<import("@prisma/client").ShopifyCustomerDataRequest, "shopId" | "shopifyCustomerId" | "customerEmail" | "requestId" | "orderIds">} ExportRequest */

export class AmbiguousShopifyPrivacySubjectError extends Error {}

/** @param {ExportDatabase} tx @param {ExportRequest} request */
async function resolveSubjectIds(tx, request) {
  const { shopId, shopifyCustomerId, customerEmail } = request;
  if (!shopifyCustomerId && !customerEmail) {
    throw new Error(
      "This request has no remaining customer lookup identifier.",
    );
  }
  const candidates = await tx.customer.findMany({
    where: {
      shopId,
      ...(shopifyCustomerId
        ? {
            shopifyCustomerId: {
              in: [
                shopifyCustomerId,
                `gid://shopify/Customer/${shopifyCustomerId}`,
              ],
            },
          }
        : { email: { equals: customerEmail, mode: "insensitive" } }),
    },
    select: { id: true },
    ...(shopifyCustomerId ? {} : { take: 2 }),
  });
  if (!shopifyCustomerId && candidates.length > 1) {
    throw new AmbiguousShopifyPrivacySubjectError(
      "Email matches multiple customers. Verify the subject before releasing any data.",
    );
  }
  return candidates.map(({ id }) => id);
}

/** @param {ExportDatabase} tx @param {ExportRequest} request */
export async function buildShopifyDataExport(tx, request) {
  const customerIds = await resolveSubjectIds(tx, request);
  const customerId = { in: customerIds };
  const { shopId } = request;
  const customers = await tx.customer.findMany({
    where: { shopId, id: customerId },
    select: {
      id: true,
      shopifyCustomerId: true,
      email: true,
      phone: true,
      firstName: true,
      lastName: true,
      createdAt: true,
      phones: {
        select: {
          phone: true,
          whatsappCanonicalPhone: true,
          whatsappConsentDecision: true,
          whatsappConsentSource: true,
          whatsappConsentVerifiedAt: true,
          whatsappNoContact: true,
          whatsappNoContactReason: true,
          startedAt: true,
          endedAt: true,
        },
      },
    },
  });
  const consentEvidence = await tx.whatsAppConsentEvidence.findMany({
    where: { shopId, customerId },
    select: {
      customerId: true,
      canonicalPhone: true,
      purpose: true,
      decision: true,
      decisionAt: true,
      disclosureText: true,
      disclosureVersion: true,
      disclosureLocale: true,
      recordedAt: true,
    },
  });
  const recoveries = await tx.checkoutRecovery.findMany({
    where: { shopId, customerId },
    select: {
      id: true,
      customerId: true,
      status: true,
      currency: true,
      totalPrice: true,
      lineItems: true,
      detectedAt: true,
      messageSentAt: true,
      completedAt: true,
      expiredAt: true,
    },
  });
  const conversations = await tx.conversation.findMany({
    where: {
      OR: [
        { shopId, customerId, checkoutRecoveryId: null },
        {
          checkoutRecovery: { shopId, customerId },
          OR: [{ shopId }, { shopId: null }],
        },
      ],
    },
    select: {
      checkoutRecoveryId: true,
      customerId: true,
      type: true,
      outcome: true,
      languageTag: true,
      createdAt: true,
      messages: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          direction: true,
          senderType: true,
          content: true,
          contentType: true,
          status: true,
          createdAt: true,
        },
      },
    },
  });
  return {
    requestId: request.requestId,
    requestedCustomer: {
      shopifyCustomerId: request.shopifyCustomerId,
      email: request.customerEmail,
    },
    matchStatus: customers.length > 0 ? "matched" : "no_match",
    requestedOrderIds: request.orderIds,
    customers,
    consentEvidence,
    recoveries,
    conversations,
  };
}
