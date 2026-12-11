import { AppProvider } from "@shopify/shopify-app-react-router/react";
import { login } from "@/shopify.server";

/** @param {{ request: Request }} args */
export const loader = async ({ request }) => {
  // Reinstall reconciliation supplies the shop from the Shopify session.
  // The SDK validates the shop and redirects to Shopify's install surface.
  if (new URL(request.url).searchParams.get("shop")) {
    await login(request);
  }
  return null;
};

export default function Auth() {
  return (
    <AppProvider embedded={false}>
      <s-page heading="Open Moda Interact in Shopify">
        <s-section>
          <s-paragraph>
            Open Shopify Admin and select Moda Interact from Apps.
          </s-paragraph>
          <s-link href="https://admin.shopify.com/">Open Shopify Admin</s-link>
        </s-section>
      </s-page>
    </AppProvider>
  );
}
