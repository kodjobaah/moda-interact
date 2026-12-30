import { MessageTranslation } from "./message-translation";
import type { Detail } from "./state";
import type { Translate } from "./recovery-ui-types";
import { DisabledMerchantComposer } from "./recovery-message-guidance";

type Template = {
  id: string;
  name: string;
  language: string;
  purpose?:
    "FOLLOW_UP_NO_OFFER" | "FOLLOW_UP_CODE_OFFER" | "FOLLOW_UP_AUTOMATIC_OFFER";
};

/** Presentation only. The owning controller generates idempotency IDs and submits commands. */
export function MerchantReplyComposer({
  conversation,
  merchantLocale,
  translationAction,
  terminal,
  suspended,
  open,
  templates,
  body,
  variant,
  busy,
  onBodyChange,
  onVariantChange,
  onReply,
  t,
}: {
  merchantLocale?: string;
  translationAction?: string;
  conversation: NonNullable<Detail["conversation"]>;
  terminal: boolean;
  suspended: boolean;
  open: boolean;
  templates: Template[];
  body: string;
  variant: string;
  busy: boolean;
  onBodyChange: (value: string) => void;
  onVariantChange: (value: string) => void;
  onReply: (kind: "HUMAN_TEXT" | "RECOVERY_FOLLOW_UP_TEMPLATE") => void;
  t: Translate;
}) {
  if (terminal) return null;
  const human = conversation.controlMode === "HUMAN";
  const canSend = human && !suspended && !busy;
  const replyLimit = conversation.merchantReplyMaxLength ?? 4000;
  const draftLength = body.trim().length;
  const replyUnavailable = replyLimit === 0;
  const draftTooLong = !replyUnavailable && draftLength > replyLimit;
  const safeTemplates = templates.filter(
    (template) =>
      !template.purpose || template.purpose === "FOLLOW_UP_NO_OFFER",
  );
  const selected = safeTemplates.some((template) => template.id === variant);
  if (!human) {
    const replyPossible =
      !suspended &&
      (open ||
        (conversation.followUp.eligible &&
          !conversation.followUp.used &&
          conversation.followUp.hasApprovedTemplate));
    return replyPossible ? (
      <div className="recovery-detail__reply-placeholder" role="status">
        {t("recoveryDetail.takeOverToReply")}
      </div>
    ) : null;
  }
  return (
    <div className="recovery-detail__composer">
      {suspended ? (
        <DisabledMerchantComposer
          reasonKey="recoveryDetail.humanSuspended"
          t={t}
        />
      ) : open ? (
        <>
          <label htmlFor="human-reply">{t("recoveryDetail.reply")}</label>
          <textarea
            id="human-reply"
            dir="auto"
            rows={3}
            value={body}
            disabled={busy || replyUnavailable}
            aria-invalid={draftTooLong}
            aria-describedby="human-reply-length"
            onChange={(event) => onBodyChange(event.target.value)}
          />
          <p id="human-reply-length" className="recovery-detail__muted" role={draftTooLong || replyUnavailable ? "alert" : undefined}>
            {replyUnavailable ? t("recoveryDetail.replyDisabledPlaceholder") : (
              <>
                {draftLength} / {replyLimit}
                {draftTooLong && <> {t("recoveryDetail.replyTooLong")}</>}
              </>
            )}
          </p>
          {translationAction && merchantLocale && (
            <MessageTranslation
              action={translationAction}
              text={body}
              suggestedLanguage={
                conversation.replyLanguageTag ?? conversation.languageTag
              }
              merchantLocale={merchantLocale}
              onUse={onBodyChange}
              disabled={!canSend || replyUnavailable}
              t={t}
            />
          )}
          <div className="recovery-detail__composer-actions">
            <p className="recovery-detail__muted">
              {t("recoveryDetail.queuedNotSent")}
            </p>
            <button
              type="button"
              disabled={!canSend || replyUnavailable || !draftLength || draftTooLong}
              onClick={() => onReply("HUMAN_TEXT")}
            >
              {t("recoveryDetail.sendReply")}
            </button>
          </div>
        </>
      ) : conversation.followUp.used ? (
        <DisabledMerchantComposer
          reasonKey="recoveryDetail.followUpAlreadyUsed"
          t={t}
        />
      ) : !conversation.followUp.eligible ? (
        <DisabledMerchantComposer
          reasonKey="recoveryDetail.windowClosedHelp"
          t={t}
        />
      ) : !conversation.followUp.hasApprovedTemplate ||
        !safeTemplates.length ? (
        <DisabledMerchantComposer
          reasonKey="recoveryDetail.templateUnavailable"
          t={t}
        />
      ) : (
        <>
          <label htmlFor="recovery-follow-up-template">
            {t("recoveryDetail.followUpTemplate")}
          </label>
          <select
            id="recovery-follow-up-template"
            value={variant}
            disabled={busy}
            onChange={(event) => onVariantChange(event.target.value)}
          >
            <option value="">{t("recoveryDetail.selectTemplate")}</option>
            {safeTemplates.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name} ({template.language} ·{" "}
                {t("recoverySettings.offer.NONE")})
              </option>
            ))}
          </select>
          <div className="recovery-detail__composer-actions">
            <p className="recovery-detail__muted">
              {t("recoveryDetail.followUpCreditNotice")}
            </p>
            <button
              type="button"
              disabled={!canSend || !selected}
              onClick={() => onReply("RECOVERY_FOLLOW_UP_TEMPLATE")}
            >
              {t("recoveryDetail.sendTemplate")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
