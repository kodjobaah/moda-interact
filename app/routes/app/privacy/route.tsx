import { useEffect, useState } from "react";
import { useRouteLoaderData } from "react-router";
import { createMerchantI18n } from "@/utils/merchant-i18n";
import type { loader as appLoader } from "../route.jsx";

type PrivacyRequest = { requestId: string; receivedAt: string };
const endpoint = "/app/privacy/requests";

export default function PrivacyPage() {
  const { merchantUi } =
    useRouteLoaderData<typeof appLoader>("routes/app/route") ?? {};
  const i18n = createMerchantI18n(merchantUi);
  const [requests, setRequests] = useState<PrivacyRequest[]>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(endpoint, { signal: controller.signal });
        if (response.status === 403) {
          setError("privacyRequests.ownerOnly");
          return;
        }
        if (!response.ok) throw new Error();
        const result: { requests: PrivacyRequest[] } = await response.json();
        setRequests(result.requests);
      } catch {
        if (!controller.signal.aborted) setError("privacyRequests.loadError");
      }
    })();
    return () => controller.abort();
  }, []);

  async function download(requestId: string) {
    setBusy(requestId);
    setError("");
    setNotice("");
    const send = (intent: string) =>
      fetch(endpoint, {
        method: "POST",
        body: new URLSearchParams({ intent, requestId }),
      });

    try {
      const response = await send("download");
      if (response.status === 409) {
        setError("privacyRequests.ambiguous");
        return;
      }
      if (
        !response.ok ||
        response.headers.get("Content-Type") !== "application/json"
      )
        throw new Error();
      const file = await response.blob();
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = `moda-customer-data-${requestId}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(
        response.headers.get("X-Moda-Customer-Match") === "none"
          ? "privacyRequests.noMatch"
          : "privacyRequests.downloadSent",
      );
      const confirmation = await send("confirm");
      if (confirmation.status !== 204) {
        setError("privacyRequests.confirmationError");
        return;
      }
      setRequests((current) =>
        current?.filter((item) => item.requestId !== requestId),
      );
    } catch {
      setError("privacyRequests.downloadError");
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <s-page heading={i18n.t("privacyRequests.title")}>
      <s-section>
        <p>{i18n.t("privacyRequests.description")}</p>
        {error && <p role="alert">{i18n.t(error)}</p>}
        {notice && <p role="status">{i18n.t(notice)}</p>}
        {!requests && !error && (
          <p role="status">{i18n.t("privacyRequests.loading")}</p>
        )}
        {requests?.length === 0 && <p>{i18n.t("privacyRequests.empty")}</p>}
        {requests?.map(({ requestId, receivedAt }) => (
          <s-section
            key={requestId}
            heading={i18n.t("privacyRequests.request", { requestId })}
          >
            <p>
              {i18n.t("privacyRequests.received", {
                date: i18n.formatDate(receivedAt),
              })}
            </p>
            <s-button
              disabled={busy !== undefined}
              onClick={() => void download(requestId)}
            >
              {i18n.t(
                busy === requestId
                  ? "privacyRequests.downloading"
                  : "privacyRequests.download",
              )}
            </s-button>
          </s-section>
        ))}
      </s-section>
    </s-page>
  );
}
