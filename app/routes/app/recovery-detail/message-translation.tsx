import { useState } from "react";
import type { Translate } from "./recovery-ui-types";

const languages =
  "ar cs da de el en es fi fr he hi hu id it ja ko nb nl pl pt ro ru sk sv th tr uk vi zh-CN zh-TW".split(
    " ",
  );

function targetLocale(locale?: string | null) {
  const normalized = locale?.replaceAll("_", "-").toLowerCase() ?? "en";
  if (normalized.startsWith("zh"))
    return /(?:TW|HK|Hant)/i.test(normalized) ? "zh-TW" : "zh-CN";
  const base = normalized.split("-")[0];
  return languages.includes(base) ? base : "en";
}

export function isMessageInTranslationLanguage(
  sourceLanguageTag: string | undefined,
  merchantLocale: string,
) {
  const source = sourceLanguageTag === "no" ? "nb" : sourceLanguageTag;
  return source === targetLocale(merchantLocale);
}

export function MessageTranslation({
  action,
  text,
  suggestedLanguage,
  merchantLocale,
  onUse,
  disabled,
  t,
}: {
  action: string;
  text: string;
  suggestedLanguage?: string | null;
  merchantLocale: string;
  onUse?: (text: string) => void;
  disabled?: boolean;
  t: Translate;
}) {
  const [selection, select] = useState<string>();
  const target = selection ?? targetLocale(suggestedLanguage ?? merchantLocale);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{
    original: string;
    target: string;
    result: { text: string; translated: boolean };
  }>();
  const result =
    !busy && preview?.original === text && preview.target === target
      ? preview.result
      : undefined;

  async function requestTranslation() {
    setBusy(true);
    let result = { text, translated: false };
    try {
      const response = await fetch(action, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ text, targetLanguage: target }),
      });
      if (response.ok && !response.redirected) {
        const payload = await response.json();
        if (
          payload?.translated === true &&
          typeof payload.text === "string" &&
          payload.text.trim()
        )
          result = { text: payload.text, translated: true };
      }
    } catch {
      // Keep the original available even when the request never reached the server.
    } finally {
      setPreview({ original: text, target, result });
      setBusy(false);
    }
  }
  const labels = new Intl.DisplayNames(
    [merchantLocale.replaceAll("_", "-"), "en"],
    { type: "language" },
  );
  return (
    <div>
      {onUse && (
        <label>
          {t("recoveryDetail.translationLanguage")}
          <select
            value={target}
            disabled={busy || disabled}
            onChange={(event) => select(event.target.value)}
          >
            {languages.map((tag) => (
              <option key={tag} value={tag}>
                {labels.of(tag) ?? tag}
              </option>
            ))}
          </select>
        </label>
      )}
      <button
        type="button"
        disabled={busy || disabled || !text.trim() || text.length > 4000}
        onClick={requestTranslation}
      >
        {t(
          busy
            ? "recoveryDetail.translating"
            : "recoveryDetail.translateMessage",
          { language: labels.of(target) ?? target },
        )}
      </button>
      {result?.translated && result.text ? (
        <div>
          <p dir="auto" role="status">
            {result.text}
          </p>
          {onUse && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onUse(result.text!)}
            >
              {t("recoveryDetail.useTranslation")}
            </button>
          )}
        </div>
      ) : result ? (
        <p role="status">{t("recoveryDetail.translationUnavailable")}</p>
      ) : null}
    </div>
  );
}
