import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";

const authenticateAdmin = vi.fn();
const resolveShopifyShop = vi.fn();
const readMerchantSupportMessages = vi.fn();
const archiveReadMerchantSystemUpdates = vi.fn();
const composeMerchantMessage = vi.fn();
const markMerchantSupportMessageRead = vi.fn();
const markMerchantSupportMessagesRead = vi.fn();
const findShopSettings = vi.fn();
const getSubscription = vi.fn();
const recordMerchantSupportSendFailure = vi.hoisted(() => vi.fn());
vi.mock(
  "../../app/services/merchant-support/merchant-support-observability.server",
  () => ({
    recordMerchantSupportSendFailure,
    recordMerchantSupportArchiveFailure: vi.fn(),
  }),
);
const merchantSupportRouteSource = await readFile(
  new URL("../../app/routes/app/merchant-support/route.jsx", import.meta.url),
  "utf8",
);

vi.mock("../../app/services/shop/merchant-request-context.server", () => ({
  getMerchantRequestContext: async () => {
    const authentication = await authenticateAdmin();
    const shop = await resolveShopifyShop({
      admin: authentication.admin,
      domain: authentication.session.shop,
    });
    return { shop, authentication, readSubscription: getSubscription };
  },
}));
vi.mock("../../app/shopify.server", () => ({
  authenticate: { admin: authenticateAdmin },
}));
vi.mock("../../app/services/shop/shop.service", () => ({
  shopService: { resolveShopifyShop },
}));
vi.mock("../../app/services/merchant-support/merchant-support.service", () => ({
  archiveReadMerchantSystemUpdates,
  readMerchantSupportMessages,
  composeMerchantMessage,
  markMerchantSupportMessageRead,
  markMerchantSupportMessagesRead,
}));
vi.mock("../../app/db.server", () => ({
  default: { shopSettings: { findUnique: findShopSettings } },
}));
vi.mock("../../app/services/billing/billing.service", () => ({
  billingService: { getSubscription },
}));

const { action, loader, countGraphemes, markUnreadMessages } =
  await import("../../app/routes/app/merchant-support/route");

describe("merchant support resource route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authenticateAdmin.mockResolvedValue({
      admin: { id: "shopify-admin" },
      session: { shop: "merchant.myshopify.com", userId: "user-1" },
    });
    resolveShopifyShop.mockResolvedValue({
      id: "internal-shop-1",
      domain: "merchant.myshopify.com",
    });
    readMerchantSupportMessages.mockResolvedValue({ items: [] });
    composeMerchantMessage.mockResolvedValue({
      messageId: "message-1",
      translationId: null,
    });
    markMerchantSupportMessageRead.mockResolvedValue(true);
    markMerchantSupportMessagesRead.mockResolvedValue({ marked: true });
    findShopSettings.mockResolvedValue({ onboardingCompleted: true });
    getSubscription.mockResolvedValue({ status: "ACTIVE" });
  });

  it("derives the tenant from authenticated Shopify context", async () => {
    await loader({
      request: new Request(
        "https://example.test/app/merchant-support?page=2&shopId=other-shop",
      ),
    });

    expect(resolveShopifyShop).toHaveBeenCalledWith({
      admin: { id: "shopify-admin" },
      domain: "merchant.myshopify.com",
    });
    expect(readMerchantSupportMessages).toHaveBeenCalledWith({
      shopId: "internal-shop-1",
      view: "conversation",
      page: 2,
      pageSize: 25,
    });
  });

  it("loads system updates as their own paginated view", async () => {
    const result = await loader({
      request: new Request(
        "https://example.test/app/merchant-support?view=updates&page=3&pageSize=50",
      ),
    });
    expect(readMerchantSupportMessages).toHaveBeenCalledExactlyOnceWith({
      shopId: "internal-shop-1",
      view: "updates",
      page: 3,
      pageSize: 10,
    });
    expect(await result.json()).toMatchObject({ view: "updates" });
  });

  it("archives read notices for the authenticated shop and returns to the latest updates", async () => {
    archiveReadMerchantSystemUpdates.mockResolvedValue(2);
    const response = await action({
      request: new Request(
        "https://example.test/app/merchant-support?view=updates&page=2&shopId=other",
        {
          method: "POST",
          body: new URLSearchParams({ intent: "archive-read-updates" }),
        },
      ),
    });
    expect(archiveReadMerchantSystemUpdates).toHaveBeenCalledExactlyOnceWith({
      shopId: "internal-shop-1",
    });
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(
      "/app/merchant-support?view=updates",
    );
  });

  it("keeps authenticated pending reinstall support scoped to the internal shop", async () => {
    resolveShopifyShop.mockResolvedValue({
      id: "internal-shop-1",
      status: "UNINSTALLED",
      reinstallPendingAt: new Date("2026-09-14T00:00:00.000Z"),
    });

    await loader({
      request: new Request(
        "https://example.test/app/merchant-support?shopId=other-shop",
      ),
    });

    expect(readMerchantSupportMessages).toHaveBeenCalledWith(
      expect.objectContaining({
        shopId: "internal-shop-1",
      }),
    );
  });

  it("does not accept client-controlled shop or message provenance", async () => {
    const form = new FormData();
    form.set("intent", "compose");
    form.set("body", "Hello support");
    form.set("shopId", "other-shop");
    form.set("kind", "SYSTEM");
    form.set("state", "AVAILABLE");

    await action({
      request: new Request("https://example.test/app/merchant-support", {
        method: "POST",
        body: form,
      }),
    });

    expect(composeMerchantMessage).toHaveBeenCalledWith({
      shopId: "internal-shop-1",
      body: "Hello support",
      shopifyUserId: null,
    });
    expect(composeMerchantMessage.mock.calls[0]?.[0]).not.toHaveProperty(
      "kind",
    );
    expect(composeMerchantMessage.mock.calls[0]?.[0]).not.toHaveProperty(
      "state",
    );
  });

  it("verifies the tenant before marking a message read", async () => {
    const form = new FormData();
    form.set("intent", "read");
    form.set("messageId", "message-1");
    form.set("shopId", "other-shop");

    await action({
      request: new Request("https://example.test/app/merchant-support", {
        method: "POST",
        body: form,
      }),
    });

    expect(markMerchantSupportMessageRead).toHaveBeenCalledWith({
      shopId: "internal-shop-1",
      messageId: "message-1",
    });
  });

  it("counts user-perceived graphemes instead of UTF-16 code units", () => {
    expect(countGraphemes("👩‍💻".repeat(500))).toBe(500);
    expect(countGraphemes("👩‍💻".repeat(501))).toBe(501);
  });

  it("uses Shared grapheme counting and bounded shell revalidation after reads", () => {
    expect(merchantSupportRouteSource).toContain("countUnicodeGraphemes");
    expect(merchantSupportRouteSource).toContain(
      "export const countGraphemes = countUnicodeGraphemes;",
    );
    expect(merchantSupportRouteSource).toContain(
      "if (unreadIds.length === 0) return false;",
    );
    expect(merchantSupportRouteSource).toContain("result?.marked !== true");
    expect(merchantSupportRouteSource).toContain(
      "[unreadMessageKey, revalidate]",
    );
  });

  it("renders billing CTAs from system metadata rather than translated body URLs", () => {
    expect(merchantSupportRouteSource).toContain(
      "getMerchantSystemMessageAction",
    );
    expect(merchantSupportRouteSource).toContain('message.kind === "SYSTEM"');
    expect(merchantSupportRouteSource).not.toContain(
      'message.originalBody.includes("http");',
    );
  });

  it("renders recovery actions only for available SYSTEM notices with the projected target", () => {
    expect(merchantSupportRouteSource).toContain(
      "getRecoverySupportMessageAction",
    );
    expect(merchantSupportRouteSource).toContain(
      'message.kind === "SYSTEM" && message.state === "AVAILABLE"',
    );
    expect(merchantSupportRouteSource).toContain(
      "checkoutRecoveryId: message.checkoutRecoveryId",
    );
    expect(merchantSupportRouteSource).toContain(
      "{i18n.t(systemAction.labelKey)}",
    );
    expect(merchantSupportRouteSource).toContain(
      "<Link to={systemAction.href}>",
    );
  });

  it("does not post or revalidate when there are no unread IDs", async () => {
    const fetchImpl = vi.fn();
    const revalidate = vi.fn();

    await expect(
      markUnreadMessages({ messageIds: [], fetchImpl, revalidate }),
    ).resolves.toBe(false);

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(revalidate).not.toHaveBeenCalled();
  });

  it("posts one bounded set and revalidates exactly once after successful reads", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ marked: true }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ marked: true }), { status: 200 }),
      );
    const revalidate = vi.fn();

    await expect(
      markUnreadMessages({
        messageIds: ["message-1", "message-2"],
        fetchImpl,
        revalidate,
      }),
    ).resolves.toBe(true);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(revalidate).toHaveBeenCalledTimes(1);
  });

  it("does not revalidate for HTTP or semantic read failures", async () => {
    const revalidate = vi.fn();
    const httpFailure = vi
      .fn()
      .mockResolvedValue(new Response("", { status: 500 }));
    const semanticFailure = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ marked: false }), { status: 200 }),
      );

    await expect(
      markUnreadMessages({
        messageIds: ["message-1"],
        fetchImpl: httpFailure,
        revalidate,
      }),
    ).resolves.toBe(false);
    await expect(
      markUnreadMessages({
        messageIds: ["message-1"],
        fetchImpl: semanticFailure,
        revalidate,
      }),
    ).resolves.toBe(false);

    expect(revalidate).not.toHaveBeenCalled();
  });

  it("stops without refresh after a transport failure", async () => {
    const revalidate = vi.fn();
    expect(
      await markUnreadMessages({
        messageIds: ["one", "two"],
        revalidate,
        fetchImpl: vi.fn().mockRejectedValue(new Error("offline")),
      }),
    ).toBe(false);
    expect(revalidate).not.toHaveBeenCalled();
  });
  it.each([
    "duplicate",
    "extra",
    "empty",
    "invalid",
    "too_many",
    "long_id",
    "duplicate_field",
  ])("rejects malformed batch %s", async (kind) => {
    const form = new FormData();
    form.set("intent", "read-batch");
    form.set(
      "messageIds",
      JSON.stringify(
        kind === "duplicate"
          ? ["a", "a"]
          : kind === "empty"
            ? []
            : kind === "too_many"
              ? Array(51).fill("a")
              : kind === "long_id"
                ? ["x".repeat(192)]
                : ["a"],
      ),
    );
    if (kind === "invalid") form.set("messageIds", "{");
    if (kind === "extra") form.set("shopId", "foreign");
    if (kind === "duplicate_field") form.append("intent", "read-batch");
    const response = await action({
      request: new Request("https://example.test/app/merchant-support", {
        method: "POST",
        body: form,
      }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ marked: false });
    expect(markMerchantSupportMessagesRead).not.toHaveBeenCalled();
  });
  it("accepts a valid batch and rejects oversized bodies before parsing", async () => {
    const response = await action({
      request: new Request("https://example.test/app/merchant-support", {
        method: "POST",
        body: new URLSearchParams({
          intent: "read-batch",
          messageIds: JSON.stringify(["one", "two"]),
        }),
      }),
    });
    expect(await response.json()).toEqual({ marked: true });
    expect(markMerchantSupportMessagesRead).toHaveBeenCalledWith({
      shopId: "internal-shop-1",
      messageIds: ["one", "two"],
    });
    const oversized = await action({
      request: new Request("https://example.test/app/merchant-support", {
        method: "POST",
        body: "x".repeat(65_537),
      }),
    });
    expect(oversized.status).toBe(413);
    expect(await oversized.json()).toEqual({
      marked: false,
      errorCode: "SEND_FAILED",
    });
  });
  it("logs unexpected compose failures and returns a stable code without exposing service errors", async () => {
    const failure = new Error("Database failure");
    composeMerchantMessage.mockRejectedValue(failure);
    const form = new FormData();
    form.set("intent", "compose");
    form.set("body", "Please help with this order.");

    const response = await action({
      request: new Request("https://example.test/app/merchant-support", {
        method: "POST",
        body: form,
      }),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ errorCode: "SEND_FAILED" });
    expect(composeMerchantMessage).toHaveBeenCalledWith(
      expect.objectContaining({ body: "Please help with this order." }),
    );
    expect(recordMerchantSupportSendFailure).toHaveBeenCalledWith(
      "internal-shop-1",
      failure,
    );
  });

  it("rejects invalid authored bodies before persistence or error logging", async () => {
    const form = new FormData();
    form.set("intent", "compose");
    form.set("body", "👩‍💻".repeat(501));

    const response = await action({
      request: new Request("https://example.test/app/merchant-support", {
        method: "POST",
        body: form,
      }),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ errorCode: "SEND_FAILED" });
    expect(composeMerchantMessage).not.toHaveBeenCalled();
    expect(recordMerchantSupportSendFailure).not.toHaveBeenCalled();
  });

  it("returns a stable unsupported-action code", async () => {
    const form = new FormData();
    form.set("intent", "unsupported");

    const response = await action({
      request: new Request("https://example.test/app/merchant-support", {
        method: "POST",
        body: form,
      }),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ errorCode: "UNSUPPORTED_ACTION" });
    expect(composeMerchantMessage).not.toHaveBeenCalled();
  });
});
