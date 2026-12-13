import { authenticateShopLifecycleWebhook } from "@/shopify.server";
import {
  removalWebhook,
  shopifyShopNumber,
} from "@/services/shop-removal/lifecycle.server";
import { shopService } from "@/services/shop/shop.service";
import {
  recordShopifyWebhookAuthenticationFailure,
  recordShopifyWebhookReceived,
  recordShopifyWebhookRouteFailure,
  recordShopifyWebhookRouteOutcome,
} from "@/services/webhooks/shopify-webhook-observability.server";

const WEBHOOK_ROUTE = "/webhooks/app/uninstalled";

// @ts-ignore
export const action = async ({ request }) => {
  const startedAt = Date.now();
  recordShopifyWebhookReceived({ request, route: WEBHOOK_ROUTE });

  let authenticated;
  try {
    authenticated = await authenticateShopLifecycleWebhook(
      request,
      "APP_UNINSTALLED",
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

  const { shop, triggeredAt, topic, eventId } = authenticated;

  try {
    const delivery = removalWebhook("app/uninstalled", {
      ...authenticated,
      triggeredAt,
      webhookId:
        authenticated.webhookId ??
        request.headers.get("x-shopify-webhook-id") ??
        undefined,
    });
    const result = await shopService.markUninstalled(
      shop,
      delivery.occurredAt ?? new Date(),
      {
        ...delivery,
        shopifyShopId:
          shopifyShopNumber(authenticated.payload?.admin_graphql_api_id) ??
          shopifyShopNumber(authenticated.payload?.id),
      },
    );
    const outcome =
      result.kind === "UNINSTALLED"
        ? "PROCESSED_APP_UNINSTALLED"
        : result.kind === "ALREADY_UNINSTALLED"
          ? "DUPLICATE_APP_UNINSTALLED"
          : result.kind === "REMOVAL_EVENT_RECORDED"
            ? `APP_UNINSTALLED_${result.outcome.toUpperCase()}`
            : "APP_UNINSTALLED_SHOP_NOT_FOUND";

    recordShopifyWebhookRouteOutcome({
      request,
      route: WEBHOOK_ROUTE,
      topic: topic ?? "APP_UNINSTALLED",
      eventId: eventId ?? null,
      shopDomain: shop,
      outcome,
      ackMs: Date.now() - startedAt,
    });

    return new Response();
  } catch (error) {
    recordShopifyWebhookRouteFailure({
      request,
      route: WEBHOOK_ROUTE,
      topic: topic ?? "APP_UNINSTALLED",
      eventId: eventId ?? null,
      shopDomain: shop,
      operation: "mark_uninstalled",
      stage: "transaction",
      origin: "database",
      error,
      ackMs: Date.now() - startedAt,
    });
    throw error;
  }
};
