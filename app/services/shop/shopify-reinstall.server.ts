import type { Shop } from "@prisma/client";
import { redirect } from "react-router";
import { enqueueBillingSubscriptionReconcileBestEffort } from "../billing/billing-reconciliation.service";
import { shopService } from "./shop.service";

export async function continueShopifyReinstall(
  shop: Pick<Shop, "id" | "shopifyShopId">,
  sessionShop: string,
  redirectInsideShopify: (path: string) => Response,
): Promise<never> {
  const admission = await shopService.beginReinstallReconciliation(
    shop.id,
    new Date(),
    shop.shopifyShopId,
  );
  if (admission.kind === "SCHEDULED") {
    await enqueueBillingSubscriptionReconcileBestEffort(admission.schedule);
  } else if (admission.kind === "AUTHENTICATION_REQUIRED") {
    const query = new URLSearchParams({ shop: sessionShop });
    throw redirect(`/auth/login?${query.toString()}`);
  }
  throw redirectInsideShopify("/app/reinstalling");
}
