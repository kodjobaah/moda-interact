import { customerHeading } from "./recovery-summary-header";
import type { Translate } from "./recovery-ui-types";
import type { Detail } from "./state";

export function RecoveryCustomerCard({
  customer,
  t,
}: {
  customer: Detail["customer"];
  t: Translate;
}) {
  const unavailable = t("common.unavailable");
  const { name } = customerHeading(
    customer ? { ...customer, email: null } : null,
    unavailable,
  );
  return (
    <section
      className="recovery-detail__card"
      aria-labelledby="recovery-customer-heading"
    >
      <h2 id="recovery-customer-heading">{t("usage.customer")}</h2>
      <dl className="recovery-detail__customer-contact">
        <div>
          <dt>{t("recoveries.customerName")}</dt>
          <dd dir="auto">{name}</dd>
        </div>
        <div>
          <dt>{t("recoveries.customerEmail")}</dt>
          <dd dir="auto">{customer?.email ?? unavailable}</dd>
        </div>
        <div>
          <dt>{t("recoveries.customerPhone")}</dt>
          <dd dir="ltr">{customer?.phone ?? unavailable}</dd>
        </div>
      </dl>
    </section>
  );
}
