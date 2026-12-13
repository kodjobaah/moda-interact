import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { LoaderFunctionArgs } from "react-router";
import { renderStaticRoute } from "../fixtures/render-static-route";
import { readFileSync } from "node:fs";
import {
  recoveryDetailUrl,
  type DetailData,
} from "../../app/routes/app/recovery-detail/state";
import RecoveryDetail, {
  MessageText,
} from "../../app/routes/app/recovery-detail/RecoveryDetail";
import { RecoveryMessageList } from "../../app/routes/app/recovery-detail/recovery-message-list";
import { InvalidRecoveryDetailQuery } from "../../app/services/recoveries/detail-cursor.server";
import { recoveryMessageDto } from "../../app/services/recoveries/detail-message";
import { createMerchantI18n } from "../../app/utils/merchant-i18n";
const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  shop: vi.fn(),
  subscription: vi.fn(),
  detail: vi.fn(),
  messages: vi.fn(),
  related: vi.fn(),
  delivery: vi.fn(),
  erasurePending: vi.fn().mockResolvedValue(false),
}));
vi.mock("../../app/services/customer-erasure/fence.server", () => ({
  isRecoveryErasurePending: mocks.erasurePending,
}));
vi.mock("../../app/services/shop/merchant-request-context.server", () => ({
  getMerchantRequestContext: async ({ request }: { request: Request }) => {
    const authentication = await mocks.authenticate(request);
    const shop = await mocks.shop({ domain: authentication.session.shop });
    return {
      authentication,
      shop,
      readSubscription: () => mocks.subscription(shop.id),
      readSettings: () => Promise.resolve(null),
    };
  },
  merchantPageContextMiddleware: vi.fn(),
}));

vi.mock("../../app/shopify.server", () => ({
  authenticate: { admin: mocks.authenticate },
}));
vi.mock("../../app/services/shop/shop.service", () => ({
  shopService: { resolveShopifyShop: mocks.shop },
}));
vi.mock("../../app/services/billing/billing.service", () => ({
  billingService: { getSubscription: mocks.subscription },
}));
vi.mock("../../app/services/recoveries/recovery-detail.server", () => ({
  createRecoveryDetailReader: async (identity: unknown) => {
    const detail = await mocks.detail(identity);
    return detail
      ? {
          detail,
          readMessages: (navigation?: { cursor?: string; window?: string }) =>
            mocks.messages(
              navigation
                ? { ...(identity as object), ...navigation }
                : identity,
            ),
          readRelated: (navigation?: { cursor: string }) =>
            mocks.related(
              navigation
                ? { ...(identity as object), ...navigation }
                : identity,
            ),
        }
      : null;
  },
  readRecoveryMessages: mocks.messages,
  readRelatedRecoveries: mocks.related,
}));
vi.mock("../../app/services/recoveries/recovery-delivery.server", () => ({
  readRecoveryDelivery: mocks.delivery,
}));
const { loadRecoveryDetail, loadRecoverySection } =
  await import("../../app/routes/app/recovery-detail/loader.server");
const args = (search = "", recoveryId = "owned-recovery") =>
  ({
    request: new Request(
      `https://app.test/app/recoveries/${recoveryId}?${search}`,
    ),
    params: { recoveryId },
  }) as unknown as LoaderFunctionArgs;
const page = { items: [], previousCursor: null, nextCursor: null };
const detail = {
  id: "owned-recovery",
  customer: {
    firstName: "Ada",
    lastName: "Lovelace",
    email: "ada@example.test",
  },
  status: "COMPLETED",
  value: { amount: "100.25", currency: "GBP", incomplete: false },
  hasConversation: true,
  conversation: null,
  basket: {
    items: [],
    currency: "GBP",
    recoveryTotal: "100.25",
    unavailableReason: "missing",
  },
  milestones: {
    detectedAt: "2026-09-10T23:30:00.000Z",
    messageSentAt: null,
    engagedAt: null,
    completedAt: null,
    expiredAt: null,
  },
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.authenticate.mockResolvedValue({
    admin: {},
    session: { shop: "owned.myshopify.com", locale: "en-GB" },
  });
  mocks.shop.mockResolvedValue({
    id: "owned-shop",
    status: "ACTIVE",
    onboardingCompleted: true,
    defaultTimeZone: "Europe/London",
  });
  mocks.subscription.mockResolvedValue({ status: "ACTIVE" });
  mocks.detail.mockResolvedValue(detail);
  mocks.messages.mockResolvedValue(page);
  mocks.related.mockResolvedValue(page);
  mocks.delivery.mockResolvedValue(null);
});
const loaders = [
  loadRecoveryDetail,
  (a: LoaderFunctionArgs) => loadRecoverySection(a, "messages"),
  (a: LoaderFunctionArgs) => loadRecoverySection(a, "related"),
];
describe.each(loaders)("independent guarded endpoint", (loader) => {
  it.each(["ACTIVE", "NO_CONTRACT", "FROZEN", "BILLING_ATTENTION"])(
    "allows %s using authenticated ownership",
    async (status) => {
      mocks.subscription.mockResolvedValue({ status });
      await loader(
        args(
          "shopId=foreign&conversationId=foreign&customerId=foreign&shop=evil",
        ),
      );
      const called = [
        mocks.detail,
        mocks.messages,
        mocks.related,
        mocks.delivery,
      ].filter((mock) => mock.mock.calls.length);
      for (const mock of called) {
        expect(mock).toHaveBeenCalledWith(
          expect.objectContaining({
            shopId: "owned-shop",
            recoveryId: "owned-recovery",
          }),
        );
        expect(mock.mock.invocationCallOrder[0]).toBeGreaterThan(
          mocks.subscription.mock.invocationCallOrder[0],
        );
        expect(JSON.stringify(mock.mock.calls)).not.toContain("foreign");
      }
    },
  );
  it.each([
    ["SUSPENDED", null, true],
    ["UNINSTALLED", new Date(), true],
    ["UNINSTALLED", null, true],
    ["ACTIVE", null, false],
  ] as const)(
    "denies %s without recovery reads",
    async (status, reinstallPendingAt, onboardingCompleted) => {
      mocks.shop.mockResolvedValue({
        id: "owned-shop",
        status,
        reinstallPendingAt,
        onboardingCompleted,
      });
      await expect(loader(args())).rejects.toBeInstanceOf(Response);
      expect(mocks.detail).not.toHaveBeenCalled();
      expect(mocks.messages).not.toHaveBeenCalled();
      expect(mocks.related).not.toHaveBeenCalled();
      expect(mocks.delivery).not.toHaveBeenCalled();
    },
  );
  it("propagates authentication before business data", async () => {
    const denied = new Response(null, { status: 401 });
    mocks.authenticate.mockRejectedValue(denied);
    await expect(loader(args())).rejects.toBe(denied);
    expect(mocks.shop).not.toHaveBeenCalled();
  });
  it("makes missing and foreign IDs indistinguishable", async () => {
    mocks.detail.mockResolvedValue(null);
    mocks.messages.mockResolvedValue(null);
    mocks.related.mockResolvedValue(null);
    const missing = await loader(args("", "missing")),
      foreign = await loader(args("", "foreign"));
    expect(missing).toEqual(foreign);
    expect(missing.init?.status).toBe(404);
  });
});
it("keeps valid list context, discards arbitrary return URLs and resets forged cursors", async () => {
  const result = await loadRecoveryDetail(
    args(
      "from=2026-09-01&to=2026-09-10&status=ongoing&q=Ada&returnTo=https://evil.test&shopId=foreign&host=YWJj&embedded=1",
    ),
  );
  expect(result.data.filters).toMatchObject({
    from: "2026-09-01",
    to: "2026-09-10",
    q: "Ada",
    status: "ongoing",
  });
  const url = recoveryDetailUrl(
    "other/basket",
    result.data.filters,
    result.data.embed,
  );
  expect(url).toContain("/other%2Fbasket?");
  expect(url).toContain("q=Ada");
  expect(url).not.toMatch(/evil|foreign|returnTo/);
  const reset = await loadRecoveryDetail(args("cursor=forged&q=Ada"));
  expect(reset.data.filters.cursor).toBeNull();
  expect(reset.data.filters.q).toBe("");
});
it("starts the interactive recovery on its latest message window", async () => {
  await loadRecoveryDetail(args());
  expect(mocks.messages).toHaveBeenCalledExactlyOnceWith({
    shopId: "owned-shop",
    recoveryId: "owned-recovery",
    window: "latest",
  });
});

it("renders all recovery pages in one export while preserving the delivery preview", async () => {
  const timestamp = detail.milestones.detectedAt;
  const latest = Array.from({ length: 50 }, (_, index) => ({
    id: `message-${index}`,
    createdAt: timestamp,
    direction: "OUTBOUND",
    sender: "AGENT",
    moderation: null,
    content: {
      type: "TEXT",
      text: `Latest page message ${index}`,
      transcriptionStatus: null,
    },
    delivery: null,
  }));
  const earlier = {
    ...latest[0],
    id: "earlier",
    content: {
      type: "TEXT",
      transcriptionStatus: null,
      text: null,
      parts: [
        {
          ordinal: 0,
          imageUrl: "https://shop-brands.example.test/product.jpg",
          hasImage: true,
          body: "Earlier page delivery caption",
          state: "DELIVERED",
          sentAt: null,
          deliveredAt: timestamp,
          readAt: null,
        },
      ],
    },
  };
  mocks.messages
    .mockResolvedValueOnce({
      ...page,
      items: latest,
      previousCursor: "earlier",
    })
    .mockResolvedValueOnce({
      ...page,
      items: [earlier],
      nextCursor: "ignored",
    });
  mocks.related
    .mockResolvedValueOnce({ ...page, nextCursor: "older-related" })
    .mockResolvedValueOnce(page);
  const result = await loadRecoveryDetail(args("view=pdf&shopId=foreign"));
  expect(mocks.messages).toHaveBeenNthCalledWith(1, {
    shopId: "owned-shop",
    recoveryId: "owned-recovery",
    window: "latest",
  });
  expect(mocks.messages).toHaveBeenLastCalledWith({
    shopId: "owned-shop",
    recoveryId: "owned-recovery",
    cursor: "earlier",
  });
  expect(mocks.related).toHaveBeenLastCalledWith({
    shopId: "owned-shop",
    recoveryId: "owned-recovery",
    cursor: "older-related",
  });
  expect(result.init?.headers).toMatchObject({
    "Cache-Control": "private, no-store",
  });
  expect(result.data.messages.page?.items).toHaveLength(51);
  const html = await renderStaticRoute(
    createElement(RecoveryDetail, { data: result.data, onRefresh: () => {} }),
  );
  expect(html.indexOf("Earlier page delivery caption")).toBeGreaterThan(-1);
  expect(html.indexOf("Earlier page delivery caption")).toBeLessThan(
    html.indexOf("Latest page message 0"),
  );
  expect(html).toContain("Latest page message 49");
  expect(html).toContain("https://shop-brands.example.test/product.jpg");
  expect(html).toContain('loading="eager"');
  expect(html).toContain("Delivered");
  expect(html).toContain("Save as PDF");
  expect(html.indexOf("Checkout basket")).toBeGreaterThan(-1);
  expect(html.indexOf("Checkout basket")).toBeLessThan(
    html.indexOf("Earlier page delivery caption"),
  );
  expect(html).not.toMatch(/Jump to latest|Translate to English|<textarea/);
});

it("blocks exporting when an earlier conversation page is unavailable", async () => {
  mocks.messages
    .mockResolvedValueOnce({ ...page, previousCursor: "earlier" })
    .mockRejectedValueOnce(new Error("Earlier message page unavailable"));
  const result = await loadRecoveryDetail(args("view=pdf"));
  expect(result.init?.status).toBe(503);
  expect(result.data.messages).toEqual({ state: "error", page: null });
  const html = await renderStaticRoute(
    createElement(RecoveryDetail, { data: result.data, onRefresh: () => {} }),
  );
  expect(html).toMatch(/<button[^>]+disabled=""[^>]*>Save as PDF<\/button>/);
});

it("contains section failures and retries with bounded reader input", async () => {
  mocks.messages.mockRejectedValue(new Error("SECRET DATABASE DATA"));
  const result = await loadRecoveryDetail(args());
  expect(result.data.detail).toEqual(detail);
  expect(result.data.messages.state).toBe("error");
  expect(result.data.related.state).toBe("ready");
  expect(JSON.stringify(result)).not.toContain("SECRET");
  mocks.messages.mockRejectedValue(new InvalidRecoveryDetailQuery());
  expect(
    (await loadRecoverySection(args("cursor=bad"), "messages")).init?.status,
  ).toBe(400);
  mocks.messages.mockResolvedValue(page);
  await loadRecoverySection(args("window=latest"), "messages");
  expect(mocks.messages).toHaveBeenLastCalledWith({
    shopId: "owned-shop",
    recoveryId: "owned-recovery",
    window: "latest",
    cursor: undefined,
  });
});
it("does not query transcript, delivery or related for unavailable detail", async () => {
  mocks.detail.mockResolvedValue(null);
  await loadRecoveryDetail(args());
  expect(mocks.messages).not.toHaveBeenCalled();
  expect(mocks.related).not.toHaveBeenCalled();
  expect(mocks.delivery).not.toHaveBeenCalled();
});
it("escapes markup and only links explicit http(s), without credential URLs", () => {
  const html = renderToStaticMarkup(
    createElement(MessageText, {
      text: "<script>alert(1)</script> javascript:alert(1) data:text/html,hi https://example.test/long https://user:secret@example.test",
    }),
  );
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain("<script>");
  expect(html).toContain('href="https://example.test/long"');
  expect(html).toContain('rel="noopener noreferrer"');
  expect(html).not.toContain('href="javascript');
  expect(html).not.toContain('href="https://user:');
});
it("offers translation per customer message in a mixed-language thread", () => {
  const english =
    "What is the main difference between those two? If you found only one, compare it with the item in my basket.";
  const french =
    "Pouvez-vous comparer ces deux articles et me dire lequel est le plus adapté à mon panier ?";
  const short = "OK";
  const items = [english, french, short].map((content, index) =>
    recoveryMessageDto({
      id: `customer-message-${index}`,
      createdAt: new Date(detail.milestones.detectedAt),
      direction: "INBOUND",
      senderType: "CUSTOMER",
      status: null,
      contentType: "TEXT",
      content,
      transcriptionStatus: null,
      sentAt: null,
      deliveredAt: null,
      readAt: null,
    }),
  );
  const merchantLocale = "en-GB";
  const i18n = createMerchantI18n({ locale: merchantLocale });
  const html = renderToStaticMarkup(
    createElement(RecoveryMessageList, {
      items,
      merchantLocale,
      translationAction: "/translate",
      i18n,
      t: i18n.t,
      stamp: (value) => value,
    }),
  );
  const bubbles = html.match(
    /<li class="recovery-detail__bubble[^>]*>.*?<\/li>/gs,
  );
  expect(bubbles).toHaveLength(3);
  expect(bubbles?.[0]).toContain(english);
  expect(bubbles?.[0]).not.toContain("Translate to English");
  expect(bubbles?.[1]).toContain(french);
  expect(bubbles?.[1]).toContain("Translate to English");
  expect(bubbles?.[2]).toContain(short);
  expect(bubbles?.[2]).toContain("Translate to English");
});
it("renders sender, audio, unknown, receipt, RTL and merchant-local date semantics", async () => {
  const result = await loadRecoveryDetail(args());
  const d = result.data as DetailData;
  d.messages.page = {
    ...page,
    items: [
      {
        id: "a",
        createdAt: detail.milestones.detectedAt,
        direction: "INBOUND",
        sender: "CUSTOMER",
        moderation: null,
        content: {
          type: "TEXT",
          text: "مرحبا <img src=x>",
          transcriptionStatus: null,
        },
        delivery: null,
      },
      {
        id: "b",
        createdAt: detail.milestones.detectedAt,
        direction: "OUTBOUND",
        sender: "AUTOMATION",
        moderation: null,
        content: { type: "AUDIO", text: null, transcriptionStatus: "REJECTED" },
        delivery: {
          status: "READ",
          sentAt: detail.milestones.detectedAt,
          deliveredAt: null,
          readAt: null,
        },
      },
      {
        id: "c",
        createdAt: detail.milestones.detectedAt,
        direction: null,
        sender: null,
        moderation: null,
        content: { type: "UNSUPPORTED", text: null, transcriptionStatus: null },
        delivery: null,
      },
    ],
  };
  const html = await renderStaticRoute(
    createElement(RecoveryDetail, { data: d, onRefresh: () => {} }),
  );
  expect(html).toContain("Automated message");
  expect(html).toContain("Transcription rejected");
  expect(html).toContain("Unknown sender");
  expect(html).toContain("Unsupported message");
  expect(html).toContain('dir="auto"');
  expect(html).toContain("11 Sept 2026");
  expect(html).not.toContain("<img");
  expect(html).not.toMatch(/<audio|<textarea|providerMediaId/);
});
it("registers sibling detail and independently guarded resources without inheriting list loader", () => {
  const source = readFileSync("app/routes.ts", "utf8");
  expect(source).toContain('route("recoveries/:recoveryId",');
  expect(source).toMatch(/route\(\s*"app\/recoveries\/:recoveryId\/messages",/);
  expect(source).toMatch(
    /route\(\s*"app\/recoveries\/:recoveryId\/translation",/,
  );
  const detailSource = readFileSync(
    "app/routes/app/recovery-detail/loader.server.ts",
    "utf8",
  );
  expect(detailSource).not.toContain("readRecoveryPage");
});

it("loads delivery only for the authenticated recovery and isolates delivery read failures", async () => {
  mocks.delivery.mockRejectedValue(new Error("PRIVATE PROVIDER DATA"));
  const result = await loadRecoveryDetail(args("shopId=foreign"));
  expect(mocks.delivery).toHaveBeenCalledWith({
    shopId: "owned-shop",
    recoveryId: "owned-recovery",
  });
  expect(result.data.state).toBe("ready");
  expect(result.data.delivery).toEqual({ state: "error", page: null });
  expect(result.data.messages.state).toBe("ready");
  expect(result.data.related.state).toBe("ready");
  expect(JSON.stringify(result)).not.toContain("PRIVATE PROVIDER DATA");
});

it("returns the successful scoped delivery projection as an independent section", async () => {
  const missing = {
    state: "MISSING",
    currentSequence: null,
    history: [],
    retryStatus: "NONE",
    recordedNotBeforeAt: null,
    additionalAttemptsRecorded: 0,
    additionalAttemptsRemaining: null,
  };
  const delivery = {
    schemaVersion: 1,
    recoveryId: detail.id,
    initial: missing,
    followUp: missing,
  };
  mocks.delivery.mockResolvedValue(delivery);
  const result = await loadRecoveryDetail(args());
  expect(result.data.delivery).toEqual({ state: "ready", page: delivery });
  expect(result.data.detail).toEqual(detail);
});
