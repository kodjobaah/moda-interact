// @ts-nocheck

import {
  createInternationalizationRuntime,
  normalizeTimeZone,
  validateIcuCatalogue,
} from "@modainteract/moda-interact-shared/internationalization";

import {
  CATALOGUE_KEYS,
  catalogues,
  sourceCatalogues,
  SUPPORTED_ADMIN_LOCALES,
} from "../i18n/catalogues.js";

const DEFAULT_LOCALE = "en-GB";
const DEFAULT_TIME_ZONE = "UTC";
export const SHOPIFY_ADMIN_LOCALE_HEADER = "x-moda-admin-locale";

export {
  CATALOGUE_KEYS,
  catalogues,
  sourceCatalogues,
  SUPPORTED_ADMIN_LOCALES,
};

function resolveLocale(locale) {
  if (typeof locale !== "string" || !locale.trim()) return DEFAULT_LOCALE;
  try {
    return new Intl.Locale(locale.trim()).toString();
  } catch {
    return DEFAULT_LOCALE;
  }
}

function isValidLocale(locale) {
  if (typeof locale !== "string" || !locale.trim()) return false;
  try {
    new Intl.Locale(locale.trim());
    return true;
  } catch {
    return false;
  }
}

function resolveTimeZone(timeZone) {
  if (typeof timeZone !== "string" || !timeZone.trim())
    return DEFAULT_TIME_ZONE;
  try {
    return normalizeTimeZone(timeZone);
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

function findCatalogueLocale(locale) {
  if (Object.hasOwn(catalogues, locale)) return locale;
  const { language, script } = new Intl.Locale(locale).maximize();
  const scriptLocale = `${language}-${script}`;
  if (Object.hasOwn(catalogues, scriptLocale)) return scriptLocale;
  if (Object.hasOwn(catalogues, language)) return language;
}

function resolveCatalogueLocale(locale, fallbackLocale) {
  return (
    findCatalogueLocale(locale) ??
    findCatalogueLocale(resolveLocale(fallbackLocale)) ??
    "en"
  );
}

export function createMerchantI18n({ locale, timeZone, fallbackLocale } = {}) {
  const resolvedLocale = resolveLocale(locale);
  const catalogueLocale = resolveCatalogueLocale(
    resolvedLocale,
    fallbackLocale,
  );
  validateIcuCatalogue(catalogues[catalogueLocale], CATALOGUE_KEYS, {
    locale: catalogueLocale,
  });
  const runtime = createInternationalizationRuntime({
    locale: resolvedLocale,
    catalogue: catalogues[catalogueLocale],
    timeZone: resolveTimeZone(timeZone),
  });

  return {
    ...runtime,
    catalogueLocale,
    formatMoney: (value, currency, options = {}) => {
      if (typeof currency !== "string" || !currency.trim())
        throw new Error("A currency is required to format money");
      return runtime.formatMoney(value, currency, options);
    },
    formatDateTime: (value, options = {}) =>
      runtime.formatDateTime(value, {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        ...options,
      }),
    formatDate: (value, options = {}) =>
      runtime.formatDateTime(value, {
        day: "numeric",
        month: "short",
        year: "numeric",
        ...options,
      }),
    formatTime: (value, options = {}) =>
      runtime.formatDateTime(value, {
        hour: "2-digit",
        minute: "2-digit",
        ...options,
      }),
  };
}

export function supportedUiLocale(hint) {
  if (!isValidLocale(hint)) return undefined;
  const locale = resolveLocale(hint);
  return findCatalogueLocale(locale) ? locale : undefined;
}

/** @returns {Record<string, string>} */
export function merchantUiLocaleQuery(request) {
  if (!request) return {};
  const params = new URL(request.url).searchParams;
  const locale = supportedUiLocale(params.get("locale"));
  return locale ? { locale } : {};
}

export function shopifyAdminUiLocale(request) {
  return (
    supportedUiLocale(request?.headers?.get(SHOPIFY_ADMIN_LOCALE_HEADER)) ??
    merchantUiLocaleQuery(request).locale
  );
}

export function merchantUiContext(shop, authenticatedLocale, request) {
  const merchantLocale = shop?.defaultLanguageTag;
  const sessionLocale =
    typeof authenticatedLocale === "string"
      ? authenticatedLocale
      : authenticatedLocale?.locale;
  const selectedLocale =
    shopifyAdminUiLocale(request) ??
    (isValidLocale(sessionLocale)
      ? sessionLocale
      : isValidLocale(merchantLocale)
        ? merchantLocale
        : DEFAULT_LOCALE);

  return {
    locale: resolveLocale(selectedLocale),
    timeZone: resolveTimeZone(shop?.defaultTimeZone),
    fallbackLocale: resolveLocale(shop?.defaultLanguageTag || DEFAULT_LOCALE),
  };
}

export { DEFAULT_LOCALE, DEFAULT_TIME_ZONE };
