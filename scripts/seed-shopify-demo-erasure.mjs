import { parseArgs } from "node:util";
import { PrismaClient } from "@prisma/client";

const demoCustomers = {
  "product-demo-plus": {
    firstName: "Karine",
    lastName: "Ruby",
    email: "karine.ruby@example.com",
    phone: "+16135550142",
    currency: "USD",
  },
  "shop-test-removal": {
    "26232080499014": {
      firstName: "Ayumu",
      lastName: "Hirano",
      email: "ayumu.hirano@example.com",
      phone: "+16135550127",
      currency: "GBP",
      shopifyShopId: "gid://shopify/Shop/103899726150",
    },
    "26232080466246": {
      firstName: "Russell",
      lastName: "Winfield",
      email: "russel.winfield@example.com",
      phone: "+16135550135",
      currency: "GBP",
      shopifyShopId: "gid://shopify/Shop/103899726150",
    },
  },
};

function recoveryFixtures(firstName) {
  return [
    {
      title: "The Collection Snowboard: Liquid",
      price: "749.95",
      outcome: "EXPIRED",
      messages: [
        `Hi ${firstName}! You left the Liquid snowboard in your basket. It’s worth a look if you’re after a board for groomed runs. Can we help with sizing?`,
        "Thanks. I’m a beginner. What size should I start with?",
        "Start with the manufacturer’s size chart and use your weight and boot size. If you share those, we can help narrow down the options.",
      ],
    },
    {
      title: "Selling Plans Ski Wax",
      price: "24.95",
      outcome: "EXPIRED",
      messages: [
        `Hi ${firstName}! The ski wax is still in your basket. Can we help you choose a wax for your next trip?`,
        "Would this work on my snowboard too?",
        "Check the product instructions for snowboard compatibility and the recommended temperature range before applying it.",
      ],
    },
  ];
}

async function run() {
  const { values } = parseArgs({
    options: {
      target: { type: "string", default: "product-demo-plus" },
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
      "Usage: node scripts/seed-shopify-demo-erasure.mjs --customer-id <Shopify customer ID> [--target product-demo-plus|shop-test-removal] [--apply | --verify-erased]",
    );
  }
  if (!Object.hasOwn(demoCustomers, values.target)) {
    throw new Error("Select one of the two named demo stores.");
  }
  const fixture =
    values.target === "shop-test-removal"
      ? demoCustomers["shop-test-removal"][shopifyCustomerId]
      : demoCustomers["product-demo-plus"];
  if (!fixture) {
    throw new Error(
      "The Shopify customer ID does not match the verified test profile.",
    );
  }
  const { firstName, lastName, email, phone, currency } = fixture;
  const demoDomain = `${values.target}.myshopify.com`;
  const adminUrl = `https://admin.shopify.com/store/${values.target}`;
  const appUrl = `${adminUrl}/apps/moda-interact-production/app`;
  const checkouts = recoveryFixtures(firstName);

  const db = new PrismaClient();
  try {
    const result = await db.$transaction(
      async (tx) => {
        const shop = await tx.shop.findFirst({
          where: { domain: demoDomain, platform: "SHOPIFY", status: "ACTIVE" },
          select: { id: true, shopifyShopId: true },
        });
        if (!shop)
          throw new Error(
            `The active Shopify demo store ${demoDomain} was not found.`,
          );
        if (
          fixture.shopifyShopId &&
          shop.shopifyShopId !== fixture.shopifyShopId
        ) {
          throw new Error(
            "The database shop ID does not match the verified production demo store.",
          );
        }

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
          return {
            state: "existing",
            recoveries,
            shopifyShopId: shop.shopifyShopId,
          };
        }

        if (!values.apply)
          return {
            state: "preview",
            recoveries,
            shopifyShopId: shop.shopifyShopId,
          };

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
              currency,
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
        return {
          state: "created",
          recoveries,
          shopifyShopId: shop.shopifyShopId,
        };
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
    if (result.shopifyShopId)
      console.log(`Shopify shop: ${result.shopifyShopId} (${demoDomain})`);
    if (result.state === "preview") {
      console.log(
        `Ready to seed ${firstName} ${lastName}. Rerun with --apply to create synthetic conversation history.`,
      );
      return;
    }
    console.log(
      `${firstName} ${lastName} fixture ${result.state}. Search for ${firstName} ${lastName} in Moda Interact → Recoveries.`,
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
