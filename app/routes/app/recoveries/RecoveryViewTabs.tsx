import { Link } from "react-router";
import { createMerchantI18n } from "../../../utils/merchant-i18n";
import type { RecoveryListData } from "./recovery-list-state";

export function RecoveryViewTabs({
  view,
  historyUrl,
  approvalsUrl,
  merchantUi,
}: {
  view: "history" | "awaiting-approval";
  historyUrl: string;
  approvalsUrl: string;
  merchantUi: RecoveryListData["merchantUi"];
}) {
  const { t } = createMerchantI18n(merchantUi);
  return (
    <nav className="recovery-list__views" aria-label={t("recoveries.title")}>
      <Link
        to={historyUrl}
        aria-current={view === "history" ? "page" : undefined}
      >
        {t("recoveries.title")}
      </Link>
      <Link
        to={approvalsUrl}
        aria-current={view === "awaiting-approval" ? "page" : undefined}
      >
        {t("recoveries.manualAwaiting")}
      </Link>
    </nav>
  );
}
