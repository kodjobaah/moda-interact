import { Form, Link } from "react-router";
import type { RecoveryListRow } from "../../../services/recoveries/recovery-readers.server";
import type { MerchantI18n } from "../recovery-detail/recovery-ui-types";
import { recoveryDetailUrl } from "../recovery-detail/state";
import type { EmbedContext, ListFilters } from "./recovery-list-state";
import { RecoveryCycleHistory } from "./RecoveryCycleHistory";
import { RecoveryStatusBadge } from "./RecoveryStatusBadge";
import { RecoverySendTiming } from "./RecoverySendTiming";

export function RecoveryRow({
  row,
  embed,
  filters,
  busy,
  i18n,
  money,
}: {
  row: RecoveryListRow;
  embed: EmbedContext;
  filters: ListFilters;
  busy: boolean;
  i18n: MerchantI18n;
  money: (amount: string | null, currency: string | null) => string;
}) {
  const { t } = i18n;
  const billingUrl = "/app/billing/options?" + new URLSearchParams(embed);
  return (
    <li className="recovery-list__row">
      <div className="recovery-list__customer">
        <h3 dir="auto">
          <Link to={recoveryDetailUrl(row.id, filters, embed)}>
            {row.customer?.displayName ||
              row.customer?.email ||
              t("chart.guest")}
          </Link>
        </h3>
        {row.customer?.displayName && row.customer.email ? (
          <p dir="auto">{row.customer.email}</p>
        ) : null}
        <p>
          {t("recoveries.checkout", {
            date: i18n.formatDateTime(row.detectedAt, {
              year: "numeric",
            }),
          })}
        </p>
        {row.cycle && <p>{t("recoveries.cycle", { cycle: row.cycle })}</p>}
      </div>
      <dl>
        <div>
          <dt>{t("pending.status")}</dt>
          <dd>
            <RecoveryStatusBadge
              status={row.status}
              checkoutResumed={row.checkoutResumed}
              capacityBlocked={row.capacityBlocked}
              t={t}
            />
            {row.capacityBlocked ? (
              <div>
                <Link to={billingUrl}>
                  {t("billingCommerce.actions.topup")}
                </Link>
                <Form method="post">
                  <button
                    type="submit"
                    name="recoveryId"
                    value={row.id}
                    disabled={busy}
                  >
                    {t("recoveries.manualSend")}
                  </button>
                </Form>
              </div>
            ) : null}
          </dd>
        </div>
        <div>
          <dt>{t("recoveries.value")}</dt>
          <dd>{money(row.totalPrice, row.currency)}</dd>
        </div>
        <div>
          <dt>{t("recoveries.started")}</dt>
          <dd>
            <time dateTime={row.detectedAt}>
              {i18n.formatDateTime(row.detectedAt, {
                year: "numeric",
              })}
            </time>
          </dd>
        </div>
        {row.deliveryHold && (
          <RecoverySendTiming
            i18n={i18n}
            dueAt={row.deliveryHold.nextAttemptAt}
            attempts={row.deliveryHold.attemptsMade}
          />
        )}
      </dl>
      {row.cycle && row.cycle > 1 ? (
        <RecoveryCycleHistory id={row.id} embed={embed} i18n={i18n} />
      ) : null}
    </li>
  );
}
