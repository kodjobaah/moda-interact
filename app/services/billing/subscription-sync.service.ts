import { randomUUID } from "node:crypto";

import type { PrismaClient, Subscription } from "@prisma/client";
import {
  BillingPeriodStatus,
  BillingPlanKind,
  ShopPlatform,
  SubscriptionProjectionStatus,
} from "@prisma/client";
import { APP_PRICING_BILLING_PERIOD_DRAIN_WINDOW_MS } from "@modainteract/moda-interact-shared/billing";
import { lockShopifyShopRemovalIdentity } from "@modainteract/moda-interact-shared/billing/node";
import { shopifyShopNumber } from "../shop-removal/lifecycle.server";

import {
  deriveBillingPeriodPhase,
  ensureMappedCurrentBillingPeriodProjection,
} from "./billing-period-projection";
import type { BillingProvider } from "./billing.types";
import type {
  OperationalBillingPlanResolution,
  BillingPlanResolutionService,
} from "./billing-plan-resolution.service";
import { INITIAL_BILLING_RETRY_DELAY_MS } from "./billing-retry-policy";
import {
  matchesInitialFreeActivationToken,
  SubscriptionActivationService,
  type InitialFreeActivationToken,
} from "./subscription-activation.service";
import { lockSubscriptionLifecycleRows } from "./subscription-locks";
import { logBillingBoundaryFailure } from "./providers/shopify-billing-diagnostics.server";
import { ShopifyBillingOperationService } from "./shopify-billing-operation.service";
import { mapShopifyUsageEventHandles } from "./shopify-usage-event-mapping";
import {
  deriveLifecycleIdentity,
  SubscriptionEndedNotificationService,
} from "./subscription-ended-notification.service";

export { deriveBillingPeriodPhase };

export class SubscriptionSyncService {
  constructor(
    private readonly provider: BillingProvider,
    private readonly database: PrismaClient,
    private readonly planResolutionService: BillingPlanResolutionService,
    private readonly subscriptionActivationService: SubscriptionActivationService,
    private readonly subscriptionEndedNotificationService: SubscriptionEndedNotificationService,
    private readonly billingOperationService: ShopifyBillingOperationService = new ShopifyBillingOperationService(
      database,
    ),
  ) {}

  async syncSubscription(
    shopId: string,
    expectedInitialSelection?: InitialFreeActivationToken,
  ): Promise<Subscription | null> {
    try {
      return await this.syncSubscriptionInternal(
        shopId,
        expectedInitialSelection,
      );
    } catch (error) {
      logBillingBoundaryFailure({
        event: "billing.subscription_sync.failed",
        operation: "sync_subscription",
        stage: "provider_or_projection",
        shopId,
        error,
      });
      throw error;
    }
  }

  private async syncSubscriptionInternal(
    shopId: string,
    expectedInitialSelection?: InitialFreeActivationToken,
  ): Promise<Subscription | null> {
    const shop = await this.database.shop.findUnique({
      where: { id: shopId },
    });

    if (!shop) {
      throw new Error(`Shop ${shopId} was not found`);
    }

    if (shop.platform !== ShopPlatform.SHOPIFY) {
      throw new Error(`Shop ${shopId} is not a Shopify shop`);
    }

    if (!shop.shopifyShopId) {
      throw new Error(`Shop ${shopId} does not have a Shopify shop ID`);
    }

    const providerSubscription = await this.provider.getActiveSubscription({
      shopifyShopId: shop.shopifyShopId,
    });

    if (!providerSubscription) {
      const lifecycle = await this.database.$transaction(
        async (transaction) => {
          await lockSubscriptionLifecycleRows(transaction, shopId);
          const current = await transaction.subscription.findUnique({
            where: { shopId },
            select: {
              id: true,
              status: true,
              observedShopifyPlanHandle: true,
              providerSubscriptionId: true,
              currentPeriodStart: true,
              currentPeriodEnd: true,
              trialEndsAt: true,
              pendingShopifyPlanHandle: true,
              pendingPlanId: true,
              pendingEffectiveAt: true,
              nextReconcileAt: true,
              planId: true,
            },
          });
          if (
            expectedInitialSelection &&
            !matchesInitialFreeActivationToken(
              current,
              expectedInitialSelection,
            )
          ) {
            return null;
          }
          const now = new Date();
          const preserveInitialIntent = Boolean(
            current &&
            current.status === SubscriptionProjectionStatus.NO_CONTRACT &&
            current.planId === null &&
            !current.observedShopifyPlanHandle &&
            current.pendingShopifyPlanHandle &&
            current.pendingPlanId &&
            current.pendingEffectiveAt &&
            current.nextReconcileAt,
          );

          await this.billingOperationService.reconcileNoActiveSubscription(
            transaction,
            {
              shopId,
            },
          );

          await transaction.subscription.upsert({
            where: { shopId },
            update: {
              planId: null,
              observedShopifyPlanHandle: null,
              status: SubscriptionProjectionStatus.NO_CONTRACT,
              billingPeriodId: null,
              currentPeriodStart: null,
              currentPeriodEnd: null,
              trialEndsAt: null,
              cancelAtPeriodEnd: false,
              providerSubscriptionId: null,
              unmappedShopifyUsageEventHandles: [],
              lastSyncedAt: now,
              lastSyncErrorCode: null,
              lastSyncErrorAt: null,
              pendingShopifyPlanHandle: preserveInitialIntent
                ? (current?.pendingShopifyPlanHandle ?? null)
                : null,
              pendingPlanId: preserveInitialIntent
                ? (current?.pendingPlanId ?? null)
                : null,
              pendingEffectiveAt: preserveInitialIntent
                ? (current?.pendingEffectiveAt ?? null)
                : null,
              nextReconcileAt: preserveInitialIntent
                ? (current?.nextReconcileAt ?? null)
                : null,
            },
            create: {
              shopId,
              status: SubscriptionProjectionStatus.NO_CONTRACT,
              unmappedShopifyUsageEventHandles: [],
              lastSyncedAt: now,
            },
          });

          if (
            !current ||
            (current.status !== SubscriptionProjectionStatus.ACTIVE &&
              current.status !== SubscriptionProjectionStatus.TRIALING)
          ) {
            return null;
          }

          return {
            planHandle: current.observedShopifyPlanHandle ?? "unknown",
            provider: "SHOPIFY",
            lifecycleIdentity: deriveLifecycleIdentity(current),
          };
        },
      );

      if (lifecycle) {
        await this.subscriptionEndedNotificationService.notifySubscriptionEnded(
          shopId,
          lifecycle,
        );
      }

      return null;
    }

    const resolution: OperationalBillingPlanResolution =
      await this.planResolutionService.resolveOrMaterializeBillingPlan(
        providerSubscription.planHandle,
      );
    const plan = resolution.kind === "READY" ? resolution.plan : null;
    const topUpConfiguration =
      await this.planResolutionService.readRecoveryCreditTopUpConfiguration(
        providerSubscription.planHandle,
      );

    const planIsUsable = resolution.kind === "READY" && resolution.plan.active;
    const paidAllowanceIsValid =
      plan?.kind !== BillingPlanKind.PAID_METERED ||
      (plan.includedRecoveryConversationAllowance !== null &&
        Number.isSafeInteger(plan.includedRecoveryConversationAllowance) &&
        plan.includedRecoveryConversationAllowance >= 0);
    const status =
      resolution.kind === "UNKNOWN_CATALOGUE_PLAN"
        ? SubscriptionProjectionStatus.UNMAPPED
        : resolution.kind === "INACTIVE_OPERATIONAL_PLAN" ||
            resolution.kind === "INVALID_CATALOGUE_PLAN"
          ? SubscriptionProjectionStatus.SYNC_ERROR
          : !paidAllowanceIsValid
            ? SubscriptionProjectionStatus.SYNC_ERROR
            : providerSubscription.status === "TRIALING"
              ? SubscriptionProjectionStatus.TRIALING
              : SubscriptionProjectionStatus.ACTIVE;
    const syncErrorCode =
      resolution.kind === "INACTIVE_OPERATIONAL_PLAN"
        ? "BILLING_PLAN_INACTIVE"
        : resolution.kind === "INVALID_CATALOGUE_PLAN"
          ? "INVALID_MERCHANT_PRICING_PLAN"
          : status === SubscriptionProjectionStatus.SYNC_ERROR
            ? "INVALID_INCLUDED_ALLOWANCE"
            : null;
    const now = new Date();

    const matchesPaidSelection =
      resolution.kind === "READY" &&
      expectedInitialSelection?.planKind === BillingPlanKind.PAID_METERED &&
      providerSubscription.planHandle ===
        expectedInitialSelection.pendingShopifyPlanHandle;
    const lockedShopifyShopId = matchesPaidSelection
      ? shopifyShopNumber(shop.shopifyShopId)
      : null;

    const projectedSubscription = await this.database.$transaction(
      async (transaction) => {
        // Removal claims take the shop-identity lock before the shop row lock.
        if (lockedShopifyShopId) {
          await lockShopifyShopRemovalIdentity(
            transaction,
            lockedShopifyShopId,
          );
        }
        await lockSubscriptionLifecycleRows(transaction, shopId);
        const existingSubscription = await transaction.subscription.findUnique({
          where: { shopId },
          select: {
            id: true,
            status: true,
            planId: true,
            observedShopifyPlanHandle: true,
            pendingShopifyPlanHandle: true,
            pendingPlanId: true,
            pendingEffectiveAt: true,
            nextReconcileAt: true,
            billingPeriodId: true,
            currentPeriodStart: true,
            currentPeriodEnd: true,
            providerSubscriptionId: true,
          },
        });
        const subscriptionId = existingSubscription?.id ?? randomUUID();
        if (
          expectedInitialSelection &&
          !matchesInitialFreeActivationToken(
            existingSubscription,
            expectedInitialSelection,
          )
        ) {
          return null;
        }
        const initialPaidActivation = Boolean(
          matchesPaidSelection &&
          existingSubscription?.planId === null &&
          !existingSubscription.observedShopifyPlanHandle,
        );
        if (initialPaidActivation) {
          const finalized =
            await this.subscriptionActivationService.finalizeInitialPaidActivation(
              {
                transaction,
                shopId,
                providerSubscription,
                expected: expectedInitialSelection!,
                existingSubscription: existingSubscription!,
                lockedShopifyShopId,
                now,
              },
            );
          if (
            finalized.status === SubscriptionProjectionStatus.ACTIVE ||
            finalized.status === SubscriptionProjectionStatus.TRIALING
          ) {
            await this.billingOperationService.reconcileActiveSubscription(
              transaction,
              {
                shopId,
                providerPlanHandle: providerSubscription.planHandle,
                providerReference: providerSubscription.providerSubscriptionId,
                cancelAtEndOfCycle: providerSubscription.cancelAtPeriodEnd,
              },
            );
          }
          return finalized;
        }
        const { unmappedHandles } = await mapShopifyUsageEventHandles(
          transaction,
          providerSubscription.planHandle,
          providerSubscription.usageEventHandles,
        );
        const pendingPlan = providerSubscription.pendingPlanHandle
          ? await transaction.billingPlan.findUnique({
              where: {
                shopifyPlanHandle: providerSubscription.pendingPlanHandle,
              },
              select: { id: true, active: true },
            })
          : null;
        const preserveInitialIntent = Boolean(
          existingSubscription &&
          existingSubscription.status ===
            SubscriptionProjectionStatus.NO_CONTRACT &&
          existingSubscription.planId === null &&
          !existingSubscription.observedShopifyPlanHandle &&
          existingSubscription.pendingShopifyPlanHandle &&
          existingSubscription.pendingPlanId &&
          existingSubscription.pendingEffectiveAt &&
          existingSubscription.nextReconcileAt,
        );
        const initialPaidProjection =
          preserveInitialIntent &&
          existingSubscription?.planId === null &&
          plan?.kind === BillingPlanKind.PAID_METERED;
        const preservedPendingShopifyPlanHandle = preserveInitialIntent
          ? (existingSubscription?.pendingShopifyPlanHandle ?? null)
          : providerSubscription.pendingPlanHandle;
        const preservedPendingPlanId = preserveInitialIntent
          ? (existingSubscription?.pendingPlanId ?? null)
          : pendingPlan?.active
            ? pendingPlan.id
            : null;
        const preservedPendingEffectiveAt = preserveInitialIntent
          ? (existingSubscription?.pendingEffectiveAt ?? null)
          : providerSubscription.pendingPlanHandle
            ? providerSubscription.currentPeriodEnd
            : null;
        const nextReconcileAt =
          plan?.kind === BillingPlanKind.FREE && topUpConfiguration.enabled
            ? providerSubscription.currentPeriodEnd
              ? new Date(
                  Math.max(
                    now.getTime(),
                    providerSubscription.currentPeriodEnd.getTime() -
                      APP_PRICING_BILLING_PERIOD_DRAIN_WINDOW_MS,
                  ),
                )
              : new Date(now.getTime() + INITIAL_BILLING_RETRY_DELAY_MS)
            : null;
        const preservedNextReconcileAt = preserveInitialIntent
          ? (existingSubscription?.nextReconcileAt ?? null)
          : nextReconcileAt;
        const billingPeriod =
          !initialPaidProjection &&
          providerSubscription.currentPeriodStart &&
          providerSubscription.currentPeriodEnd
            ? status !== SubscriptionProjectionStatus.UNMAPPED &&
              status !== SubscriptionProjectionStatus.SYNC_ERROR &&
              plan?.active === true &&
              planIsUsable
              ? await ensureMappedCurrentBillingPeriodProjection(transaction, {
                  shopId,
                  subscriptionId,
                  periodStart: providerSubscription.currentPeriodStart,
                  periodEnd: providerSubscription.currentPeriodEnd,
                  providerPlanHandle: providerSubscription.planHandle,
                  plan,
                })
              : await transaction.billingPeriod.upsert({
                  where: {
                    shopId_periodStart_periodEnd: {
                      shopId,
                      periodStart: providerSubscription.currentPeriodStart,
                      periodEnd: providerSubscription.currentPeriodEnd,
                    },
                  },
                  update: { status: BillingPeriodStatus.OPEN },
                  create: {
                    shopId,
                    subscriptionId,
                    planId: planIsUsable ? (plan?.id ?? null) : null,
                    shopifyPlanHandleSnapshot: providerSubscription.planHandle,
                    planNameSnapshot: plan?.name ?? null,
                    planKindSnapshot: plan?.kind ?? null,
                    includedRecoveryCreditsGranted: null,
                    periodStart: providerSubscription.currentPeriodStart,
                    periodEnd: providerSubscription.currentPeriodEnd,
                    status: BillingPeriodStatus.OPEN,
                  },
                })
            : null;
        const mappedProjection =
          billingPeriod && "kind" in billingPeriod ? billingPeriod : null;
        const projectionConflict = mappedProjection?.kind === "CONFLICT";
        const projectedStatus = projectionConflict
          ? SubscriptionProjectionStatus.SYNC_ERROR
          : status;
        const projectedPlanId = projectionConflict
          ? (existingSubscription?.planId ?? null)
          : planIsUsable
            ? (plan?.id ?? null)
            : null;
        const projectedBillingPeriodId = projectionConflict
          ? (existingSubscription?.billingPeriodId ?? null)
          : mappedProjection?.kind === "READY"
            ? mappedProjection.billingPeriodId
            : billingPeriod && "id" in billingPeriod
              ? billingPeriod.id
              : null;
        const projectedPeriodStart = projectionConflict
          ? (existingSubscription?.currentPeriodStart ?? null)
          : providerSubscription.currentPeriodStart;
        const projectedPeriodEnd = projectionConflict
          ? (existingSubscription?.currentPeriodEnd ?? null)
          : providerSubscription.currentPeriodEnd;
        const projectedSyncErrorCode = projectionConflict
          ? "BILLING_PERIOD_PLAN_CONFLICT"
          : syncErrorCode;
        const projectedSubscription = await transaction.subscription.upsert({
          where: { shopId },
          update: {
            planId: projectedPlanId,
            observedShopifyPlanHandle: providerSubscription.planHandle,
            unmappedShopifyUsageEventHandles: unmappedHandles,
            status: projectedStatus,
            billingPeriodId: projectedBillingPeriodId,
            currentPeriodStart: projectedPeriodStart,
            currentPeriodEnd: projectedPeriodEnd,
            trialEndsAt: providerSubscription.trialEndsAt,
            cancelAtPeriodEnd: providerSubscription.cancelAtPeriodEnd,
            providerSubscriptionId: providerSubscription.providerSubscriptionId,
            lastSyncedAt: now,
            lastSyncErrorCode: projectedSyncErrorCode,
            lastSyncErrorAt: projectedSyncErrorCode ? now : null,
            pendingShopifyPlanHandle: preservedPendingShopifyPlanHandle,
            pendingPlanId: preservedPendingPlanId,
            pendingEffectiveAt: preservedPendingEffectiveAt,
            nextReconcileAt: preservedNextReconcileAt,
          },
          create: {
            id: subscriptionId,
            shopId,
            planId: projectedPlanId,
            observedShopifyPlanHandle: providerSubscription.planHandle,
            unmappedShopifyUsageEventHandles: unmappedHandles,
            status: projectedStatus,
            billingPeriodId: projectedBillingPeriodId,
            currentPeriodStart: projectedPeriodStart,
            currentPeriodEnd: projectedPeriodEnd,
            trialEndsAt: providerSubscription.trialEndsAt,
            cancelAtPeriodEnd: providerSubscription.cancelAtPeriodEnd,
            providerSubscriptionId: providerSubscription.providerSubscriptionId,
            lastSyncedAt: now,
            lastSyncErrorCode: projectedSyncErrorCode,
            lastSyncErrorAt: projectedSyncErrorCode ? now : null,
            pendingShopifyPlanHandle: preservedPendingShopifyPlanHandle,
            pendingPlanId: preservedPendingPlanId,
            pendingEffectiveAt: preservedPendingEffectiveAt,
            nextReconcileAt: preservedNextReconcileAt,
          },
        });
        if (
          projectedSubscription.status ===
            SubscriptionProjectionStatus.ACTIVE ||
          projectedSubscription.status === SubscriptionProjectionStatus.TRIALING
        ) {
          await this.billingOperationService.reconcileActiveSubscription(
            transaction,
            {
              shopId,
              providerPlanHandle: providerSubscription.planHandle,
              providerReference: providerSubscription.providerSubscriptionId,
              cancelAtEndOfCycle: providerSubscription.cancelAtPeriodEnd,
            },
          );
        }
        return projectedSubscription;
      },
    );

    if (
      projectedSubscription?.status ===
        SubscriptionProjectionStatus.SYNC_ERROR &&
      projectedSubscription.lastSyncErrorCode
    ) {
      logBillingBoundaryFailure({
        event: "billing.subscription_sync.projection_failed",
        operation: "project_verified_subscription",
        stage: "local_plan_configuration",
        origin: "internal",
        reasonCode: projectedSubscription.lastSyncErrorCode,
        shopId,
        identities: { providerPlanHandle: providerSubscription.planHandle },
      });
    }
    return projectedSubscription;
  }
}
