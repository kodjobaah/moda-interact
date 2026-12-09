import type { DeliveryHistory, DeliverySlot, RecoveryDeliveryProjection } from "../../../services/recoveries/delivery-projection";
import type { Section } from "./state";
import type { MerchantI18n, Stamp } from "./recovery-ui-types";
import { creditStateKeys, deliveryStateKeys, failureReasonKeys, retryStatusKeys } from "./recovery-delivery-copy";

type Presentation = { i18n: MerchantI18n; stamp: Stamp };

function HistoryEntry({ item, i18n, stamp }: Presentation & { item: DeliveryHistory }) {
  const t = i18n.t;
  const timestamps = [
    ["recoveryDelivery.submissionAt", item.sentAt],
    ["recoveryDetail.sendStatus.DELIVERED", item.deliveredAt],
    ["recoveryDetail.sendStatus.READ", item.readAt],
    ["recoveryDetail.sendStatus.FAILED", item.failedAt],
  ] as const;
  return (
    <li className="recovery-detail__delivery-entry">
      <strong>{t(item.retry ? "recoveryDelivery.additionalAttempt" : "recoveryDelivery.originalAttempt")}</strong>
      <p>{t(deliveryStateKeys[item.deliveryState])}</p>
      {item.failureReason && <p>{t(failureReasonKeys[item.failureReason])}</p>}
      <dl>
        {timestamps.map(([label, date]) => date && <div key={label}><dt>{t(label)}</dt><dd>{stamp(date)}</dd></div>)}
        <div><dt>{t("recoveryDelivery.creditOutcome")}</dt><dd>{t(creditStateKeys[item.credit.state])}</dd></div>
        {item.credit.compensatedAt && <div><dt>{t("recoveryDelivery.compensatedAt")}</dt><dd>{stamp(item.credit.compensatedAt)}</dd></div>}
      </dl>
    </li>
  );
}

function DeliverySlotView({ slot, heading, i18n, stamp, exportView }: Presentation & { slot: DeliverySlot; heading: string; exportView?: boolean }) {
  const t = i18n.t;
  const count = (value: number | null) => value === null ? t("common.unavailable") : i18n.formatNumber(value);
  const current = slot.state === "CURRENT" ? slot.history.find(item => item.sequence === slot.currentSequence) : undefined;
  return (
    <section className="recovery-detail__delivery-slot">
      <h3>{heading}</h3>
      {slot.state === "MISSING" ? <p>{t("recoveryDelivery.noHistory")}</p> : <>
        {current && <p><strong>{t(deliveryStateKeys[current.deliveryState])}</strong>{current.failureReason && <> · {t(failureReasonKeys[current.failureReason])}</>}</p>}
        <dl>
          {current && <div><dt>{t("recoveryDelivery.creditOutcome")}</dt><dd>{t(creditStateKeys[current.credit.state])}</dd></div>}
          <div><dt>{t("recoveryDelivery.retryStatus")}</dt><dd>{t(retryStatusKeys[slot.retryStatus])}</dd></div>
          {slot.recordedNotBeforeAt && <div><dt>{t("recoveryDelivery.reconsiderAt")}</dt><dd>{stamp(slot.recordedNotBeforeAt)}</dd></div>}
          <div><dt>{t("recoveryDelivery.attemptsRecorded")}</dt><dd>{count(slot.additionalAttemptsRecorded)}</dd></div>
          {!(current?.deliveryState === "NO_RECORDED_SUBMISSION" && !current.retry) &&
            <div><dt>{t("recoveryDelivery.attemptsRemaining")}</dt><dd>{count(slot.additionalAttemptsRemaining)}</dd></div>}
        </dl>
        {slot.state === "CURRENT" && slot.history.length > 0 && <details open={exportView}>
          <summary>{t("recoveryDelivery.history")}</summary>
          <ol className="recovery-detail__delivery-history">
            {slot.history.map(item => <HistoryEntry key={item.sequence} item={item} i18n={i18n} stamp={stamp} />)}
          </ol>
        </details>}
      </>}
    </section>
  );
}

/** Informational only. Refresh re-reads the route; it cannot release, enqueue
 * or send any outreach. Recorded dates and budget are not dispatch permits. */
export function RecoveryDeliveryPanel({ section, i18n, stamp, busy, onRefresh, exportView }: Presentation & {
  section: Section<RecoveryDeliveryProjection>;
  busy: boolean;
  exportView?: boolean;
  onRefresh: () => void;
}) {
  const t = i18n.t;
  const page = section.state === "ready" ? section.page : null;
  return (
    <section className="recovery-detail__card recovery-detail__delivery" aria-labelledby="recovery-delivery-heading" aria-busy={busy}>
      <div className="recovery-detail__section-heading">
        <h2 id="recovery-delivery-heading">{t("recoveryDelivery.title")}</h2>
        {!exportView && <button type="button" disabled={busy} onClick={onRefresh}>{t("pending.refresh")}</button>}
      </div>
      {page ? <>
        <p className="recovery-detail__muted">{t("recoveryDelivery.guidance")}</p>
        <DeliverySlotView slot={page.initial} heading={t("recoveryDetail.initialOutreach")} i18n={i18n} stamp={stamp} exportView={exportView} />
        <DeliverySlotView slot={page.followUp} heading={t("recoveryDetail.followUpStatus")} i18n={i18n} stamp={stamp} exportView={exportView} />
      </> : <p role="status">{t(section.state === "error" ? "recoveryDetail.sectionError" : "common.unavailable")}</p>}
    </section>
  );
}
