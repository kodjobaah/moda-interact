import { useRef, useState } from "react";
import { Link } from "react-router";
import { createMerchantI18n } from "../../../utils/merchant-i18n";
import { recoveryListUrl } from "../recoveries/recovery-list-state";
import { recoveryDetailUrl, type DetailData } from "./state";
import { RecoverySummaryHeader } from "./recovery-summary-header";
import { RecoveryConversationThread } from "./recovery-conversation-thread";
import { RecoverySidebar } from "./recovery-sidebar";
import "./RecoveryDetail.css";
import "./recovery-conversation.css";
import "./recovery-sidebar.css";

// Keep the historically imported safe renderer available to existing consumers/tests.
export { MessageText } from "./recovery-message-list";

/** Layout coordinator only: read models, command controllers and reusable UI live in separate modules. */
export default function RecoveryDetail({
  data,
  busy = false,
  onRefresh,
}: {
  data: DetailData;
  busy?: boolean;
  onRefresh: () => void;
}) {
  const i18n = createMerchantI18n(data.merchantUi);
  const t = i18n.t;
  const { detail, filters, embed, exportView } = data;
  const report = useRef<HTMLElement>(null);
  const [printing, setPrinting] = useState(false);
  const exportReady = [data.messages, data.related, data.delivery].every(
    ({ state }) => state === "ready" || state === "unavailable",
  );
  const printReport = async () => {
    const element = report.current;
    if (!element) return;
    setPrinting(true);
    try {
      await Promise.allSettled(
        Array.from(element.querySelectorAll("img"), (image) => image.decode()),
      );
      if (!element.isConnected) return;
      for (const section of element.querySelectorAll("details"))
        section.open = true;
      window.print();
    } finally {
      setPrinting(false);
    }
  };
  const money = (value: { amount: string | null; currency: string | null }) => {
    if (value.amount === null || !value.currency)
      return t("common.unavailable");
    try {
      return i18n.formatMoney(value.amount, value.currency);
    } catch {
      return t("common.unavailable");
    }
  };
  const stamp = (value: string) => (
    <time dateTime={value}>
      {i18n.formatDateTime(value, { year: "numeric" })}
    </time>
  );
  const status = (value: string | null) =>
    value ? t(`recoveries.status.${value}`) : t("common.unavailable");
  const listUrl = recoveryListUrl(filters, embed);
  const sidebar = detail && (
    <RecoverySidebar
      detail={detail}
      data={data}
      t={t}
      i18n={i18n}
      money={money}
      stamp={stamp}
      status={status}
      busy={busy}
      onRefresh={onRefresh}
    />
  );
  return (
    <main
      ref={report}
      className={
        exportView
          ? "recovery-detail recovery-detail--export"
          : "recovery-detail"
      }
      aria-busy={busy || printing}
    >
      <div className="recovery-detail__toolbar">
        <Link
          className="recovery-detail__back"
          to={
            exportView && detail
              ? recoveryDetailUrl(detail.id, filters, embed)
              : listUrl
          }
          state={exportView ? undefined : { recoveryListScrollKey: listUrl }}
        >
          {t(
            exportView && detail
              ? "chart.recoveryDetails"
              : "recoveryDetail.back",
          )}
        </Link>
        {data.state === "ready" &&
          detail &&
          (exportView ? (
            <button
              type="button"
              disabled={busy || printing || !exportReady}
              onClick={printReport}
            >
              {t("recoveryDetail.savePdf")}
            </button>
          ) : (
            <Link
              className="recovery-detail__export-link"
              to={recoveryDetailUrl(detail.id, filters, embed, true)}
            >
              {t("recoveryDetail.exportPdf")}
            </Link>
          ))}
      </div>
      {exportView && detail && !exportReady && (
        <div className="recovery-detail__section-error" role="status">
          <p>{t("recoveryDetail.sectionError")}</p>
          <button type="button" disabled={busy} onClick={onRefresh}>
            {t("pending.refresh")}
          </button>
        </div>
      )}
      {data.state !== "ready" || !detail ? (
        <section className="recovery-detail__card">
          <h1>
            {t(
              data.state === "error"
                ? "recoveryDetail.sectionError"
                : "recoveryDetail.unavailable",
            )}
          </h1>
          {data.state === "error" ? (
            <button type="button" disabled={busy} onClick={onRefresh}>
              {t("pending.refresh")}
            </button>
          ) : null}
        </section>
      ) : (
        <>
          <RecoverySummaryHeader
            detail={detail}
            t={t}
            money={money}
            stamp={stamp}
            status={status}
          />
          <div className="recovery-detail__layout">
            {exportView && sidebar}
            <RecoveryConversationThread
              detail={detail}
              data={data}
              t={t}
              i18n={i18n}
              stamp={stamp}
              onRefresh={onRefresh}
            />
            {!exportView && sidebar}
          </div>
        </>
      )}
    </main>
  );
}
