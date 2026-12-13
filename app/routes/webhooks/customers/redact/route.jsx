import { authenticate } from "@/shopify.server";
import db from "@/db.server";
import { intakeShopifyCustomerErasure } from "@/services/customer-erasure/intake.server";
import {
  recordShopifyWebhookAuthenticationFailure,
  recordShopifyWebhookReceived,
  recordShopifyWebhookRouteFailure,
  recordShopifyWebhookRouteOutcome,
} from "@/services/webhooks/shopify-webhook-observability.server";

const WEBHOOK_ROUTE = "/webhooks/customers/redact";

/** @param {import("react-router").ActionFunctionArgs} args */
export const action = async ({ request }) => {
  const startedAt = Date.now();
  recordShopifyWebhookReceived({ request, route: WEBHOOK_ROUTE });
  const body = request.clone();
  let authenticated;
  try {
    authenticated = await authenticate.webhook(request);
  } catch (error) {
    void body.body?.cancel().catch(() => undefined);
    recordShopifyWebhookAuthenticationFailure({
      request, route: WEBHOOK_ROUTE, error, ackMs: Date.now() - startedAt,
    });
    throw error;
  }

  const { shop, topic, eventId, webhookId, triggeredAt } = authenticated;
  const telemetry = { request, route: WEBHOOK_ROUTE, topic: topic ?? "CUSTOMERS_REDACT",
    eventId: eventId ?? null, shopDomain: shop };
  try {
    const result = await intakeShopifyCustomerErasure(db, await body.text(), {
      shop, eventId, webhookId, triggeredAt, receivedAt: new Date(startedAt),
    });
    recordShopifyWebhookRouteOutcome({
      ...telemetry, ...result, ackMs: Date.now() - startedAt,
    });
    return new Response(null, { status: 200 });
  } catch {
    // Prisma and parser exceptions may embed raw input. Keep the details out of logs.
    recordShopifyWebhookRouteFailure({
      ...telemetry, error: new Error("CUSTOMER_ERASURE_INTAKE_FAILED"),
      ackMs: Date.now() - startedAt,
    });
    return new Response(null, { status: 503 });
  }
};
