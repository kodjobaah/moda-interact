import { describe, expect, it, vi } from "vitest";
import {
  BillingPeriodStatus,
  BillingPlanKind,
  ShopPlatform,
  SubscriptionProjectionStatus,
} from "@prisma/client";

import { SubscriptionSyncService } from "../../../../app/services/billing/subscription-sync.service";
import { ShopifyBillingProviderError } from "../../../../app/services/billing/providers/shopify-billing-diagnostics.server";

async function captureSharedErrorRecords(
  run: () => Promise<unknown>,
  options: { throwFromSink?: boolean } = {},
) {
  const records: Array<Record<string, unknown>> = [];
  const sink = vi.spyOn(console, "error").mockImplementation((line) => {
    if (options.throwFromSink) throw new Error("test Shared sink failure");
    if (typeof line !== "string") return;
    try {
      records.push(JSON.parse(line) as Record<string, unknown>);
    } catch {
      return;
    }
  });
  try {
    await run();
  } finally {
    sink.mockRestore();
  }
  return records;
}

const periodStart = new Date("2026-09-01T00:00:00.000Z");
const periodEnd = new Date("2026-10-01T00:00:00.000Z");

function activeProviderSubscription(overrides: Record<string, unknown> = {}) {
  return {
    provider: "SHOPIFY",
    planHandle: "growth",
    billingPeriod: "EVERY_30_DAYS",
    currentFlatRatePlan: {
      handle: "growth",
      description: null,
      price: { amount: "10", currency: "USD" },
    },
    pendingFlatRatePlan: null,
    usageItems: [],
    usageEventHandles: [],
    pendingPlanHandle: null,
    pendingEffectiveAt: null,
    status: "ACTIVE",
    currentPeriodStart: periodStart,
    currentPeriodEnd: periodEnd,
    trialEndsAt: null,
    cancelAtPeriodEnd: false,
    providerSubscriptionId: "provider-1",
    providerUsageSnapshot: [],
    ...overrides,
  };
}

type SyncServiceOptions = {
  providerSubscription?: Record<string, unknown> | null;
  currentSubscription?: Record<string, unknown> | null;
  resolution?: {
    kind: string;
    plan?: Record<string, unknown>;
    materialized?: boolean;
  };
  topUpConfiguration?: { enabled: boolean; creditsPerPack: number | null };
};

function createSyncService({
  providerSubscription = null,
  currentSubscription = null,
  resolution = { kind: "UNKNOWN_CATALOGUE_PLAN" },
  topUpConfiguration = { enabled: false, creditsPerPack: null },
}: SyncServiceOptions = {}) {
  let transactionCommitted = false;
  const transaction = {
    $queryRawUnsafe: vi.fn().mockResolvedValue([]),
    $queryRaw: vi.fn().mockResolvedValue([]),
    merchantPricingPlan: { findUnique: vi.fn().mockResolvedValue(null) },
    subscription: {
      findUnique: vi.fn().mockResolvedValue(currentSubscription),
      upsert: vi.fn(
        async ({
          update,
          create,
        }: {
          update: Record<string, unknown>;
          create: Record<string, unknown>;
        }) => ({
          id: "subscription-1",
          ...(currentSubscription ? update : create),
        }),
      ),
    },
    billingPlan: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
    billingPeriod: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: "period-1" }),
      update: vi.fn().mockResolvedValue({ id: "period-1" }),
      upsert: vi.fn().mockResolvedValue({ id: "period-1" }),
    },
    billingPeriodEntitlementCounter: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
    },
  };
  const database = {
    shop: {
      findUnique: vi.fn().mockResolvedValue({
        id: "shop-1",
        platform: ShopPlatform.SHOPIFY,
        shopifyShopId: "gid://shopify/Shop/1",
      }),
    },
    $transaction: vi.fn(
      async (callback: (tx: typeof transaction) => Promise<unknown>) => {
        const result = await callback(transaction);
        transactionCommitted = true;
        return result;
      },
    ),
  };
  const provider = {
    getActiveSubscription: vi.fn().mockResolvedValue(providerSubscription),
  };
  const planResolutionService = {
    resolveOrMaterializeBillingPlan: vi.fn().mockResolvedValue(resolution),
    readRecoveryCreditTopUpConfiguration: vi
      .fn()
      .mockResolvedValue(topUpConfiguration),
  };
  const subscriptionActivationService = {
    finalizeInitialPaidActivation: vi.fn().mockResolvedValue({
      id: "subscription-1",
      status: SubscriptionProjectionStatus.ACTIVE,
    }),
  };
  const subscriptionEndedNotificationService = {
    notifySubscriptionEnded: vi.fn().mockImplementation(async () => {
      expect(transactionCommitted).toBe(true);
    }),
  };
  const billingOperationService = {
    reconcileActiveSubscription: vi.fn().mockResolvedValue(undefined),
    reconcileNoActiveSubscription: vi.fn().mockResolvedValue(undefined),
  };

  return {
    service: new SubscriptionSyncService(
      provider as never,
      database as never,
      planResolutionService as never,
      subscriptionActivationService as never,
      subscriptionEndedNotificationService as never,
      billingOperationService as never,
    ),
    transaction,
    database,
    provider,
    planResolutionService,
    subscriptionActivationService,
    subscriptionEndedNotificationService,
    billingOperationService,
    hasCommitted: () => transactionCommitted,
  };
}

describe("SubscriptionSyncService", () => {
  it("does not start a projection transaction when provider success evidence is malformed", async () => {
    const harness = createSyncService({
      currentSubscription: {
        id: "subscription-1",
        status: SubscriptionProjectionStatus.ACTIVE,
        planId: "paid-plan",
        observedShopifyPlanHandle: "growth",
        providerSubscriptionId: "provider-1",
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        trialEndsAt: null,
        unmappedShopifyUsageEventHandles: ["previously-observed-meter"],
      },
    });
    const malformed = new ShopifyBillingProviderError({
      operation: "get_active_subscription",
      failureKind: "MALFORMED_RESPONSE",
      origin: "provider_response",
      message: "Partner response missing data.activeSubscription",
    });
    harness.provider.getActiveSubscription.mockRejectedValue(malformed);

    await expect(harness.service.syncSubscription("shop-1")).rejects.toBe(
      malformed,
    );

    expect(harness.database.$transaction).not.toHaveBeenCalled();
    expect(harness.transaction.subscription.upsert).not.toHaveBeenCalled();
    expect(harness.transaction.subscription.findUnique).not.toHaveBeenCalled();
  });

  it("emits the local SYNC_ERROR reason and identities without fabricating provider evidence", async () => {
    const harness = createSyncService({
      providerSubscription: activeProviderSubscription({
        usageEventHandles: [],
      }),
      resolution: { kind: "INVALID_CATALOGUE_PLAN" },
    });
    const records = await captureSharedErrorRecords(async () => {
      await harness.service.syncSubscription("shop-1");
    });
    const record = records.find(
      (item) => item.event === "billing.subscription_sync.projection_failed",
    );
    const data = record?.data as Record<string, unknown>;

    expect(data).toMatchObject({
      operation: "project_verified_subscription",
      stage: "local_plan_configuration",
      origin: "internal",
      reasonCode: "INVALID_MERCHANT_PRICING_PLAN",
      shopId: "shop-1",
      identities: { providerPlanHandle: "growth" },
    });
    expect(data).not.toHaveProperty("error");
    expect(data).not.toHaveProperty("providerError");
    expect(data).not.toHaveProperty("providerErrors");

    const isolatedRecords = await captureSharedErrorRecords(
      async () => {
        await expect(
          harness.service.syncSubscription("shop-1"),
        ).resolves.toMatchObject({
          status: SubscriptionProjectionStatus.SYNC_ERROR,
        });
      },
      { throwFromSink: true },
    );
    expect(isolatedRecords).toHaveLength(0);
  });

  it("emits original period persistence failure and leaves projection uncommitted", async () => {
    const cause = new Error("database driver marker");
    const databaseError = Object.assign(
      new Error("period write marker", { cause }),
      { code: "P2034" },
    );
    const plan = {
      id: "plan-1",
      name: "Growth",
      kind: BillingPlanKind.FREE,
      active: true,
      shopifyPlanHandle: "growth",
      includedRecoveryConversationAllowance: null,
    };
    const harness = createSyncService({
      providerSubscription: activeProviderSubscription(),
      resolution: { kind: "READY", plan, materialized: false },
    });
    harness.transaction.billingPeriod.create.mockRejectedValue(databaseError);

    const records = await captureSharedErrorRecords(async () => {
      await expect(harness.service.syncSubscription("shop-1")).rejects.toBe(
        databaseError,
      );
    });
    const record = records.find(
      (item) => item.event === "billing.subscription_sync.failed",
    );
    const data = record?.data as Record<string, unknown>;

    expect(data).toMatchObject({
      operation: "sync_subscription",
      stage: "provider_or_projection",
      origin: "database",
      shopId: "shop-1",
      databaseCode: "P2034",
      error: { name: "Error", message: "period write marker" },
      causeChain: [{ name: "Error", message: "database driver marker" }],
    });
    expect(harness.hasCommitted()).toBe(false);
    expect(harness.transaction.subscription.upsert).not.toHaveBeenCalled();
    const isolatedRecords = await captureSharedErrorRecords(
      async () => {
        await expect(harness.service.syncSubscription("shop-1")).rejects.toBe(
          databaseError,
        );
      },
      { throwFromSink: true },
    );
    expect(isolatedRecords).toHaveLength(0);
    expect(harness.hasCommitted()).toBe(false);
  });

  it("rejects a Woo-owned Shop before Shopify provider access", async () => {
    const harness = createSyncService();
    harness.database.shop.findUnique.mockResolvedValueOnce({
      id: "shop-1",
      platform: ShopPlatform.WOOCOMMERCE,
      shopifyShopId: null,
    });

    await expect(harness.service.syncSubscription("shop-1")).rejects.toThrow(
      "not a Shopify shop",
    );
    expect(harness.provider.getActiveSubscription).not.toHaveBeenCalled();
    expect(harness.database.$transaction).not.toHaveBeenCalled();
  });

  it("rejects a stale no-contract token without writing", async () => {
    const currentSubscription = {
      id: "subscription-current",
      status: SubscriptionProjectionStatus.NO_CONTRACT,
      planId: null,
      observedShopifyPlanHandle: null,
      pendingPlanId: "pending-plan",
      pendingShopifyPlanHandle: "starter",
      pendingEffectiveAt: periodStart,
      nextReconcileAt: periodStart,
    };
    const {
      service,
      transaction,
      provider,
      subscriptionEndedNotificationService,
    } = createSyncService({
      currentSubscription,
    });

    const result = await service.syncSubscription("shop-1", {
      subscriptionId: "stale-subscription",
      pendingPlanId: "pending-plan",
      pendingShopifyPlanHandle: "starter",
      pendingEffectiveAt: periodStart,
      nextReconcileAt: periodStart,
    });

    expect(result).toBeNull();
    expect(provider.getActiveSubscription).toHaveBeenCalledTimes(1);
    expect(transaction.subscription.upsert).not.toHaveBeenCalled();
    expect(
      subscriptionEndedNotificationService.notifySubscriptionEnded,
    ).not.toHaveBeenCalled();
  });

  it("commits no-contract projection before notifying an ended subscription", async () => {
    const {
      service,
      transaction,
      subscriptionEndedNotificationService,
      billingOperationService,
    } = createSyncService({
      currentSubscription: {
        id: "subscription-1",
        status: SubscriptionProjectionStatus.ACTIVE,
        observedShopifyPlanHandle: "growth",
        providerSubscriptionId: "provider-1",
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        trialEndsAt: null,
        pendingShopifyPlanHandle: null,
        pendingPlanId: null,
        pendingEffectiveAt: null,
        nextReconcileAt: null,
        planId: "plan-1",
      },
    });

    await service.syncSubscription("shop-1");

    expect(transaction.subscription.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          status: SubscriptionProjectionStatus.NO_CONTRACT,
          planId: null,
          cancelAtPeriodEnd: false,
          providerSubscriptionId: null,
          unmappedShopifyUsageEventHandles: [],
        }),
      }),
    );
    expect(
      subscriptionEndedNotificationService.notifySubscriptionEnded,
    ).toHaveBeenCalledWith(
      "shop-1",
      expect.objectContaining({ lifecycleIdentity: "provider:provider-1" }),
    );
    expect(
      billingOperationService.reconcileNoActiveSubscription,
    ).toHaveBeenCalledWith(transaction, { shopId: "shop-1" });
  });

  it("uses raw BillingPeriod upsert for an unmapped provider plan", async () => {
    const { service, transaction, billingOperationService } = createSyncService(
      {
        providerSubscription: activeProviderSubscription(),
      },
    );

    await service.syncSubscription("shop-1");

    expect(transaction.billingPeriod.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { status: BillingPeriodStatus.OPEN },
        create: expect.objectContaining({
          planId: null,
          shopifyPlanHandleSnapshot: "growth",
        }),
      }),
    );
    expect(transaction.billingPeriod.create).not.toHaveBeenCalled();
    expect(transaction.subscription.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          status: SubscriptionProjectionStatus.UNMAPPED,
          lastSyncErrorCode: null,
          lastSyncErrorAt: null,
          unmappedShopifyUsageEventHandles: [],
        }),
      }),
    );
    expect(
      billingOperationService.reconcileActiveSubscription,
    ).not.toHaveBeenCalled();
  });

  it("uses mapped projection helper path for a valid operational plan", async () => {
    const plan = {
      id: "plan-1",
      name: "Growth",
      kind: BillingPlanKind.FREE,
      active: true,
      shopifyPlanHandle: "growth",
      includedRecoveryConversationAllowance: null,
    };
    const { service, transaction, billingOperationService } = createSyncService(
      {
        providerSubscription: activeProviderSubscription(),
        resolution: { kind: "READY", plan, materialized: false },
      },
    );

    await service.syncSubscription("shop-1");

    expect(transaction.billingPeriod.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          planId: "plan-1",
          shopifyPlanHandleSnapshot: "growth",
        }),
      }),
    );
    expect(transaction.billingPeriod.upsert).not.toHaveBeenCalled();
    expect(
      billingOperationService.reconcileActiveSubscription,
    ).toHaveBeenCalledWith(transaction, {
      shopId: "shop-1",
      providerPlanHandle: "growth",
      providerReference: "provider-1",
      cancelAtEndOfCycle: false,
    });
  });

  it("suppresses ordinary period projection while preserving initial Paid intent", async () => {
    const plan = {
      id: "paid-plan",
      name: "Growth Paid",
      kind: BillingPlanKind.PAID_METERED,
      active: true,
      shopifyPlanHandle: "growth",
      shopifyUsageEventHandle: "usage-meter",
      includedRecoveryConversationAllowance: 20,
    };
    const pendingEffectiveAt = new Date("2026-09-15T00:00:00.000Z");
    const nextReconcileAt = new Date("2026-09-15T00:05:00.000Z");
    const { service, transaction } = createSyncService({
      providerSubscription: activeProviderSubscription({
        usageEventHandles: ["usage-meter"],
      }),
      currentSubscription: {
        id: "subscription-1",
        status: SubscriptionProjectionStatus.NO_CONTRACT,
        planId: null,
        observedShopifyPlanHandle: null,
        pendingShopifyPlanHandle: "starter",
        pendingPlanId: "pending-plan",
        pendingEffectiveAt,
        nextReconcileAt,
      },
      resolution: { kind: "READY", plan, materialized: false },
    });

    await service.syncSubscription("shop-1");

    expect(transaction.billingPeriod.findUnique).not.toHaveBeenCalled();
    expect(transaction.billingPeriod.upsert).not.toHaveBeenCalled();
    expect(transaction.subscription.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          pendingShopifyPlanHandle: "starter",
          pendingPlanId: "pending-plan",
          pendingEffectiveAt,
          nextReconcileAt,
        }),
      }),
    );
  });

  it("passes the active transaction to initial Paid finalisation without nesting", async () => {
    const paidToken = {
      subscriptionId: "subscription-1",
      pendingPlanId: "paid-plan",
      pendingShopifyPlanHandle: "growth",
      pendingEffectiveAt: periodStart,
      nextReconcileAt: periodStart,
      planKind: BillingPlanKind.PAID_METERED,
    };
    const {
      service,
      transaction,
      database,
      subscriptionActivationService,
      billingOperationService,
    } = createSyncService({
      providerSubscription: activeProviderSubscription(),
      currentSubscription: {
        id: "subscription-1",
        status: SubscriptionProjectionStatus.NO_CONTRACT,
        planId: null,
        observedShopifyPlanHandle: null,
        pendingShopifyPlanHandle: paidToken.pendingShopifyPlanHandle,
        pendingPlanId: paidToken.pendingPlanId,
        pendingEffectiveAt: paidToken.pendingEffectiveAt,
        nextReconcileAt: paidToken.nextReconcileAt,
      },
      resolution: {
        kind: "READY",
        plan: { id: "paid-plan", kind: BillingPlanKind.PAID_METERED },
        materialized: false,
      },
    });

    await service.syncSubscription("shop-1", paidToken);

    expect(database.$transaction).toHaveBeenCalledTimes(1);
    expect(transaction.$queryRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining("shopify-shop-removal:"),
      "1",
    );
    expect(
      transaction.$queryRawUnsafe.mock.invocationCallOrder[0],
    ).toBeLessThan(transaction.$queryRaw.mock.invocationCallOrder[0]!);
    expect(
      subscriptionActivationService.finalizeInitialPaidActivation,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        transaction,
        expected: paidToken,
        lockedShopifyShopId: "1",
        existingSubscription: expect.objectContaining({ id: "subscription-1" }),
      }),
    );
    expect(transaction.subscription.upsert).not.toHaveBeenCalled();
    expect(
      billingOperationService.reconcileActiveSubscription,
    ).toHaveBeenCalledWith(transaction, {
      shopId: "shop-1",
      providerPlanHandle: "growth",
      providerReference: "provider-1",
      cancelAtEndOfCycle: false,
    });
  });
  it.each(["ACTIVE", "TRIALING"])(
    "projects %s despite missing catalogue events and repairs on next sync",
    async (status) => {
      const plan = {
        id: "plan-1",
        name: "Starter",
        kind: BillingPlanKind.FREE,
        active: true,
        shopifyPlanHandle: "growth",
      };
      const harness = createSyncService({
        providerSubscription: activeProviderSubscription({
          status,
          usageEventHandles: ["gold", "bronze", "silver", "gold"],
        }),
        currentSubscription: {
          id: "subscription-1",
          status: SubscriptionProjectionStatus.ACTIVE,
          planId: "plan-1",
        },
        resolution: { kind: "READY", plan, materialized: false },
      });
      harness.transaction.merchantPricingPlan.findUnique.mockResolvedValue({
        usageEvents: [
          { eventHandle: "bronze" },
          { eventHandle: "silver" },
          { eventHandle: "catalogue-only" },
        ],
      });
      const first = await harness.service.syncSubscription("shop-1");
      expect(first).toMatchObject({
        status,
        lastSyncErrorCode: null,
        unmappedShopifyUsageEventHandles: ["gold"],
      });
      expect(harness.transaction.subscription.upsert).toHaveBeenLastCalledWith(
        expect.objectContaining({
          update: expect.objectContaining({
            unmappedShopifyUsageEventHandles: ["gold"],
            lastSyncErrorAt: null,
          }),
          create: expect.objectContaining({
            unmappedShopifyUsageEventHandles: ["gold"],
          }),
        }),
      );
      harness.transaction.merchantPricingPlan.findUnique.mockResolvedValue({
        usageEvents: [
          { eventHandle: "bronze" },
          { eventHandle: "silver" },
          { eventHandle: "gold" },
        ],
      });
      const repaired = await harness.service.syncSubscription("shop-1");
      expect(repaired).toMatchObject({
        status,
        unmappedShopifyUsageEventHandles: [],
      });
      expect(
        harness.billingOperationService.reconcileActiveSubscription,
      ).toHaveBeenCalledTimes(2);
    },
  );

  it("preserves an operational subscription when its catalogue plan is missing", async () => {
    const plan = {
      id: "plan-1",
      name: "Starter",
      kind: BillingPlanKind.FREE,
      active: true,
      shopifyPlanHandle: "growth",
    };
    const harness = createSyncService({
      providerSubscription: activeProviderSubscription({
        usageEventHandles: ["gold", "bronze"],
      }),
      resolution: { kind: "READY", plan, materialized: false },
    });
    await expect(
      harness.service.syncSubscription("shop-1"),
    ).resolves.toMatchObject({
      status: SubscriptionProjectionStatus.ACTIVE,
      unmappedShopifyUsageEventHandles: ["bronze", "gold"],
      lastSyncErrorCode: null,
    });
  });

  it("keeps an unknown plan UNMAPPED without sync errors while recording returned event handles", async () => {
    const harness = createSyncService({
      providerSubscription: activeProviderSubscription({
        planHandle: "unknown",
        usageEventHandles: ["bronze"],
      }),
    });
    await expect(
      harness.service.syncSubscription("shop-1"),
    ).resolves.toMatchObject({
      status: SubscriptionProjectionStatus.UNMAPPED,
      observedShopifyPlanHandle: "unknown",
      lastSyncErrorCode: null,
      lastSyncErrorAt: null,
      unmappedShopifyUsageEventHandles: ["bronze"],
    });
  });

  it("does not commit when the catalogue lookup fails, preserving original Prisma errors", async () => {
    const failure = Object.assign(new Error("database unavailable"), {
      code: "P2028",
    });
    const harness = createSyncService({
      providerSubscription: activeProviderSubscription({
        usageEventHandles: ["gold"],
      }),
    });
    harness.transaction.merchantPricingPlan.findUnique.mockRejectedValue(
      failure,
    );
    await expect(harness.service.syncSubscription("shop-1")).rejects.toBe(
      failure,
    );
    expect(harness.transaction.subscription.upsert).not.toHaveBeenCalled();
    expect(harness.hasCommitted()).toBe(false);
  });
});
