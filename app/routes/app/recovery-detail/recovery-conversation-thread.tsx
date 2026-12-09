import { useEffect } from "react";
import type { DetailData, Detail, Messages } from "./state";
import { sectionUrl } from "./state";
import type { MerchantI18n, Stamp, Translate } from "./recovery-ui-types";
import { useRecoverySection } from "./use-recovery-section";
import {
  RecoverySectionError,
  RecoverySectionPaging,
} from "./recovery-section-ui";
import { HumanConversationPanel } from "./human-conversation-panel";
import { RecoveryMessageList } from "./recovery-message-list";

export function focusRecoveryConversationAnchor(): boolean {
  if (
    typeof window === "undefined" ||
    window.location.hash !== "#recovery-conversation"
  )
    return false;
  const section = document.getElementById("recovery-conversation");
  const heading = section?.querySelector<HTMLElement>("#transcript-heading");
  if (!section || !heading) return false;
  section.scrollIntoView({ block: "start" });
  heading.focus({ preventScroll: true });
  return true;
}

export function RecoveryConversationThread({
  detail,
  data,
  t,
  i18n,
  stamp,
  onRefresh,
}: {
  detail: Detail;
  data: DetailData;
  t: Translate;
  i18n: MerchantI18n;
  stamp: Stamp;
  onRefresh: () => void;
}) {
  const latestUrl = sectionUrl(detail.id, "messages", data.embed, null, true);
  const messages = useRecoverySection<Messages>(data.messages, latestUrl);
  const page = messages.result.page;
  const translationAction = `/app/recoveries/${encodeURIComponent(detail.id)}/translation`;
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      window.location.hash !== "#recovery-conversation"
    )
      return;
    const frame = window.requestAnimationFrame(() => {
      focusRecoveryConversationAnchor();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [detail.id]);
  const transcript = messages.busy ? (
    <div role="status" className="recovery-detail__skeleton">
      {t("recoveries.loading")}
    </div>
  ) : messages.result.state !== "ready" ? (
    <RecoverySectionError
      state={messages.result.state}
      onRetry={() => messages.load()}
      onReset={() => messages.load(latestUrl)}
      resetLabel={t("recoveryDetail.latest")}
      t={t}
    />
  ) : !page?.items.length ? (
    <p role="status">
      {t(
        detail.hasConversation
          ? "merchantSupport.thread.empty"
          : "recoveryDetail.noConversation",
      )}
    </p>
  ) : (
    <RecoveryMessageList
      items={page.items}
      merchantLocale={data.exportView ? undefined : data.merchantUi.locale}
      translationAction={translationAction}
      eagerImages={data.exportView}
      i18n={i18n}
      stamp={stamp}
      t={t}
    />
  );
  return (
    <section
      id="recovery-conversation"
      className="recovery-detail__card recovery-detail__conversation"
      aria-labelledby="transcript-heading"
      aria-busy={messages.busy}
    >
      <div className="recovery-detail__section-heading">
        <div>
          <h2 id="transcript-heading" tabIndex={-1} ref={messages.heading}>
            {t("chart.conversation")}
          </h2>
          <p className="recovery-detail__muted">
            {t("recoveries.zone", { zone: data.merchantUi.timeZone })}
          </p>
        </div>
        {!data.exportView && (
          <button
            type="button"
            disabled={messages.busy}
            onClick={() => messages.load()}
          >
            {t("pending.refresh")}
          </button>
        )}
      </div>
      {data.exportView ? (
        transcript
      ) : (
        <HumanConversationPanel
          detail={detail}
          templates={data.templates}
          t={t}
          stamp={stamp}
          embed={data.embed}
          merchantLocale={data.merchantUi.locale}
          translationAction={translationAction}
          onRefresh={onRefresh}
          onMessagesRefresh={() => messages.load(latestUrl, false)}
        >
          {(page?.previousCursor || page?.nextCursor) && (
            <RecoverySectionPaging
              t={t}
              label={t("chart.conversation")}
              busy={messages.busy}
              olderLabel={t("recoveryDetail.olderMessages")}
              newerLabel={t("recoveryDetail.newerMessages")}
              previousCursor={page?.previousCursor}
              nextCursor={page?.nextCursor}
              onPrevious={() =>
                messages.load(
                  sectionUrl(
                    detail.id,
                    "messages",
                    data.embed,
                    page?.previousCursor,
                  ),
                )
              }
              onNext={() =>
                messages.load(
                  sectionUrl(
                    detail.id,
                    "messages",
                    data.embed,
                    page?.nextCursor,
                  ),
                )
              }
              onLatest={
                page?.nextCursor ? () => messages.load(latestUrl) : undefined
              }
            />
          )}
          {transcript}
        </HumanConversationPanel>
      )}
    </section>
  );
}
