import { type RouteConfig, index, route } from "@react-router/dev/routes";

/**
 * Explicit route ownership for Moda Interact.
 *
 * - Embedded UI pages under /app are children of the App layout.
 * - Transition/resource endpoints that must not execute App/Billing UI parent
 *   loaders are independent top-level routes.
 * - Webhooks and health endpoints are independent resource routes.
 */
export default [
  index("./routes/public/home/route.jsx"),
  route("privacy", "./routes/public/privacy/route.tsx"),

  route("shopify/consent/*", "./routes/shopify/consent/route.ts"),
  route(
    "shopify/checkout/receipt",
    "./routes/shopify/checkout-receipt/route.ts",
  ),

  route("health", "./routes/system/health/route.ts"),
  route("ready", "./routes/system/ready/route.ts"),
  route("telemetry-probe", "./routes/system/telemetry-probe/route.ts"),

  route("auth/login", "./routes/auth/login/route.jsx"),
  route("auth/*", "./routes/auth/catchall/route.jsx"),

  route("app", "./routes/app/route.jsx", [
    index("./routes/app/home/route.jsx"),
    route("recoveries/:recoveryId", "./routes/app/recovery-detail/route.tsx"),
    route("recoveries", "./routes/app/recoveries/route.tsx"),
    route("usage", "./routes/app/usage/route.jsx"),
    route("promotions", "./routes/app/promotions/route.tsx"),
    route("features", "./routes/app/features/route.tsx"),
    route("recovery-settings", "./routes/app/recovery-settings/route.tsx"),
    route("setup", "./routes/app/setup/route.tsx"),
    route("merchant-support", "./routes/app/merchant-support/route.jsx"),
    route("privacy", "./routes/app/privacy/route.tsx"),
    route("billing/options", "./routes/app/billing/options/route.tsx"),
    route(
      "billing/recovery-credit-purchases",
      "./routes/app/billing/recovery-credit-purchases/route.tsx",
    ),
  ]),

  route("app/privacy/requests", "./routes/app/privacy/requests.ts"),

  route(
    "app/recoveries/:recoveryId/messages",
    "./routes/app/recovery-detail/messages.ts",
  ),
  route(
    "app/recoveries/:recoveryId/related",
    "./routes/app/recovery-detail/related.ts",
  ),
  route(
    "app/recoveries/:recoveryId/cycles",
    "./routes/app/recovery-detail/cycles.ts",
  ),
  route(
    "app/recoveries/:recoveryId/control",
    "./routes/app/recovery-detail/control.ts",
  ),
  route(
    "app/recoveries/:recoveryId/commands",
    "./routes/app/recovery-detail/commands.ts",
  ),
  route(
    "app/recoveries/:recoveryId/translation",
    "./routes/app/recovery-detail/translation.ts",
  ),
  route(
    "app/recoveries/:recoveryId/commands/:commandId",
    "./routes/app/recovery-detail/command-status.ts",
  ),
  route("app/settings-save", "./routes/app/settings-save/route.ts"),
  route("app/consent-activate", "./routes/app/consent-activate/route.ts"),
  route(
    "app/merchant-knowledge/source",
    "./routes/app/merchant-knowledge/source/route.ts",
  ),
  route(
    "app/merchant-knowledge/reorder",
    "./routes/app/merchant-knowledge/reorder/route.ts",
  ),
  route(
    "app/merchant-knowledge/refresh",
    "./routes/app/merchant-knowledge/refresh/route.ts",
  ),
  route(
    "app/merchant-knowledge/delete",
    "./routes/app/merchant-knowledge/delete/route.ts",
  ),
  route(
    "app/merchant-knowledge/upload-intent",
    "./routes/app/merchant-knowledge/upload-intent/route.ts",
  ),
  route(
    "app/merchant-knowledge/upload-finalize",
    "./routes/app/merchant-knowledge/upload-finalize/route.ts",
  ),
  route(
    "app/merchant-knowledge/upload-failure",
    "./routes/app/merchant-knowledge/upload-failure/route.ts",
  ),
  route(
    "app/merchant-knowledge/reprocess",
    "./routes/app/merchant-knowledge/reprocess/route.ts",
  ),
  route(
    "app/store-profile/category",
    "./routes/app/store-profile/category/route.ts",
  ),
  route("app/onboarding/resume", "./routes/app/onboarding/resume/route.ts"),
  route("app/reinstalling", "./routes/app/reinstalling/route.jsx"),
  route("app/billing/select", "./routes/app/billing/select/route.jsx"),
  route("app/billing/callback", "./routes/app/billing/callback/route.tsx"),
  route("app/billing/status", "./routes/app/billing/status/route.ts"),
  route("app/pending-recoveries", "./routes/app/pending-recoveries/route.jsx"),

  route("webhooks", "./routes/webhooks/root/route.jsx"),
  route(
    "webhooks/app/scopes_update",
    "./routes/webhooks/app/scopes-update/route.jsx",
  ),
  route(
    "webhooks/app/uninstalled",
    "./routes/webhooks/app/uninstalled/route.jsx",
  ),
  route(
    "webhooks/customers/data_request",
    "./routes/webhooks/customers/data-request/route.jsx",
  ),
  route(
    "webhooks/customers/redact",
    "./routes/webhooks/customers/redact/route.jsx",
  ),
  route("webhooks/shop/redact", "./routes/webhooks/shop/redact/route.jsx"),
] satisfies RouteConfig;
