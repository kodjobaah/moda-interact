import type { Translate } from "../recovery-detail/recovery-ui-types";

export function recoveryStatusLabel(
  status: string | null,
  checkoutResumed: boolean | undefined,
  t: Translate,
) {
  if (checkoutResumed) return t("recoveries.status.checkoutResumed");
  return status ? t(`recoveries.status.${status}`) : t("common.unavailable");
}

export function RecoveryStatusBadge({
  status,
  checkoutResumed,
  capacityBlocked,
  t,
}: {
  status: string | null;
  checkoutResumed?: boolean;
  capacityBlocked?: boolean;
  t: Translate;
}) {
  return (
    <span
      className={`recovery-list__status recovery-list__status--${status ?? "unknown"}`}
    >
      {capacityBlocked
        ? t("recoveries.status.capacityBlocked")
        : recoveryStatusLabel(status, checkoutResumed, t)}
    </span>
  );
}
