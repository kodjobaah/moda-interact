import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { intakeShopifyCustomerErasure } from "../../app/services/customer-erasure/intake.server";

const receivedAt = new Date("2026-12-13T03:00:01.000Z");
const request = {
  shop: "demo.myshopify.com", eventId: "event-a", webhookId: "delivery-a",
  triggeredAt: "2026-12-13T03:00:00.000Z", receivedAt,
};
const payload = '{"shop_id":100,"shop_domain":"demo.myshopify.com","customer":{"id":9007199254740993}}';
const customer = { id: "customer-a", shopifyCustomerId: "9007199254740993", createdAt: new Date("2026-12-01T00:00:00Z") };

function fixture() {
  const tx = {
    shop: {
      findFirst: vi.fn().mockResolvedValue({ id: "shop-a", shopifyShopId: "gid://shopify/Shop/100" }),
      findUnique: vi.fn().mockResolvedValue({ domain: request.shop, shopifyShopId: "gid://shopify/Shop/100" }),
    },
    customer: { findMany: vi.fn().mockResolvedValue([customer]) },
    shopifyCustomerDataRequest: { findMany: vi.fn().mockResolvedValue([]) },
    customerErasure: {
      findFirst: vi.fn().mockResolvedValue(null),
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: "task-a" }),
    },
    $queryRawUnsafe: vi.fn().mockResolvedValue([]),
  };
  return { tx, db: { $transaction: (run: (tx: unknown) => unknown) => run(tx) } as Pick<PrismaClient, "$transaction"> };
}

describe("signed Shopify customer erasure intake", () => {
  it("uses the lossless customer ID and commits an active fence under ordered locks", async () => {
    const { tx, db } = fixture();
    await expect(intakeShopifyCustomerErasure(db, payload, request)).resolves.toEqual({
      shopId: "shop-a", outcome: "CUSTOMER_ERASURE_ACCEPTED",
    });
    expect(tx.$queryRawUnsafe.mock.calls.map(([, id]) => id)).toEqual(["100", "shop-a"]);
    expect(tx.customerErasure.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      status: "PENDING", eventId: "event-a", receivedAt,
      deadlineAt: new Date("2027-01-12T03:00:01.000Z"),
      selectors: expect.objectContaining({ platformCustomerId: "9007199254740993", resolvedCustomerId: "customer-a" }),
    }) });
  });

  it("keeps the first receipt on a retry and never extends its deadline", async () => {
    const { tx, db } = fixture();
    tx.customerErasure.findUnique.mockResolvedValue({ id: "existing" });
    const result = await intakeShopifyCustomerErasure(db, payload, { ...request, eventId: null });
    expect(result.outcome).toBe("CUSTOMER_ERASURE_DUPLICATE");
    expect(tx.customerErasure.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { shopId_source_eventId: { shopId: "shop-a", source: "SHOPIFY", eventId: "delivery-a" } },
    }));
    expect(tx.customerErasure.create).not.toHaveBeenCalled();
  });

  it("stages ambiguity and mismatched shop metadata for operator review without a broad fence", async () => {
    const { tx, db } = fixture();
    tx.customer.findMany.mockResolvedValue([customer, { ...customer, id: "customer-b" }]);
    expect((await intakeShopifyCustomerErasure(db, payload, request)).outcome).toBe("CUSTOMER_ERASURE_NEEDS_REVIEW");
    expect(tx.customerErasure.create).toHaveBeenLastCalledWith({ data: expect.objectContaining({
      status: "NEEDS_REVIEW", selectors: expect.objectContaining({ resolvedCustomerId: null }),
    }) });
    expect((await intakeShopifyCustomerErasure(db, payload.replace("100", "200"), request)).outcome)
      .toBe("CUSTOMER_ERASURE_NEEDS_REVIEW");
    expect(tx.customerErasure.create).toHaveBeenLastCalledWith({ data: expect.objectContaining({
      selectors: { resolvedCustomerId: null },
    }) });
  });

  it("leaves a new customer generation untouched when the original request arrives late", async () => {
    const { tx, db } = fixture();
    tx.customer.findMany.mockResolvedValue([{ ...customer, createdAt: receivedAt }]);
    expect((await intakeShopifyCustomerErasure(db, payload, request)).outcome).toBe("CUSTOMER_ERASURE_STALE");
    expect(tx.customerErasure.create).not.toHaveBeenCalled();
  });

  it("does not acknowledge a failed durable write as accepted", async () => {
    const { tx, db } = fixture();
    tx.customerErasure.create.mockRejectedValue(new Error("write failed"));
    await expect(intakeShopifyCustomerErasure(db, payload, request)).rejects.toThrow("write failed");
  });
});
