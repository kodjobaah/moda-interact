import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { PrismaClient } from "@prisma/client";
import { buildShopifyDataExport } from "../app/services/privacy/shopify-data-export.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    shop: { type: "string" },
    request: { type: "string" },
    output: { type: "string" },
  },
});

const dayMs = 24 * 60 * 60 * 1000;

async function main(db) {
  const [command] = positionals;
  if (
    positionals.length !== 1 ||
    !["list", "export", "mark-delivered"].includes(command)
  ) {
    throw new Error("Supply one command: list, export, or mark-delivered.");
  }
  if (command === "list") {
    const pending = await db.shopifyCustomerDataRequest.findMany({
      where: {
        fulfilledAt: null,
        ...(values.shop ? { shop: { domain: values.shop } } : {}),
      },
      orderBy: [{ receivedAt: "asc" }, { requestId: "asc" }],
      select: {
        requestId: true,
        shop: { select: { domain: true } },
        receivedAt: true,
        exportedAt: true,
      },
    });
    console.table(
      pending.map(({ shop, receivedAt, ...entry }) => ({
        shop: shop.domain,
        receivedAt,
        dueAt: new Date(+receivedAt + 30 * dayMs),
        ...entry,
      })),
    );
    return;
  }

  if (
    !values.shop ||
    !values.request ||
    (command === "export" && !values.output)
  ) {
    throw new Error(
      "Supply --shop and --request. Export also requires --output.",
    );
  }
  const shop = await db.shop.findFirst({
    where: { domain: values.shop, platform: "SHOPIFY" },
    select: { id: true },
  });
  if (!shop) throw new Error("Shopify store not found.");
  const key = { shopId: shop.id, requestId: values.request };
  const where = { shopId_requestId: key };
  if (command === "mark-delivered") {
    const result = await db.shopifyCustomerDataRequest.updateMany({
      where: { ...key, exportedAt: { not: null }, fulfilledAt: null },
      data: {
        fulfilledAt: new Date(),
        customerEmail: null,
        shopifyCustomerId: null,
        orderIds: [],
      },
    });
    if (result.count !== 1)
      throw new Error("No pending exported request matched.");
    console.log("Delivery recorded.");
    return;
  }

  const data = await db.$transaction(
    async (tx) => {
      const request = await tx.shopifyCustomerDataRequest.findUnique({ where });
      if (!request || request.fulfilledAt)
        throw new Error("No pending request matched.");
      return buildShopifyDataExport(tx, request);
    },
    { isolationLevel: "RepeatableRead" },
  );
  await writeFile(values.output, JSON.stringify(data, null, 2) + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  await db.shopifyCustomerDataRequest.updateMany({
    where: { ...key, fulfilledAt: null },
    data: { exportedAt: new Date() },
  });
  console.log(
    "Export written. Record delivery after sharing it securely with the verified store owner.",
  );
}

const db = new PrismaClient();
try {
  await main(db);
} catch (error) {
  if (error.constructor === Error) console.error(error.message);
  else
    console.error(
      "Data request operation failed.",
      error.code ?? error.errorCode ?? error.name,
    );
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
