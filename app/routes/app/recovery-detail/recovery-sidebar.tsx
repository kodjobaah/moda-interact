import type { DetailData, Detail } from "./state";
import type {
  MerchantI18n,
  Money,
  Stamp,
  Translate,
} from "./recovery-ui-types";
import { CheckoutBasket } from "./checkout-basket";
import { RecoveryActivityTimeline } from "./recovery-activity-timeline";
import { RecoveryDeliveryPanel } from "./recovery-delivery-panel";
import { RelatedRecoveries } from "./related-recoveries";
import { RecoveryCustomerCard } from "./recovery-customer-card";

export function RecoverySidebar({
  detail,
  data,
  t,
  i18n,
  money,
  stamp,
  status,
  busy,
  onRefresh,
}: {
  detail: Detail;
  data: DetailData;
  t: Translate;
  i18n: MerchantI18n;
  money: Money;
  stamp: Stamp;
  status: (value: string | null) => string;
  busy: boolean;
  onRefresh: () => void;
}) {
  return (
    <aside
      className="recovery-detail__sidebar"
      aria-labelledby="recovery-context-heading"
    >
      <RecoveryCustomerCard customer={detail.customer} t={t} />
      <CheckoutBasket basket={detail.basket} t={t} money={money} />
      <h2
        className="recovery-detail__visually-hidden"
        id="recovery-context-heading"
      >
        {t("recoveryDetail.context")}
      </h2>
      <RecoveryActivityTimeline detail={detail} t={t} stamp={stamp} />
      <RecoveryDeliveryPanel
        section={data.delivery}
        exportView={data.exportView}
        i18n={i18n}
        stamp={stamp}
        busy={busy}
        onRefresh={onRefresh}
      />
      <RelatedRecoveries
        detailId={detail.id}
        initial={data.related}
        exportView={data.exportView}
        filters={data.filters}
        embed={data.embed}
        i18n={i18n}
        t={t}
        status={status}
        money={money}
      />
    </aside>
  );
}
