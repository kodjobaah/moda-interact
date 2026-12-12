import { authenticate } from "@/shopify.server";
import db from "@/db.server";
import {
  parseShopifyDataRequest,
  readShopifyDataRequestBody,
  storeShopifyDataRequest,
} from "@/services/privacy/shopify-data-request.mjs";
import {
  recordShopifyCustomerDataRequestPayload,
  recordShopifyWebhookAuthenticationFailure,
  recordShopifyWebhookReceived,
  recordShopifyWebhookRouteFailure,
  recordShopifyWebhookRouteOutcome,
} from "@/services/webhooks/shopify-webhook-observability.server";

const WEBHOOK_ROUTE = "/webhooks/customers/data_request";

// @ts-ignore
export const action = async ({ request }) => {
  const startedAt = Date.now();
  recordShopifyWebhookReceived({ request, route: WEBHOOK_ROUTE });

  const payloadRequest = request.clone();
  let authenticated;
  try {
    authenticated = await authenticate.webhook(request);
  } catch (error) {
    void payloadRequest.body?.cancel().catch(() => undefined);
    recordShopifyWebhookAuthenticationFailure({
      request,
      route: WEBHOOK_ROUTE,
      error,
      ackMs: Date.now() - startedAt,
    });
    throw error;
  }

  const { shop, topic, eventId, webhookId } = authenticated;

  try {
    const rawBody = await payloadRequest.text();
    recordShopifyCustomerDataRequestPayload({
      request,
      route: WEBHOOK_ROUTE,
      eventId,
      shopDomain: shop,
      rawBody,
    });
    const payload = readShopifyDataRequestBody(rawBody);
    const { data, reasonCode } = parseShopifyDataRequest(payload, {
      eventId,
      webhookId,
    });
    const shopDomainMismatch =
      payload?.shop_domain && payload.shop_domain !== shop;
    if (!data || shopDomainMismatch) {
      recordShopifyWebhookRouteOutcome({
        request,
        route: WEBHOOK_ROUTE,
        topic: topic ?? "CUSTOMERS_DATA_REQUEST",
        eventId: eventId ?? null,
        shopDomain: shop,
        outcome: "REJECTED_INVALID_CUSTOMERS_DATA_REQUEST",
        statusCode: 400,
        reasonCode: shopDomainMismatch ? "SHOP_DOMAIN_MISMATCH" : reasonCode,
        ackMs: Date.now() - startedAt,
      });
      return new Response(null, { status: 400 });
    }

    const shopId = await storeShopifyDataRequest(db, shop, data);
    recordShopifyWebhookRouteOutcome({
      request,
      route: WEBHOOK_ROUTE,
      topic: topic ?? "CUSTOMERS_DATA_REQUEST",
      eventId: eventId ?? null,
      shopDomain: shop,
      shopId,
      outcome: shopId
        ? "STORED_CUSTOMERS_DATA_REQUEST"
        : "IGNORED_UNKNOWN_SHOP",
      ackMs: Date.now() - startedAt,
    });
    return new Response();
  } catch (error) {
    recordShopifyWebhookRouteFailure({
      request,
      route: WEBHOOK_ROUTE,
      topic: topic ?? "CUSTOMERS_DATA_REQUEST",
      eventId: eventId ?? null,
      shopDomain: shop,
      error,
      ackMs: Date.now() - startedAt,
    });
    throw error;
  }
};
