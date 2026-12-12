import { PrismaClient } from "@prisma/client";

const domain = "product-demo-plus.myshopify.com";
const email = "avery.morgan@example.invalid";
const syntheticRequestId = /^880[0-9]{13}$/;
const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--apply")) {
  console.error("Usage: node scripts/seed-shopify-demo-privacy.mjs [--apply]");
  process.exit(2);
}
const apply = args[0] === "--apply";
const db = new PrismaClient();

try {
  const result = await db.$transaction(
    async (tx) => {
      const shop = await tx.shop.findFirst({
        where: { domain, platform: "SHOPIFY", status: "ACTIVE" },
        select: { id: true },
      });
      if (!shop)
        throw new Error("The active Shopify Plus demo store is missing.");
      const fixtureId = `demo-rich-${shop.id}`;
      const customers = await tx.customer.findMany({
        where: {
          shopId: shop.id,
          email: { equals: email, mode: "insensitive" },
        },
        select: { id: true, email: true },
        take: 2,
      });
      const recovery = await tx.checkoutRecovery.findFirst({
        where: {
          id: fixtureId,
          shopId: shop.id,
          customerId: `${fixtureId}-customer`,
        },
        select: {
          conversation: { select: { _count: { select: { messages: true } } } },
        },
      });
      if (
        customers.length !== 1 ||
        customers[0].id !== `${fixtureId}-customer` ||
        customers[0].email !== email ||
        !recovery?.conversation?._count.messages
      ) {
        throw new Error(
          "The seeded Avery Morgan recovery with conversation history is missing or ambiguous.",
        );
      }

      const pending = await tx.shopifyCustomerDataRequest.findMany({
        where: { shopId: shop.id, fulfilledAt: null },
        select: {
          requestId: true,
          shopifyCustomerId: true,
          customerEmail: true,
        },
        take: 2,
      });
      if (pending.length) {
        const [request] = pending;
        if (
          pending.length === 1 &&
          syntheticRequestId.test(request.requestId) &&
          request.shopifyCustomerId === null &&
          request.customerEmail === email
        ) {
          return request.requestId;
        }
        throw new Error(
          "There are other pending requests on this store. Use an isolated demo store state.",
        );
      }
      if (!apply) return null;

      const requestId = `880${Date.now()}`;
      await tx.shopifyCustomerDataRequest.create({
        data: {
          shopId: shop.id,
          requestId,
          customerEmail: email,
          orderIds: [],
        },
      });
      return requestId;
    },
    { isolationLevel: "Serializable" },
  );

  if (result) console.log(`Synthetic privacy request ID: ${result}`);
  else
    console.log(
      "Existing Avery Morgan demo recovery verified. Run with --apply to seed a pending request.",
    );
} catch (error) {
  console.error(
    error?.constructor === Error
      ? error.message
      : `Privacy demo preflight failed (${error?.code ?? error?.errorCode ?? error?.name ?? "unknown"}). Check the database connection and privacy migrations.`,
  );
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
