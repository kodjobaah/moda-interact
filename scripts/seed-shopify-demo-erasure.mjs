import { parseArgs } from "node:util";
import { PrismaClient } from "@prisma/client";

const demoDomain = "product-demo-plus.myshopify.com";
const firstName = "Karine";
const lastName = "Ruby";
const email = "karine.ruby@example.com";
const phone = "+16135550142";
const adminUrl = "https://admin.shopify.com/store/product-demo-plus";
const appUrl = `${adminUrl}/apps/moda-interact-production/app`;
const checkouts = [
  {
    title: "The Collection Snowboard: Liquid",
    price: "749.95",
    outcome: "EXPIRED",
    messages: [
      "Hi Karine! You left the Liquid snowboard in your basket. It’s worth a look if you’re after a board for groomed runs. Can we help with sizing?",
      "Thanks. I’m a beginner. What size should I start with?",
      "Start with the manufacturer’s size chart and use your weight and boot size. If you share those, we can help narrow down the options.",
    ],
  },
  {
    title: "Selling Plans Ski Wax",
    price: "24.95",
    outcome: "EXPIRED",
    messages: [
      "Hi Karine! The ski wax is still in your basket. Can we help you choose a wax for your next trip?",
      "Would this work on my snowboard too?",
      "Check the product instructions for snowboard compatibility and the recommended temperature range before applying it.",
    ],
  },
];

async function run() {
  const { values } = parseArgs({
    options: {
      "customer-id": { type: "string" },
      apply: { type: "boolean" },
      "verify-erased": { type: "boolean" },
    },
  });
  const shopifyCustomerId = values["customer-id"];
  const verifyErased = values["verify-erased"];
  if (
    !/^[1-9][0-9]{0,15}$/.test(shopifyCustomerId ?? "") ||
    !Number.isSafeInteger(Number(shopifyCustomerId)) ||
    (values.apply && verifyErased)
  ) {
    throw new Error(
      "Usage: node scripts/seed-shopify-demo-erasure.mjs --customer-id <Shopify customer ID> [--apply | --verify-erased]",
    );
  }

  const db = new PrismaClient();
  try {
    const result = await db.$transaction(
      async (tx) => {
        const shop = await tx.shop.findFirst({
          where: { domain: demoDomain, platform: "SHOPIFY", status: "ACTIVE" },
          select: { id: true },
        });
        if (!shop)
          throw new Error(
            "The active Northline Supply demo store was not found.",
          );

        const fixtureId = `demo-erasure-${shop.id}-${shopifyCustomerId}`;
        const customerId = `${fixtureId}-customer`;
        const recoveries = checkouts.map((checkout, index) => ({
          ...checkout,
          id: `${fixtureId}-recovery-${index + 1}`,
        }));
        const customerScope = {
          shopId: shop.id,
          OR: [
            { id: customerId },
            {
              shopifyCustomerId: {
                in: [
                  shopifyCustomerId,
                  `gid://shopify/Customer/${shopifyCustomerId}`,
                ],
              },
            },
            { email: { equals: email, mode: "insensitive" } },
            { phone },
          ],
        };
        const customers = await tx.customer.findMany({
          where: customerScope,
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            shopifyCustomerId: true,
          },
        });
        const visibleRecoveries = await tx.checkoutRecovery.findMany({
          where: {
            shopId: shop.id,
            OR: [
              { customerId },
              { id: { in: recoveries.map(({ id }) => id) } },
            ],
          },
          select: {
            id: true,
            conversation: {
              select: { _count: { select: { messages: true } } },
            },
          },
        });
        const conversations = await tx.conversation.findMany({
          where: {
            OR: [
              { shopId: shop.id, customerId },
              {
                shopId: shop.id,
                id: { in: recoveries.map(({ id }) => `${id}-conversation`) },
              },
              {
                checkoutRecovery: {
                  shopId: shop.id,
                  id: { in: recoveries.map(({ id }) => id) },
                },
              },
            ],
          },
          select: { _count: { select: { messages: true } } },
        });
        const messages = conversations.reduce(
          (count, conversation) => count + conversation._count.messages,
          0,
        );
        if (verifyErased) {
          return {
            customerRecords: customers.length,
            recoveries: visibleRecoveries.length,
            conversations: conversations.length,
            messages,
          };
        }

        if (
          customers.length ||
          visibleRecoveries.length ||
          conversations.length
        ) {
          const [customer] = customers;
          const intact =
            customers.length === 1 &&
            customer.id === customerId &&
            customer.shopifyCustomerId === shopifyCustomerId &&
            customer.firstName === firstName &&
            customer.lastName === lastName &&
            customer.email === email &&
            customer.phone === phone &&
            visibleRecoveries.length === recoveries.length &&
            conversations.length === recoveries.length &&
            recoveries.every(({ id, messages }) =>
              visibleRecoveries.some(
                (row) =>
                  row.id === id &&
                  row.conversation?._count.messages === messages.length,
              ),
            );
          if (!intact) {
            throw new Error(
              "This demo identity already has conflicting or partially erased data in Moda. Existing records were left untouched.",
            );
          }
          return { state: "existing", recoveries };
        }

        if (!values.apply) return { state: "preview", recoveries };

        // Keep the phone as display data. This fixture creates no consent, dispatches or jobs.
        await tx.customer.create({
          data: {
            id: customerId,
            shopId: shop.id,
            shopifyCustomerId,
            firstName,
            lastName,
            email,
            phone,
          },
        });
        const now = Date.now();
        for (const [
          index,
          { id, title, price, outcome, messages },
        ] of recoveries.entries()) {
          const detectedAt = new Date(now - (index + 1) * 60 * 60 * 1000);
          const lastMessageAt = new Date(
            +detectedAt + messages.length * 60_000,
          );
          await tx.checkoutRecovery.create({
            data: {
              id,
              shopId: shop.id,
              customerId,
              checkoutToken: id,
              status: "EXPIRED",
              currency: "USD",
              totalPrice: price,
              lineItems: [{ title, quantity: 1, price }],
              detectedAt,
              createdAt: detectedAt,
              messageSentAt: new Date(+detectedAt + 60_000),
              lastExternalActivityAt: lastMessageAt,
              expiredAt: new Date(+lastMessageAt + 60_000),
            },
          });
          await tx.conversation.create({
            data: {
              id: `${id}-conversation`,
              shopId: shop.id,
              customerId,
              checkoutRecoveryId: id,
              type: "RECOVERY",
              outcome,
              lastMessageAt,
              lastInboundAt: new Date(+detectedAt + 2 * 60_000),
              messages: {
                create: messages.map((content, messageIndex) => {
                  const createdAt = new Date(
                    +detectedAt + (messageIndex + 1) * 60_000,
                  );
                  const inbound = messageIndex === 1;
                  return {
                    content,
                    createdAt,
                    direction: inbound ? "INBOUND" : "OUTBOUND",
                    senderType: ["AUTOMATION", "CUSTOMER", "AGENT"][
                      messageIndex
                    ],
                    status: inbound ? "DELIVERED" : "READ",
                    ...(!inbound && { sentAt: createdAt, readAt: createdAt }),
                    deliveredAt: createdAt,
                  };
                }),
              },
            },
          });
        }
        return { state: "created", recoveries };
      },
      { isolationLevel: "Serializable" },
    );

    if (verifyErased) {
      console.table(result);
      if (Object.values(result).some((count) => count > 0)) {
        throw new Error(
          "Erasure verification failed. Moda still has records for this demo fixture.",
        );
      }
      console.log(
        "No Moda customer, recovery, conversation or message rows found for this fixture.",
      );
      return;
    }

    console.log(`Shopify customer: ${adminUrl}/customers/${shopifyCustomerId}`);
    if (result.state === "preview") {
      console.log(
        "Ready to seed Karine Ruby after confirming this is the synthetic Shopify customer. Rerun with --apply.",
      );
      return;
    }
    console.log(
      `Karine Ruby fixture ${result.state}. Search for Karine Ruby in Moda Interact → Recoveries.`,
    );
    for (const { id } of result.recoveries)
      console.log(`${appUrl}/recoveries/${id}`);
  } finally {
    await db.$disconnect();
  }
}

run().catch((error) => {
  console.error(
    error?.constructor === Error
      ? error.message
      : `Erasure demo stopped (${error?.code ?? error?.errorCode ?? error?.name ?? "unknown"}).`,
  );
  process.exitCode = 1;
});
