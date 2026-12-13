import type { Prisma, PrismaClient } from "@prisma/client";
import {
  customerErasureGenerationScope,
  normalizeCustomerErasureSelectors,
  type CustomerErasureSelectors,
} from "@modainteract/moda-interact-shared/customer-erasure";
import { lockCustomerErasure } from "@modainteract/moda-interact-shared/customer-erasure/node";
import { readShopifyDataRequestBody } from "../privacy/shopify-data-request.mjs";

const DEADLINE_MS = 30 * 24 * 60 * 60 * 1000;
const DELIVERY_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const numericShopId = (value: unknown) => {
  const id = typeof value === "number" && Number.isSafeInteger(value)
    ? String(value) : typeof value === "string" ? value.replace(/^gid:\/\/shopify\/Shop\//, "") : "";
  return /^[1-9][0-9]{0,19}$/.test(id) ? id : null;
};

type WebhookScope = Readonly<{
  shop: string;
  eventId?: string | null;
  webhookId?: string | null;
  triggeredAt?: string | null;
  receivedAt: Date;
}>;

type Resolved = { id: string; createdAt: Date };
type Subject = { customer: Resolved | null; conflict: boolean };

function customerIdentityFilter(id: string): Prisma.CustomerWhereInput {
  return { shopifyCustomerId: { in: [id, `gid://shopify/Customer/${id}`] } };
}

async function matchCustomer(
  tx: Prisma.TransactionClient,
  shopId: string,
  selectors: CustomerErasureSelectors,
): Promise<Subject> {
  const { platformCustomerId, email, phone, orderIds } = selectors;
  const clauses: Prisma.CustomerWhereInput[] = [];
  if (platformCustomerId) clauses.push(customerIdentityFilter(platformCustomerId));
  if (email) clauses.push({ email: { equals: email, mode: "insensitive" } });
  if (phone) {
    clauses.push({ phone: { in: [phone, `+${phone}`] } });
    clauses.push({ phones: { some: { whatsappCanonicalPhone: phone, endedAt: null } } });
  }
  // An unfulfilled signed export request can connect a Shopify order ID to its
  // subject. Do not resolve from untrusted order metadata or another shop.
  if (orderIds.length) {
    const links = await tx.shopifyCustomerDataRequest.findMany({
      where: { shopId, fulfilledAt: null, orderIds: { hasSome: [...orderIds] } },
      select: { shopifyCustomerId: true, customerEmail: true },
      take: 51,
    });
    if (links.length > 50) return { conflict: true, customer: null };
    for (const link of links) {
      const normalized = normalizeCustomerErasureSelectors("SHOPIFY", {
        platformCustomerId: link.shopifyCustomerId, email: link.customerEmail,
      });
      if (normalized.outcome !== "NORMALIZED") continue;
      const identity = normalized.selectors;
      if (identity.platformCustomerId) clauses.push(customerIdentityFilter(identity.platformCustomerId));
      else if (identity.email) clauses.push({ email: { equals: identity.email, mode: "insensitive" } });
    }
  }
  const matches = clauses.length ? await tx.customer.findMany({
    where: { shopId, OR: clauses },
    select: { id: true, createdAt: true, shopifyCustomerId: true },
    take: 2,
  }) : [];
  if (matches.length > 1) return { conflict: true, customer: null };
  const customer = matches[0] ?? null;
  const recordedId = customer?.shopifyCustomerId;
  if (platformCustomerId && recordedId &&
      recordedId !== platformCustomerId && recordedId !== `gid://shopify/Customer/${platformCustomerId}`) {
    return { conflict: true, customer: null };
  }
  return { conflict: false, customer };
}

/** Require valid provider timing to prevent an old delivery fencing a new generation. */
export async function intakeShopifyCustomerErasure(
  db: Pick<PrismaClient, "$transaction">,
  rawBody: string,
  webhook: WebhookScope,
) {
  const eventId = webhook.eventId || webhook.webhookId;
  if (!eventId || !DELIVERY_ID.test(eventId)) throw new Error("CUSTOMER_ERASURE_RECEIPT_ID_MISSING");
  const payload = readShopifyDataRequestBody(rawBody);
  const normalized = normalizeCustomerErasureSelectors("SHOPIFY", {
    platformCustomerId: payload?.customer?.id ?? payload?.customer?.admin_graphql_api_id,
    email: payload?.customer?.email,
    phone: payload?.customer?.phone,
    orderIds: payload?.orders_to_redact,
  });
  const requestedAt = new Date(webhook.triggeredAt ?? "");
  const trustedTime = Number.isFinite(requestedAt.getTime()) && requestedAt <= webhook.receivedAt;

  return db.$transaction(async (tx) => {
    const shop = await tx.shop.findFirst({
      where: { domain: webhook.shop, platform: "SHOPIFY" },
      select: { id: true, shopifyShopId: true },
    });
    if (!shop) return { outcome: "IGNORED_UNKNOWN_SHOP" } as const;
    const shopifyShopId = numericShopId(shop.shopifyShopId);
    if (!shopifyShopId) throw new Error("CUSTOMER_ERASURE_SHOP_ID_UNAVAILABLE");
    const shopId = shop.id;
    await lockCustomerErasure(tx, { shopId, source: "SHOPIFY", shopifyShopId, installationId: null });
    // Shop removal and reinstall take the same lifecycle lock.
    const current = await tx.shop.findUnique({
      where: { id: shopId }, select: { domain: true, shopifyShopId: true },
    });
    if (!current || current.domain !== webhook.shop || numericShopId(current.shopifyShopId) !== shopifyShopId) {
      throw new Error("CUSTOMER_ERASURE_SHOP_SCOPE_CHANGED");
    }
    const prior = await tx.customerErasure.findUnique({
      where: { shopId_source_eventId: { shopId, source: "SHOPIFY", eventId } },
      select: { id: true },
    });
    if (prior) return { outcome: "CUSTOMER_ERASURE_DUPLICATE", shopId } as const;

    const invalidShop = (payload?.shop_domain != null && payload.shop_domain !== webhook.shop) ||
      (payload?.shop_id != null && numericShopId(payload.shop_id) !== shopifyShopId);
    const selectors = normalized.outcome === "NORMALIZED" && !invalidShop ? normalized.selectors : null;
    const subject = selectors && trustedTime ? await matchCustomer(tx, shopId, selectors) : null;
    const customer = subject?.customer;
    const generation = customer ? customerErasureGenerationScope(requestedAt, customer.createdAt) : null;
    if (generation === "NEWER_GENERATION") {
      return { outcome: "CUSTOMER_ERASURE_STALE", shopId } as const;
    }

    const review = !selectors || !trustedTime || subject?.conflict === true || generation === "NEEDS_REVIEW";
    const resolvedCustomerId = review ? null : customer?.id ?? null;
    const earlier = resolvedCustomerId ? await findPendingCustomerErasure(tx, shopId, resolvedCustomerId) : null;
    // Preserve overlapping requests as distinct receipts. Report the earliest
    // deadline for the common subject. Each row still satisfies its database
    // deadline constraint; the worker processes that subject in receipt order.
    await tx.customerErasure.create({
      data: {
        shopId, source: "SHOPIFY", eventId,
        requestedAt: trustedTime ? requestedAt : webhook.receivedAt,
        receivedAt: webhook.receivedAt,
        deadlineAt: new Date(webhook.receivedAt.getTime() + DEADLINE_MS),
        status: review ? "NEEDS_REVIEW" : "PENDING",
        selectors: { ...(selectors ?? {}), resolvedCustomerId },
        lastFailureCode: review ? "ERASURE_IDENTITY_OR_CUTOFF_REVIEW" : null,
      },
    });
    return {
      outcome: review ? "CUSTOMER_ERASURE_NEEDS_REVIEW" : earlier
        ? "CUSTOMER_ERASURE_OVERLAPPING" : "CUSTOMER_ERASURE_ACCEPTED",
      shopId,
    } as const;
  }, { maxWait: 1000, timeout: 3000 });
}

export function findPendingCustomerErasure(
  tx: Pick<Prisma.TransactionClient, "customerErasure">,
  shopId: string,
  customerId: string,
) {
  return tx.customerErasure.findFirst({
    where: {
      shopId, source: "SHOPIFY", status: { in: ["PENDING", "RUNNING"] },
      selectors: { path: ["resolvedCustomerId"], equals: customerId },
    },
    orderBy: { deadlineAt: "asc" },
    select: { id: true },
  });
}
