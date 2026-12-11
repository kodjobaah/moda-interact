import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import {
  createMerchantI18n,
  SUPPORTED_ADMIN_LOCALES,
  sourceCatalogues,
} from "../../app/utils/merchant-i18n";
import WhatsAppCustomerConsent, {
  type WhatsAppConsentActivation,
} from "../../app/routes/app/recovery-settings/WhatsAppCustomerConsent";

const keys = [
  "title",
  "marketing",
  "noConsentTitle",
  "noConsent",
  "unavailable",
  "stopTitle",
  "stop",
  "plusTitle",
  "statusCheckoutActive",
  "plusActiveBody",
  "plusManage",
  "plusBody",
  "plusVerify",
  "cartTitle",
  "cartBody",
  "cartActiveTitle",
  "cartActiveBody",
  "cartVerify",
  "cartOpenEditor",
  "proxyTitle",
  "proxyBody",
  "proxyRules",
  "returningTitle",
  "returning",
  "unknownPlanTitle",
  "unknownPlan",
  "statusActive",
  "statusInactive",
  "statusUnsupported",
  "statusUnavailable",
  "statusUnverified",
  "activationAction",
  "activationRestore",
  "activationPreparing",
  "activationFailed",
  "activationOpenEditor",
  "statusCheckoutInactive",
].map((suffix) => `recoverySettings.whatsappConsent.${suffix}`);

const nonPlusActivation: WhatsAppConsentActivation = {
  placement: "non_plus_cart",
  cartStatus: "inactive",
  plusStatus: "unsupported",
  gateState: "disabled",
  setupPhase: "never",
  checkoutEditorUrl: null,
  cartThemeEditorUrl:
    "https://merchant.myshopify.com/admin/themes/current/editor?template=cart",
  appProxyDefaultRoot: "/apps/moda-consent",
};

function render(
  locale: string,
  activation: WhatsAppConsentActivation = nonPlusActivation,
) {
  const i18n = createMerchantI18n({
    locale,
    fallbackLocale: "en",
    timeZone: "UTC",
  });
  return renderToStaticMarkup(
    createElement(WhatsAppCustomerConsent, { t: i18n.t, activation }),
  );
}

describe("WhatsApp Customer Consent guidance (ARCH-045, superseded placement setup by ARCH-077 S005)", () => {
  it("shows consent activation before the recovery settings form", async () => {
    const view = await readFile(
      new URL(
        "../../app/routes/app/recovery-settings/RecoverySettingsView.tsx",
        import.meta.url,
      ),
      "utf8",
    );
    expect(view).toMatch(
      /<WhatsAppConsentActivationController\s+t=\{i18n.t\}\s+activation=\{data.whatsappActivation\}\s*\/>/,
    );
    const recoveryForm = view.indexOf("<SettingsForm");
    expect(recoveryForm).toBeGreaterThan(0);
    expect(view.indexOf("<WhatsAppConsentActivationController")).toBeLessThan(
      recoveryForm,
    );
    const html = render("en");
    expect(html).toContain(
      'aria-labelledby="recovery-whatsapp-consent-heading"',
    );
    expect(html).toContain('id="recovery-whatsapp-consent-heading"');
    expect(html).toContain("WhatsApp Customer Consent");
    expect(html).not.toMatch(/<(input|form|select)\b/i);
    expect(html).toContain('data-consent-card="cart-block"');
    expect(html).toContain("Activate WhatsApp Consent");
    expect((html.match(/<button\b/g) ?? []).length).toBe(1);
  });

  it("replaces Shopify-native WhatsApp opt-in instructions with Moda placement activation", () => {
    const html = render("en");
    expect(html).not.toContain("help.shopify.com");
    expect(html).toContain("theme editor");
    expect(html).toContain("Activate WhatsApp Consent");
    // The destination is returned only after an authenticated activation POST.
    expect(html).not.toContain(
      'href="https://merchant.myshopify.com/admin/themes/current/editor?template=cart"',
    );
    expect(html).not.toContain('data-consent-card="plus-checkout"');
  });

  it("shows the verified Plus checkout and its management link without setup guidance", () => {
    const checkoutEditorUrl =
      "https://merchant.myshopify.com/admin/settings/checkout/editor";
    const html = render("en", {
      ...nonPlusActivation,
      placement: "plus_checkout",
      plusStatus: "active",
      checkoutEditorUrl,
    });
    expect(html).toContain("Active on your checkout");
    expect(html).toContain("Customers can opt in");
    expect(html).toContain("Manage in checkout editor");
    expect(html).toContain(`href="${checkoutEditorUrl}"`);
    expect(html).not.toContain("Manage in theme editor");
    expect(html).not.toContain("moda-whatsapp-checkout-consent");
    expect(html).not.toContain("After saving");
  });

  it("explains the Plus checkout editor Add block and Save step without claiming automatic activation", () => {
    const html = render("en", {
      ...nonPlusActivation,
      placement: "plus_checkout",
      cartStatus: "unsupported",
      plusStatus: "unverified",
      checkoutEditorUrl:
        "https://merchant.myshopify.com/admin/settings/checkout/editor?page=checkout&context=apps",
    });
    expect(html).toContain("moda-whatsapp-checkout-consent");
    expect(html).toContain("Save");
    expect(html).toContain("cannot add it automatically");
    expect(html).toContain("not already present");
    expect(html).not.toContain("It renders automatically");
  });

  it("does not mistake tracking or a phone number for messaging opt-in, and keeps STOP authoritative", () => {
    const html = render("en");
    expect(html).toContain(
      "marketing messages, not order confirmations or utility updates",
    );
    expect(html).toContain(
      "Collecting a phone number or accepting Shopify Customer Privacy tracking consent is not WhatsApp marketing consent",
    );
    expect(html).toContain(
      "a later Shopify consent grant cannot override this STOP",
    );
    expect(html).toContain("without writing anything");
    expect(html).toContain(
      "reminders always follow the permission stored at send time",
    );
    expect(html).not.toContain("consent-triggered retry");
  });

  it("fully translates every guidance key in all 20 merchant locales without English fallback", () => {
    expect(SUPPORTED_ADMIN_LOCALES).toHaveLength(20);
    const catalogues = sourceCatalogues as Record<
      string,
      Record<string, string>
    >;
    for (const locale of SUPPORTED_ADMIN_LOCALES) {
      for (const key of keys) {
        expect(typeof catalogues[locale][key], `${locale}: ${key}`).toBe(
          "string",
        );
        expect(catalogues[locale][key].trim().length).toBeGreaterThan(0);
        if (locale !== "en") {
          expect(
            catalogues[locale][key],
            `${locale}: ${key} untranslated`,
          ).not.toBe(catalogues.en[key]);
        }
      }
      const html = render(locale);
      expect(html).toContain(
        catalogues[locale]["recoverySettings.whatsappConsent.title"],
      );
      const activeHtml = render(locale, {
        ...nonPlusActivation,
        cartStatus: "active",
        cartBlockPresence: "enabled",
        gateState: "enabled",
        setupPhase: "active",
      });
      expect(activeHtml).toContain(
        catalogues[locale]["recoverySettings.whatsappConsent.cartActiveTitle"],
      );
      expect(activeHtml).toContain(
        catalogues[locale]["recoverySettings.whatsappConsent.cartActiveBody"],
      );
      // The compact S005 panel renders STOP guidance inside a details section,
      // not the legacy standalone STOP heading. React escapes apostrophes in text.
      expect(html.replaceAll("&#x27;", "'")).toContain(
        catalogues[locale]["recoverySettings.whatsappConsent.stop"],
      );
    }
  });
});
