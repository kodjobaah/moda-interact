import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "@/shopify.server";
import { shopService } from "@/services/shop/shop.service";
import { continueShopifyReinstall } from "@/services/shop/shopify-reinstall.server";

export const loader = async (
  /** @type {import("react-router").LoaderFunctionArgs} */ { request },
) => {
  const { admin, redirect, session } = await authenticate.admin(request);

  if (admin && session) {
    // Authentication entry explicitly refreshes provider profile and provisioning.
    const shop = await shopService.resolveShopifyShop({
      admin,
      sessionShop: session.shop,
    });
    if (shop.status === "UNINSTALLED") {
      await continueShopifyReinstall(shop, session.shop, redirect);
    }
  }

  return null;
};

export const headers = (
  /** @type {import("react-router").HeadersArgs} */ headersArgs,
) => {
  return boundary.headers(headersArgs);
};
