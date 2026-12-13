import { afterEach, describe, expect, it, vi } from "vitest";

const {
  recordShopifyLifecycleFailure,
  recordShopifyWebhookAuthenticationFailure,
  recordShopifyWebhookRouteFailure,
} =
  await import("../../../app/services/webhooks/shopify-webhook-observability.server");

afterEach(() => vi.restoreAllMocks());

function emittedRecord(spy: { mock: { calls: unknown[][] } }) {
  const line = spy.mock.calls
    .map((call) => call[0])
    .find(
      (value: unknown) =>
        typeof value === "string" && value.includes('"shopify.'),
    );
  if (typeof line !== "string")
    throw new Error("Shared logger did not emit a JSON record");
  return JSON.parse(line);
}

describe("Shopify lifecycle Shared diagnostics", () => {
  it("emits safe SDK exception wording and cause without untrusted request headers", () => {
    const output = vi.spyOn(console, "warn").mockImplementation(() => {});
    const request = new Request(
      "https://example.test/webhooks/app/uninstalled",
      {
        method: "POST",
        headers: {
          authorization: "Bearer HEADER_TOKEN_SENTINEL",
          "x-shopify-hmac-sha256": "HMAC_SENTINEL",
        },
      },
    );
    const failure = new Error("sdk auth exception marker", {
      cause: new Error("sdk transport cause"),
    });

    recordShopifyWebhookAuthenticationFailure({
      request,
      route: "/webhooks/app/uninstalled",
      error: failure,
      ackMs: 4,
    });

    const record = emittedRecord(output);
    expect(record.event).toBe("shopify.webhook.authentication_failed");
    expect(record.data).toMatchObject({
      classification: "sdk_exception",
      origin: "sdk_exception",
      statusCode: null,
      error: { message: "sdk auth exception marker" },
      causeChain: [{ message: "sdk transport cause" }],
    });
    const serialized = JSON.stringify(record);
    expect(serialized).not.toContain("HEADER_TOKEN_SENTINEL");
    expect(serialized).not.toContain("HMAC_SENTINEL");
  });

  it.each([
    [401, "WEBHOOK_HMAC_INVALID", "Shopify webhook HMAC validation failed."],
    [
      400,
      "WEBHOOK_REQUEST_INVALID",
      "Shopify webhook request validation failed.",
    ],
    [
      405,
      "WEBHOOK_METHOD_NOT_ALLOWED",
      "Shopify webhooks require a POST request.",
    ],
    [
      503,
      "WEBHOOK_AUTHENTICATION_DENIED",
      "Shopify webhook authentication returned HTTP 503.",
    ],
  ])(
    "describes a Shopify %i Response without exposing response or request data",
    (status, reasonCode, message) => {
      const output = vi.spyOn(console, "warn").mockImplementation(() => {});
      const request = new Request(
        "https://example.test/webhooks/customers/redact",
        {
          method: "POST",
          headers: { "x-shopify-hmac-sha256": "HMAC_SENTINEL" },
          body: "REQUEST_BODY_SENTINEL",
        },
      );
      const denial = new Response("RESPONSE_BODY_SENTINEL", {
        status,
        statusText: "RESPONSE_STATUS_SENTINEL",
        headers: { "x-test": "RESPONSE_HEADER_SENTINEL" },
      });

      recordShopifyWebhookAuthenticationFailure({
        request,
        route: "/webhooks/customers/redact",
        error: denial,
        ackMs: 3,
      });

      const record = emittedRecord(output);
      expect(record.event).toBe("shopify.webhook.authentication_failed");
      expect(record.data).toMatchObject({
        classification: "sdk_denial",
        origin: "sdk_response",
        statusCode: status,
        errorType: "Response",
        reasonCode,
        error: { name: "Response", message },
      });
      const serialized = JSON.stringify(record);
      expect(serialized).not.toContain("SENTINEL");
      expect(serialized).not.toContain("[object Response]");
      expect(request.bodyUsed).toBe(false);
      expect(denial.bodyUsed).toBe(false);
    },
  );

  it("emits safe original wording, database code and bounded causes without secret or PII sentinels", () => {
    const output = vi.spyOn(console, "error").mockImplementation(() => {});
    const originalCause = Object.assign(
      new Error(
        "upstream failed for https://db-user:db-password@db.example.test/app?access_token=URL_TOKEN_SENTINEL",
      ),
      { code: "P2002" },
    );
    const failure = new Error(
      "discount publication failed for EMAIL_SENTINEL@example.test +447700900123 Bearer ACCESS_SENTINEL",
      { cause: originalCause },
    );

    recordShopifyWebhookRouteFailure({
      request: new Request("https://example.test/webhooks/app/uninstalled", {
        method: "POST",
      }),
      route: "/webhooks/app/uninstalled",
      topic: "APP_UNINSTALLED",
      shopDomain: "merchant.myshopify.com",
      operation: "mark_uninstalled",
      stage: "transaction",
      origin: "database",
      error: failure,
      ackMs: 8,
    });

    const record = emittedRecord(output);
    const serialized = JSON.stringify(record);
    expect(record.event).toBe("shopify.webhook.failed");
    expect(record.data).toMatchObject({
      operation: "mark_uninstalled",
      stage: "transaction",
      origin: "database",
      databaseCode: "P2002",
      error: {
        message: expect.stringContaining("discount publication failed"),
      },
      causeChain: [{ message: expect.stringContaining("upstream failed") }],
      redactionApplied: true,
    });
    for (const sentinel of [
      "EMAIL_SENTINEL",
      "447700900123",
      "ACCESS_SENTINEL",
      "URL_TOKEN_SENTINEL",
      "db-password",
    ])
      expect(serialized).not.toContain(sentinel);
    expect(serialized).toContain("discount publication failed");
    expect(serialized).toContain("upstream failed");
  });

  it("isolates a throwing Shared logger sink from lifecycle business behavior", () => {
    vi.spyOn(console, "error").mockImplementation(() => {
      throw new Error("sink failure");
    });
    expect(() =>
      recordShopifyLifecycleFailure({
        operation: "subscription_activated_discount_sync",
        stage: "publish",
        origin: "best_effort",
        error: new Error("queue unavailable"),
      }),
    ).not.toThrow();
  });

  it("emits non-database source codes separately from database codes", () => {
    const output = vi.spyOn(console, "error").mockImplementation(() => {});
    const queueFailure = Object.assign(new Error("queue connection refused"), {
      code: "ECONNREFUSED",
    });

    recordShopifyLifecycleFailure({
      operation: "subscription_activated_discount_sync",
      stage: "publish",
      origin: "best_effort",
      error: queueFailure,
    });

    const record = emittedRecord(output);
    expect(record.event).toBe("shopify.lifecycle.failed");
    expect(record.data).toMatchObject({
      operation: "subscription_activated_discount_sync",
      stage: "publish",
      origin: "best_effort",
      sourceCode: "ECONNREFUSED",
      error: { message: "queue connection refused" },
    });
    expect(record.data).not.toHaveProperty("databaseCode");
  });
});
