import { authenticateShopLifecycleWebhook } from "@/shopify.server";
import {
  recordShopRedact,
  removalWebhook,
  shopifyShopNumber,
} from "@/services/shop-removal/lifecycle.server";
import {
  recordShopifyWebhookAuthenticationFailure,
  recordShopifyWebhookReceived,
  recordShopifyWebhookRouteFailure,
  recordShopifyWebhookRouteOutcome,
} from "@/services/webhooks/shopify-webhook-observability.server";

const WEBHOOK_ROUTE = "/webhooks/shop/redact";

// @ts-ignore
export const action = async ({ request }) => {
  const startedAt = Date.now();
  recordShopifyWebhookReceived({ request, route: WEBHOOK_ROUTE });

  let authenticated;
  try {
    authenticated = await authenticateShopLifecycleWebhook(
      request,
      "SHOP_REDACT",
    );
  } catch (error) {
    recordShopifyWebhookAuthenticationFailure({
      request,
      route: WEBHOOK_ROUTE,
      error,
      ackMs: Date.now() - startedAt,
    });
    throw error;
  }

  const { shop, topic, eventId } = authenticated;

  try {
    const shopifyShopId = shopifyShopNumber(authenticated.payload?.shop_id);
    if (
      !shopifyShopId ||
      (authenticated.payload?.shop_domain &&
        authenticated.payload.shop_domain !== shop)
    ) {
      throw new Response(null, { status: 400 });
    }
    const outcome = await recordShopRedact(
      shopifyShopId,
      removalWebhook("shop/redact", {
        ...authenticated,
        webhookId:
          authenticated.webhookId ??
          request.headers.get("x-shopify-webhook-id") ??
          undefined,
      }),
    );

    recordShopifyWebhookRouteOutcome({
      request,
      route: WEBHOOK_ROUTE,
      topic: topic ?? "SHOP_REDACT",
      eventId: eventId ?? null,
      shopDomain: shop,
      outcome: `SHOP_REDACT_${outcome.toUpperCase()}`,
      ackMs: Date.now() - startedAt,
    });

    return new Response();
  } catch (error) {
    recordShopifyWebhookRouteFailure({
      request,
      route: WEBHOOK_ROUTE,
      topic: topic ?? "SHOP_REDACT",
      eventId: eventId ?? null,
      shopDomain: shop,
      error,
      ackMs: Date.now() - startedAt,
    });
    throw error;
  }
};
