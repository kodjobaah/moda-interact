// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, it, vi } from "vitest";

vi.mock("@/services/shop/merchant-request-context.server", () => ({}));
vi.mock("@/services/billing/billing.service", () => ({}));

import BillingOptionsPage from "../../app/routes/app/billing/options/route";

it.each([
  {
    scenario: "a recent pending Gold pack",
    openedAt: "2026-12-29T13:55:33Z",
    createdAt: "2026-12-29T13:55:33Z",
    usageReportState: "REPORTED",
    initialMessage: "Recovery credit purchase is being confirmed",
    firstRefreshMs: 15_000,
  },
  {
    scenario: "Northline Supply's older Gold pack after an Admin retry",
    openedAt: "2026-12-30T13:12:03Z",
    createdAt: "2026-12-30T13:00:39.199Z",
    usageReportState: "NEEDS_ATTENTION",
    initialMessage: "Shopify confirmation needs attention",
    firstRefreshMs: 30_000,
  },
])("refreshes $scenario until 20 credits are available", async ({
  openedAt,
  createdAt,
  usageReportState,
  initialMessage,
  firstRefreshMs,
}) => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.setSystemTime(new Date(openedAt));

  const purchase = {
    id: "purchase-gold",
    eventHandle: "gold-top-up",
    creditsGranted: 20,
    createdAt,
    usageReportState,
  };
  let confirmed = false;
  let retried = false;
  const loader = vi.fn(() => ({
    merchantUi: { locale: "en-GB", fallbackLocale: "en", timeZone: "UTC" },
    lifecycleState: "ACTIVE",
    verificationState: "ACTIVE_SUBSCRIPTION",
    commercial: {
      status: "ACTIVE_SUBSCRIPTION",
      mappingStatus: "MAPPED",
      subscription: { planHandle: "scale" },
    },
    topUp: {
      purchaseEligible: true,
      recoveryCreditOfferVerificationState: "VERIFIED",
      recoveryCreditOffers: [{ ...purchase, label: "Gold" }],
      unresolvedPurchases: confirmed
        ? []
        : [
            {
              ...purchase,
              usageReportState: retried ? "REPORTED" : usageReportState,
            },
          ],
      purchasedRecoveryCredits: { available: confirmed ? 20 : 0 },
    },
  }));
  const router = createMemoryRouter([
    {
      path: "/",
      loader,
      Component: BillingOptionsPage,
      HydrateFallback: () => null,
    },
  ]);
  const host = document.createElement("div");
  const root = createRoot(host);
  const visibility = vi.spyOn(document, "visibilityState", "get");

  try {
    await act(() => root.render(<RouterProvider router={router} />));
    expect(host.textContent).toContain(initialMessage);
    expect(host.querySelector(".moda-credit-summary strong")?.textContent).toBe(
      "0",
    );

    visibility.mockReturnValue("hidden");
    await act(() => vi.advanceTimersByTimeAsync(firstRefreshMs));
    expect(loader).toHaveBeenCalledTimes(1);

    visibility.mockReturnValue("visible");
    await act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(loader).toHaveBeenCalledTimes(2);

    retried = true;
    await act(() => vi.advanceTimersByTimeAsync(firstRefreshMs));
    expect(loader).toHaveBeenCalledTimes(3);
    expect(host.textContent).toContain(
      "Recovery credit purchase is being confirmed",
    );

    confirmed = true;
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(host.textContent).not.toContain(
      "Recovery credit purchase is being confirmed",
    );
    expect(host.querySelector(".moda-credit-summary strong")?.textContent).toBe(
      "20",
    );

    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(loader).toHaveBeenCalledTimes(4);
  } finally {
    await act(() => root.unmount());
    router.dispose();
    visibility.mockRestore();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
