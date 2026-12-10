export default function ConsentEditorInstructions({
  placement,
  t,
}: {
  placement: "cart-page" | "cart-drawer";
  t: (key: string) => string;
}) {
  const isCartPage = placement === "cart-page";

  return (
    <>
      <p className="moda-recovery-consent-editor-step">
        <svg
          data-shopify-editor-icon={isCartPage ? "sections" : "app-embeds"}
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          {isCartPage ? (
            <>
              <rect
                x="4"
                y="3"
                width="16"
                height="18"
                rx="3"
                strokeDasharray="2 3"
              />
              <rect x="4" y="8.5" width="16" height="7" rx="1.5" />
            </>
          ) : (
            <>
              <rect x="3" y="3" width="7" height="7" rx="1.5" />
              <rect x="3" y="14" width="7" height="7" rx="1.5" />
              <rect x="14" y="14" width="7" height="7" rx="1.5" />
              <path d="M17.5 3v7M14 6.5h7" />
            </>
          )}
        </svg>
        <span>
          {t(
            isCartPage
              ? "recoverySettings.whatsappConsent.cartEditorSections"
              : "recoverySettings.whatsappConsent.drawerEditorEmbeds",
          )}
        </span>
      </p>
      <p>
        {t(
          isCartPage
            ? "recoverySettings.whatsappConsent.cartBody"
            : "recoverySetup.drawer",
        )}
      </p>
    </>
  );
}
