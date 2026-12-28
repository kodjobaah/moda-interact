import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  settingsAccess: vi.fn(),
  loadSettingsReadContext: vi.fn(),
  loadRecoveryPolicySnapshot: vi.fn(),
  projectFeaturePreferences: vi.fn(),
  loadMerchantKnowledge: vi.fn(),
  listSelectableStoreCategories: vi.fn(),
  loadStoreProfile: vi.fn(),
  merchantUiContext: vi.fn(),
  activatePendingStoreCategoryBestEffort: vi.fn(),
}));

vi.mock("@/services/feature-preferences/access.server", () => ({
  settingsAccess: mocks.settingsAccess,
}));
vi.mock("@/services/ai-response-delay/ai-response-delay.server", () => ({
  AiResponseDelayValidationError: class AiResponseDelayValidationError extends Error {},
  saveAiResponseDelay: vi.fn(),
}));
vi.mock("@/services/feature-preferences/feature-preferences.server", () => ({
  projectFeaturePreferences: mocks.projectFeaturePreferences,
  PreferenceError: class PreferenceError extends Error {},
}));
vi.mock("@/services/recovery-policy/recovery-policy.server", () => ({
  loadRecoveryPolicySnapshot: mocks.loadRecoveryPolicySnapshot,
}));
vi.mock("@/services/merchant-knowledge/merchant-knowledge.server", () => ({
  loadMerchantKnowledge: mocks.loadMerchantKnowledge,
}));
vi.mock("@/services/store-profile/store-category.server", () => ({
  listSelectableStoreCategories: mocks.listSelectableStoreCategories,
  loadStoreProfile: mocks.loadStoreProfile,
}));
vi.mock("@/utils/merchant-i18n", () => ({
  merchantUiContext: mocks.merchantUiContext,
}));

vi.mock("@/services/feature-preferences/settings-read-context.server", () => ({
  loadSettingsReadContext: mocks.loadSettingsReadContext,
}));

vi.mock("@/services/store-profile/store-category-activation.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/store-profile/store-category-activation.server")>()),
  activatePendingStoreCategoryBestEffort: mocks.activatePendingStoreCategoryBestEffort,
}));
vi.mock("@/services/shopify-consent/consent-activation.server", () => ({
  loadConsentActivation: vi.fn(),
}));
vi.mock("@/shopify.server", () => ({ apiKey: "fixture-api-key" }));

import { loader } from "@/routes/app/recovery-settings/route";

describe("AI response delay settings loader", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.settingsAccess.mockResolvedValue({
      shop: { id: "authenticated-shop", domain: "merchant.example" },
      merchant: { authentication: { admin: {} } },
      session: { id: "session" },
      settings: { aiResponseDelayMinutes: 7 },
    });
    mocks.loadSettingsReadContext.mockResolvedValue({
      settings: { aiResponseDelayMinutes: 7 },
    });
    mocks.merchantUiContext.mockReturnValue({ locale: "en" });
    mocks.listSelectableStoreCategories.mockResolvedValue([]);
    mocks.loadStoreProfile.mockResolvedValue(null);
    mocks.loadMerchantKnowledge.mockResolvedValue(null);
    mocks.projectFeaturePreferences.mockReturnValue({
      revision: "revision",
      features: [],
    });
    mocks.loadRecoveryPolicySnapshot.mockResolvedValue({
      revision: "revision",
    });
  });

  it("returns the delay from authenticated shop settings", async () => {
    const result = await loader({
      request: new Request("https://merchant.example/app/recovery-settings"),
    } as never);

    expect(mocks.settingsAccess).toHaveBeenCalledOnce();
    expect(mocks.loadRecoveryPolicySnapshot).toHaveBeenCalledWith(
      "authenticated-shop",
      undefined,
      undefined,
      { settings: { aiResponseDelayMinutes: 7 } },
    );
    expect(result.aiResponseDelayMinutes).toBe(7);
  });

  it("publishes a stranded category for an existing active plan and reloads the profile", async () => {
    const category = { id: "apparel", displayName: "Apparel" };
    mocks.loadSettingsReadContext.mockResolvedValue({
      subscription: { status: "ACTIVE", planId: "growth" },
      settings: { aiResponseDelayMinutes: 7 },
    });
    mocks.loadStoreProfile
      .mockResolvedValueOnce({
        activeCategory: null,
        pendingCategory: category,
        pendingState: "PENDING_PUBLICATION",
        pendingSelectionGeneration: 3,
      })
      .mockResolvedValueOnce({ activeCategory: category, pendingCategory: null });
    mocks.activatePendingStoreCategoryBestEffort.mockResolvedValue({
      kind: "ACTIVATED",
      categoryId: "apparel",
      promptRevisionId: "shop-revision",
    });

    const result = await loader({
      request: new Request("https://merchant.example/app/recovery-settings"),
    } as never);

    expect(mocks.activatePendingStoreCategoryBestEffort).toHaveBeenCalledExactlyOnceWith({
      shopId: "authenticated-shop",
      stage: "recovery_settings",
      expectedPendingSelectionGeneration: 3,
    });
    expect(result.storeProfile).toMatchObject({ activeCategory: category, pendingCategory: null });
  });

  it("uses zero when the shop has no persisted settings yet", async () => {
    mocks.loadSettingsReadContext.mockResolvedValue({ settings: null });
    mocks.settingsAccess.mockResolvedValue({
      shop: { id: "authenticated-shop", domain: "merchant.example" },
      merchant: { authentication: { admin: {} } },
      session: { id: "session" },
      settings: null,
    });

    const result = await loader({
      request: new Request("https://merchant.example/app/recovery-settings"),
    } as never);

    expect(result.aiResponseDelayMinutes).toBe(0);
  });
});
