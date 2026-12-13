import { beforeEach, describe, expect, it, vi } from "vitest";
import { RouterContextProvider } from "react-router";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  shop: vi.fn(),
  list: vi.fn(),
  request: vi.fn(),
  update: vi.fn(),
  customer: vi.fn(),
  consent: vi.fn(),
  recovery: vi.fn(),
  conversation: vi.fn(),
  erasure: vi.fn(),
}));

vi.mock("@/shopify.server", () => ({ authenticatePrivacyOwner: mocks.auth }));
vi.mock("@/db.server", () => {
  const tx = {
    $queryRawUnsafe: vi.fn().mockResolvedValue([]),
    shop: {
      findFirst: async () => ({ shopifyShopId: "gid://shopify/Shop/101" }),
    },
    customerErasure: { findFirst: mocks.erasure },
    shopifyCustomerDataRequest: {
      findMany: mocks.list,
      findUnique: mocks.request,
      updateMany: mocks.update,
    },
    customer: { findMany: mocks.customer },
    whatsAppConsentEvidence: { findMany: mocks.consent },
    checkoutRecovery: { findMany: mocks.recovery },
    conversation: { findMany: mocks.conversation },
  };
  return {
    default: {
      ...tx,
      shop: { findFirst: mocks.shop },
      $transaction: (callback: (client: typeof tx) => unknown) => callback(tx),
    },
  };
});

import { action, loader } from "@/routes/app/privacy/requests";

function requestArgs(intent?: string, bearer = true, requestId = "123") {
  return {
    request: new Request("https://moda.example/app/privacy/requests", {
      headers: bearer ? { Authorization: "Bearer fixture" } : {},
      ...(intent && {
        method: "POST",
        body: new URLSearchParams({
          intent,
          requestId,
          shopId: "other-shop",
        }),
      }),
    }),
    url: new URL("https://moda.example/app/privacy/requests"),
    pattern: "/app/privacy/requests",
    params: {},
    context: new RouterContextProvider(),
  };
}

describe("Shopify privacy downloads", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({
      domain: "owner.myshopify.com",
      userId: "77",
    });
    mocks.shop.mockResolvedValue({ id: "owner-shop" });
    mocks.list.mockResolvedValue([]);
    mocks.request.mockResolvedValue({
      shopId: "owner-shop",
      requestId: "123",
      shopifyCustomerId: "456",
      customerEmail: null,
      fulfilledAt: null,
      orderIds: [],
    });
    mocks.update.mockResolvedValue({ count: 1 });
    mocks.erasure.mockResolvedValue(null);
    for (const mock of [
      mocks.customer,
      mocks.consent,
      mocks.recovery,
      mocks.conversation,
    ]) {
      mock.mockResolvedValue([]);
    }
  });

  it("requires Shopify authentication for both the list and the download", async () => {
    await expect(loader(requestArgs(undefined, false))).rejects.toMatchObject({
      status: 401,
    });
    mocks.auth.mockResolvedValue(null);
    await expect(action(requestArgs("download"))).rejects.toMatchObject({
      status: 403,
    });
    expect(mocks.shop).not.toHaveBeenCalled();
  });

  it("lists only pending request metadata for the signed-in store", async () => {
    const response = await loader(requestArgs());
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { shopId: "owner-shop", fulfilledAt: null },
        select: { requestId: true, receivedAt: true },
      }),
    );
    expect(await response.json()).toEqual({ requests: [] });
  });

  it("rejects a missing or completed request using the authenticated store", async () => {
    mocks.request
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ fulfilledAt: new Date() });
    for (let attempt = 0; attempt < 2; attempt++)
      expect((await action(requestArgs("download"))).status).toBe(404);
    expect(mocks.request).toHaveBeenCalledWith({
      where: { shopId_requestId: { shopId: "owner-shop", requestId: "123" } },
    });
    expect(mocks.customer).not.toHaveBeenCalled();
  });

  it("keeps lookup details for retry until the owner confirms receipt", async () => {
    const response = await action(requestArgs("download"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toContain(
      "moda-customer-data-123.json",
    );
    expect(response.headers.get("X-Moda-Customer-Match")).toBe("none");
    expect(await response.json()).toMatchObject({
      requestId: "123",
      requestedCustomer: { shopifyCustomerId: "456", email: null },
      matchStatus: "no_match",
      customers: [],
    });
    expect(mocks.update).toHaveBeenLastCalledWith({
      where: { shopId: "owner-shop", requestId: "123", fulfilledAt: null },
      data: { exportedAt: expect.any(Date) },
    });
    expect((await action(requestArgs("confirm"))).status).toBe(204);
    expect(mocks.update).toHaveBeenLastCalledWith({
      where: {
        shopId: "owner-shop",
        requestId: "123",
        fulfilledAt: null,
        exportedAt: { not: null },
      },
      data: {
        fulfilledAt: expect.any(Date),
        downloadedByShopifyUserId: "77",
        shopifyCustomerId: null,
        customerEmail: null,
        orderIds: [],
      },
    });
  });

  it("downloads and confirms a request keyed by Shopify's webhook event", async () => {
    const requestId = "event-4d2083ad-1501-40d3-8913-b96697fcad84";
    mocks.request.mockResolvedValue({
      shopId: "owner-shop",
      requestId,
      shopifyCustomerId: "456",
      customerEmail: null,
      fulfilledAt: null,
      orderIds: [],
    });
    const response = await action(requestArgs("download", true, requestId));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ requestId });
    expect((await action(requestArgs("confirm", true, requestId))).status).toBe(
      204,
    );
  });

  it("identifies an email-only request when no records match", async () => {
    mocks.request.mockResolvedValue({
      shopId: "owner-shop",
      requestId: "123",
      shopifyCustomerId: null,
      customerEmail: "fixture@example.com",
      fulfilledAt: null,
      orderIds: [],
    });
    const response = await action(requestArgs("download"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      requestedCustomer: {
        shopifyCustomerId: null,
        email: "fixture@example.com",
      },
      matchStatus: "no_match",
      customers: [],
    });
  });

  it("leaves an ambiguous request pending for review", async () => {
    mocks.request.mockResolvedValue({
      shopId: "owner-shop",
      customerEmail: "fixture@example.com",
    });
    mocks.customer.mockResolvedValue([{ id: "one" }, { id: "two" }]);
    expect((await action(requestArgs("download"))).status).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
