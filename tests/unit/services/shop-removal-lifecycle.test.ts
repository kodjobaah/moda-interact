import type { Prisma, ShopRemoval } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/db.server", () => ({ default: {} }));

import {
  bindShopRemovalInstallation,
  findInstallableRemoval,
  recordShopRedact,
  recordShopRemovalUninstall,
  removalWebhook,
  shopifyShopNumber,
} from "@/services/shop-removal/lifecycle.server";

const domain = "merchant.myshopify.com";
const shopifyShopId = "500";
const uninstallTime = new Date("2026-12-12T00:00:00Z");
const initial = {
  id: "removal",
  shopifyShopId,
  shopDomain: domain,
  activeShopId: "shop",
  status: "INSTALLED",
  installationGeneration: 1,
  uninstallCount: 0,
  remainingLifetimeCredits: null,
  uninstalledAt: null,
  redactReceivedAt: null,
  removalDueAt: null,
  removalDeadlineAt: null,
} as unknown as ShopRemoval;

function fixture(row: ShopRemoval = initial, removalDelaySeconds = 60) {
  const events = new Map<string, { id: string; occurredAt: Date }>();
  let removal = { ...row };
  const tx = {
    $queryRaw: vi.fn(),
    shopRemoval: {
      findUnique: vi.fn(async () => removal),
      upsert: vi.fn(async () => removal),
      update: vi.fn(async ({ data }) => {
        removal = { ...removal, ...data };
        return removal;
      }),
    },
    shopRemovalEvent: {
      findUnique: vi.fn(
        async ({ where }) =>
          events.get(where.shopRemovalId_deduplicationKey.deduplicationKey) ??
          null,
      ),
      create: vi.fn(async ({ data }) => {
        events.set(data.deduplicationKey, {
          id: data.deduplicationKey,
          occurredAt: data.occurredAt,
        });
      }),
    },
    shopRemovalPolicy: {
      findUniqueOrThrow: vi.fn(async () => ({ removalDelaySeconds })),
    },
    shopEntitlementCounter: {
      findUnique: vi.fn(async () => ({
        grantedQuantity: 2,
        committedQuantity: 2,
      })),
    },
  };
  const client = tx as unknown as Prisma.TransactionClient;
  const redact = (id: string, time: Date) =>
    recordShopRedact(
      shopifyShopId,
      removalWebhook("shop/redact", {
        shop: domain,
        eventId: id,
        triggeredAt: time.toISOString(),
      }),
      {
        $transaction: async (
          callback: (value: Prisma.TransactionClient) => Promise<unknown>,
        ) => callback(client),
      } as unknown as Parameters<typeof recordShopRedact>[2],
    );
  return { tx, client, redact, current: () => removal };
}

describe("Shopify removal lifecycle", () => {
  it("uses Shopify's delivery ID for retries when the event ID is absent", () => {
    expect(
      removalWebhook("shop/redact", { shop: domain, webhookId: "delivery" }),
    ).toMatchObject({
      eventKey: "shop/redact:delivery:delivery",
      occurredAt: null,
    });
    expect(shopifyShopNumber("gid://shopify/Shop/9007199254740993")).toBe(
      "9007199254740993",
    );
    expect(shopifyShopNumber(Number.MAX_SAFE_INTEGER + 1)).toBeNull();
  });

  it.each([0, 60])(
    "accepts an immediate redact and preserves the configured %i-second removal delay",
    async (delay) => {
      const f = fixture(initial, delay);
      const shop = {
        id: "shop",
        domain,
        installedAt: new Date("2026-12-01"),
        uninstalledAt: null,
        reinstallPendingAt: null,
      };
      const event = removalWebhook("app/uninstalled", {
        shop: domain,
        eventId: "uninstall",
        triggeredAt: uninstallTime.toISOString(),
      });
      expect(
        await recordShopRemovalUninstall(f.client, shopifyShopId, shop, event),
      ).toBe("applied");
      expect(
        await recordShopRemovalUninstall(f.client, shopifyShopId, shop, event),
      ).toBe("duplicate");
      expect(f.current()).toMatchObject({
        status: "UNINSTALLED",
        remainingLifetimeCredits: 0,
        removalDueAt: new Date(+uninstallTime + delay * 1_000),
        removalDeadlineAt: new Date("2027-01-11T00:00:00Z"),
      });
      expect(await f.redact("redact", uninstallTime)).toBe("applied");
      expect(await f.redact("redact", uninstallTime)).toBe("duplicate");
      expect(f.current()).toMatchObject({
        status: "PENDING_REMOVAL",
        redactReceivedAt: uninstallTime,
        removalDueAt: new Date(+uninstallTime + delay * 1_000),
      });
      expect(f.tx.shopRemovalEvent.create).toHaveBeenCalledTimes(2);
    },
  );

  it("rejects a redact from before the current uninstall", async () => {
    const f = fixture({
      ...initial,
      status: "UNINSTALLED",
      uninstalledAt: uninstallTime,
      removalDueAt: uninstallTime,
      removalDeadlineAt: new Date("2027-01-11T00:00:00Z"),
    });
    expect(await f.redact("old", new Date(+uninstallTime - 1))).toBe("stale");
    expect(f.tx.shopRemoval.update).not.toHaveBeenCalled();
    expect(f.tx.shopRemovalEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: "REDACT_IGNORED",
        failureCode: "STALE_INSTALLATION",
      }),
    });
  });

  it("records an out-of-order redact without marking an installed shop for removal", async () => {
    const f = fixture();
    expect(await f.redact("early", new Date("2026-12-14T00:00:00Z"))).toBe(
      "needs_reconciliation",
    );
    expect(f.tx.shopRemoval.update).not.toHaveBeenCalled();
    expect(f.tx.shopRemovalEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: "REDACT_IGNORED",
        failureCode: "UNVERIFIED_UNINSTALL",
      }),
    });
  });

  it("cancels the previous generation on reinstall and retains its balance", async () => {
    const row = {
      ...initial,
      status: "PENDING_REMOVAL" as const,
      remainingLifetimeCredits: 0,
      uninstalledAt: uninstallTime,
    };
    const f = fixture(row);
    const identity = { shopifyShopId, shopDomain: domain, shopId: "shop" };
    await bindShopRemovalInstallation(
      f.client,
      identity,
      row,
      new Date("2026-12-15"),
    );
    await bindShopRemovalInstallation(
      f.client,
      identity,
      f.current(),
      new Date("2026-12-15"),
    );
    expect(f.current()).toMatchObject({
      status: "INSTALLED",
      installationGeneration: 2,
      remainingLifetimeCredits: 0,
    });
    expect(
      f.tx.shopRemovalEvent.create.mock.calls.map(([entry]) => entry.data.type),
    ).toEqual(["REINSTALLED", "REMOVAL_CANCELLED"]);
    expect(await f.redact("late", new Date("2026-12-14T00:00:00Z"))).toBe(
      "stale",
    );
    expect(f.current().status).toBe("INSTALLED");
  });

  it("fences activation while cleanup is in progress", async () => {
    const f = fixture({ ...initial, status: "REMOVING" });
    await expect(
      findInstallableRemoval(f.client, shopifyShopId),
    ).rejects.toMatchObject({ status: 503 });
    expect(f.tx.shopRemoval.update).not.toHaveBeenCalled();
  });
});
