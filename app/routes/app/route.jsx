import { useEffect, useRef } from "react";
import {
  Outlet,
  RouterContextProvider,
  useLoaderData,
  useLocation,
  useRevalidator,
  useRouteError,
} from "react-router";
import {
  getMerchantRequestContext,
  merchantPageContextMiddleware,
} from "@/services/shop/merchant-request-context.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";
import { apiKey } from "@/shopify.server";
import {
  assertActiveShop,
  assertSupportShop,
} from "@/services/shop/shop-access-policy";
import { resolveMerchantExperienceState } from "@/services/shop/merchant-route-access-policy";
import { readMerchantSupportUnreadCount } from "@/services/merchant-support/merchant-support.service";
import {
  merchantUiContext,
  createMerchantI18n,
  supportedUiLocale,
} from "@/utils/merchant-i18n";
import {
  readShopifyProfileLocale,
  withShopifyProfileLocale,
} from "@/utils/shopify-admin-locale.client";
import MerchantNavigation from "@/components/dashboard/MerchantNavigation";

export const middleware = [merchantPageContextMiddleware];

/** @param {{request: Request, context?: Readonly<import("react-router").RouterContextProvider>}} args */
export const loader = async ({
  request,
  context = new RouterContextProvider(),
}) => {
  const merchant = await getMerchantRequestContext({ request, context });
  const {
    shop,
    authentication: { redirect, session },
  } = merchant;
  const pathname = new URL(request.url).pathname;
  const isMerchantSupport =
    pathname === "/app/merchant-support" ||
    pathname === "/app/merchant-support/" ||
    pathname === "/app/privacy" ||
    pathname === "/app/privacy/";

  if (isMerchantSupport) {
    assertSupportShop(shop, {
      route: "/app/merchant-support",
      capability: "read-messages",
      redirectTo: "/auth/login",
    });
  } else {
    assertActiveShop(shop, {
      route: pathname,
      redirectTo: "/app/merchant-support",
      redirectInsideShopify: redirect,
    });
  }

  const support = await readMerchantSupportUnreadCount({
    shopId: shop.id,
  });
  const subscription = await merchant.readSubscription();
  const merchantExperienceState = resolveMerchantExperienceState({
    shop,
    subscription,
  });
  const merchantUi = merchantUiContext(shop, session, request);

  return {
    apiKey,
    unreadMessages: support,
    merchantUi,
    documentLanguage:
      supportedUiLocale(merchantUi.locale) ??
      supportedUiLocale(merchantUi.fallbackLocale) ??
      "en",
    merchantExperienceState,
  };
};

export default function App() {
  const {
    apiKey,
    unreadMessages,
    merchantUi,
    merchantExperienceState,
  } = useLoaderData();
  const i18n = createMerchantI18n(merchantUi);
  const { key: locationKey } = useLocation();
  const { revalidate } = useRevalidator();
  const attemptedLocale = useRef(/** @type {string | undefined} */ (undefined));

  useEffect(() => {
    const shopifyFetch = window.fetch;
    const localizedFetch = withShopifyProfileLocale(shopifyFetch.bind(window));
    window.fetch = localizedFetch;
    return () => {
      if (window.fetch === localizedFetch) window.fetch = shopifyFetch;
    };
  }, []);

  useEffect(() => {
    function refreshProfileLanguage() {
      const locale = readShopifyProfileLocale();
      if (!locale || locale === merchantUi.locale) {
        attemptedLocale.current = undefined;
      } else if (attemptedLocale.current !== locale) {
        // The initial HTML, or a retained layout, may predate the current profile language.
        attemptedLocale.current = locale;
        void revalidate();
      }
    }

    refreshProfileLanguage();
    window.addEventListener("focus", refreshProfileLanguage);
    return () => window.removeEventListener("focus", refreshProfileLanguage);
  }, [locationKey, merchantUi.locale, revalidate]);

  return (
    <AppProvider embedded apiKey={apiKey}>
      <div className="admin-brand-bar">
        <img
          className="brand-mark"
          src="/images/moda-interact-transparent-logo.jpg"
          alt={i18n.t("common.logoAlt")}
        />
      </div>
      <MerchantNavigation
        state={merchantExperienceState}
        unread={unreadMessages}
        merchantUi={merchantUi}
      />
      <Outlet />
    </AppProvider>
  );
}

// Shopify needs React Router to catch some thrown responses, so that their headers are included in the response.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

/** @param {any} headersArgs */
export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};
