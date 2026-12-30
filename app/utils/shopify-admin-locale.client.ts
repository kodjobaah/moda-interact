import { SHOPIFY_ADMIN_LOCALE_HEADER, supportedUiLocale } from "./merchant-i18n";

export function readShopifyProfileLocale(): string | undefined {
  const { shopify } = window as Window & {
    shopify?: { config?: { locale?: string } };
  };
  return supportedUiLocale(shopify?.config?.locale);
}

export function withShopifyProfileLocale(fetcher: typeof fetch): typeof fetch {
  return async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const url = new URL(request?.url ?? String(input), window.location.href);
    // Only React Router's same-origin embedded page requests need this hint.
    if (
      url.origin === window.location.origin &&
      (url.pathname === "/app.data" ||
        (url.pathname.startsWith("/app/") && url.pathname.endsWith(".data")))
    ) {
      const locale = readShopifyProfileLocale();
      if (locale) {
        const headers = new Headers(init?.headers ?? request?.headers);
        headers.set(SHOPIFY_ADMIN_LOCALE_HEADER, locale);
        return fetcher(input, { ...init, headers });
      }
    }
    return fetcher(input, init);
  };
}
