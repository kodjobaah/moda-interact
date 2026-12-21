import { useLoaderData, type LoaderFunctionArgs } from "react-router";
import { settingsAccess } from "@/services/feature-preferences/access.server";
import { resolveConsentPlacement } from "@/services/shopify-consent/consent-activation.server";
import { merchantUiContext } from "@/utils/merchant-i18n";
import RecoverySetupView from "./RecoverySetupView";

export async function loader({ request, context }: LoaderFunctionArgs) {
  const { shop, session, merchant } = await settingsAccess(request, context);
  return {
    merchantUi: merchantUiContext(shop, session, request),
    placement: await resolveConsentPlacement(merchant.authentication.admin),
  };
}

export default function RecoverySetupRoute() {
  return <RecoverySetupView {...useLoaderData<typeof loader>()} />;
}
