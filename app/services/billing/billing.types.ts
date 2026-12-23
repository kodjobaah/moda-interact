export interface ProviderFlatRatePlan {
  handle: string;
  description: string | null;
  price: {
    amount: string;
    currency: string | null;
  };
}

export interface ProviderPendingFlatRatePlan {
  handle: string;
  price: {
    amount: string;
    currency: string | null;
  };
  effectiveAt: Date | null;
}

export interface ProviderUsageItem {
  handle: string;
  description: string | null;
  price: {
    kind: "TIERED";
    active: boolean;
    currency: string | null;
    tiersMode: string;
    tiers: Array<{
      upTo: number | null;
      amountPerUnit: string;
      amount: string;
    }>;
  };
  usage: {
    quantity: number | null;
    costAmount: string | null;
    costCurrency: string | null;
  } | null;
}

export interface ProviderSubscription {
  provider: "SHOPIFY";

  planHandle: string;
  billingPeriod: string;
  currentFlatRatePlan: ProviderFlatRatePlan;
  pendingFlatRatePlan: ProviderPendingFlatRatePlan | null;
  usageItems: ProviderUsageItem[];

  usageEventHandles: string[];
  pendingPlanHandle: string | null;
  pendingEffectiveAt: Date | null;

  status: "TRIALING" | "ACTIVE";

  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;

  trialEndsAt: Date | null;

  cancelAtPeriodEnd: boolean;

  providerSubscriptionId: string | null;

  providerUsageSnapshot: ProviderUsageSnapshot[];
}

export type BillingPeriodPhase = "ACTIVE" | "DRAINING" | "RECONCILING";

export type BillingVerificationFailure = {
  code: "PARTNER_API_ERROR" | "SUBSCRIPTION_SYNC_FAILED";
  occurredAt: Date;
} | null;

export interface ProviderUsageSnapshot {
  handle: string;
  quantity: number | null;
  costAmount: string | null;
  costCurrency: string | null;
}

export interface RecoveryCreditOffer {
  eventHandle: string;
  label: string;
  cataloguePosition: number;
  creditsGranted: number;
  providerPrice: ProviderUsageItem["price"];
  providerUsage: ProviderUsageItem["usage"];
  // Price of one top-up pack, quoted from the catalogue rule used by billing.
  quotedPackPrice?: { amountMinor: number; currency: string } | null;
}

export type RecoveryCreditOfferVerificationState =
  "VERIFIED" | "VERIFICATION_UNAVAILABLE";

export type ProviderSubscriptionLifecycleEventType =
  | "SUBSCRIPTION_CREATED"
  | "SUBSCRIPTION_UPDATED"
  | "SUBSCRIPTION_CANCELLATION_SCHEDULED"
  | "SUBSCRIPTION_CANCELED"
  | "SUBSCRIPTION_FROZEN"
  | "SUBSCRIPTION_UNFROZEN";

export type ProviderSubscriptionLifecycleState =
  | "CREATED"
  | "UPDATED"
  | "CANCELLATION_SCHEDULED"
  | "CANCELED"
  | "FROZEN"
  | "UNFROZEN";

export interface ProviderSubscriptionLifecycleEvent {
  id: string;
  eventType: ProviderSubscriptionLifecycleEventType;
  state: ProviderSubscriptionLifecycleState;
  occurredAt: Date;
  cancelEffectiveOn: string | null;
  planHandle: string | null;
  billingPeriod: string | null;
}

export interface ProviderSubscriptionLifecycleSnapshot {
  activeSubscription: ProviderSubscription | null;
  latestLifecycleEvent: ProviderSubscriptionLifecycleEvent | null;
}

export interface BillingProvider {
  getActiveSubscription(
    input: GetActiveSubscriptionInput,
  ): Promise<ProviderSubscription | null>;

  getSubscriptionLifecycleSnapshot?(
    input: GetActiveSubscriptionInput,
  ): Promise<ProviderSubscriptionLifecycleSnapshot>;
}

export interface GetActiveSubscriptionInput {
  shopifyShopId: string;
}

export type MerchantShopifySubscriptionState =
  | {
      status: "NO_ACTIVE_SUBSCRIPTION";
      subscription: null;
    }
  | {
      status: "ACTIVE_SUBSCRIPTION";
      subscription: {
        planHandle: string;
        description: string | null;
        price: {
          amount: string;
          currency: string | null;
        };
        billingPeriod: string;
        currentPeriodStart: string | null;
        currentPeriodEnd: string | null;
        trialEndsAt: string | null;
        cancelAtEndOfCycle: boolean;
        pendingUpdate: {
          planHandle: string;
          price: {
            amount: string;
            currency: string | null;
          };
          effectiveAt: string | null;
        } | null;
        usageItems: ProviderUsageItem[];
      };
      modaMapping: {
        id: string;
        name: string;
        kind: "FREE" | "PAID_METERED";
      } | null;
      mappingStatus: "MAPPED" | "UNMAPPED";
      pendingModaMapping: {
        id: string;
        name: string;
        kind: "FREE" | "PAID_METERED";
      } | null;
    };

export type MerchantShopifyLifecycleState =
  | {
      state: "ACTIVE";
      subscription: MerchantShopifySubscriptionState & {
        status: "ACTIVE_SUBSCRIPTION";
      };
      latestEvent: ProviderSubscriptionLifecycleEvent | null;
    }
  | {
      state: "FROZEN";
      subscription: MerchantShopifySubscriptionState | null;
      latestEvent: ProviderSubscriptionLifecycleEvent;
      providerPlanHandle: string | null;
      billingPeriod: string | null;
      modaMapping: Extract<
        MerchantShopifySubscriptionState,
        { status: "ACTIVE_SUBSCRIPTION" }
      >["modaMapping"];
      mappingStatus: "MAPPED" | "UNMAPPED";
    }
  | {
      state: "CANCELED";
      subscription: null;
      latestEvent: ProviderSubscriptionLifecycleEvent;
    }
  | {
      state: "UNRESOLVED";
      subscription: MerchantShopifySubscriptionState | null;
      latestEvent: ProviderSubscriptionLifecycleEvent | null;
    }
  | {
      state: "NO_ACTIVE_SUBSCRIPTION";
      subscription: null;
      latestEvent: null;
    };

export type MerchantRecoveryCapacityState = {
  availability:
    | "AVAILABLE"
    | "EXHAUSTED"
    | "CONTRACT_REQUIRED"
    | "POST_CONTRACT_AVAILABLE"
    | "POST_CONTRACT_EXHAUSTED"
    | "CONTRACT_FROZEN"
    | "CONFIGURATION_UNAVAILABLE";
  capacitySource:
    | "FREE_LIFETIME"
    | "PAID_INCLUDED"
    | "PROMOTIONAL"
    | "PURCHASED"
    | "EXHAUSTED"
    | null;
  canStartRecovery: boolean;
  reconciledPlanMapping: {
    id: string;
    shopifyPlanHandle: string;
    name: string;
    kind: "FREE" | "PAID_METERED";
  } | null;
  observedShopifyPlanHandle: string | null;
  freeLifetime: {
    granted: number;
    committed: number;
    reserved: number;
    remaining: number;
  } | null;
  paidIncluded: {
    billingPeriodId: string;
    periodStart: string;
    periodEnd: string;
    granted: number;
    committed: number;
    reserved: number;
    forfeited: number;
    remaining: number;
  } | null;
  promotional: {
    granted: number;
    committed: number;
    reserved: number;
    remaining: number;
  };
  purchased: {
    granted: number;
    committed: number;
    reserved: number;
    refunding: number;
    available: number;
  };
  topUpConfiguration: {
    enabled: boolean;
    creditsPerPack: number | null;
  };
};

export type MerchantBillingReadInput = Readonly<{
  shop: import("@prisma/client").Shop;
  subscription: import("@prisma/client").Subscription | null;
  now: Date;
}>;
export type MerchantPresentationSubscription =
  import("@prisma/client").Subscription & {
    plan: import("@prisma/client").BillingPlan | null;
    pendingPlan: import("@prisma/client").BillingPlan | null;
    billingPeriod:
      | import("@prisma/client").Prisma.BillingPeriodGetPayload<{
          include: { entitlementCounters: true };
        }>
      | null;
  };
export type MerchantBalanceFacts = {
  shop: import("@prisma/client").Shop;
  subscription: MerchantPresentationSubscription | null;
  lifetimeCounter: import("@prisma/client").ShopEntitlementCounter | null;
  purchasedCounter: import("@prisma/client").ShopEntitlementCounter | null;
  now: Date;
};
export type MerchantCapacityFacts = MerchantBalanceFacts & {
  selection:
    | import("@prisma/client").Prisma.MerchantPromotionSelectionGetPayload<{
        include: {
          promotionalCreditGrant: {
            include: {
              campaign: true;
              billingPeriod: { select: { periodEnd: true; status: true } };
            };
          };
        };
      }>
    | null;
  topUpConfiguration: MerchantRecoveryCapacityState["topUpConfiguration"];
};
export type MerchantPricingReadPlan = NonNullable<
  Awaited<
    ReturnType<
      import("./billing-plan-resolution.service").BillingPlanResolutionService["readMerchantPricingPlan"]
    >
  >
>;
export type MerchantTopUpFacts = MerchantBalanceFacts & {
  providerSubscription: ProviderSubscription | null;
  merchantPricingPlan: MerchantPricingReadPlan | null;
  latestPurchase:
    | import("@prisma/client").Prisma.RecoveryCreditPurchaseGetPayload<{
        include: { usageEvent: true };
      }>
    | null;
  unresolvedPurchases: import("@prisma/client").Prisma.RecoveryCreditPurchaseGetPayload<{
    include: { usageEvent: true };
  }>[];
  verificationUnavailable?: boolean;
};
export type MerchantBillingState = ReturnType<
  typeof import("./merchant-billing-read.service").projectMerchantBillingState
>;
export type MerchantHomeSubscriptionSummary = {
  status: string;
  planHandle: string | null;
  planName: string | null;
  cancelAtEndOfCycle: boolean;
  currentPeriodEnd: string | null;
  pendingPlan: { name: string; effectiveAt: string | null } | null;
};

export type MerchantHomeBillingReadInput = MerchantBillingReadInput & {
  pricingCatalogue?: readonly {
    shopifyPlanHandle: string;
    usageEvents: readonly { creditsGrantedPerUnit: number }[];
  }[];
};
export type MerchantBillingPresentation = {
  commercial: MerchantShopifySubscriptionState | null;
  capacity: MerchantRecoveryCapacityState | null;
  topUp: MerchantBillingState | null;
  currentContract: {
    shopifyPlanHandle: string;
    mappedModaPlanName: string;
    mappedModaPlanKind: "FREE" | "PAID_METERED";
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
    cancelAtEndOfCycle: boolean;
    price: null;
    interval: null;
  } | null;
};
export type MerchantHomeBillingPresentation = {
  subscription: MerchantHomeSubscriptionSummary | null;
  capacity: MerchantRecoveryCapacityState | null;
};
