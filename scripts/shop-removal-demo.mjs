import { createHmac, randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const shopId = "cmxkf4fh50000oz0i0mnf3orc";
const shopifyShopId = "103899726150";
const domain = "shop-test-removal.myshopify.com";
const shopifyGid = `gid://shopify/Shop/${shopifyShopId}`;
const endpoint = "https://app.modainteract.com/webhooks/shop/redact";
const hourMs = 60 * 60 * 1000;
const fixtures = [
  {
    name: "Morgan",
    product: "The Collection Snowboard: Liquid",
    price: "749.95",
  },
  { name: "Casey", product: "Selling Plans Ski Wax", price: "24.95" },
].map((fixture, index) => ({
  ...fixture,
  id: `demo-shop-removal-${shopId}-${index + 1}`,
}));
const command = process.argv[2] ?? "status";
const commands = new Set(["status", "seed", "send-redact", "verify"]);

async function readScope(tx) {
  const [clock] = await tx.$queryRaw`
    SELECT current_database() AS database, clock_timestamp() AS now
  `;
  if (clock?.database !== "moda_interact_postgres_production")
    throw new Error("Load the production DATABASE_URL in your terminal.");
  const shop = await tx.shop.findUnique({
    where: { id: shopId },
    select: { domain: true, shopifyShopId: true, platform: true, status: true },
  });
  if (
    shop &&
    (shop.domain !== domain ||
      shop.shopifyShopId !== shopifyGid ||
      shop.platform !== "SHOPIFY")
  )
    throw new Error(
      "The database shop does not match the verified demo store.",
    );
  const removal = await tx.shopRemoval.findUnique({
    where: { shopifyShopId },
    select: {
      shopDomain: true,
      activeShopId: true,
      status: true,
      installationGeneration: true,
      uninstalledAt: true,
      redactReceivedAt: true,
      removalDueAt: true,
      lastRemovalCompletedAt: true,
      events: {
        orderBy: { recordedAt: "desc" },
        take: 6,
        select: {
          type: true,
          failureCode: true,
          shopifyEventId: true,
          recordedAt: true,
        },
      },
    },
  });
  if (
    removal &&
    (removal.shopDomain !== domain ||
      (removal.activeShopId && removal.activeShopId !== shopId))
  )
    throw new Error(
      "The removal record does not match the verified demo store.",
    );
  return { now: clock.now, shop, removal };
}

async function seed(tx) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('shopify-shop-removal:' || ${shopifyShopId}, 0)) IS NULL`;
  const { shop, removal, now } = await readScope(tx);
  if (shop?.status !== "ACTIVE" || (removal && removal.status !== "INSTALLED"))
    throw new Error(
      "The verified demo store must still have an active installation.",
    );

  const where = { shopId };
  const recoveries = await tx.checkoutRecovery.findMany({
    where,
    select: { id: true, status: true, customerId: true },
  });
  const customerCount = await tx.customer.count({ where });
  const conversationCount = await tx.conversation.count({ where });
  if (recoveries.length || customerCount || conversationCount) {
    if (
      customerCount === fixtures.length &&
      conversationCount === fixtures.length &&
      recoveries.length === fixtures.length &&
      fixtures.every(({ id }) =>
        recoveries.some(
          (row) =>
            row.id === id &&
            row.status === "EXPIRED" &&
            row.customerId === `${id}-customer`,
        ),
      )
    ) {
      console.log("Shop removal demo fixtures already exist.");
      return;
    }
    throw new Error(
      "The demo store already has other customer or recovery data.",
    );
  }

  for (const [index, { name, product, price, id }] of fixtures.entries()) {
    const customerId = `${id}-customer`;
    const detectedAt = new Date(+now - (index + 1) * hourMs);
    await tx.customer.create({
      data: {
        id: customerId,
        shopId,
        firstName: name,
        lastName: "Demo",
        email: `${name.toLowerCase()}@example.invalid`,
      },
    });
    await tx.checkoutRecovery.create({
      data: {
        id,
        shopId,
        customerId,
        checkoutToken: id,
        status: "EXPIRED",
        currency: "GBP",
        totalPrice: price,
        detectedAt,
        lastExternalActivityAt: detectedAt,
        lineItems: [{ title: product, quantity: 1, price }],
      },
    });
    await tx.conversation.create({
      data: {
        id: `${id}-conversation`,
        shopId,
        customerId,
        checkoutRecoveryId: id,
        type: "RECOVERY",
        outcome: "EXPIRED",
        messages: {
          create: [
            {
              content: `Hi ${name}, do you have any questions about the ${product}?`,
              direction: "OUTBOUND",
              senderType: "AUTOMATION",
              status: "READ",
            },
            {
              content: "Yes, can you tell me a little more about it?",
              direction: "INBOUND",
              senderType: "CUSTOMER",
              status: "DELIVERED",
            },
          ],
        },
      },
    });
  }
  console.log(
    "Created two expired synthetic recoveries and their linked records.",
  );
}

async function sendRedact({ now, shop, removal }) {
  if (
    shop?.status !== "UNINSTALLED" ||
    removal?.status !== "UNINSTALLED" ||
    removal.activeShopId !== shopId ||
    !removal.uninstalledAt ||
    removal.redactReceivedAt
  )
    throw new Error("A verified uninstall awaiting shop/redact is required.");
  const secret = process.env.SHOPIFY_API_SECRET;
  if (!secret)
    throw new Error("Load the production Shopify API secret locally.");
  const eventId = randomUUID();
  const body = JSON.stringify({
    shop_id: Number(shopifyShopId),
    shop_domain: domain,
  });
  const response = await fetch(endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Hmac-Sha256": createHmac("sha256", secret)
        .update(body)
        .digest("base64"),
      "X-Shopify-Topic": "shop/redact",
      "X-Shopify-Shop-Domain": domain,
      "X-Shopify-Webhook-Id": eventId,
      "X-Shopify-Event-Id": eventId,
      "X-Shopify-Triggered-At": now.toISOString(),
      "X-Shopify-API-Version": "2026-07",
    },
    body,
  });
  await response.body?.cancel();
  console.log({ status: response.status, eventId });
  if (response.status !== 200) process.exitCode = 1;
}

async function status(tx) {
  const { shop, removal } = await readScope(tx);
  const policy = await tx.shopRemovalPolicy.findUnique({
    where: { id: "default" },
    select: { removalDelaySeconds: true, schedulerIntervalMinutes: true },
  });
  const where = { shopId };
  const counts = {
    shops: Number(Boolean(shop)),
    customers: await tx.customer.count({ where }),
    recoveries: await tx.checkoutRecovery.count({ where }),
    conversations: await tx.conversation.count({ where }),
  };
  console.log({
    domain,
    shopStatus: shop?.status ?? null,
    removalStatus: removal?.status ?? null,
    uninstalledAt: removal?.uninstalledAt ?? null,
    policyForNewUninstalls: policy ?? {
      removalDelaySeconds: 29 * 24 * 60 * 60,
      schedulerIntervalMinutes: 60,
    },
    redactReceivedAt: removal?.redactReceivedAt ?? null,
    removalDueAt: removal?.removalDueAt ?? null,
    removalCompletedAt: removal?.lastRemovalCompletedAt ?? null,
  });
  if (removal?.events.length) console.table(removal.events);
  console.table(counts);
  if (
    command === "verify" &&
    (removal?.status !== "REMOVED" ||
      !removal.lastRemovalCompletedAt ||
      Object.values(counts).some((count) => count !== 0))
  )
    throw new Error("The shop removal has not been verified.");
}

if (!commands.has(command) || process.argv.length > 3) {
  console.error(
    "Usage: node scripts/shop-removal-demo.mjs [status|seed|send-redact|verify]",
  );
  process.exitCode = 2;
} else {
  const db = new PrismaClient();
  try {
    if (command === "seed")
      await db.$transaction(seed, { isolationLevel: "Serializable" });
    else if (command === "send-redact")
      await sendRedact(await db.$transaction(readScope));
    else await db.$transaction(status, { isolationLevel: "RepeatableRead" });
  } catch (error) {
    console.error(
      error?.constructor === Error
        ? error.message
        : `Demo stopped (${error?.code ?? error?.errorCode ?? "database error"}).`,
    );
    process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}
