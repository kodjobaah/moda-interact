import {
  recordShopifyBootstrapFailure,
  recordShopifySdkDiagnostic,
} from "./services/observability/shopify-runtime-observability.server";
import "@shopify/shopify-app-react-router/adapters/node";
import {
  ApiVersion,
  AppDistribution,
  LogSeverity,
  shopifyApp,
} from "@shopify/shopify-app-react-router/server";
import { setAbstractFetchFunc } from "@shopify/shopify-api/runtime";
import { RequestedTokenType } from "@shopify/shopify-api";
import { createDefaultShopifyPlatformConfigurationService } from "./services/platform-configuration/composition.server";
import { shopifyOfflineCoordination } from "./services/shopify-offline-coordination.server";
import {
  getShopifySessionBinding,
  withoutShopifySession,
} from "./services/shopify-session-storage.server";

// React Router's Node ESM server import waits for top-level await before any
// route module can receive the synchronous Shopify authentication exports.
// A missing, revoked or undecryptable OAuth record rejects module evaluation
// and fails closed before the HTTP server can accept authenticated requests.
/** @type {import("./services/platform-configuration/contracts.server").ShopifyOAuthCredentials | undefined} */
let oauth = undefined;
/** @type {ReturnType<typeof shopifyApp>} */
let shopify;
/** @type {"oauth_configuration" | "sdk_construction"} */
let bootstrapStage = "oauth_configuration";
try {
  oauth =
    await createDefaultShopifyPlatformConfigurationService().requireShopifyOAuthCredentials();
  bootstrapStage = "sdk_construction";
  const credentials = oauth;
  setAbstractFetchFunc(shopifyOfflineCoordination.fetch);
  shopify = shopifyApp({
    apiKey: oauth.apiKey,
    apiSecretKey: oauth.apiSecret,
    apiVersion: ApiVersion.July26,
    scopes: process.env.SCOPES?.split(","),
    appUrl: process.env.SHOPIFY_APP_URL || "",
    authPathPrefix: "/auth",
    sessionStorage: shopifyOfflineCoordination.sessionStorage,
    distribution: AppDistribution.AppStore,
    logger: {
      level: LogSeverity.Debug,
      httpRequests: false,
      log: (severity, message) =>
        recordShopifySdkDiagnostic({
          severity,
          message,
          sensitiveValues: [credentials.apiKey, credentials.apiSecret],
          redactEntireMessage: Boolean(getShopifySessionBinding()),
        }),
    },
    future: {
      expiringOfflineAccessTokens: true,
    },
    ...(process.env.SHOP_CUSTOM_DOMAIN
      ? { customShopDomains: [process.env.SHOP_CUSTOM_DOMAIN] }
      : {}),
  });
} catch (error) {
  recordShopifyBootstrapFailure({
    error,
    stage: bootstrapStage,
    sensitiveValues: oauth ? [oauth.apiKey, oauth.apiSecret] : [],
  });
  throw error;
}

const coordinatedAuthenticate = Object.freeze({
  ...shopify.authenticate,
  admin: authenticateAdmin,
  webhook: authenticateWebhook,
  public: Object.freeze({
    ...shopify.authenticate.public,
    appProxy: authenticateAppProxy,
  }),
});
const coordinatedUnauthenticated = Object.freeze({
  ...shopify.unauthenticated,
  admin: unauthenticatedAdmin,
});
const shopifyFacade = Object.freeze({
  ...shopify,
  authenticate: coordinatedAuthenticate,
  unauthenticated: coordinatedUnauthenticated,
  sessionStorage: shopifyOfflineCoordination.sessionStorage,
});

/** @param {Request} request */
function authenticateAdmin(request) {
  return shopifyOfflineCoordination.withAdminAuthentication(request, () =>
    shopify.authenticate.admin(request),
  );
}

/** @param {Request} request */
export async function authenticatePrivacyOwner(request) {
  const { session, sessionToken } = await authenticateAdmin(request);
  const bearer = /^Bearer (\S+)$/i.exec(
    request.headers.get("authorization") ?? "",
  )?.[1];
  if (
    !bearer ||
    !sessionToken?.sub ||
    !oauth ||
    !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(session.shop)
  )
    return null;

  // This per-user exchange consumes only the owner identity, without touching
  // the installation's coordinated offline token or persisting an online token.
  try {
    const response = await fetch(
      `https://${session.shop}/admin/oauth/access_token`,
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          client_id: oauth.apiKey,
          client_secret: oauth.apiSecret,
          grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
          subject_token: bearer,
          subject_token_type: "urn:ietf:params:oauth:token-type:id_token",
          requested_token_type: RequestedTokenType.OnlineAccessToken,
        }),
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("Shopify did not verify the online session.");
    }
    const { associated_user: user } = await response.json();
    if (user?.account_owner !== true || String(user.id) !== sessionToken.sub)
      return null;
    return { domain: session.shop, userId: sessionToken.sub };
  } catch {
    throw new Response(null, {
      status: 503,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
}
/** @param {Request} request */
function authenticateWebhook(request) {
  return shopifyOfflineCoordination.withWebhookAuthentication(request, () =>
    shopify.authenticate.webhook(request),
  );
}
/**
 * The SDK verifies the signature before loading a session. Shop removal
 * webhooks use the signed payload even after Shopify revokes the session.
 * @param {Request} request
 * @param {"APP_UNINSTALLED" | "SHOP_REDACT"} expectedTopic
 */
export async function authenticateShopLifecycleWebhook(request, expectedTopic) {
  const context = await withoutShopifySession(() =>
    shopify.authenticate.webhook(request),
  );
  if (context.topic !== expectedTopic)
    throw new Response(null, { status: 400 });
  return context;
}

/** @param {Request} request */
function authenticateAppProxy(request) {
  return shopifyOfflineCoordination.withAppProxyAuthentication(request, () =>
    shopify.authenticate.public.appProxy(request),
  );
}

/** @param {string} integrationDomain */
function unauthenticatedAdmin(integrationDomain) {
  return shopifyOfflineCoordination.withUnauthenticatedAdmin(
    integrationDomain,
    () => shopify.unauthenticated.admin(integrationDomain),
  );
}

export default shopifyFacade;
export const apiVersion = ApiVersion.July26;
// Stable, non-secret Shopify application identity for tenant-scoped dedupe keys.
export const apiKey = oauth.apiKey;
export const addDocumentResponseHeaders =
  shopifyFacade.addDocumentResponseHeaders;
export const authenticate = shopifyFacade.authenticate;
export const unauthenticated = shopifyFacade.unauthenticated;
export const login = shopifyFacade.login;
export const registerWebhooks = shopifyFacade.registerWebhooks;
export const sessionStorage = shopifyFacade.sessionStorage;
