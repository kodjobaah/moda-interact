import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import db from "@/db.server";
import { authenticatePrivacyOwner } from "@/shopify.server";
import { isShopifyDataRequestKey } from "@/services/privacy/shopify-data-request.mjs";
import {
  confirmShopifyPrivacyDownload,
  downloadShopifyPrivacyRequest,
  privacyResponseHeaders,
} from "@/services/privacy/shopify-owner-download.server";

async function getOwner(request: Request) {
  if (!/^Bearer \S+$/i.test(request.headers.get("authorization") ?? "")) {
    throw new Response(null, { status: 401, headers: privacyResponseHeaders });
  }
  const owner = await authenticatePrivacyOwner(request);
  if (!owner) {
    throw new Response(null, { status: 403, headers: privacyResponseHeaders });
  }
  const shop = await db.shop.findFirst({
    where: {
      domain: owner.domain,
      platform: "SHOPIFY",
      status: { not: "UNINSTALLED" },
    },
    select: { id: true },
  });
  if (!shop) {
    throw new Response(null, { status: 404, headers: privacyResponseHeaders });
  }
  return { shopId: shop.id, userId: owner.userId };
}

export async function loader({ request }: LoaderFunctionArgs) {
  const { shopId } = await getOwner(request);
  const requests = await db.shopifyCustomerDataRequest.findMany({
    where: { shopId, fulfilledAt: null },
    select: { requestId: true, receivedAt: true },
    orderBy: [{ receivedAt: "asc" }, { requestId: "asc" }],
  });
  return Response.json({ requests }, { headers: privacyResponseHeaders });
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: privacyResponseHeaders });
  }
  const { shopId, userId } = await getOwner(request);
  const form = await request.formData();
  const requestId = form.get("requestId");
  const intent = form.get("intent");
  if (typeof requestId !== "string" || !isShopifyDataRequestKey(requestId)) {
    return new Response(null, { status: 400, headers: privacyResponseHeaders });
  }
  if (intent === "download")
    return downloadShopifyPrivacyRequest(db, shopId, requestId);
  if (intent === "confirm")
    return confirmShopifyPrivacyDownload(db, shopId, userId, requestId);
  return new Response(null, { status: 400, headers: privacyResponseHeaders });
}
