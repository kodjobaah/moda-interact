import {
  isMessageInTranslationLanguage,
  MessageTranslation,
} from "./message-translation";
import { Fragment } from "react";
import type { Messages } from "./state";
import type { MerchantI18n, Stamp, Translate } from "./recovery-ui-types";

/** React text nodes escape HTML. Only explicit credential-free http(s) links become anchors. */
export function MessageText({ text }: { text: string }) {
  return (
    <p className="recovery-detail__text" dir="auto">
      {text.split(/(https?:\/\/[^\s<>]+)/giu).map((part, index) => {
        let safe = false;
        try {
          const url = new URL(part);
          safe =
            ["http:", "https:"].includes(url.protocol) &&
            !url.username &&
            !url.password;
        } catch {
          // Keep plain text escaped by React.
        }
        return safe ? (
          <a key={index} href={part} target="_blank" rel="noopener noreferrer">
            {part}
          </a>
        ) : (
          part
        );
      })}
    </p>
  );
}

const senderKeys: Record<string, string> = {
  CUSTOMER: "chart.senderCustomer",
  AGENT: "recoveryDetail.assistant",
  AUTOMATION: "recoveryDetail.automation",
  HUMAN: "recoveryDetail.team",
};
const receiptKeys: Record<string, string> = {
  PENDING: "recoveryDetail.pending",
  SENT: "chart.statusSent",
  DELIVERED: "chart.statusDelivered",
  READ: "recoveryDetail.read",
  FAILED: "chart.statusFailed",
};
const partStatusKeys = {
  PREPARED: "recoveryDetail.sendStatus.PENDING",
  ADMITTED: "recoveryDetail.sendStatus.DISPATCH_ADMITTED",
  ACKNOWLEDGED: "recoveryDetail.sendStatus.SENT",
  DELIVERED: "recoveryDetail.sendStatus.DELIVERED",
  READ: "recoveryDetail.sendStatus.READ",
  FAILED: "recoveryDetail.sendStatus.FAILED",
  UNKNOWN: "recoveryDetail.sendStatus.UNKNOWN",
  CANCELLED: "recoveryDetail.sendStatus.CANCELLED",
};
const receiptTimes = [
  ["sentAt", "chart.statusSent"],
  ["deliveredAt", "chart.statusDelivered"],
  ["readAt", "recoveryDetail.read"],
] as const;

const transcriptionKeys: Record<string, string> = {
  PENDING: "recoveryDetail.transcribing",
  REJECTED: "recoveryDetail.rejected",
  FAILED: "recoveryDetail.transcriptionFailed",
};

export function RecoveryMessageList({
  items,
  merchantLocale,
  translationAction,
  eagerImages = false,
  i18n,
  t,
  stamp,
}: {
  merchantLocale?: string;
  translationAction?: string;
  eagerImages?: boolean;
  items: Messages["items"];
  i18n: MerchantI18n;
  t: Translate;
  stamp: Stamp;
}) {
  return (
    <ol
      className="recovery-detail__messages"
      aria-label={t("chart.conversation")}
    >
      {items.map((message, index) => {
        const date = i18n.formatDate(message.createdAt);
        return (
          <Fragment key={message.id}>
            {index === 0 ||
            i18n.formatDate(items[index - 1].createdAt) !== date ? (
              <li className="recovery-detail__day">{date}</li>
            ) : null}
            <li
              className={`recovery-detail__bubble recovery-detail__bubble--${message.direction ?? "unknown"}`}
            >
              <div className="recovery-detail__message-heading">
                <strong>
                  {t(
                    senderKeys[message.sender ?? ""] ??
                      "recoveryDetail.unknownSender",
                  )}
                </strong>
                {stamp(message.createdAt)}
              </div>
              {message.content.parts?.length ? (
                <div className="recovery-detail__sent-template">
                  {message.content.parts.map((part) => (
                    <div
                      className="recovery-detail__sent-template"
                      key={part.ordinal}
                    >
                      {part.imageUrl ? (
                        <img
                          src={part.imageUrl}
                          alt=""
                          loading={eagerImages ? "eager" : "lazy"}
                          referrerPolicy="no-referrer"
                        />
                      ) : part.hasImage ? (
                        <p>{t("common.unavailable")}</p>
                      ) : null}
                      {part.body && <MessageText text={part.body} />}
                      <div className="recovery-detail__receipt">
                        <span>{t(partStatusKeys[part.state])}</span>
                        {receiptTimes.map(([key, label]) => {
                          const time = part[key];
                          return time ? (
                            <span key={key}>
                              {t(label)}: {stamp(time)}
                            </span>
                          ) : null;
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : message.content.template ? (
                <div className="recovery-detail__sent-template">
                  {message.content.template.imageUrl && (
                    <img
                      src={message.content.template.imageUrl}
                      alt=""
                      loading={eagerImages ? "eager" : "lazy"}
                      referrerPolicy="no-referrer"
                    />
                  )}
                  {message.content.template.headerText && (
                    <strong dir="auto">
                      {message.content.template.headerText}
                    </strong>
                  )}
                  <MessageText text={message.content.template.body} />
                  {message.content.template.footer && (
                    <MessageText text={message.content.template.footer} />
                  )}
                  {message.content.template.buttons.map(
                    ({ label, url }, buttonIndex) => (
                      <div
                        className="recovery-detail__sent-template-button"
                        dir="auto"
                        key={buttonIndex}
                      >
                        {url ? (
                          <a
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {label}
                          </a>
                        ) : (
                          label
                        )}
                      </div>
                    ),
                  )}
                </div>
              ) : message.content.type === "TEXT" ? (
                <div className="recovery-detail__sent-template">
                  {message.content.imageUrl && (
                    <img
                      src={message.content.imageUrl}
                      alt=""
                      loading={eagerImages ? "eager" : "lazy"}
                      referrerPolicy="no-referrer"
                    />
                  )}
                  <MessageText
                    text={message.content.text ?? t("common.unavailable")}
                  />
                </div>
              ) : message.content.type === "AUDIO" ? (
                <>
                  <strong>{t("recoveryDetail.voice")}</strong>
                  {message.content.transcriptionStatus === "COMPLETED" &&
                  message.content.text ? (
                    <MessageText text={message.content.text} />
                  ) : (
                    <p>
                      {t(
                        transcriptionKeys[
                          message.content.transcriptionStatus ?? ""
                        ] ?? "recoveryDetail.transcriptionUnavailable",
                      )}
                    </p>
                  )}
                </>
              ) : message.content.templateName ? (
                <p>
                  {t("recoveryDetail.followUpTemplate")}:{" "}
                  {message.content.templateName}
                </p>
              ) : (
                <p>{t("recoveryDetail.unsupported")}</p>
              )}
              {translationAction &&
                merchantLocale &&
                message.sender === "CUSTOMER" &&
                message.content.type === "TEXT" &&
                message.content.text &&
                !isMessageInTranslationLanguage(
                  message.content.sourceLanguageTag,
                  merchantLocale,
                ) && (
                  <MessageTranslation
                    action={translationAction}
                    merchantLocale={merchantLocale}
                    text={message.content.text}
                    t={t}
                  />
                )}
              {message.sender === "CUSTOMER" &&
              message.moderation === "FLAGGED" ? (
                <p
                  role="status"
                  className="recovery-detail__moderation-warning"
                >
                  {t("recoveryDetail.customerFlagged")}
                </p>
              ) : null}
              {message.delivery && !message.content.parts?.length ? (
                <div className="recovery-detail__receipt">
                  <span>
                    {t(
                      message.delivery.commandState
                        ? `recoveryDetail.sendStatus.${message.delivery.commandState}`
                        : message.delivery.unconfirmed
                          ? "recoveryDetail.sendStatus.UNKNOWN"
                          : (receiptKeys[message.delivery.status ?? ""] ??
                            "common.unavailable"),
                    )}
                  </span>
                  {receiptTimes.map(([key, label]) => {
                    const time = message.delivery?.[key];
                    return time ? (
                      <span key={key}>
                        {t(label)}: {stamp(time)}
                      </span>
                    ) : null;
                  })}
                </div>
              ) : null}
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}
