import ConsentEditorInstructions from "../recovery-settings/ConsentEditorInstructions";
import { Link } from "react-router";
import Breadcrumbs from "@/components/dashboard/Breadcrumbs";
import { createMerchantI18n } from "@/utils/merchant-i18n";
import type { loader } from "./route";
import "../recovery-settings/RecoverySettingsRoute.css";

export default function RecoverySetupView({
  merchantUi,
  placement,
}: Awaited<ReturnType<typeof loader>>) {
  const { t } = createMerchantI18n(merchantUi);
  const isPlus = placement === "plus_checkout";

  return (
    <s-page heading={t("recoverySetup.title")}>
      <Breadcrumbs
        items={[]}
        current={t("recoverySetup.title")}
        merchantUi={merchantUi}
      />
      <div className="moda-recovery-settings-page moda-page-shell moda-page-shell--standard">
        <section className="moda-recovery-hero moda-recovery-setup-hero">
          <div className="moda-recovery-hero-copy">
            <h1>{t("recoverySetup.title")}</h1>
            <p>{t("recoverySetup.intro")}</p>
          </div>
        </section>

        <section className="moda-recovery-panel moda-recovery-setup-card">
          <h2>{t("recoverySettings.whatsappConsent.title")}</h2>
          {placement === "unknown" ? (
            <p>{t("recoverySettings.whatsappConsent.unknownPlan")}</p>
          ) : isPlus ? (
            <>
              <p>{t("recoverySettings.whatsappConsent.plusBody")}</p>
              <p>{t("recoverySettings.whatsappConsent.plusVerify")}</p>
            </>
          ) : (
            <div className="moda-recovery-consent-grid">
              <article className="moda-recovery-consent-card">
                <h3>1. {t("recoverySettings.whatsappConsent.cartTitle")}</h3>
                <ConsentEditorInstructions placement="cart-page" t={t} />
                <p>{t("recoverySettings.whatsappConsent.cartVerify")}</p>
              </article>
              <article className="moda-recovery-consent-card">
                <h3>2. {t("recoverySettings.whatsappConsent.drawerTitle")}</h3>
                <ConsentEditorInstructions placement="cart-drawer" t={t} />
              </article>
            </div>
          )}
          <Link to="/app/recovery-settings#whatsapp-consent">
            {t("recoverySettings.whatsappConsent.title")}
          </Link>
        </section>

        <section className="moda-recovery-panel moda-recovery-setup-card">
          <h2>{t("merchantFeatures.features.checkout_recovery.name")}</h2>
          <p>{t("recoverySetup.enable")}</p>
          <Link to="/app/recovery-settings#checkout-recovery">
            {t("merchantFeatures.features.checkout_recovery.name")}
          </Link>
          <Link to="/app/recovery-settings#conversation-features">
            {t("merchantFeatures.title")}
          </Link>
          <Link to="/app/recovery-settings#store-assistant-context">
            {t("recoverySettings.context.title")}
          </Link>
        </section>

        <section className="moda-recovery-panel moda-recovery-setup-card">
          <h2>{t("recoverySettings.offer.title")}</h2>
          <ul>
            <li>{t("recoverySettings.offer.NONE")}</li>
            <li>{t("recoverySetup.fixedDiscount")}</li>
            <li>{t("recoverySettings.offer.AI_BEST_APPLICABLE")}</li>
          </ul>
          <p>{t("recoverySetup.discountTest")}</p>
          <Link to="/app/recovery-settings#recovery-offer-heading">
            {t("recoverySettings.offer.title")}
          </Link>
        </section>

        <section className="moda-recovery-panel moda-recovery-setup-card">
          <h2>{t("recoverySetup.messages")}</h2>
          <ul>
            <li>{t("recoverySettings.start.label")}</li>
            <li>{t("recoverySettings.followUp.enable")}</li>
            <li>{t("recoverySettings.initialOutreachNotification.title")}</li>
            <li>{t("recoverySettings.aiResponseDelay.label")}</li>
          </ul>
          <Link to="/app/recovery-settings#recovery-messages">
            {t("recoverySettings.nav")}
          </Link>
        </section>

        <section className="moda-recovery-panel moda-recovery-setup-card">
          <h2>{t("recoverySetup.testTitle")}</h2>
          <p>
            {t("recoverySetup.test")} {t("recoverySetup.replyTest")}
          </p>
        </section>
      </div>
    </s-page>
  );
}
