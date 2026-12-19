import { Link } from "react-router";
import { createMerchantI18n } from "../../../utils/merchant-i18n";
import type { RecoveryListData } from "./recovery-list-state";
import { recoveryViews, type RecoveryView } from "../../../services/recoveries/recovery-views";

export function RecoveryViewTabs({
  view,
  viewUrl,
  merchantUi,
}: {
  view: RecoveryView;
  viewUrl: (view: RecoveryView) => string;
  merchantUi: RecoveryListData["merchantUi"];
}) {
  const { t } = createMerchantI18n(merchantUi);
  return (
    <nav className="recovery-list__views" aria-label={t("recoveries.title")}>
      {recoveryViews.map(({ id, label }) => (
        <Link key={id} to={viewUrl(id)} aria-current={view === id ? "page" : undefined}>
          {t(label)}
        </Link>
      ))}
    </nav>
  );
}
