import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { settingsAccess } from "@/services/feature-preferences/access.server";
import {
  projectFeaturePreferences,
  PreferenceError,
} from "@/services/feature-preferences/feature-preferences.server";
import { loadRecoveryPolicySnapshot } from "@/services/recovery-policy/recovery-policy.server";
import { loadMerchantKnowledge } from "@/services/merchant-knowledge/merchant-knowledge.server";
import { merchantUiContext } from "@/utils/merchant-i18n";
import {
  listSelectableStoreCategories,
  loadStoreProfile,
} from "@/services/store-profile/store-category.server";
import {
  activatePendingStoreCategoryBestEffort,
  canPublishInitialStoreCategory,
} from "@/services/store-profile/store-category-activation.server";
import { loadSettingsReadContext } from "@/services/feature-preferences/settings-read-context.server";
import { loadConsentActivation } from "@/services/shopify-consent/consent-activation.server";
import { apiKey } from "@/shopify.server";
import RecoverySettingsView from "./RecoverySettingsView";
export async function loader({ request, context }: LoaderFunctionArgs) {
  const { shop, session, merchant } = await settingsAccess(request, context);
  const readContext = await loadSettingsReadContext(merchant);
  const merchantUi = merchantUiContext(shop, session, request);
  const [storeCategories, savedStoreProfile, whatsappActivation] =
    await Promise.all([
      listSelectableStoreCategories(merchantUi.locale),
      loadStoreProfile(shop.id, merchantUi.locale),
      loadConsentActivation({
        admin: merchant.authentication.admin,
        shopDomain: shop.domain,
        apiKey,
      }),
    ]);
  let storeProfile = savedStoreProfile;
  if (
    storeProfile?.pendingState === "PENDING_PUBLICATION" &&
    !storeProfile.activeCategory &&
    canPublishInitialStoreCategory(readContext.subscription)
  ) {
    const activation = await activatePendingStoreCategoryBestEffort({
      shopId: shop.id,
      stage: "recovery_settings",
      expectedPendingSelectionGeneration:
        storeProfile.pendingSelectionGeneration,
    });
    if (
      activation?.kind === "ACTIVATED" ||
      activation?.kind === "ALREADY_ACTIVE"
    ) {
      storeProfile = await loadStoreProfile(shop.id, merchantUi.locale);
    }
  }
  const merchantKnowledge = await loadMerchantKnowledge(
    shop.id,
    undefined,
    readContext,
  );
  const features = (() => {
    try {
      return projectFeaturePreferences(readContext);
    } catch (error: unknown) {
      if (error instanceof PreferenceError)
        return { revision: "", features: [], denied: true };
      throw error;
    }
  })();
  return {
    ...(await loadRecoveryPolicySnapshot(shop.id, undefined, undefined, {
      settings: readContext.settings,
    })),
    aiResponseDelayMinutes: readContext.settings?.aiResponseDelayMinutes ?? 0,
    features,
    storeCategories,
    storeProfile,
    merchantKnowledge,
    merchantUi,
    whatsappActivation,
  };
}
export { action } from "../settings-save/route";

export default function RecoverySettingsRoute() {
  const data = useLoaderData<typeof loader>();
  return <RecoverySettingsView data={data} />;
}
