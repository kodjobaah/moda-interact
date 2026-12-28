import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateAdmin: vi.fn(),
  redirect: vi.fn((location: string) => ({ location })),
  resolveShop: vi.fn(),
  getMerchantRequestContext: vi.fn(),
  getFence: vi.fn(),
  getState: vi.fn(),
  recordReturn: vi.fn(),
  recordFailure: vi.fn(),
  prepareFreeActivation: vi.fn(),
  preparePaidActivation: vi.fn(),
  syncSubscription: vi.fn(),
  getSubscriptionProjection: vi.fn(),
  completeFreeActivation: vi.fn(),
  scheduleInitialFreeReconciliationIfCurrent: vi.fn(),
  enqueueReconcile: vi.fn(),
  enqueueDiscountSync: vi.fn(),
  updateOnboarding: vi.fn(),
  updateShopOnboarding: vi.fn(),
  transaction: vi.fn(),
  activateInitialCategory: vi.fn(),
  provisionTemplates: vi.fn(),
}));

vi.mock("../../../app/shopify.server", () => ({
  authenticate: { admin: mocks.authenticateAdmin },
}));
vi.mock(
  "../../../app/services/recoveries/onboarding-template-assignments.server",
  () => ({
    ensureOnboardingRecoveryTemplatesBestEffort: mocks.provisionTemplates,
  }),
);
vi.mock("../../../app/services/billing/billing.service", () => ({
  billingService: {
    getHostedPlanVerificationFence: mocks.getFence,
    getMerchantShopifySubscriptionState: mocks.getState,
    recordHostedPlanChangeReturn: mocks.recordReturn,
    recordHostedPlanVerificationFailure: mocks.recordFailure,
    prepareFreeActivation: mocks.prepareFreeActivation,
    preparePaidActivation: mocks.preparePaidActivation,
    syncSubscription: mocks.syncSubscription,
    getSubscriptionProjection: mocks.getSubscriptionProjection,
    completeFreeActivation: mocks.completeFreeActivation,
    scheduleInitialFreeReconciliationIfCurrent:
      mocks.scheduleInitialFreeReconciliationIfCurrent,
  },
  INITIAL_BILLING_RETRY_DELAY_MS: 60_000,
}));
vi.mock("../../../app/services/billing/billing-reconciliation.service", () => ({
  enqueueBillingSubscriptionReconcileBestEffort: mocks.enqueueReconcile,
}));
vi.mock(
  "../../../app/services/discounts/shopify-discount-lifecycle.service",
  () => ({
    enqueueSubscriptionActivatedDiscountSyncBestEffort:
      mocks.enqueueDiscountSync,
  }),
);
vi.mock(
  "../../../app/services/store-profile/store-category-activation.server",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../../../app/services/store-profile/store-category-activation.server")
    >()),
    activatePendingStoreCategoryBestEffort: mocks.activateInitialCategory,
  }),
);
vi.mock("../../../app/services/shop/shop.service", () => ({
  shopService: { resolveShopifyShop: mocks.resolveShop },
}));
vi.mock("../../../app/services/shop/merchant-request-context.server", () => ({
  getMerchantRequestContext: mocks.getMerchantRequestContext,
}));
vi.mock("../../../app/db.server", () => ({
  default: { $transaction: mocks.transaction },
}));

import { loader } from "../../../app/routes/app/billing/callback/route";
import { ShopifyBillingProviderError } from "../../../app/services/billing/providers/shopify-billing-diagnostics.server";
import { ShopifyPaidBillingQuoteUnavailableError } from "../../../app/services/billing/shopify-billing-operation.service";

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

const shop = { id: "shop-1", status: "ACTIVE" };
const freePlan = { id: "free-1", kind: "FREE", shopifyPlanHandle: "free" };
const paidPlan = {
  id: "paid-1",
  kind: "PAID_METERED",
  shopifyPlanHandle: "growth",
};
const initialToken = Object.freeze({
  subscriptionId: "subscription-1",
  pendingPlanId: "free-1",
  pendingShopifyPlanHandle: "free",
  pendingEffectiveAt: new Date("2026-09-12T00:00:00.000Z"),
  nextReconcileAt: new Date("2026-09-12T00:00:00.000Z"),
});
const verificationFence = Object.freeze({
  id: "subscription-1",
  updatedAt: new Date("2026-08-30T00:00:00.000Z"),
  status: "ACTIVE",
  observedShopifyPlanHandle: "free",
  planId: "free-1",
  billingPeriodId: "period-1",
  currentPeriodStart: null,
  currentPeriodEnd: null,
  trialEndsAt: null,
  cancelAtPeriodEnd: false,
  pendingShopifyPlanHandle: null,
  pendingPlanId: null,
  pendingEffectiveAt: null,
  nextReconcileAt: null,
  lastSyncedAt: null,
  lastSyncErrorCode: null,
  lastSyncErrorAt: null,
});

function subscription(overrides: Record<string, unknown> = {}) {
  return {
    id: "subscription-1",
    status: "ACTIVE",
    observedShopifyPlanHandle: "free",
    planId: "free-1",
    plan: freePlan,
    pendingShopifyPlanHandle: null,
    pendingPlanId: null,
    pendingEffectiveAt: null,
    nextReconcileAt: null,
    ...overrides,
  };
}

function request(planHandle?: string) {
  const suffix = planHandle === undefined ? "" : `?plan_handle=${planHandle}`;
  return new Request(`https://app.test/app/billing/callback${suffix}`);
}

async function runLoader(planHandle?: string) {
  return loader({ request: request(planHandle) } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authenticateAdmin.mockResolvedValue({
    admin: {},
    redirect: mocks.redirect,
    session: { shop: "example.myshopify.com" },
  });
  mocks.resolveShop.mockResolvedValue(shop);
  mocks.getMerchantRequestContext.mockResolvedValue({
    shop,
    authentication: { redirect: mocks.redirect },
  });
  mocks.transaction.mockImplementation(async (callback) =>
    callback({
      shop: { updateMany: mocks.updateShopOnboarding },
      shopSettings: { updateMany: mocks.updateOnboarding },
    }),
  );
  mocks.updateOnboarding.mockResolvedValue({ count: 1 });
  mocks.updateShopOnboarding.mockResolvedValue({ count: 1 });
  mocks.getFence.mockResolvedValue(verificationFence);
  mocks.getState.mockResolvedValue({
    status: "ACTIVE_SUBSCRIPTION",
    subscription: {
      planHandle: "growth",
      price: { amount: "75.00", currency: "GBP" },
      billingPeriod: "EVERY_30_DAYS",
      currentPeriodStart: "2026-09-01T00:00:00.000Z",
      currentPeriodEnd: "2026-10-01T00:00:00.000Z",
      trialEndsAt: null,
      cancelAtEndOfCycle: false,
      pendingUpdate: {
        planHandle: "free",
        price: { amount: "0.00", currency: "GBP" },
        effectiveAt: "2026-10-01T00:00:00.000Z",
      },
      usageItems: [],
    },
    modaMapping: { id: "growth-id", name: "Growth", kind: "PAID_METERED" },
    mappingStatus: "MAPPED",
    pendingModaMapping: { id: "free-id", name: "Free", kind: "FREE" },
  });
  mocks.prepareFreeActivation.mockResolvedValue({
    plan: freePlan,
    mode: "INITIAL",
    token: initialToken,
  });
  mocks.preparePaidActivation.mockResolvedValue(null);
  mocks.syncSubscription.mockResolvedValue(subscription());
  mocks.getSubscriptionProjection.mockResolvedValue(subscription());
  mocks.completeFreeActivation.mockResolvedValue({
    subscriptionId: "subscription-1",
    nextReconcileAt: null,
  });
  mocks.scheduleInitialFreeReconciliationIfCurrent.mockResolvedValue({
    subscriptionId: "subscription-1",
    nextReconcileAt: new Date("2026-09-12T00:01:00.000Z"),
  });
  mocks.recordReturn.mockResolvedValue({
    result: "pending",
    subscriptionId: "subscription-1",
    nextReconcileAt: new Date("2026-10-01T00:00:00.000Z"),
  });
  mocks.recordFailure.mockResolvedValue({
    subscriptionId: "subscription-1",
    nextReconcileAt: new Date("2026-09-12T00:01:00.000Z"),
  });
  mocks.enqueueDiscountSync.mockResolvedValue(undefined);
});

describe("billing callback activation", () => {
  it("completes onboarding only after current Free verification", async () => {
    await runLoader("free");

    expect(mocks.updateShopOnboarding).toHaveBeenCalledWith({
      where: { id: "shop-1" },
      data: { onboardingCompleted: true },
    });
    expect(mocks.updateOnboarding).toHaveBeenCalledWith({
      where: { shopId: "shop-1" },
      data: { onboardingCompleted: true },
    });
    expect(mocks.transaction).toHaveBeenCalledOnce();
    expect(mocks.updateShopOnboarding.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.prepareFreeActivation.mock.invocationCallOrder[0],
    );
    expect(mocks.prepareFreeActivation).toHaveBeenCalledWith("shop-1", "free");
    expect(mocks.syncSubscription).toHaveBeenCalledWith("shop-1", initialToken);
    expect(mocks.completeFreeActivation).toHaveBeenCalledWith("shop-1", "free");
    expect(mocks.activateInitialCategory).toHaveBeenCalledWith({
      shopId: "shop-1",
      stage: "after_subscription_commit",
    });
    expect(mocks.completeFreeActivation.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.activateInitialCategory.mock.invocationCallOrder[0]!,
    );
    expect(
      mocks.scheduleInitialFreeReconciliationIfCurrent,
    ).not.toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith("/app");
    expect(mocks.enqueueDiscountSync).toHaveBeenCalledWith("shop-1");
  });

  it("preserves the prior Free projection when replay verification is malformed", async () => {
    mocks.syncSubscription.mockRejectedValue(
      new ShopifyBillingProviderError({
        operation: "get_active_subscription",
        failureKind: "MALFORMED_RESPONSE",
        origin: "provider_response",
        message: "Partner response missing data.activeSubscription",
      }),
    );

    await runLoader("free");

    expect(mocks.getState).toHaveBeenCalledOnce();
    expect(mocks.getSubscriptionProjection).toHaveBeenCalledWith("shop-1");
    expect(mocks.completeFreeActivation).not.toHaveBeenCalled();
    expect(
      mocks.scheduleInitialFreeReconciliationIfCurrent,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        expected: initialToken,
        verificationFailure: {
          code: "PARTNER_API_ERROR",
          occurredAt: expect.any(Date),
        },
      }),
    );
  });

  it("rolls back shared completion when the required legacy settings row is missing", async () => {
    mocks.updateOnboarding.mockResolvedValue({ count: 0 });

    await expect(runLoader("free")).rejects.toThrow(
      "ShopSettings invariant missing for Shop shop-1",
    );

    expect(mocks.updateShopOnboarding).toHaveBeenCalledWith({
      where: { id: "shop-1" },
      data: { onboardingCompleted: true },
    });
    expect(mocks.updateOnboarding).toHaveBeenCalledWith({
      where: { shopId: "shop-1" },
      data: { onboardingCompleted: true },
    });
    expect(mocks.prepareFreeActivation).not.toHaveBeenCalled();
    const isolatedRecords = await captureSharedErrorRecords(
      async () => {
        await expect(runLoader("free")).rejects.toThrow(
          "ShopSettings invariant missing for Shop shop-1",
        );
      },
      { throwFromSink: true },
    );
    expect(isolatedRecords).toHaveLength(0);
    expect(mocks.prepareFreeActivation).not.toHaveBeenCalled();
  });

  it("emits the original milestone persistence failure and does not continue activation", async () => {
    const cause = new Error("milestone driver marker");
    const failure = Object.assign(
      new Error("milestone write marker", { cause }),
      { code: "P2025" },
    );
    mocks.updateOnboarding.mockRejectedValue(failure);
    const records = await captureSharedErrorRecords(async () => {
      await expect(runLoader("free")).rejects.toBe(failure);
    });
    const record = records.find(
      (item) => item.event === "billing.onboarding_milestone.persist_failed",
    );
    const data = record?.data as Record<string, unknown>;

    expect(data).toMatchObject({
      operation: "persist_shopify_onboarding_milestone",
      stage: "two_row_transaction",
      origin: "database",
      shopId: "shop-1",
      databaseCode: "P2025",
      error: { name: "Error", message: "milestone write marker" },
      causeChain: [{ name: "Error", message: "milestone driver marker" }],
    });
    expect(mocks.prepareFreeActivation).not.toHaveBeenCalled();
  });

  it("preserves successful Free onboarding when the optional category cannot be published", async () => {
    mocks.activateInitialCategory.mockResolvedValue(null);

    await runLoader("free");

    expect(mocks.activateInitialCategory).toHaveBeenCalledWith({
      shopId: "shop-1",
      stage: "after_subscription_commit",
    });
    expect(mocks.completeFreeActivation).toHaveBeenCalledWith("shop-1", "free");
    expect(mocks.redirect).toHaveBeenCalledWith("/app");
  });

  it("emits retry persistence failure separately and preserves the original throw", async () => {
    const failure = Object.assign(new Error("fenced retry write marker"), {
      code: "P2034",
    });
    mocks.getState.mockRejectedValue(new Error("provider timeout marker"));
    mocks.recordFailure.mockRejectedValue(failure);
    const records = await captureSharedErrorRecords(async () => {
      await expect(runLoader("growth")).rejects.toBe(failure);
    });
    const record = records.find(
      (item) =>
        item.event === "billing.hosted_plan_verification_retry.persist_failed",
    );
    const data = record?.data as Record<string, unknown>;

    expect(data).toMatchObject({
      operation: "record_hosted_plan_verification_failure",
      stage: "fenced_retry_persistence",
      origin: "database",
      shopId: "shop-1",
      identities: { subscriptionId: "subscription-1" },
      databaseCode: "P2034",
      error: { name: "Error", message: "fenced retry write marker" },
    });
    expect(JSON.stringify(record)).not.toContain("provider timeout marker");
    const isolatedRecords = await captureSharedErrorRecords(
      async () => {
        await expect(runLoader("growth")).rejects.toBe(failure);
      },
      { throwFromSink: true },
    );
    expect(isolatedRecords).toHaveLength(0);
  });

  it("logs initial activation retry persistence failure distinctly and keeps the bounded outcome", async () => {
    const cause = new Error("initial retry driver marker");
    const failure = Object.assign(
      new Error("initial retry persistence marker password=retry-secret", {
        cause,
      }),
      { code: "P2034" },
    );
    mocks.syncSubscription.mockRejectedValue(
      new ShopifyBillingProviderError({
        operation: "get_active_subscription",
        failureKind: "TRANSPORT",
        origin: "transport",
        message: "provider transport marker",
      }),
    );
    mocks.scheduleInitialFreeReconciliationIfCurrent.mockRejectedValue(failure);
    const records = await captureSharedErrorRecords(async () => {
      await expect(runLoader("free")).rejects.toBe(failure);
    });
    const record = records.find(
      (item) =>
        item.event === "billing.initial_activation_retry.persist_failed",
    );

    expect(record?.data).toMatchObject({
      operation: "schedule_initial_free_reconciliation",
      stage: "fenced_retry_persistence",
      origin: "database",
      shopId: "shop-1",
      identities: { subscriptionId: "subscription-1" },
      databaseCode: "P2034",
      error: {
        name: "Error",
        message: "initial retry persistence marker [REDACTED]",
      },
      causeChain: [{ name: "Error", message: "initial retry driver marker" }],
    });
    expect(JSON.stringify(record)).not.toContain("provider transport marker");
    expect(JSON.stringify(record)).not.toContain("retry-secret");
    expect(mocks.enqueueReconcile).not.toHaveBeenCalled();
    const isolatedRecords = await captureSharedErrorRecords(
      async () => {
        await expect(runLoader("free")).rejects.toBe(failure);
      },
      { throwFromSink: true },
    );
    expect(isolatedRecords).toHaveLength(0);
    expect(mocks.enqueueReconcile).not.toHaveBeenCalled();
  });

  it("logs a verification-fence read failure with its database owner and preserves the throw", async () => {
    const cause = new Error("fence driver marker");
    const failure = Object.assign(new Error("fence read marker", { cause }), {
      code: "P2034",
    });
    mocks.getFence.mockRejectedValue(failure);
    const records = await captureSharedErrorRecords(async () => {
      await expect(runLoader("growth")).rejects.toBe(failure);
    });
    const record = records.find(
      (item) =>
        item.event === "billing.hosted_plan_verification_fence.read_failed",
    );

    expect(record?.data).toMatchObject({
      operation: "read_hosted_plan_verification_fence",
      stage: "verification_fence_read",
      origin: "database",
      shopId: "shop-1",
      databaseCode: "P2034",
      error: { name: "Error", message: "fence read marker" },
      causeChain: [{ name: "Error", message: "fence driver marker" }],
    });
    const isolatedRecords = await captureSharedErrorRecords(
      async () => {
        await expect(runLoader("growth")).rejects.toBe(failure);
      },
      { throwFromSink: true },
    );
    expect(isolatedRecords).toHaveLength(0);
  });

  it("logs hosted-return persistence failure at its fenced database boundary", async () => {
    const failure = Object.assign(new Error("hosted return marker"), {
      code: "P2034",
    });
    mocks.getState.mockResolvedValue({
      status: "ACTIVE_SUBSCRIPTION",
      subscription: { planHandle: "starter" },
    });
    mocks.recordReturn.mockRejectedValue(failure);
    const records = await captureSharedErrorRecords(async () => {
      await expect(runLoader("growth")).rejects.toBe(failure);
    });
    const record = records.find(
      (item) =>
        item.event === "billing.hosted_plan_change_return.persist_failed",
    );

    expect(record?.data).toMatchObject({
      operation: "record_hosted_plan_change_return",
      stage: "fenced_hosted_return_persistence",
      origin: "database",
      shopId: "shop-1",
      identities: { subscriptionId: "subscription-1" },
      databaseCode: "P2034",
      error: { name: "Error", message: "hosted return marker" },
    });
    const isolatedRecords = await captureSharedErrorRecords(
      async () => {
        await expect(runLoader("growth")).rejects.toBe(failure);
      },
      { throwFromSink: true },
    );
    expect(isolatedRecords).toHaveLength(0);
  });

  it("logs activation prepare persistence failure with the requested plan identity", async () => {
    const failure = Object.assign(new Error("activation prepare marker"), {
      code: "P2034",
    });
    mocks.prepareFreeActivation.mockRejectedValue(failure);
    const records = await captureSharedErrorRecords(async () => {
      await expect(runLoader("growth")).rejects.toBe(failure);
    });
    const record = records.find(
      (item) => item.event === "billing.subscription_activation.prepare_failed",
    );

    expect(record?.data).toMatchObject({
      operation: "prepare_free_subscription_activation",
      stage: "activation_prepare",
      origin: "database",
      shopId: "shop-1",
      identities: { requestedPlanHandle: "growth" },
      databaseCode: "P2034",
      error: { name: "Error", message: "activation prepare marker" },
    });
    const isolatedRecords = await captureSharedErrorRecords(
      async () => {
        await expect(runLoader("growth")).rejects.toBe(failure);
      },
      { throwFromSink: true },
    );
    expect(isolatedRecords).toHaveLength(0);
  });

  it("logs an unavailable paid quote and continues through verified provider projection", async () => {
    const failure = new ShopifyPaidBillingQuoteUnavailableError(
      'Shopify paid billing quote unavailable: no MerchantPricingPlan exists for Shopify plan handle "growth".',
    );
    mocks.getFence.mockResolvedValue(null);
    mocks.prepareFreeActivation.mockResolvedValue(null);
    mocks.preparePaidActivation.mockRejectedValue(failure);
    mocks.syncSubscription.mockResolvedValue(
      subscription({
        status: "ACTIVE",
        planId: paidPlan.id,
        plan: paidPlan,
        observedShopifyPlanHandle: "growth",
        billingPeriodId: "period-paid",
        currentPeriodStart: new Date("2026-09-01T00:00:00.000Z"),
        currentPeriodEnd: new Date("2026-10-01T00:00:00.000Z"),
      }),
    );

    const records = await captureSharedErrorRecords(async () => {
      await runLoader("growth");
    });
    const record = records.find(
      (item) => item.event === "billing.subscription_activation.prepare_failed",
    );

    expect(record?.data).toMatchObject({
      operation: "prepare_paid_subscription_activation",
      stage: "activation_prepare",
      origin: "database",
      shopId: "shop-1",
      identities: { requestedPlanHandle: "growth" },
      error: {
        name: "ShopifyPaidBillingQuoteUnavailableError",
        message: failure.message,
      },
    });
    expect(mocks.syncSubscription).toHaveBeenCalledWith("shop-1");
    expect(mocks.redirect).toHaveBeenCalledWith("/app");
  });

  it("continues to propagate unexpected paid activation preparation failures", async () => {
    const failure = Object.assign(
      new Error("paid activation transaction marker"),
      { code: "P2034" },
    );
    mocks.getFence.mockResolvedValue(null);
    mocks.prepareFreeActivation.mockResolvedValue(null);
    mocks.preparePaidActivation.mockRejectedValue(failure);

    const records = await captureSharedErrorRecords(async () => {
      await expect(runLoader("growth")).rejects.toBe(failure);
    });
    const record = records.find(
      (item) => item.event === "billing.subscription_activation.prepare_failed",
    );

    expect(record?.data).toMatchObject({
      operation: "prepare_paid_subscription_activation",
      stage: "activation_prepare",
      origin: "database",
      shopId: "shop-1",
      identities: { requestedPlanHandle: "growth" },
      databaseCode: "P2034",
      error: { name: "Error", message: "paid activation transaction marker" },
    });
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
  });

  it("logs activation finalization persistence failure without advancing category activation", async () => {
    const cause = new Error("activation transaction marker");
    const failure = Object.assign(
      new Error("activation finalize marker", { cause }),
      { code: "P2034" },
    );
    mocks.completeFreeActivation.mockRejectedValue(failure);
    const records = await captureSharedErrorRecords(async () => {
      await expect(runLoader("free")).rejects.toBe(failure);
    });
    const record = records.find(
      (item) =>
        item.event === "billing.subscription_activation.complete_failed",
    );

    expect(record?.data).toMatchObject({
      operation: "complete_free_subscription_activation",
      stage: "activation_finalize",
      origin: "database",
      shopId: "shop-1",
      identities: {
        requestedPlanHandle: "free",
        subscriptionId: "subscription-1",
      },
      databaseCode: "P2034",
      error: { name: "Error", message: "activation finalize marker" },
      causeChain: [{ name: "Error", message: "activation transaction marker" }],
    });
    expect(mocks.activateInitialCategory).not.toHaveBeenCalled();
    const isolatedRecords = await captureSharedErrorRecords(
      async () => {
        await expect(runLoader("free")).rejects.toBe(failure);
      },
      { throwFromSink: true },
    );
    expect(isolatedRecords).toHaveLength(0);
    expect(mocks.activateInitialCategory).not.toHaveBeenCalled();
  });

  it("records and completes a first paid activation only after matching verification", async () => {
    const paidToken = {
      ...initialToken,
      pendingPlanId: "paid-1",
      pendingShopifyPlanHandle: "growth",
    };
    mocks.prepareFreeActivation.mockResolvedValue(null);
    mocks.preparePaidActivation.mockResolvedValue({
      plan: paidPlan,
      mode: "INITIAL",
      token: paidToken,
    });
    mocks.syncSubscription.mockResolvedValue(
      subscription({
        observedShopifyPlanHandle: "growth",
        planId: "paid-1",
        plan: paidPlan,
        billingPeriodId: "period-1",
        currentPeriodStart: new Date("2026-09-01T00:00:00.000Z"),
        currentPeriodEnd: new Date("2026-10-01T00:00:00.000Z"),
        pendingShopifyPlanHandle: null,
        pendingPlanId: null,
        pendingEffectiveAt: null,
        nextReconcileAt: new Date("2026-09-30T00:00:00.000Z"),
      }),
    );

    await runLoader("growth");

    expect(mocks.preparePaidActivation).toHaveBeenCalledWith(
      "shop-1",
      "growth",
    );
    expect(mocks.syncSubscription).toHaveBeenCalledWith("shop-1", paidToken);
    expect(mocks.activateInitialCategory).toHaveBeenCalledWith({
      shopId: "shop-1",
      stage: "after_subscription_commit",
    });
    expect(mocks.syncSubscription.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.activateInitialCategory.mock.invocationCallOrder[0]!,
    );
    expect(mocks.completeFreeActivation).not.toHaveBeenCalled();
    expect(mocks.completeFreeActivation).not.toHaveBeenCalled();
    expect(mocks.enqueueReconcile).toHaveBeenCalledWith(
      expect.objectContaining({ subscriptionId: "subscription-1" }),
    );
    expect(mocks.enqueueDiscountSync).toHaveBeenCalledWith("shop-1");
  });

  it("does not activate a pending paid handle when Shopify still reports another plan", async () => {
    mocks.prepareFreeActivation.mockResolvedValue(null);
    mocks.preparePaidActivation.mockResolvedValue({
      plan: paidPlan,
      mode: "INITIAL",
      token: initialToken,
    });
    mocks.getSubscriptionProjection.mockResolvedValue(
      subscription({
        observedShopifyPlanHandle: "starter",
        planId: "starter-1",
        plan: { kind: "PAID_METERED", shopifyPlanHandle: "starter" },
        pendingShopifyPlanHandle: "growth",
        pendingPlanId: "paid-1",
        pendingEffectiveAt: new Date(),
      }),
    );

    await runLoader("growth");

    expect(mocks.completeFreeActivation).not.toHaveBeenCalled();
    expect(mocks.scheduleInitialFreeReconciliationIfCurrent).toHaveBeenCalled();
  });

  it("keeps a Paid provider-null result on the existing bounded retry path", async () => {
    const paidToken = {
      ...initialToken,
      pendingPlanId: "paid-1",
      pendingShopifyPlanHandle: "growth",
    };
    mocks.prepareFreeActivation.mockResolvedValue(null);
    mocks.preparePaidActivation.mockResolvedValue({
      plan: paidPlan,
      mode: "INITIAL",
      token: paidToken,
    });
    mocks.syncSubscription.mockResolvedValue(null);

    await runLoader("growth");

    expect(mocks.syncSubscription).toHaveBeenCalledWith("shop-1", paidToken);
    expect(
      mocks.scheduleInitialFreeReconciliationIfCurrent,
    ).toHaveBeenCalledWith(expect.objectContaining({ expected: paidToken }));
    expect(mocks.enqueueReconcile).toHaveBeenCalled();
  });

  it("keeps a Paid Partner failure on the existing bounded retry path", async () => {
    const paidToken = {
      ...initialToken,
      pendingPlanId: "paid-1",
      pendingShopifyPlanHandle: "growth",
    };
    mocks.prepareFreeActivation.mockResolvedValue(null);
    mocks.preparePaidActivation.mockResolvedValue({
      plan: paidPlan,
      mode: "INITIAL",
      token: paidToken,
    });
    mocks.syncSubscription.mockRejectedValue(
      new ShopifyBillingProviderError({
        operation: "get_active_subscription",
        failureKind: "TRANSPORT",
        origin: "transport",
        message: "Partner unavailable",
      }),
    );

    await runLoader("growth");

    expect(
      mocks.scheduleInitialFreeReconciliationIfCurrent,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        expected: paidToken,
        verificationFailure: {
          code: "PARTNER_API_ERROR",
          occurredAt: expect.any(Date),
        },
      }),
    );
    expect(mocks.enqueueReconcile).toHaveBeenCalled();
  });

  it("does not enqueue the initial retry for an unsupported Paid trial", async () => {
    const paidToken = {
      ...initialToken,
      pendingPlanId: "paid-1",
      pendingShopifyPlanHandle: "growth",
    };
    mocks.prepareFreeActivation.mockResolvedValue(null);
    mocks.preparePaidActivation.mockResolvedValue({
      plan: paidPlan,
      mode: "INITIAL",
      token: paidToken,
    });
    mocks.syncSubscription.mockResolvedValue(
      subscription({
        status: "SYNC_ERROR",
        planId: null,
        observedShopifyPlanHandle: "growth",
        billingPeriodId: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        pendingShopifyPlanHandle: "growth",
        pendingPlanId: "paid-1",
        pendingEffectiveAt: paidToken.pendingEffectiveAt,
        nextReconcileAt: null,
        lastSyncErrorCode: "UNSUPPORTED_PAID_TRIAL",
      }),
    );

    await runLoader("growth");

    expect(
      mocks.scheduleInitialFreeReconciliationIfCurrent,
    ).not.toHaveBeenCalled();
    expect(mocks.enqueueReconcile).not.toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith("/app");
  });

  it("does not classify a durable Paid configuration error as a Partner failure", async () => {
    const paidToken = {
      ...initialToken,
      pendingPlanId: "paid-1",
      pendingShopifyPlanHandle: "growth",
    };
    mocks.prepareFreeActivation.mockResolvedValue(null);
    mocks.preparePaidActivation.mockResolvedValue({
      plan: paidPlan,
      mode: "INITIAL",
      token: paidToken,
    });
    mocks.syncSubscription.mockResolvedValue(
      subscription({
        status: "SYNC_ERROR",
        planId: null,
        observedShopifyPlanHandle: "growth",
        billingPeriodId: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        pendingShopifyPlanHandle: "growth",
        pendingPlanId: "paid-1",
        pendingEffectiveAt: paidToken.pendingEffectiveAt,
        nextReconcileAt: null,
        lastSyncErrorCode: "INVALID_PAID_PLAN_CONFIGURATION",
      }),
    );

    await runLoader("growth");

    expect(
      mocks.scheduleInitialFreeReconciliationIfCurrent,
    ).not.toHaveBeenCalled();
    expect(mocks.enqueueReconcile).not.toHaveBeenCalled();
    expect(mocks.completeFreeActivation).not.toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith("/app");
    expect(mocks.updateOnboarding).toHaveBeenCalled();
  });

  it("does not onboard an arbitrary handle without provider confirmation", async () => {
    mocks.prepareFreeActivation.mockResolvedValue(null);
    mocks.preparePaidActivation.mockResolvedValue(null);
    mocks.recordReturn.mockResolvedValue({
      result: "mismatch",
      subscriptionId: "subscription-1",
      nextReconcileAt: null,
    });

    await runLoader("unknown");

    expect(mocks.updateOnboarding).not.toHaveBeenCalled();
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith(
      "/app/billing/options?plan_change=mismatch&requested_plan_handle=unknown",
    );
  });

  it.each(["unknown", "paid"])(
    "rejects %s handles before the Free activation path",
    async (planHandle) => {
      mocks.prepareFreeActivation.mockResolvedValue(null);
      mocks.recordReturn.mockResolvedValue({
        result: "mismatch",
        subscriptionId: "subscription-1",
        nextReconcileAt: null,
      });
      mocks.getState.mockResolvedValue({
        status: "ACTIVE_SUBSCRIPTION",
        subscription: {
          planHandle: "growth",
          currentPeriodStart: null,
          currentPeriodEnd: null,
          trialEndsAt: null,
          cancelAtEndOfCycle: false,
          pendingUpdate: null,
        },
      });

      await runLoader(planHandle);

      expect(mocks.syncSubscription).not.toHaveBeenCalled();
      expect(mocks.completeFreeActivation).not.toHaveBeenCalled();
      expect(mocks.redirect).toHaveBeenCalledWith(
        `/app/billing/options?plan_change=mismatch&requested_plan_handle=${planHandle}`,
      );
    },
  );

  it("keeps a pending callback unresolved until it becomes current", async () => {
    mocks.getSubscriptionProjection.mockResolvedValue(
      subscription({
        status: "NO_CONTRACT",
        planId: null,
        plan: null,
        observedShopifyPlanHandle: null,
        pendingShopifyPlanHandle: "free",
        pendingPlanId: "free-1",
        pendingEffectiveAt: new Date(),
      }),
    );

    await runLoader("free");

    expect(mocks.completeFreeActivation).not.toHaveBeenCalled();
    expect(
      mocks.scheduleInitialFreeReconciliationIfCurrent,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        shopId: "shop-1",
        expected: initialToken,
      }),
    );
    expect(mocks.enqueueReconcile).toHaveBeenCalledWith(
      expect.objectContaining({
        shopId: "shop-1",
        subscriptionId: "subscription-1",
      }),
    );
    expect(mocks.redirect).toHaveBeenCalledWith("/app");
  });

  it("preserves durable intent when Partner verification throws", async () => {
    mocks.syncSubscription.mockRejectedValue(new Error("Partner unavailable"));
    mocks.getSubscriptionProjection.mockResolvedValue(
      subscription({
        status: "NO_CONTRACT",
        planId: null,
        plan: null,
        observedShopifyPlanHandle: null,
        pendingShopifyPlanHandle: "free",
        pendingPlanId: "free-1",
        pendingEffectiveAt: new Date(),
      }),
    );

    await runLoader("free");

    expect(
      mocks.scheduleInitialFreeReconciliationIfCurrent,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        verificationFailure: {
          code: "SUBSCRIPTION_SYNC_FAILED",
          occurredAt: expect.any(Date),
        },
      }),
    );
    expect(mocks.enqueueReconcile).toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith("/app");
  });

  it("does not complete onboarding from stale active state after Partner failure", async () => {
    mocks.syncSubscription.mockRejectedValue(new Error("Partner unavailable"));
    mocks.getSubscriptionProjection.mockResolvedValue(subscription());

    await runLoader("free");

    expect(
      mocks.scheduleInitialFreeReconciliationIfCurrent,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        verificationFailure: {
          code: "SUBSCRIPTION_SYNC_FAILED",
          occurredAt: expect.any(Date),
        },
      }),
    );
    expect(mocks.completeFreeActivation).not.toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith("/app");
  });

  it("does not enqueue stale retry work when guarded scheduling loses the race", async () => {
    mocks.syncSubscription.mockRejectedValue(new Error("Partner unavailable"));
    mocks.scheduleInitialFreeReconciliationIfCurrent.mockResolvedValue(null);

    await runLoader("free");

    expect(mocks.completeFreeActivation).not.toHaveBeenCalled();
    expect(mocks.scheduleInitialFreeReconciliationIfCurrent).toHaveBeenCalled();
    expect(mocks.enqueueReconcile).not.toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith("/app");
  });

  it("does not complete an older callback when a newer Free selection is pending", async () => {
    mocks.getSubscriptionProjection.mockResolvedValue(
      subscription({
        plan: { id: "free-a-id", kind: "FREE", shopifyPlanHandle: "free-a" },
        observedShopifyPlanHandle: "free-a",
        planId: "free-a-id",
        pendingShopifyPlanHandle: "free-b",
        pendingPlanId: "free-b-id",
        pendingEffectiveAt: new Date(),
      }),
    );

    mocks.getState.mockResolvedValue({
      status: "ACTIVE_SUBSCRIPTION",
      subscription: {
        planHandle: "free-a",
        price: { amount: "0.00", currency: "GBP" },
        billingPeriod: "EVERY_30_DAYS",
        currentPeriodStart: "2026-09-01T00:00:00.000Z",
        currentPeriodEnd: "2026-10-01T00:00:00.000Z",
        trialEndsAt: null,
        cancelAtEndOfCycle: false,
        pendingUpdate: null,
        usageItems: [],
      },
    });
    await runLoader("free-a");

    expect(mocks.completeFreeActivation).not.toHaveBeenCalled();
    expect(mocks.scheduleInitialFreeReconciliationIfCurrent).toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith("/app");
  });

  it("verifies a known current selection before onboarding and activation", async () => {
    mocks.getFence.mockResolvedValue(null);
    mocks.getState.mockResolvedValue({
      status: "ACTIVE_SUBSCRIPTION",
      subscription: { planHandle: "free", pendingUpdate: null },
    });

    await runLoader("free");

    expect(mocks.getState).toHaveBeenCalledBefore(mocks.updateOnboarding);
    expect(mocks.updateOnboarding.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.prepareFreeActivation.mock.invocationCallOrder[0],
    );
    expect(mocks.updateOnboarding).toHaveBeenCalled();
    expect(mocks.recordReturn).not.toHaveBeenCalled();
  });

  it("does not onboard or prepare activation when provider verification fails", async () => {
    mocks.prepareFreeActivation.mockResolvedValue(null);
    mocks.preparePaidActivation.mockResolvedValue(null);
    mocks.getState.mockRejectedValue(new Error("Partner unavailable"));

    await runLoader("growth");

    expect(mocks.updateOnboarding).not.toHaveBeenCalled();
    expect(mocks.prepareFreeActivation).not.toHaveBeenCalled();
    expect(mocks.preparePaidActivation).not.toHaveBeenCalled();
    expect(mocks.recordFailure).toHaveBeenCalledWith(
      "shop-1",
      verificationFence,
      {
        code: "SUBSCRIPTION_SYNC_FAILED",
        occurredAt: expect.any(Date),
      },
    );
  });

  it("projects a confirmed fresh unknown current selection as UNMAPPED", async () => {
    mocks.getFence.mockResolvedValue(null);
    mocks.getState.mockResolvedValue({
      status: "ACTIVE_SUBSCRIPTION",
      subscription: { planHandle: "unknown", pendingUpdate: null },
    });
    mocks.prepareFreeActivation.mockResolvedValue(null);
    mocks.preparePaidActivation.mockResolvedValue(null);
    mocks.syncSubscription.mockResolvedValue({
      status: "UNMAPPED",
      lastSyncErrorCode: null,
    });

    await runLoader("unknown");

    expect(mocks.updateOnboarding).toHaveBeenCalled();
    expect(mocks.syncSubscription).toHaveBeenCalledWith("shop-1");
    expect(mocks.activateInitialCategory).not.toHaveBeenCalled();
    expect(mocks.recordReturn).not.toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith("/app");
  });

  it("does not activate from Shopify configure intent while the durable projection is NO_CONTRACT", async () => {
    mocks.getFence.mockResolvedValue(null);
    mocks.getState.mockResolvedValue({
      status: "ACTIVE_SUBSCRIPTION",
      subscription: { planHandle: "free", pendingUpdate: null },
    });
    mocks.prepareFreeActivation.mockResolvedValue(null);
    mocks.preparePaidActivation.mockResolvedValue(null);
    mocks.syncSubscription.mockResolvedValue(
      subscription({
        status: "NO_CONTRACT",
        planId: null,
        plan: null,
        observedShopifyPlanHandle: null,
      }),
    );

    await runLoader("free");

    expect(mocks.syncSubscription).toHaveBeenCalledWith("shop-1");
    expect(mocks.activateInitialCategory).not.toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith("/app");
  });

  it.each([
    ["inactive", "BILLING_PLAN_INACTIVE"],
    ["invalid", "INVALID_MERCHANT_PRICING_PLAN"],
  ])(
    "projects a confirmed fresh %s current selection as SYNC_ERROR",
    async (planHandle, errorCode) => {
      mocks.getFence.mockResolvedValue({
        ...verificationFence,
        status: "NO_CONTRACT",
        planId: null,
        observedShopifyPlanHandle: null,
      });
      mocks.getState.mockResolvedValue({
        status: "ACTIVE_SUBSCRIPTION",
        subscription: { planHandle, pendingUpdate: null },
      });
      mocks.prepareFreeActivation.mockResolvedValue(null);
      mocks.preparePaidActivation.mockResolvedValue(null);
      mocks.syncSubscription.mockResolvedValue({
        status: "SYNC_ERROR",
        lastSyncErrorCode: errorCode,
      });

      await runLoader(planHandle);

      expect(mocks.updateOnboarding).toHaveBeenCalled();
      expect(mocks.syncSubscription).toHaveBeenCalledWith("shop-1");
      expect(mocks.activateInitialCategory).not.toHaveBeenCalled();
      expect(mocks.recordReturn).not.toHaveBeenCalled();
      expect(mocks.redirect).toHaveBeenCalledWith("/app");
    },
  );

  it("keeps provider pending selections on the hosted return path", async () => {
    mocks.prepareFreeActivation.mockResolvedValue(null);
    mocks.preparePaidActivation.mockResolvedValue(null);
    mocks.getState.mockResolvedValue({
      status: "ACTIVE_SUBSCRIPTION",
      subscription: {
        planHandle: "starter",
        pendingUpdate: { planHandle: "growth" },
      },
    });
    mocks.recordReturn.mockResolvedValue({
      result: "pending",
      subscriptionId: "subscription-1",
      nextReconcileAt: new Date(),
    });

    await runLoader("growth");

    expect(mocks.updateOnboarding).toHaveBeenCalled();
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
    expect(mocks.recordReturn).toHaveBeenCalledWith(
      expect.objectContaining({ verificationFence }),
    );
  });

  it("keeps missing plan_handle as a client error", async () => {
    await expect(runLoader()).rejects.toMatchObject({ status: 400 });
    expect(mocks.updateOnboarding).not.toHaveBeenCalled();
    expect(mocks.prepareFreeActivation).not.toHaveBeenCalled();
  });
});

describe("hosted billing callback", () => {
  beforeEach(() => {
    mocks.prepareFreeActivation.mockResolvedValue(null);
    mocks.preparePaidActivation.mockResolvedValue(null);
  });

  it("requires plan_handle", async () => {
    await expect(runLoader()).rejects.toMatchObject({ status: 400 });
    expect(mocks.getState).not.toHaveBeenCalled();
  });

  it.each([
    ["growth", "current"],
    ["free", "pending"],
    ["other", "mismatch"],
  ])("classifies provider state: %s", async (handle, result) => {
    mocks.recordReturn.mockResolvedValue({
      result,
      subscriptionId: "subscription-1",
      nextReconcileAt: new Date("2026-10-01T00:00:00.000Z"),
    });
    await runLoader(handle);
    expect(mocks.getState).toHaveBeenCalledWith("shop-1");
    expect(mocks.recordReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        shopId: "shop-1",
        requestedPlanHandle: handle,
        verificationFence,
      }),
    );
    const expectedRedirect =
      result === "mismatch"
        ? `/app/billing/options?plan_change=mismatch&requested_plan_handle=${handle}`
        : `/app/billing/options?plan_change=${result}`;
    expect(mocks.redirect).toHaveBeenCalledWith(expectedRedirect);
  });

  it("schedules reconciliation for verified current or pending state", async () => {
    await runLoader("free");
    expect(mocks.enqueueReconcile).toHaveBeenCalledWith(
      expect.objectContaining({
        shopId: "shop-1",
        subscriptionId: "subscription-1",
      }),
    );
    mocks.enqueueReconcile.mockClear();
    mocks.recordReturn.mockResolvedValue({
      result: "mismatch",
      subscriptionId: "subscription-1",
      nextReconcileAt: new Date(),
    });
    await runLoader("other");
    expect(mocks.enqueueReconcile).not.toHaveBeenCalled();
  });

  it("does not enqueue a freshness-fenced unverified result", async () => {
    mocks.recordReturn.mockResolvedValue({
      result: "unverified",
      subscriptionId: "subscription-1",
      nextReconcileAt: null,
    });

    await runLoader("growth");

    expect(mocks.recordReturn).toHaveBeenCalledWith(
      expect.objectContaining({ verificationFence }),
    );
    expect(mocks.enqueueReconcile).not.toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith(
      "/app/billing/options?plan_change=unverified&requested_plan_handle=growth",
    );
  });

  it("distinguishes no active subscription from verification failure", async () => {
    mocks.getState.mockResolvedValue({
      status: "NO_ACTIVE_SUBSCRIPTION",
      subscription: null,
    });
    mocks.recordReturn.mockResolvedValue({
      result: "no_active",
      subscriptionId: "subscription-1",
      nextReconcileAt: new Date(),
    });
    await runLoader("free");
    expect(mocks.redirect).toHaveBeenCalledWith(
      "/app/billing/options?plan_change=no_active",
    );
    mocks.getState.mockRejectedValue(new Error("Partner unavailable"));
    await runLoader("free");
    expect(mocks.recordFailure).toHaveBeenCalledWith(
      "shop-1",
      verificationFence,
      {
        code: "SUBSCRIPTION_SYNC_FAILED",
        occurredAt: expect.any(Date),
      },
    );
    expect(mocks.redirect).toHaveBeenCalledWith(
      "/app/billing/options?plan_change=unverified&requested_plan_handle=free",
    );
  });

  it("passes one read fence into provider failure recording", async () => {
    mocks.getState.mockRejectedValue(new Error("Partner unavailable"));

    await runLoader("growth");

    expect(mocks.getFence).toHaveBeenCalledBefore(mocks.getState);
    expect(mocks.recordFailure).toHaveBeenCalledWith(
      "shop-1",
      verificationFence,
      {
        code: "SUBSCRIPTION_SYNC_FAILED",
        occurredAt: expect.any(Date),
      },
    );
  });

  it("captures the durable hosted verification fence before the Partner read", async () => {
    await runLoader("growth");

    expect(mocks.getFence).toHaveBeenCalledBefore(mocks.getState);
    expect(mocks.getState).toHaveBeenCalledTimes(1);
    expect(mocks.recordReturn).toHaveBeenCalledWith(
      expect.objectContaining({ verificationFence }),
    );
  });

  it("passes the same durable hosted verification fence to provider failure recording", async () => {
    mocks.getState.mockRejectedValue(new Error("Partner unavailable"));

    await runLoader("growth");

    expect(mocks.getFence).toHaveBeenCalledBefore(mocks.getState);
    expect(mocks.getState).toHaveBeenCalledTimes(1);
    expect(mocks.recordFailure).toHaveBeenCalledWith(
      "shop-1",
      verificationFence,
      {
        code: "SUBSCRIPTION_SYNC_FAILED",
        occurredAt: expect.any(Date),
      },
    );
  });

  it("passes an absent durable verification fence unchanged through hosted NO_ACTIVE verification", async () => {
    mocks.getFence.mockResolvedValue(null);
    mocks.getState.mockResolvedValue({
      status: "NO_ACTIVE_SUBSCRIPTION",
      subscription: null,
    });
    mocks.recordReturn.mockResolvedValue({
      result: "no_active",
      subscriptionId: null,
      nextReconcileAt: null,
    });

    await runLoader("growth");

    expect(mocks.getFence).toHaveBeenCalledBefore(mocks.getState);
    expect(mocks.getState).toHaveBeenCalledTimes(1);
    expect(mocks.recordReturn).toHaveBeenCalledWith(
      expect.objectContaining({ verificationFence: null }),
    );
    expect(mocks.enqueueReconcile).not.toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith(
      "/app/billing/options?plan_change=no_active",
    );
  });

  it("passes an absent durable verification fence unchanged to failure recording", async () => {
    mocks.getFence.mockResolvedValue(null);
    mocks.getState.mockRejectedValue(new Error("Partner unavailable"));

    await runLoader("growth");

    expect(mocks.getFence).toHaveBeenCalledBefore(mocks.getState);
    expect(mocks.getState).toHaveBeenCalledTimes(1);
    expect(mocks.recordFailure).toHaveBeenCalledWith("shop-1", null, {
      code: "SUBSCRIPTION_SYNC_FAILED",
      occurredAt: expect.any(Date),
    });
  });
});
