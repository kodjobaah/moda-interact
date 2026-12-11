import { authenticate } from "@/shopify.server";
import db from "@/db.server";
import {
  parseShopifyDataRequest,
  storeShopifyDataRequest,
} from "@/services/privacy/shopify-data-request.mjs";
import {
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

  let authenticated;
  try {
    authenticated = await authenticate.webhook(request);
  } catch (error) {
    recordShopifyWebhookAuthenticationFailure({
      request,
      route: WEBHOOK_ROUTE,
      error,
      ackMs: Date.now() - startedAt,
    });
    throw error;
  }

  const { shop, topic, eventId, payload } = authenticated;

  try {
    const data = parseShopifyDataRequest(payload);
    if (!data || (payload.shop_domain && payload.shop_domain !== shop)) {
      recordShopifyWebhookRouteOutcome({
        request,
        route: WEBHOOK_ROUTE,
        topic: topic ?? "CUSTOMERS_DATA_REQUEST",
        eventId: eventId ?? null,
        shopDomain: shop,
        outcome: "REJECTED_INVALID_CUSTOMERS_DATA_REQUEST",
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
