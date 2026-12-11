import { beforeEach, describe, expect, it, vi } from "vitest";

const { login } = vi.hoisted(() => ({ login: vi.fn() }));
vi.mock("../../../app/shopify.server", () => ({ login }));

const route = await import("../../../app/routes/auth/login/route");

beforeEach(() => vi.resetAllMocks());

describe("Shopify login fallback", () => {
  it("keeps direct visitors on the Shopify Admin guidance", async () => {
    await expect(
      route.loader({ request: new Request("https://app.example/auth/login") }),
    ).resolves.toBeNull();
    expect(login).not.toHaveBeenCalled();
    expect(route).not.toHaveProperty("action");
  });

  it("preserves the Shopify redirect for a reconnect with a known shop", async () => {
    const request = new Request(
      "https://app.example/auth/login?shop=merchant.myshopify.com",
    );
    const response = new Response(null, {
      status: 302,
      headers: {
        Location: "https://admin.shopify.com/store/merchant/oauth/install",
      },
    });
    login.mockRejectedValueOnce(response);

    await expect(route.loader({ request })).rejects.toBe(response);
    expect(login).toHaveBeenCalledWith(request);
  });

  it("falls back to Shopify Admin guidance when the SDK rejects a shop value", async () => {
    login.mockResolvedValueOnce({ shop: "InvalidShop" });
    await expect(
      route.loader({
        request: new Request("https://app.example/auth/login?shop=invalid"),
      }),
    ).resolves.toBeNull();
  });
});
