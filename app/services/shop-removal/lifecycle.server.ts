import type { Prisma, ShopRemoval } from "@prisma/client";
import db from "@/db.server";

const DAY_MS = 86_400_000;
const SHOPIFY_REDACT_DELAY_MS = 2 * DAY_MS;

export type RemovalWebhookOutcome =
  "applied" | "duplicate" | "stale" | "needs_reconciliation";

export type RemovalWebhook = {
  domain: string;
  eventKey: string;
  eventId: string | null;
  occurredAt: Date | null;
};

export function shopifyShopNumber(value: unknown): string | null {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return null;
  if (typeof value !== "number" && typeof value !== "string") return null;
  const id = String(value).replace(/^gid:\/\/shopify\/Shop\//, "");
  return /^[1-9][0-9]{0,19}$/.test(id) ? id : null;
}

export function removalWebhook(
  topic: "app/uninstalled" | "shop/redact",
  context: {
    shop: string;
    eventId?: string;
    webhookId?: string;
    triggeredAt?: string;
  },
): RemovalWebhook {
  const eventId = context.eventId || null;
  const identity = eventId ?? context.webhookId;
  if (!identity) throw new Response(null, { status: 503 });
  const timestamp = context.triggeredAt ? new Date(context.triggeredAt) : null;
  return {
    domain: context.shop.trim().toLowerCase(),
    eventKey: `${topic}:${eventId ? "event" : "delivery"}:${identity}`,
    eventId,
    occurredAt: timestamp && Number.isFinite(+timestamp) ? timestamp : null,
  };
}

export async function lockShopRemovalIdentity(
  transaction: Prisma.TransactionClient,
  shopifyShopId: string,
) {
  await transaction.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('shopify-shop-removal:' || ${shopifyShopId}, 0)) IS NULL AS locked`;
}

export async function findInstallableRemoval(
  transaction: Prisma.TransactionClient,
  shopifyShopId: string,
) {
  await lockShopRemovalIdentity(transaction, shopifyShopId);
  const row = await transaction.shopRemoval.findUnique({
    where: { shopifyShopId },
  });
  if (row?.status === "REMOVING")
    throw new Response("Shop data removal is in progress. Please retry.", {
      status: 503,
      headers: { "Retry-After": "60" },
    });
  return row;
}

export async function bindShopRemovalInstallation(
  transaction: Prisma.TransactionClient,
  identity: { shopifyShopId: string; shopDomain: string; shopId: string },
  row: ShopRemoval | null,
  reinstallAt?: Date,
) {
  const { shopifyShopId, shopDomain, shopId } = identity;
  if (!row) {
    await transaction.shopRemoval.create({
      data: { shopifyShopId, shopDomain, activeShopId: shopId },
    });
    return;
  }
  if (row.activeShopId && row.activeShopId !== shopId)
    throw new Error("Shop removal binding conflicts with the installed shop.");

  const newInstallation =
    row.status === "REMOVED" ||
    (reinstallAt !== undefined && row.status !== "INSTALLED");
  if (!newInstallation) {
    if (row.activeShopId !== shopId || row.shopDomain !== shopDomain) {
      await transaction.shopRemoval.update({
        where: { id: row.id },
        data: { activeShopId: shopId, shopDomain },
      });
    }
    return;
  }

  const occurredAt = reinstallAt ?? new Date();
  const installationGeneration = row.installationGeneration + 1;
  await transaction.shopRemoval.update({
    where: { id: row.id },
    data: {
      activeShopId: shopId,
      shopDomain,
      installationGeneration,
      status: "INSTALLED",
      uninstalledAt: null,
      redactReceivedAt: null,
      removalDueAt: null,
      removalDeadlineAt: null,
      removalAttemptId: null,
      removalLeaseExpiresAt: null,
      nextRemovalAttemptAt: null,
    },
  });
  await transaction.shopRemovalEvent.create({
    data: {
      shopRemovalId: row.id,
      type: "REINSTALLED",
      installationGeneration,
      deduplicationKey: `install:${installationGeneration}`,
      occurredAt,
    },
  });
  if (row.status === "PENDING_REMOVAL") {
    await transaction.shopRemovalEvent.create({
      data: {
        shopRemovalId: row.id,
        type: "REMOVAL_CANCELLED",
        installationGeneration: row.installationGeneration,
        deduplicationKey: `removal-cancelled:${row.installationGeneration}`,
        occurredAt,
      },
    });
  }
}

async function hasWebhookEvent(
  transaction: Prisma.TransactionClient,
  shopRemovalId: string,
  deduplicationKey: string,
) {
  return transaction.shopRemovalEvent.findUnique({
    where: {
      shopRemovalId_deduplicationKey: { shopRemovalId, deduplicationKey },
    },
    select: { id: true },
  });
}

async function generationInstalledAt(
  transaction: Prisma.TransactionClient,
  row: ShopRemoval,
) {
  if (row.installationGeneration === 1) return null;
  const install = await transaction.shopRemovalEvent.findUnique({
    where: {
      shopRemovalId_deduplicationKey: {
        shopRemovalId: row.id,
        deduplicationKey: `install:${row.installationGeneration}`,
      },
    },
    select: { occurredAt: true },
  });
  return install?.occurredAt ?? null;
}

export async function recordShopRemovalUninstall(
  transaction: Prisma.TransactionClient,
  shopifyShopId: string,
  shop: {
    id: string;
    domain: string;
    installedAt: Date;
    uninstalledAt: Date | null;
    reinstallPendingAt: Date | null;
  } | null,
  event: RemovalWebhook,
): Promise<RemovalWebhookOutcome> {
  const row = await transaction.shopRemoval.upsert({
    where: { shopifyShopId },
    create: { shopifyShopId, shopDomain: event.domain },
    update: {},
  });
  if (await hasWebhookEvent(transaction, row.id, event.eventKey))
    return "duplicate";
  const eventData = {
    shopRemovalId: row.id,
    installationGeneration: row.installationGeneration,
    deduplicationKey: event.eventKey,
    shopifyEventId: event.eventId,
    occurredAt: event.occurredAt ?? new Date(),
  };
  const earliestInstall =
    (await generationInstalledAt(transaction, row)) ??
    shop?.reinstallPendingAt ??
    shop?.installedAt;
  const failureCode =
    !shop ||
    row.shopDomain !== event.domain ||
    (row.activeShopId && row.activeShopId !== shop.id)
      ? "UNVERIFIED_SHOP_BINDING"
      : !event.occurredAt
        ? "MISSING_EVENT_TIME"
        : earliestInstall && event.occurredAt < earliestInstall
          ? "STALE_INSTALLATION"
          : null;
  if (failureCode || row.status !== "INSTALLED") {
    await transaction.shopRemovalEvent.create({
      data: {
        ...eventData,
        type: "UNINSTALLED",
        failureCode: failureCode ?? "ALREADY_UNINSTALLED",
      },
    });
    return failureCode === "STALE_INSTALLATION" || row.status === "REMOVED"
      ? "stale"
      : failureCode
        ? "needs_reconciliation"
        : "duplicate";
  }

  if (!shop) return "needs_reconciliation";
  const policy = await transaction.shopRemovalPolicy.findUniqueOrThrow({
    where: { id: "default" },
  });
  const uninstalledAt = shop.reinstallPendingAt
    ? eventData.occurredAt
    : (shop.uninstalledAt ?? eventData.occurredAt);
  const counter = await transaction.shopEntitlementCounter.findUnique({
    where: {
      shopId_counter: {
        shopId: shop.id,
        counter: "LIFETIME_FREE_RECOVERY_CREDITS",
      },
    },
    select: { grantedQuantity: true, committedQuantity: true },
  });
  await transaction.shopRemoval.update({
    where: { id: row.id },
    data: {
      activeShopId: shop.id,
      status: "UNINSTALLED",
      uninstallCount: { increment: 1 },
      uninstalledAt,
      removalDueAt: new Date(
        +uninstalledAt + policy.removalDelaySeconds * 1_000,
      ),
      removalDeadlineAt: new Date(+uninstalledAt + 30 * DAY_MS),
      remainingLifetimeCredits: counter
        ? Math.max(0, counter.grantedQuantity - counter.committedQuantity)
        : row.remainingLifetimeCredits,
    },
  });
  await transaction.shopRemovalEvent.create({
    data: { ...eventData, type: "UNINSTALLED" },
  });
  return "applied";
}

export async function recordShopRedact(
  shopifyShopId: string,
  event: RemovalWebhook,
  database: Pick<typeof db, "$transaction"> = db,
): Promise<RemovalWebhookOutcome> {
  return database.$transaction(async (transaction) => {
    await lockShopRemovalIdentity(transaction, shopifyShopId);
    const row = await transaction.shopRemoval.upsert({
      where: { shopifyShopId },
      create: { shopifyShopId, shopDomain: event.domain },
      update: {},
    });
    if (await hasWebhookEvent(transaction, row.id, event.eventKey))
      return "duplicate";

    const eventData = {
      shopRemovalId: row.id,
      installationGeneration: row.installationGeneration,
      deduplicationKey: event.eventKey,
      shopifyEventId: event.eventId,
      occurredAt: event.occurredAt ?? new Date(),
    };
    const installedAt = await generationInstalledAt(transaction, row);
    const stale =
      row.status === "REMOVED" ||
      Boolean(
        installedAt && event.occurredAt && event.occurredAt < installedAt,
      ) ||
      Boolean(
        row.uninstalledAt &&
        event.occurredAt &&
        +event.occurredAt < +row.uninstalledAt + SHOPIFY_REDACT_DELAY_MS,
      );
    const failureCode =
      row.shopDomain !== event.domain
        ? "SHOP_DOMAIN_MISMATCH"
        : !event.occurredAt
          ? "MISSING_EVENT_TIME"
          : stale
            ? "STALE_INSTALLATION"
            : !row.activeShopId ||
                !row.uninstalledAt ||
                !row.removalDueAt ||
                !row.removalDeadlineAt
              ? "UNVERIFIED_UNINSTALL"
              : null;
    if (failureCode) {
      await transaction.shopRemovalEvent.create({
        data: { ...eventData, type: "REDACT_IGNORED", failureCode },
      });
      return failureCode === "STALE_INSTALLATION"
        ? "stale"
        : "needs_reconciliation";
    }
    if (row.status === "PENDING_REMOVAL" || row.status === "REMOVING") {
      await transaction.shopRemovalEvent.create({
        data: {
          ...eventData,
          type: "REDACT_IGNORED",
          failureCode: "ALREADY_MARKED",
        },
      });
      return "duplicate";
    }
    if (row.status !== "UNINSTALLED") {
      await transaction.shopRemovalEvent.create({
        data: {
          ...eventData,
          type: "REDACT_IGNORED",
          failureCode: "UNVERIFIED_UNINSTALL",
        },
      });
      return "needs_reconciliation";
    }
    await transaction.shopRemoval.update({
      where: { id: row.id },
      data: {
        status: "PENDING_REMOVAL",
        redactReceivedAt: eventData.occurredAt,
      },
    });
    await transaction.shopRemovalEvent.create({
      data: { ...eventData, type: "REDACT_RECEIVED" },
    });
    return "applied";
  });
}
