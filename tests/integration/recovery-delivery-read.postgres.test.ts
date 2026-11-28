import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { createRecoveryIdempotencyKey } from "@modainteract/moda-interact-shared/billing";
import { Client } from "pg";
import { expect, it, vi } from "vitest";
import { startDisposablePostgres } from "../helpers/disposable-postgres";
vi.mock("../../app/db.server", () => ({ default: {} }));
import { readRecoveryDelivery } from "../../app/services/recoveries/recovery-delivery.server";
import { isRecoveryDeliveryProjection } from "../../app/services/recoveries/delivery-projection";

it.skipIf(process.env.MODA_RECOVERY_DELIVERY_POSTGRES !== "1")("reads actual Shopify failed delivery, exact correction, supersession and same-shop isolation", async () => {
  const postgres = await startDisposablePostgres();
  let db: PrismaClient | undefined;
  try {
    const client = new Client({ connectionString: postgres.databaseUrl });
    await client.connect();
    try { await client.query("CREATE EXTENSION IF NOT EXISTS vector"); } finally { await client.end(); }
    execFileSync("npx", ["--no-install", "prisma", "migrate", "deploy", "--schema", "database/prisma/schema.prisma"], {
      env: { ...process.env, DATABASE_URL: postgres.databaseUrl }, stdio: "inherit",
    });
    db = new PrismaClient({ datasources: { db: { url: postgres.databaseUrl } } });
    const at = new Date(Date.now() - 60_000);
    const failedAt = new Date(at.getTime() + 1000);
    const due = new Date(failedAt.getTime() + 86_400_000);
    const shop = await db.shop.create({ data: { domain: `${randomUUID()}.myshopify.com`, platform: "SHOPIFY", status: "ACTIVE" } });
    const foreign = await db.shop.create({ data: { domain: `${randomUUID()}.myshopify.com`, platform: "SHOPIFY", status: "ACTIVE" } });
    const checkout = await db.checkoutRecovery.create({ data: { shopId: shop.id, checkoutToken: randomUUID(),
      lastExternalActivityAt: at, status: "MESSAGE_SENT", messageSentAt: at } });
    const conversation = await db.conversation.create({ data: { checkoutRecoveryId: checkout.id, type: "RECOVERY" } });
    const message = await db.conversationMessage.create({ data: { conversationId: conversation.id, direction: "OUTBOUND", senderType: "AUTOMATION", status: "FAILED",
      content: "private basket", providerMessageId: `wamid.${randomUUID()}`, sentAt: at, failedAt, providerFailureCode: "131049",
      dispatchProviderAccountId: "1234567890123", dispatchProviderPhoneNumberId: "1234567890124" } });
    const attempt = await db.recoveryOutreachAttempt.create({ data: { checkoutRecoveryId: checkout.id, sequence: 1, trigger: "INITIAL",
      recipient: "447700900001", status: "FAILED", configuredOfferMode: "NONE", outboundMessageId: message.id, sentAt: at } });
    const reservationId = randomUUID();
    const sourceKey = createRecoveryIdempotencyKey(shop.id, `recovery-outreach:${attempt.id}`);
    const reservation = await db.$transaction(async tx => {
      const counter = await tx.shopEntitlementCounter.create({ data: { shopId: shop.id, counter: "LIFETIME_FREE_RECOVERY_CREDITS", grantedQuantity: 2 } });
      const debit = await tx.usageEvent.create({ data: { shopId: shop.id, provider: "SHOPIFY", metric: "RECOVERY_CONVERSATION", quantity: 1,
        idempotencyKey: createRecoveryIdempotencyKey(shop.id, sourceKey), sourceType: "FREE_RECOVERY_RESERVATION", sourceId: reservationId, occurredAt: at } });
      const correction = await tx.usageEvent.create({ data: { shopId: shop.id, provider: "SHOPIFY", metric: "RECOVERY_CONVERSATION", quantity: -1,
        idempotencyKey: `arch028-undelivered:${reservationId}`, sourceType: "RECOVERY_UNDELIVERABLE_COMPENSATION", sourceId: reservationId,
        correctionOfUsageEventId: debit.id, occurredAt: failedAt } });
      return tx.usageReservation.create({ data: { id: reservationId, shopId: shop.id, counterId: counter.id, quantity: 1,
        status: "COMMITTED", sourceKey, committedUsageEventId: debit.id, compensationUsageEventId: correction.id,
        compensationReason: "WHATSAPP_DELIVERY_FAILED", compensationDisposition: "RESTORED_SPENDABLE", compensatedAt: failedAt } });
    });
    const identity = { shopId: shop.id, recoveryId: checkout.id };
    // Historical failure without an intent still has credit evidence.
    const historical = await readRecoveryDelivery(identity, db);
    expect(historical?.initial.retryStatus).toBe("NOT_RECORDED");
    expect(historical?.initial.history[0]?.credit.state).toBe("RESTORED_SPENDABLE");
    await db.recoveryOutreachRetryIntent.create({ data: { failedAttemptId: attempt.id, failedMessageId: message.id,
      fundingReservationId: reservation.id, providerFailureCode: "131049", policy: "PROVIDER_POLICY_HOLD", notBeforeAt: due,
      expectedGeneration: checkout.generation, expectedLastExternalActivityAt: at } });
    const value = await readRecoveryDelivery(identity, db);
    expect(isRecoveryDeliveryProjection(value)).toBe(true);
    expect(value?.initial.retryStatus).toBe("COOLDOWN");
    expect(value?.initial.recordedNotBeforeAt).toBe(due.toISOString());
    expect(value?.initial.history[0]).toMatchObject({ deliveryState: "FAILED", failureReason: "MARKETING_RESTRICTED",
      credit: { state: "RESTORED_SPENDABLE", compensatedAt: failedAt.toISOString() } });
    expect(JSON.stringify(value)).not.toMatch(/private basket|447700900001|wamid\.|131049/);
    expect(await readRecoveryDelivery({ ...identity, shopId: foreign.id }, db)).toBeNull();
    await db.checkoutRecovery.update({ where: { id: checkout.id }, data: { status: "CANCELLED" } });
    await db.checkoutRecovery.create({ data: { shopId: shop.id, checkoutToken: checkout.checkoutToken, generation: checkout.generation + 1,
      lastExternalActivityAt: new Date(), status: "DETECTED" } });
    const closed = await readRecoveryDelivery(identity, db);
    expect(closed?.initial.retryStatus).toBe("SUPERSEDED");
    expect(closed?.initial.recordedNotBeforeAt).toBeNull();
    expect(closed?.initial.history[0]?.credit.state).toBe("RESTORED_SPENDABLE");
    expect(await db.usageEvent.count({ where: { shopId: shop.id } })).toBe(2);
  } finally { try { await db?.$disconnect(); } finally { await postgres.cleanup(); } }
}, 300_000);
