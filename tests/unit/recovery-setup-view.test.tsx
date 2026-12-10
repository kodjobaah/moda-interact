import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import RecoverySetupView from "@/routes/app/setup/RecoverySetupView";
import en from "@/i18n/locales/en.json";

const plus = en["recoverySettings.whatsappConsent.plusBody"];
const cart = en["recoverySettings.whatsappConsent.cartBody"];
const drawer = en["recoverySetup.drawer"];

it.each([
  ["plus_checkout", plus, [cart, drawer]],
  ["non_plus_cart", cart, [plus]],
  [
    "unknown",
    en["recoverySettings.whatsappConsent.unknownPlan"],
    [plus, cart, drawer],
  ],
] as const)(
  "only shows applicable consent guidance for %s",
  (placement, visible, hidden) => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <RecoverySetupView
          placement={placement}
          merchantUi={{ locale: "en", timeZone: "UTC", fallbackLocale: "en" }}
        />
      </MemoryRouter>,
    );
    const renderedText = html
      .replaceAll("&#x27;", "'")
      .replaceAll("&amp;", "&");
    expect(renderedText).toContain(visible);
    for (const guidance of hidden) expect(renderedText).not.toContain(guidance);
    if (placement === "non_plus_cart") {
      expect(html).toContain("1. Add consent to the cart page");
      expect(html).toContain("2. Enable consent in the cart drawer");
      expect(html).toContain('data-shopify-editor-icon="sections"');
      expect(html).toContain('data-shopify-editor-icon="app-embeds"');
      expect(html).toContain("Add block → Apps tab → WhatsApp consent");
      expect(html).toContain(drawer);
    } else {
      expect(html).not.toContain("data-shopify-editor-icon");
    }
    expect(html).toContain("/app/recovery-settings#checkout-recovery");
    expect(html).toContain("/app/recovery-settings#recovery-offer-heading");
  },
);
