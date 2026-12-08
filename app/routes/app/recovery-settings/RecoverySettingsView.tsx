import { useState } from "react";
import { Link } from "react-router";
import type { loader } from "./route";
import Breadcrumbs from "@/components/dashboard/Breadcrumbs";
import { createMerchantI18n } from "@/utils/merchant-i18n";
import SettingsForm from "@/components/settings/SettingsForm";
import FeaturePreferences from "@/components/settings/FeaturePreferences";
import StoreProfileSection from "@/components/settings/StoreProfileSection";
import MerchantKnowledgeSection from "@/components/settings/MerchantKnowledgeSection";
import WhatsAppConsentActivationController from "./WhatsAppConsentActivationController";
import AiResponseDelaySettings from "./AiResponseDelaySettings";
import "./RecoverySettingsRoute.css";
type DiscountRow = Awaited<ReturnType<typeof loader>>["discounts"][number];
type DiscountCatalogueStatus = Awaited<
  ReturnType<typeof loader>
>["catalogueStatus"];
type RecoveryOfferMode = "NONE" | "FIXED" | "AI_BEST_APPLICABLE";

const DISCOUNT_STATUS_KEYS: Record<string, string> = {
  ACTIVE: "recoverySettings.discount.status.ACTIVE",
  SCHEDULED: "recoverySettings.discount.status.SCHEDULED",
  EXPIRED: "recoverySettings.discount.status.EXPIRED",
};

function discountCatalogueMessageKey(status: DiscountCatalogueStatus) {
  switch (status) {
    case "CURRENT":
      return "recoverySettings.offer.catalogueEmpty";
    case "SYNC_REQUIRED":
      return "recoverySettings.offer.catalogueSyncRequired";
    case "SYNCING":
      return "recoverySettings.offer.catalogueSyncing";
    case "ERROR":
      return "recoverySettings.offer.catalogueError";
    default:
      return "recoverySettings.offer.catalogueUnavailable";
  }
}

export default function RecoverySettingsView({
  data,
}: {
  data: Awaited<ReturnType<typeof loader>>;
}) {
  const i18n = createMerchantI18n(data.merchantUi);
  const effective = data.effective;
  const activationFeatures = data.features.features.filter(
    ({ key }) => key === "checkout_recovery",
  );
  const knowledgeFeatures = data.features.features.filter(
    ({ key }) => key === "merchant_knowledge",
  );
  const conversationFeatures = data.features.features.filter(
    ({ key }) => key !== "checkout_recovery" && key !== "merchant_knowledge",
  );
  const [selectedOfferMode, setSelectedOfferMode] = useState<RecoveryOfferMode>(
    data.merchant.recoveryOfferMode,
  );
  const [selectedDiscountIds, setSelectedDiscountIds] = useState<string[]>(
    data.selectedDiscountIds,
  );
  const [followUpEnabled, setFollowUpEnabled] = useState(
    data.merchant.followUpEnabled,
  );
  const [notifyOnInitialRecoveryOutreach, setNotifyOnInitialRecoveryOutreach] =
    useState(data.notifyOnInitialRecoveryOutreach);

  return (
    <s-page heading={i18n.t("recoverySettings.title")}>
      <Breadcrumbs
        items={[]}
        current={i18n.t("recoverySettings.title")}
        merchantUi={data.merchantUi}
      />
      <div className="moda-recovery-settings-page moda-page-shell moda-page-shell--standard">
        <section className="moda-recovery-hero">
          <div className="moda-recovery-hero-copy">
            <span className="moda-recovery-eyebrow">
              {i18n.t("recoverySettings.nav")}
            </span>
            <h1>{i18n.t("recoverySettings.title")}</h1>
            <Link to="/app/setup">{i18n.t("recoverySetup.title")}</Link>
          </div>
          <div
            className="moda-recovery-effective-grid"
            aria-label={i18n.t("recoverySettings.title")}
          >
            <div className="moda-recovery-effective-card">
              <span>{i18n.t("recoverySettings.start.title")}</span>
              <strong>
                {i18n.t("recoverySettings.effective", {
                  value: effective.recoveryDelayMinutes,
                })}
              </strong>
            </div>
            <div className="moda-recovery-effective-card">
              <span>{i18n.t("recoverySettings.offer.title")}</span>
              <strong>
                {i18n.t("recoverySettings.effectiveOffer", {
                  value: i18n.t(
                    `recoverySettings.offer.${effective.recoveryOfferMode}`,
                  ),
                })}
              </strong>
            </div>
            <div className="moda-recovery-effective-card">
              <span>{i18n.t("recoverySettings.followUp.title")}</span>
              <strong>
                {effective.followUpEnabled
                  ? i18n.t("recoverySettings.effectiveFollowUpEnabled", {
                      value: effective.followUpDelayMinutes,
                    })
                  : i18n.t("recoverySettings.effectiveFollowUpDisabled")}
              </strong>
            </div>
          </div>
        </section>

        {data.overrideActive ? (
          <div
            className="moda-recovery-notice moda-recovery-notice-warning"
            role="status"
          >
            <span className="moda-recovery-notice-icon" aria-hidden="true">
              !
            </span>
            <p>{i18n.t("recoverySettings.adminOverride")}</p>
          </div>
        ) : null}

        <section
          className="moda-recovery-settings-group"
          aria-labelledby="recovery-activation-heading"
        >
          <h2 id="recovery-activation-heading">
            {i18n.t("recoverySetup.activation")}
          </h2>
          <div className="moda-recovery-activation-grid">
            <div id="whatsapp-consent">
              <WhatsAppConsentActivationController
                t={i18n.t}
                activation={data.whatsappActivation}
              />
            </div>
            <FeaturePreferences
              snapshot={{ ...data.features, features: activationFeatures }}
              sectionId="checkout-recovery"
              headingKey="merchantFeatures.features.checkout_recovery.name"
              showDescription={false}
              t={i18n.t}
            />
          </div>
        </section>

        <section
          className="moda-recovery-panel moda-recovery-behaviour-panel"
          id="recovery-messages"
          aria-labelledby="recovery-messages-heading"
        >
          <h2 id="recovery-messages-heading">
            {i18n.t("recoverySetup.messages")}
          </h2>
          <SettingsForm revision={data.revision} intent="recovery" t={i18n.t}>
            <input
              type="hidden"
              name="selectedDiscountIds"
              value={JSON.stringify(selectedDiscountIds)}
            />
            <section
              className="moda-recovery-behaviour-section"
              aria-labelledby="recovery-offer-heading"
            >
              <div className="moda-recovery-panel-heading">
                <span className="moda-recovery-step" aria-hidden="true">
                  1
                </span>
                <div>
                  <h2 id="recovery-offer-heading">
                    {i18n.t("recoverySettings.offer.title")}
                  </h2>
                  <p>{i18n.t("merchantFeatures.discountHelp")}</p>
                </div>
              </div>

              <fieldset className="moda-recovery-offer-options">
                <legend className="moda-recovery-visually-hidden">
                  {i18n.t("recoverySettings.offer.title")}
                </legend>
                {(["NONE", "FIXED", "AI_BEST_APPLICABLE"] as const).map(
                  (mode) => (
                    <label
                      className={`moda-recovery-choice${selectedOfferMode === mode ? " is-selected" : ""}`}
                      key={mode}
                    >
                      <input
                        type="radio"
                        name="recoveryOfferMode"
                        value={mode}
                        checked={selectedOfferMode === mode}
                        onChange={() => setSelectedOfferMode(mode)}
                      />
                      <span
                        className="moda-recovery-choice-mark"
                        aria-hidden="true"
                      />
                      <span className="moda-recovery-choice-copy">
                        <strong>
                          {i18n.t(`recoverySettings.offer.${mode}`)}
                        </strong>
                        {mode === "AI_BEST_APPLICABLE" ? (
                          <small>
                            {i18n.t("recoverySettings.aiDescription")}
                          </small>
                        ) : null}
                      </span>
                    </label>
                  ),
                )}
              </fieldset>

              {selectedOfferMode === "FIXED" ? (
                <div className="moda-recovery-fixed-discounts">
                  <div className="moda-recovery-subsection-heading">
                    <h3>
                      {i18n.t("recoverySettings.offer.availableDiscounts")}
                    </h3>
                    <p aria-live="polite">
                      {i18n.t("recoverySettings.offer.selectedCount", {
                        count: selectedDiscountIds.length,
                      })}
                    </p>
                  </div>
                  {data.catalogueStatus !== "CURRENT" &&
                  data.discounts.length > 0 ? (
                    <div className="moda-recovery-inline-message" role="status">
                      <span aria-hidden="true">i</span>
                      <p>
                        {i18n.t(
                          discountCatalogueMessageKey(data.catalogueStatus),
                        )}
                      </p>
                    </div>
                  ) : null}
                  {data.discounts.length > 0 ? (
                    <div className="moda-recovery-discount-grid">
                      {data.discounts.map((discount: DiscountRow) => (
                        <label
                          aria-label={discount.title ?? discount.id}
                          key={discount.id}
                          className={`moda-recovery-discount-card${selectedDiscountIds.includes(discount.id) ? " is-selected" : ""}${!selectedDiscountIds.includes(discount.id) && selectedDiscountIds.length >= 50 ? " is-disabled" : ""}`}
                        >
                          <input
                            type="checkbox"
                            value={discount.id}
                            checked={selectedDiscountIds.includes(discount.id)}
                            aria-label={discount.title ?? discount.id}
                            disabled={
                              !selectedDiscountIds.includes(discount.id) &&
                              selectedDiscountIds.length >= 50
                            }
                            onChange={(event) => {
                              const checked = event.currentTarget.checked;
                              setSelectedDiscountIds((current) =>
                                checked
                                  ? [...current, discount.id].sort(
                                      (left, right) =>
                                        left < right
                                          ? -1
                                          : left > right
                                            ? 1
                                            : 0,
                                    )
                                  : current.filter((id) => id !== discount.id),
                              );
                            }}
                          />
                          <span
                            className="moda-recovery-choice-mark"
                            aria-hidden="true"
                          />
                          <span className="moda-recovery-discount-copy">
                            <strong>{discount.title}</strong>
                            <span className="moda-recovery-discount-meta">
                              {discount.summary ? (
                                <span>
                                  {i18n.t("recoverySettings.discount.summary", {
                                    value: discount.summary,
                                  })}
                                </span>
                              ) : null}
                              <span>
                                {i18n.t("recoverySettings.discount.method", {
                                  value: i18n.t(
                                    `recoverySettings.discount.method.${discount.method}`,
                                  ),
                                })}
                              </span>
                              {discount.singleRedeemCode ? (
                                <span>
                                  {i18n.t("recoverySettings.discount.code", {
                                    value: discount.singleRedeemCode,
                                  })}
                                </span>
                              ) : null}
                              {discount.startsAt ? (
                                <span>
                                  {i18n.t(
                                    "recoverySettings.discount.startsAt",
                                    {
                                      value: i18n.formatDateTime(
                                        discount.startsAt,
                                      ),
                                    },
                                  )}
                                </span>
                              ) : null}
                              {discount.endsAt ? (
                                <span>
                                  {i18n.t("recoverySettings.discount.endsAt", {
                                    value: i18n.formatDateTime(discount.endsAt),
                                  })}
                                </span>
                              ) : null}
                              <span>
                                {i18n.t("recoverySettings.discount.status", {
                                  value: DISCOUNT_STATUS_KEYS[
                                    discount.providerStatus
                                  ]
                                    ? i18n.t(
                                        DISCOUNT_STATUS_KEYS[
                                          discount.providerStatus
                                        ],
                                      )
                                    : discount.providerStatus,
                                })}
                              </span>
                              <span>
                                {i18n.t(
                                  "recoverySettings.discount.syncGeneration",
                                  {
                                    generation: discount.lastSeenSyncGeneration,
                                  },
                                )}
                              </span>
                              <span>
                                {i18n.t(
                                  "recoverySettings.discount.lastSyncedAt",
                                  {
                                    value: i18n.formatDateTime(
                                      discount.lastSyncedAt,
                                    ),
                                  },
                                )}
                              </span>
                              {discount.unavailableAt ? (
                                <span>
                                  {i18n.t(
                                    "recoverySettings.discount.unavailableAt",
                                    {
                                      value: i18n.formatDateTime(
                                        discount.unavailableAt,
                                      ),
                                    },
                                  )}
                                </span>
                              ) : null}
                            </span>
                          </span>
                        </label>
                      ))}
                    </div>
                  ) : (
                    <div className="moda-recovery-inline-message">
                      <span aria-hidden="true">i</span>
                      <p>
                        {i18n.t(
                          discountCatalogueMessageKey(data.catalogueStatus),
                        )}
                      </p>
                    </div>
                  )}
                </div>
              ) : null}

              {effective.recoveryOfferMode === "FIXED" &&
              data.effectiveFixedDiscount ? (
                <div className="moda-recovery-effective-value moda-recovery-effective-value-full">
                  {i18n.t("recoverySettings.effectiveFixedDiscount", {
                    value:
                      data.effectiveFixedDiscount.title ??
                      data.effectiveFixedDiscount.id,
                  })}
                </div>
              ) : null}
            </section>

            <section
              className="moda-recovery-behaviour-section"
              aria-labelledby="recovery-start-heading"
            >
              <div className="moda-recovery-panel-heading">
                <span className="moda-recovery-step" aria-hidden="true">
                  2
                </span>
                <div>
                  <h2 id="recovery-start-heading">
                    {i18n.t("recoverySettings.start.title")}
                  </h2>
                  <p>{i18n.t("recoverySettings.start.label")}</p>
                </div>
              </div>
              <div className="moda-recovery-setting-row">
                <label
                  className="moda-recovery-number-control"
                  htmlFor="recoveryDelayMinutes"
                >
                  <span>{i18n.t("recoverySettings.start.label")}</span>
                  <input
                    id="recoveryDelayMinutes"
                    type="number"
                    name="recoveryDelayMinutes"
                    min="0"
                    max="10080"
                    defaultValue={data.merchant.recoveryDelayMinutes}
                  />
                </label>
                <div className="moda-recovery-effective-value">
                  {i18n.t("recoverySettings.effective", {
                    value: effective.recoveryDelayMinutes,
                  })}
                </div>
              </div>
            </section>

            <section
              className="moda-recovery-behaviour-section"
              aria-labelledby="recovery-follow-up-heading"
            >
              <div className="moda-recovery-panel-heading">
                <span className="moda-recovery-step" aria-hidden="true">
                  3
                </span>
                <div>
                  <h2 id="recovery-follow-up-heading">
                    {i18n.t("recoverySettings.followUp.title")}
                  </h2>
                  <p>{i18n.t("recoverySettings.followUp.enable")}</p>
                </div>
              </div>

              <div className="moda-recovery-follow-up-grid">
                <label
                  className={`moda-recovery-toggle-card${followUpEnabled ? " is-selected" : ""}`}
                >
                  <input
                    type="checkbox"
                    name="followUpEnabled"
                    checked={followUpEnabled}
                    onChange={(event) =>
                      setFollowUpEnabled(event.currentTarget.checked)
                    }
                  />
                  <span className="moda-recovery-toggle" aria-hidden="true">
                    <span />
                  </span>
                  <span>{i18n.t("recoverySettings.followUp.enable")}</span>
                </label>
                <label
                  className={`moda-recovery-number-control${!followUpEnabled ? " is-disabled" : ""}`}
                  htmlFor="followUpDelayMinutes"
                >
                  <span>{i18n.t("recoverySettings.followUp.delay")}</span>
                  <input
                    id="followUpDelayMinutes"
                    type="number"
                    name="followUpDelayMinutes"
                    min="60"
                    max="10080"
                    required={followUpEnabled}
                    defaultValue={data.merchant.followUpDelayMinutes ?? ""}
                    disabled={!followUpEnabled}
                  />
                </label>
              </div>

              <div className="moda-recovery-credit-note">
                <span aria-hidden="true">i</span>
                <p>{i18n.t("recoverySettings.followUp.creditWarning")}</p>
              </div>

              <section
                className="moda-recovery-behaviour-section"
                aria-labelledby="initial-outreach-notification-heading"
              >
                <div className="moda-recovery-panel-heading">
                  <div>
                    <h2 id="initial-outreach-notification-heading">
                      {i18n.t(
                        "recoverySettings.initialOutreachNotification.title",
                      )}
                    </h2>
                    <p id="initial-outreach-notification-description">
                      {i18n.t(
                        "recoverySettings.initialOutreachNotification.description",
                      )}
                    </p>
                  </div>
                </div>
                <label
                  className={`moda-recovery-toggle-card${notifyOnInitialRecoveryOutreach ? " is-selected" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={notifyOnInitialRecoveryOutreach}
                    onChange={(event) =>
                      setNotifyOnInitialRecoveryOutreach(
                        event.currentTarget.checked,
                      )
                    }
                    aria-labelledby="initial-outreach-notification-heading"
                    aria-describedby="initial-outreach-notification-description"
                  />
                  <span className="moda-recovery-toggle" aria-hidden="true">
                    <span />
                  </span>
                  <span>
                    {i18n.t(
                      "recoverySettings.initialOutreachNotification.title",
                    )}
                  </span>
                </label>
                <input
                  type="hidden"
                  name="notifyOnInitialRecoveryOutreach"
                  value={notifyOnInitialRecoveryOutreach ? "true" : "false"}
                />
              </section>
            </section>
          </SettingsForm>
        </section>
        <div
          className="moda-recovery-settings-group"
          id="conversation-settings"
        >
          <FeaturePreferences
            snapshot={{ ...data.features, features: conversationFeatures }}
            sectionId="conversation-features"
            t={i18n.t}
          />
          <div className="moda-recovery-panel moda-recovery-ai-response-delay-panel">
            <AiResponseDelaySettings
              key={data.revision}
              revision={data.revision}
              value={data.aiResponseDelayMinutes}
              t={i18n.t}
            />
          </div>
        </div>

        <section
          className="moda-recovery-panel moda-recovery-context-panel"
          id="store-assistant-context"
          aria-labelledby="store-assistant-context-heading"
        >
          <div className="moda-recovery-panel-heading moda-recovery-context-heading">
            <div>
              <h2 id="store-assistant-context-heading">
                {i18n.t("recoverySettings.context.title")}
              </h2>
              <p>{i18n.t("recoverySettings.context.description")}</p>
            </div>
          </div>

          <div className="moda-recovery-context-list">
            <details className="moda-settings-disclosure moda-recovery-context-disclosure">
              <summary>
                <span>{i18n.t("storeProfile.title")}</span>
                <small>
                  {data.storeProfile.pendingCategory?.localizedDisplayName ??
                    data.storeProfile.activeCategory?.localizedDisplayName ??
                    i18n.t("storeProfile.none")}
                </small>
              </summary>
              <div className="moda-settings-disclosure-body moda-recovery-context-body">
                <StoreProfileSection
                  embedded
                  categories={data.storeCategories}
                  profile={data.storeProfile}
                  t={i18n.t}
                />
              </div>
            </details>

            <details className="moda-settings-disclosure moda-recovery-context-disclosure">
              <summary>
                <span>{i18n.t("merchantKnowledge.title")}</span>
                <small>
                  {i18n.t("merchantKnowledge.sourceCount", {
                    configured: data.merchantKnowledge.configuredCount,
                    max: data.merchantKnowledge.maxKnowledgeSources,
                  })}
                </small>
              </summary>
              <div className="moda-settings-disclosure-body moda-recovery-context-body moda-recovery-settings-group">
                {knowledgeFeatures.length ? (
                  <FeaturePreferences
                    snapshot={{ ...data.features, features: knowledgeFeatures }}
                    sectionId="merchant-knowledge-preference"
                    headingKey="merchantKnowledge.title"
                    showDescription={false}
                    t={i18n.t}
                  />
                ) : null}
                <MerchantKnowledgeSection
                  embedded
                  data={data.merchantKnowledge}
                  t={i18n.t}
                  formatDateTime={i18n.formatDateTime}
                />
              </div>
            </details>
          </div>
        </section>
      </div>
    </s-page>
  );
}
