// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, it, vi } from "vitest";

vi.mock("@/services/shop/merchant-request-context.server", () => ({}));
vi.mock("@/services/billing/billing.service", () => ({}));

import BillingOptionsPage from "../../app/routes/app/billing/options/route";

it("refreshes a pending Gold pack until 20 credits are available", async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-29T13:55:33Z"));

  const purchase = {
    id: "purchase-gold",
    eventHandle: "gold-top-up",
    creditsGranted: 20,
    createdAt: new Date().toISOString(),
    usageReportState: "REPORTED",
  };
  let confirmed = false;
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
      unresolvedPurchases: confirmed ? [] : [purchase],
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

  try {
    await act(() => root.render(<RouterProvider router={router} />));
    expect(host.textContent).toContain(
      "Recovery credit purchase is being confirmed",
    );

    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(loader).toHaveBeenCalledTimes(2);

    confirmed = true;
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(host.textContent).not.toContain(
      "Recovery credit purchase is being confirmed",
    );
    expect(host.querySelector(".moda-credit-summary strong")?.textContent).toBe(
      "20",
    );

    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(loader).toHaveBeenCalledTimes(3);
  } finally {
    await act(() => root.unmount());
    router.dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
