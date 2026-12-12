import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildShopifyDataExport } from "../../../app/services/privacy/shopify-data-export.mjs";
import { parseShopifyDataRequest } from "../../../app/services/privacy/shopify-data-request.mjs";

const state = vi.hoisted(() => ({
  authenticate: vi.fn(),
  findShop: vi.fn(),
  upsert: vi.fn(),
  log: vi.fn(),
  payloadLog: vi.fn(),
}));

vi.mock("../../../app/shopify.server", () => ({
  authenticate: { webhook: state.authenticate },
}));
vi.mock("../../../app/db.server", () => ({
  default: {
    shop: { findFirst: state.findShop },
    shopifyCustomerDataRequest: { upsert: state.upsert },
  },
}));
vi.mock(
  "../../../app/services/webhooks/shopify-webhook-observability.server",
  () => ({
    recordShopifyCustomerDataRequestPayload: state.payloadLog,
    recordShopifyWebhookReceived: state.log,
    recordShopifyWebhookRouteOutcome: state.log,
    recordShopifyWebhookRouteFailure: state.log,
    recordShopifyWebhookAuthenticationFailure: state.log,
  }),
);

const { action } =
  await import("../../../app/routes/webhooks/customers/data-request/route.jsx");
const shop = "owner.myshopify.com";
const payload = {
  shop_domain: shop,
  customer: { id: 12, email: "person@example.com", phone: "5551234567" },
  data_request: { id: "123456789012345678" },
  orders_requested: [12345, "12345"],
};
const send = (body = JSON.stringify(payload)) =>
  action({
    request: new Request(
      "https://app.example/webhooks/customers/data_request",
      { method: "POST", body },
    ),
  });

beforeEach(() => {
  vi.resetAllMocks();
  state.authenticate.mockResolvedValue({
    shop,
    payload,
    eventId: "delivery-event",
  });
  state.findShop.mockResolvedValue({ id: "tenant-a" });
});

describe("Shopify customer data request intake", () => {
  it("acknowledges only after storing one request ID per shop with no raw payload in the outcome log", async () => {
    const response = await send();
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
    const write = {
      where: {
        shopId_requestId: {
          shopId: "tenant-a",
          requestId: "123456789012345678",
        },
      },
      create: {
        shopId: "tenant-a",
        requestId: "123456789012345678",
        shopifyCustomerId: "12",
        customerEmail: null,
        orderIds: ["12345"],
      },
      update: {},
      select: { requestId: true },
    };
    expect(state.upsert).toHaveBeenCalledWith(write);
    await send();
    expect(state.upsert).toHaveBeenNthCalledWith(2, write);
    expect(JSON.stringify(state.log.mock.calls)).not.toContain(
      "person@example.com",
    );
  });

  it("stores a data request for a Shopify customer with no orders", async () => {
    state.authenticate.mockResolvedValue({
      shop,
      payload: { ...payload, orders_requested: [] },
    });
    expect(
      (await send(JSON.stringify({ ...payload, orders_requested: [] }))).status,
    ).toBe(200);
    expect(state.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          shopifyCustomerId: "12",
          orderIds: [],
        }),
      }),
    );
  });

  it("stores a Shopify payload without data_request and deduplicates by event ID", async () => {
    const body = JSON.stringify({
      shop_domain: shop,
      customer: {
        id: 31561965142073,
        admin_graphql_api_id: "gid://shopify/Customer/31561965142073",
        email: "customer@example.com",
        phone: "+16135550100",
      },
      orders_requested: null,
    });
    const eventId = "4d2083ad-1501-40d3-8913-b96697fcad84";
    for (const webhookId of [
      "ddbbfd1e-e3a6-4af2-8e87-83b1f0fdc02c",
      "9f848030-12c3-4102-8a50-ef5d548fb843",
    ]) {
      state.authenticate.mockResolvedValue({ shop, eventId, webhookId });
      expect((await send(body)).status).toBe(200);
    }
    const requestId = `event-${eventId}`;
    expect(state.upsert).toHaveBeenCalledTimes(2);
    for (const [write] of state.upsert.mock.calls) {
      expect(write).toMatchObject({
        where: { shopId_requestId: { shopId: "tenant-a", requestId } },
        create: {
          requestId,
          shopifyCustomerId: "31561965142073",
          orderIds: [],
        },
        update: {},
      });
    }
  });

  it("accepts an email-only request and rejects an unsafe numeric ID", () => {
    expect(
      parseShopifyDataRequest({
        ...payload,
        customer: { email: " Person@Example.com " },
      }),
    ).toMatchObject({
      data: { shopifyCustomerId: null, customerEmail: "person@example.com" },
    });
    expect(
      parseShopifyDataRequest({
        ...payload,
        customer: { id: 2 ** 53, email: "person@example.com" },
      }),
    ).toEqual({ reasonCode: "INVALID_CUSTOMER_ID" });
  });

  it("rejects a body for a different shop before any database lookup", async () => {
    state.authenticate.mockResolvedValue({
      shop,
      payload: { ...payload, shop_domain: "other.myshopify.com" },
    });
    expect(
      (
        await send(
          JSON.stringify({ ...payload, shop_domain: "other.myshopify.com" }),
        )
      ).status,
    ).toBe(400);
    expect(state.findShop).not.toHaveBeenCalled();
    expect(state.log).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "REJECTED_INVALID_CUSTOMERS_DATA_REQUEST",
        statusCode: 400,
        reasonCode: "SHOP_DOMAIN_MISMATCH",
      }),
    );
  });

  it("persists the exact digits in signed JSON even when the SDK rounds numeric IDs", async () => {
    const body =
      '{"shop_domain":"owner.myshopify.com","data_request":{"id":9223372036854775807},' +
      '"customer":{"id":9007199254740993,"email":"person123456789012345678@example.com"},' +
      '"orders_requested":[9007199254740997,"9007199254740997"]}';
    state.authenticate.mockResolvedValue({ shop, payload: JSON.parse(body) });
    expect((await send(body)).status).toBe(200);
    expect(state.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          shopId_requestId: {
            shopId: "tenant-a",
            requestId: "9223372036854775807",
          },
        },
        create: expect.objectContaining({
          shopifyCustomerId: "9007199254740993",
          orderIds: ["9007199254740997"],
        }),
      }),
    );
  });

  it("logs the signed raw body separately from the rejection outcome", async () => {
    const body = JSON.stringify({
      ...payload,
      data_request: { id: "malformed-value" },
    });
    expect((await send(body)).status).toBe(400);
    expect(state.payloadLog).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        shopDomain: shop,
        eventId: "delivery-event",
        rawBody: body,
      }),
    );
    expect(state.log).toHaveBeenCalledWith(
      expect.objectContaining({
        reasonCode: "INVALID_REQUEST_ID",
        statusCode: 400,
      }),
    );
    expect(JSON.stringify(state.log.mock.calls)).not.toContain(
      "malformed-value",
    );
    expect(state.upsert).not.toHaveBeenCalled();
  });

  it("preserves Shopify authentication failures", async () => {
    const unauthorized = new Response(null, { status: 401 });
    state.authenticate.mockRejectedValueOnce(unauthorized);
    await expect(send()).rejects.toBe(unauthorized);
    expect(state.upsert).not.toHaveBeenCalled();
    expect(state.payloadLog).not.toHaveBeenCalled();
  });

  it("lets Shopify retry after a failed durable write", async () => {
    state.upsert.mockRejectedValueOnce(new Error("store unavailable"));
    await expect(send()).rejects.toThrow("store unavailable");
  });
});

describe("Shopify customer export", () => {
  const request = {
    requestId: "123",
    shopId: "tenant-a",
    shopifyCustomerId: "12",
    customerEmail: null,
    orderIds: ["42"],
  };

  const database = () => ({
    customer: {
      findMany: vi
        .fn()
        .mockResolvedValueOnce([{ id: "customer-a" }])
        .mockResolvedValueOnce([]),
    },
    whatsAppConsentEvidence: { findMany: vi.fn().mockResolvedValue([]) },
    checkoutRecovery: { findMany: vi.fn().mockResolvedValue([]) },
    conversation: { findMany: vi.fn().mockResolvedValue([]) },
  });

  it("scopes the subject, consent, recovery and conversations to the originating shop", async () => {
    const db = database();
    const ids = { in: ["customer-a"] };
    const scoped = { shopId: "tenant-a", customerId: ids };
    const data = await buildShopifyDataExport(
      db as unknown as Parameters<typeof buildShopifyDataExport>[0],
      request,
    );
    expect(db.customer.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: {
          shopId: "tenant-a",
          shopifyCustomerId: { in: ["12", "gid://shopify/Customer/12"] },
        },
      }),
    );
    expect(db.whatsAppConsentEvidence.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: scoped }),
    );
    expect(db.checkoutRecovery.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: scoped }),
    );
    expect(db.conversation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { ...scoped, checkoutRecoveryId: null },
            {
              checkoutRecovery: scoped,
              OR: [{ shopId: "tenant-a" }, { shopId: null }],
            },
          ],
        },
      }),
    );
    expect(data.requestedOrderIds).toEqual(["42"]);
  });

  it("stops an ambiguous email-only export before reading any subject data", async () => {
    const db = database();
    db.customer.findMany
      .mockReset()
      .mockResolvedValue([{ id: "a" }, { id: "b" }]);
    await expect(
      buildShopifyDataExport(
        db as unknown as Parameters<typeof buildShopifyDataExport>[0],
        {
          ...request,
          shopifyCustomerId: null,
          customerEmail: "person@example.com",
        },
      ),
    ).rejects.toThrow("Email matches multiple customers");
    expect(db.checkoutRecovery.findMany).not.toHaveBeenCalled();
  });
});
