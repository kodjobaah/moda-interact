import type { MerchantI18n } from "../recovery-detail/recovery-ui-types";

export function RecoverySendTiming({
  i18n,
  dueAt,
  attempts,
}: {
  i18n: MerchantI18n;
  dueAt: string;
  attempts: number;
}) {
  const { t } = i18n;
  return (
    <>
      <div>
        <dt>
          {t(
            attempts === 0
              ? "recoveries.firstSendFrom"
              : "recoveries.nextRetryFrom",
          )}
        </dt>
        <dd>
          <time dateTime={dueAt}>
            {i18n.formatDateTime(dueAt, { year: "numeric", second: "numeric" })}
          </time>
        </dd>
      </div>
      <div>
        <dt>{t("recoveries.delayReason")}</dt>
        <dd>{t("recoveries.marketingCooldown")}</dd>
      </div>
      <div>
        <dt>{t("recoveries.attemptsMade")}</dt>
        <dd>{i18n.formatNumber(attempts)}</dd>
      </div>
    </>
  );
}
