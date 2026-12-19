import { useState } from "react";
import { CheckoutBasket } from "../recovery-detail/checkout-basket";
import { sectionUrl } from "../recovery-detail/state";
import type { MerchantI18n } from "../recovery-detail/recovery-ui-types";
import type { EarlierCheckoutCycles } from "../../../services/recoveries/checkout-cycles.server";
import type { EmbedContext } from "./recovery-list-state";
import { RecoveryStatusBadge } from "./RecoveryStatusBadge";
import { RecoveryCycleConversation } from "./RecoveryCycleConversation";
import { CycleArchivePage } from "./CycleArchivePage";
import "../recovery-detail/recovery-sidebar.css";

function RecoveryCycleCard({
  item,
  embed,
  i18n,
}: {
  item: EarlierCheckoutCycles["items"][number];
  embed: EmbedContext;
  i18n: MerchantI18n;
}) {
  const { t } = i18n;
  return (
    <li className="recovery-list__cycle">
      <header>
        <h4>{t("recoveries.cycle", { cycle: item.cycle })}</h4>
        <time dateTime={item.detectedAt}>
          {i18n.formatDateTime(item.detectedAt)}
        </time>
        <RecoveryStatusBadge
          status={item.status}
          checkoutResumed={item.checkoutResumed}
          t={t}
        />
      </header>
      <CheckoutBasket
        basket={item.basket}
        headingId={`recovery-cycle-basket-${item.id}`}
        t={t}
        money={({ amount, currency }) =>
          amount === null || currency === null
            ? t("common.unavailable")
            : i18n.formatMoney(amount, currency)
        }
      />
      <RecoveryCycleConversation id={item.id} embed={embed} i18n={i18n} />
    </li>
  );
}

export function RecoveryCycleHistory({
  id,
  embed,
  i18n,
}: {
  id: string;
  embed: EmbedContext;
  i18n: MerchantI18n;
}) {
  const [open, setOpen] = useState(false);
  const { t } = i18n;
  return (
    <details
      className="recovery-list__cycle-history"
      onToggle={(event) => {
        if (event.target === event.currentTarget)
          setOpen(event.currentTarget.open);
      }}
    >
      <summary>{t("recoveries.earlierCycles")}</summary>
      {open && (
        <CycleArchivePage<EarlierCheckoutCycles>
          firstUrl={sectionUrl(id, "cycles", embed)}
          pageUrl={(cursor) => sectionUrl(id, "cycles", embed, cursor)}
          t={t}
          empty={t("recoveries.noEarlierCycles")}
          render={(page) => (
            <ul className="recovery-list__cycles">
              {page.items.map((item) => (
                <RecoveryCycleCard
                  key={item.id}
                  item={item}
                  embed={embed}
                  i18n={i18n}
                />
              ))}
            </ul>
          )}
        />
      )}
    </details>
  );
}
