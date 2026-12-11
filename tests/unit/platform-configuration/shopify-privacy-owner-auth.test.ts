import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { admin } = vi.hoisted(() => ({ admin: vi.fn() }));

vi.mock("@shopify/shopify-app-react-router/adapters/node", () => ({}));
vi.mock("@shopify/shopify-app-react-router/server", () => ({
  ApiVersion: { July26: "2026-07" },
  AppDistribution: { AppStore: "app-store" },
  LogSeverity: { Debug: 0 },
  shopifyApp: () => ({ authenticate: { admin }, unauthenticated: {} }),
}));
vi.mock("@shopify/shopify-api/runtime", () => ({
  setAbstractFetchFunc: vi.fn(),
}));
vi.mock("@/services/shopify-offline-coordination.server", () => ({
  shopifyOfflineCoordination: {
    withAdminAuthentication: (_request: Request, authenticate: () => unknown) =>
      authenticate(),
  },
}));
vi.mock("@/services/shopify-session-storage.server", () => ({
  getShopifySessionBinding: vi.fn(),
}));
vi.mock("@/services/platform-configuration/composition.server", () => ({
  createDefaultShopifyPlatformConfigurationService: () => ({
    requireShopifyOAuthCredentials: async () => ({
      apiKey: "fixture-key",
      apiSecret: "fixture-secret",
    }),
  }),
}));

import { authenticatePrivacyOwner } from "@/shopify.server";

function ownerRequest() {
  return new Request("https://moda.example/app/privacy/requests", {
    headers: { Authorization: "Bearer fixture-id-token" },
  });
}

describe("Shopify online ownership verification", () => {
  beforeEach(() => {
    admin.mockReset().mockResolvedValue({
      session: { shop: "owner.myshopify.com" },
      sessionToken: { sub: "77" },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("exchanges the authenticated user's token and returns only the verified owner identity", async () => {
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        access_token: "fixture-online-token",
        associated_user: { id: 77, account_owner: true },
      }),
    );
    vi.stubGlobal("fetch", fetch);
    await expect(authenticatePrivacyOwner(ownerRequest())).resolves.toEqual({
      domain: "owner.myshopify.com",
      userId: "77",
    });
    expect(fetch).toHaveBeenCalledWith(
      "https://owner.myshopify.com/admin/oauth/access_token",
      expect.objectContaining({ method: "POST", redirect: "error" }),
    );
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
      subject_token: "fixture-id-token",
      requested_token_type:
        "urn:shopify:params:oauth:token-type:online-access-token",
    });
  });

  it.each([
    { id: 77, account_owner: false },
    { id: 88, account_owner: true },
  ])("rejects an unauthorized association %#", async (associated_user) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ associated_user })),
    );
    await expect(authenticatePrivacyOwner(ownerRequest())).resolves.toBeNull();
  });
});
