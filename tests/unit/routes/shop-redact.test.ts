import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateWebhook: vi.fn(),
  recordRedact: vi.fn(),
}));
vi.mock("@/shopify.server", () => ({
  authenticateShopLifecycleWebhook: mocks.authenticateWebhook,
}));
vi.mock("@/db.server", () => ({ default: {} }));
vi.mock("@/services/shop-removal/lifecycle.server", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  recordShopRedact: mocks.recordRedact,
}));

import { action } from "@/routes/webhooks/shop/redact/route";

const request = () =>
  new Request("https://moda.example/webhooks/shop/redact", { method: "POST" });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authenticateWebhook.mockResolvedValue({
    shop: "merchant.myshopify.com",
    payload: { shop_id: 500, shop_domain: "merchant.myshopify.com" },
    eventId: "shop-redact-event",
    triggeredAt: "2026-12-14T00:00:00Z",
  });
});

it("does not persist an unauthenticated erasure", async () => {
  const denied = new Response(null, { status: 401 });
  mocks.authenticateWebhook.mockRejectedValue(denied);
  await expect(action({ request: request() })).rejects.toBe(denied);
  expect(mocks.recordRedact).not.toHaveBeenCalled();
});

it("acknowledges only after durable lifecycle handling", async () => {
  mocks.recordRedact.mockResolvedValue("applied");
  expect((await action({ request: request() })).status).toBe(200);
  expect(mocks.recordRedact).toHaveBeenCalledWith("500", {
    domain: "merchant.myshopify.com",
    eventId: "shop-redact-event",
    eventKey: "shop/redact:event:shop-redact-event",
    occurredAt: new Date("2026-12-14T00:00:00Z"),
  });
  const error = new Error("database write failed");
  mocks.recordRedact.mockRejectedValue(error);
  await expect(action({ request: request() })).rejects.toBe(error);
});
