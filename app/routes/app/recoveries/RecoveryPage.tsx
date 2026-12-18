import type { ReactNode } from "react";
import { createMerchantI18n } from "../../../utils/merchant-i18n";
import type { RecoveryListData } from "./recovery-list-state";
import "./RecoveryList.css";

export function RecoveryPage({
  merchantUi,
  busy,
  onRefresh,
  afterHeader,
  children,
}: {
  merchantUi: RecoveryListData["merchantUi"];
  busy: boolean;
  onRefresh: () => void;
  afterHeader?: ReactNode;
  children: ReactNode;
}) {
  const { t } = createMerchantI18n(merchantUi);
  return (
    <main
      className="recovery-list moda-page-shell moda-page-shell--wide"
      aria-labelledby="recoveries-title"
      aria-busy={busy}
    >
      <header className="recovery-list__header">
        <div>
          <h1 id="recoveries-title">{t("recoveries.title")}</h1>
          <p>{t("recoveries.description")}</p>
        </div>
        <button
          type="button"
          className="recovery-list__button"
          onClick={onRefresh}
          disabled={busy}
        >
          {t("pending.refresh")}
        </button>
      </header>
      {afterHeader}
      {children}
    </main>
  );
}
