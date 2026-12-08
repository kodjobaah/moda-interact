import { describe, expect, it } from "vitest";

import {
  canAccessMerchantSurface,
  getMerchantDeniedRedirect,
  getMerchantNavigation,
  MERCHANT_EXPERIENCE_STATES,
  MERCHANT_SURFACES,
  resolveMerchantExperienceState,
} from "../../app/services/shop/merchant-route-access-policy";

const activeShop = { status: "ACTIVE", onboardingCompleted: true };

const inputFor = (state: string) => {
  if (state === "REINSTALLING")
    return { shop: { status: "UNINSTALLED", reinstallPendingAt: new Date() } };
  if (state === "SUPPORT_ONLY") return { shop: { status: "SUSPENDED" } };
  if (state === "SIGNED_OUT") return { shop: { status: "UNINSTALLED" } };
  if (state === "ONBOARDING")
    return {
      shop: { ...activeShop, onboardingCompleted: false },
      subscription: { status: "NO_CONTRACT" },
    };
  if (state === "POST_CONTRACT")
    return {
      shop: activeShop,
      subscription: {
        status: "NO_CONTRACT",
        lastProviderLifecycleState: "CANCELED",
      },
    };
  const subscription = state === "ACTIVE" ? "ACTIVE" : state;
  return {
    shop: activeShop,
    subscription: { status: subscription },
  };
};

describe("merchant route access policy", () => {
  it.each(MERCHANT_EXPERIENCE_STATES)("resolves %s", (state) => {
    expect(resolveMerchantExperienceState(inputFor(state))).toBe(state);
  });

  it("gives onboarding precedence over subscription state", () => {
    expect(
      resolveMerchantExperienceState({
        shop: { ...activeShop, onboardingCompleted: false },
        subscription: { status: "ACTIVE" },
      }),
    ).toBe("ONBOARDING");
  });

  it("distinguishes never-subscribed NO_CONTRACT from a verified ended subscription", () => {
    expect(
      resolveMerchantExperienceState({
        shop: activeShop,
        subscription: {
          status: "NO_CONTRACT",
          lastProviderLifecycleState: null,
        },
      }),
    ).toBe("NO_CONTRACT");
    expect(
      resolveMerchantExperienceState({
        shop: activeShop,
        subscription: {
          status: "NO_CONTRACT",
          lastProviderLifecycleState: "CANCELED",
        },
      }),
    ).toBe("POST_CONTRACT");
  });

  it("resolves missing and unmapped subscription states to billing attention", () => {
    expect(
      resolveMerchantExperienceState({
        shop: activeShop,
      }),
    ).toBe("BILLING_ATTENTION");
    expect(
      resolveMerchantExperienceState({
        shop: activeShop,
        subscription: { status: "UNMAPPED" },
      }),
    ).toBe("BILLING_ATTENTION");
    expect(
      resolveMerchantExperienceState({
        shop: activeShop,
        subscription: { status: "SYNC_ERROR" },
      }),
    ).toBe("BILLING_ATTENTION");
  });

  it.each(MERCHANT_EXPERIENCE_STATES)(
    "has an explicit decision for every surface in %s",
    (state) => {
      expect(
        MERCHANT_SURFACES.every(
          (surface) =>
            typeof canAccessMerchantSurface(state, surface) === "boolean",
        ),
      ).toBe(true);
    },
  );

  it("matches the exact lifecycle matrix without restoring onboarding billing", () => {
    const expected = {
      SIGNED_OUT: [],
      REINSTALLING: ["SUPPORT"],
      SUPPORT_ONLY: ["SUPPORT"],
      ONBOARDING: ["HOME", "SUPPORT", "PLAN_SELECT"],
      ACTIVE: [
        "HOME",
        "USAGE",
        "BILLING_OPTIONS",
        "BILLING_PURCHASE_HISTORY",
        "PROMOTIONS",
        "RECOVERY_SETTINGS",
        "RECOVERY_HISTORY",
        "SUPPORT",
        "PLAN_SELECT",
        "PENDING_RECOVERIES",
      ],
      NO_CONTRACT: [
        "HOME",
        "USAGE",
        "BILLING_OPTIONS",
        "BILLING_PURCHASE_HISTORY",
        "RECOVERY_HISTORY",
        "SUPPORT",
        "PLAN_SELECT",
      ],
      POST_CONTRACT: [
        "HOME",
        "USAGE",
        "BILLING_OPTIONS",
        "BILLING_PURCHASE_HISTORY",
        "RECOVERY_HISTORY",
        "SUPPORT",
        "PLAN_SELECT",
        "PENDING_RECOVERIES",
      ],
      FROZEN: [
        "HOME",
        "USAGE",
        "BILLING_OPTIONS",
        "BILLING_PURCHASE_HISTORY",
        "RECOVERY_HISTORY",
        "SUPPORT",
      ],
      BILLING_ATTENTION: [
        "HOME",
        "USAGE",
        "BILLING_OPTIONS",
        "BILLING_PURCHASE_HISTORY",
        "RECOVERY_HISTORY",
        "SUPPORT",
        "PLAN_SELECT",
      ],
    };
    for (const state of MERCHANT_EXPERIENCE_STATES) {
      expect(
        MERCHANT_SURFACES.filter((surface) =>
          canAccessMerchantSurface(state, surface),
        ),
      ).toEqual(expected[state]);
    }
  });

  it.each([
    ["REINSTALLING", "USAGE", "/app/reinstalling"],
    ["SUPPORT_ONLY", "BILLING_OPTIONS", "/app/merchant-support"],
    ["SIGNED_OUT", "HOME", "/auth/login"],
    ["ONBOARDING", "USAGE", "/app"],
    ["NO_CONTRACT", "PROMOTIONS", "/app"],
    ["POST_CONTRACT", "PROMOTIONS", "/app"],
    ["FROZEN", "PLAN_SELECT", "/app/billing/options"],
    ["FROZEN", "PROMOTIONS", "/app"],
    ["BILLING_ATTENTION", "PENDING_RECOVERIES", "/app"],
  ] as const)(
    "returns the denial destination for %s/%s",
    (state, surface, destination) => {
      expect(getMerchantDeniedRedirect(state, surface)).toBe(destination);
    },
  );

  it("returns stable ordered navigation that never advertises a denied surface", () => {
    expect(getMerchantNavigation("ONBOARDING")).toEqual([
      { id: "home", href: "/app" },
      { id: "support", href: "/app/merchant-support" },
    ]);
    expect(getMerchantNavigation("ACTIVE")).toHaveLength(7);
    expect(getMerchantNavigation("SUPPORT_ONLY")).toEqual([
      { id: "support", href: "/app/merchant-support" },
    ]);
    expect(getMerchantNavigation("REINSTALLING")).toEqual([
      { id: "support", href: "/app/merchant-support" },
    ]);
    expect(getMerchantNavigation("SUPPORT_ONLY")).toEqual([
      { id: "support", href: "/app/merchant-support" },
    ]);
    expect(getMerchantNavigation("REINSTALLING")).toEqual([
      { id: "support", href: "/app/merchant-support" },
    ]);
  });

  it("uses Recovery Settings as the only feature-preference merchant surface", () => {
    expect(MERCHANT_SURFACES).not.toContain("FEATURES");
    expect(getMerchantNavigation("ACTIVE")).not.toContainEqual(
      expect.objectContaining({ href: "/app/features" }),
    );
    expect(getMerchantNavigation("ACTIVE")).toContainEqual({
      id: "recoverySettings",
      href: "/app/recovery-settings",
    });
  });

  it.each([
    ["SIGNED_OUT", []],
    ["REINSTALLING", ["/app/merchant-support"]],
    ["SUPPORT_ONLY", ["/app/merchant-support"]],
    ["ONBOARDING", ["/app", "/app/merchant-support"]],
    [
      "ACTIVE",
      [
        "/app",
        "/app/recoveries",
        "/app/billing/options",
        "/app/promotions",
        "/app/merchant-support",
        "/app/recovery-settings",
        "/app/setup",
      ],
    ],
    [
      "NO_CONTRACT",
      [
        "/app",
        "/app/recoveries",
        "/app/billing/options",
        "/app/merchant-support",
      ],
    ],
    [
      "POST_CONTRACT",
      [
        "/app",
        "/app/recoveries",
        "/app/billing/options",
        "/app/merchant-support",
      ],
    ],
    [
      "FROZEN",
      [
        "/app",
        "/app/recoveries",
        "/app/billing/options",
        "/app/merchant-support",
      ],
    ],
    [
      "BILLING_ATTENTION",
      [
        "/app",
        "/app/recoveries",
        "/app/billing/options",
        "/app/merchant-support",
      ],
    ],
  ] as const)(
    "returns the complete ordered navigation for %s",
    (state, hrefs) => {
      expect(getMerchantNavigation(state).map((item) => item.href)).toEqual(
        hrefs,
      );
      expect(
        getMerchantNavigation(state).every((item) =>
          item.id === "home"
            ? canAccessMerchantSurface(state, "HOME")
            : item.id === "recoveries"
              ? canAccessMerchantSurface(state, "RECOVERY_HISTORY")
              : item.id === "billing"
                ? canAccessMerchantSurface(state, "BILLING_OPTIONS")
                : item.id === "promotions"
                  ? canAccessMerchantSurface(state, "PROMOTIONS")
                  : item.id === "recoverySettings" || item.id === "setup"
                    ? canAccessMerchantSurface(state, "RECOVERY_SETTINGS")
                    : canAccessMerchantSurface(state, "SUPPORT"),
        ),
      ).toBe(true);
    },
  );
});
