import type { PrismaClient } from "@prisma/client";
import { lockShopifyCustomerErasureScope } from "../customer-erasure/fence.server";
import { findPendingCustomerErasure } from "../customer-erasure/intake.server";
import {
  AmbiguousShopifyPrivacySubjectError,
  buildShopifyDataExport,
} from "./shopify-data-export.mjs";

export const privacyResponseHeaders = { "Cache-Control": "private, no-store" };

export async function downloadShopifyPrivacyRequest(
  db: Pick<PrismaClient, "$transaction">,
  shopId: string,
  requestId: string,
): Promise<Response> {
  try {
    return await db.$transaction(async (tx) => {
      await lockShopifyCustomerErasureScope(tx, shopId);
      const key = { shopId, requestId };
      const request = await tx.shopifyCustomerDataRequest.findUnique({
        where: { shopId_requestId: key },
      });
      if (!request || request.fulfilledAt) {
        return new Response(null, {
          status: 404,
          headers: privacyResponseHeaders,
        });
      }

      const data = await buildShopifyDataExport(tx, request);
      for (const customer of data.customers) {
        if (await findPendingCustomerErasure(tx, shopId, customer.id)) {
          return new Response(null, { status: 409, headers: privacyResponseHeaders });
        }
      }
      const response = new Response(JSON.stringify(data, null, 2) + "\n", {
        headers: {
          ...privacyResponseHeaders,
          "Content-Type": "application/json",
          "Content-Disposition": `attachment; filename="moda-customer-data-${requestId}.json"`,
          "X-Content-Type-Options": "nosniff",
          "X-Moda-Customer-Match": data.customers.length ? "found" : "none",
        },
      });
      const claimed = await tx.shopifyCustomerDataRequest.updateMany({
        where: { ...key, fulfilledAt: null },
        data: { exportedAt: new Date() },
      });

      return claimed.count === 1
        ? response
        : new Response(null, { status: 404, headers: privacyResponseHeaders });
    });
  } catch (error) {
    if (error instanceof AmbiguousShopifyPrivacySubjectError) {
      return new Response(null, {
        status: 409,
        headers: privacyResponseHeaders,
      });
    }
    throw error;
  }
}

export async function confirmShopifyPrivacyDownload(
  db: Pick<PrismaClient, "shopifyCustomerDataRequest">,
  shopId: string,
  userId: string,
  requestId: string,
): Promise<Response> {
  const confirmed = await db.shopifyCustomerDataRequest.updateMany({
    where: { shopId, requestId, exportedAt: { not: null }, fulfilledAt: null },
    data: {
      fulfilledAt: new Date(),
      downloadedByShopifyUserId: userId,
      shopifyCustomerId: null,
      customerEmail: null,
      orderIds: [],
    },
  });
  if (confirmed.count === 1) {
    return new Response(null, { status: 204, headers: privacyResponseHeaders });
  }
  const prior = await db.shopifyCustomerDataRequest.findUnique({
    where: { shopId_requestId: { shopId, requestId } },
    select: { downloadedByShopifyUserId: true },
  });
  return new Response(null, {
    status: prior?.downloadedByShopifyUserId === userId ? 204 : 404,
    headers: privacyResponseHeaders,
  });
}
