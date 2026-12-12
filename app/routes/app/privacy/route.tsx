import { useEffect, useState } from "react";
import { useRouteLoaderData } from "react-router";
import { createMerchantI18n } from "@/utils/merchant-i18n";
import type { loader as appLoader } from "../route.jsx";

type PrivacyRequest = { requestId: string; receivedAt: string };
type CustomerIdentifier = { label: string; value: string };
const endpoint = "/app/privacy/requests";

export default function PrivacyPage() {
  const { merchantUi } =
    useRouteLoaderData<typeof appLoader>("routes/app/route") ?? {};
  const i18n = createMerchantI18n(merchantUi);
  const [requests, setRequests] = useState<PrivacyRequest[]>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [noMatchIdentifier, setNoMatchIdentifier] =
    useState<CustomerIdentifier>();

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
    setNoMatchIdentifier(undefined);
    const send = (intent: string) =>
      fetch(endpoint, {
        method: "POST",
        body: new URLSearchParams({ intent, requestId }),
      });

    let stage = "fetch-export";
    let status: number | undefined;
    let mediaType: string | undefined;
    try {
      const response = await send("download");
      status = response.status;
      mediaType = response.headers
        .get("Content-Type")
        ?.split(";")[0]
        ?.trim()
        .toLowerCase();
      if (response.status === 409) {
        setError("privacyRequests.ambiguous");
        return;
      }
      if (!response.ok) throw new Error("export-http-error");

      stage = "read-export";
      const json = await response.text();
      const data: unknown = JSON.parse(json);
      if (
        !data ||
        typeof data !== "object" ||
        !("requestId" in data) ||
        data.requestId !== requestId ||
        !("customers" in data) ||
        !Array.isArray(data.customers)
      ) {
        throw new Error("unexpected-export");
      }

      stage = "start-download";
      const file = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = `moda-customer-data-${requestId}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (data.customers.length === 0) {
        const subject =
          "requestedCustomer" in data ? data.requestedCustomer : null;
        if (subject && typeof subject === "object") {
          if (
            "shopifyCustomerId" in subject &&
            typeof subject.shopifyCustomerId === "string"
          ) {
            setNoMatchIdentifier({
              label: "privacyRequests.shopifyCustomerId",
              value: subject.shopifyCustomerId,
            });
          } else if ("email" in subject && typeof subject.email === "string") {
            setNoMatchIdentifier({
              label: "privacyRequests.customerEmail",
              value: subject.email,
            });
          }
        }
        setNotice("privacyRequests.noMatch");
      } else {
        setNotice("privacyRequests.downloadSent");
      }
      stage = "confirm-receipt";
      const confirmation = await send("confirm");
      if (confirmation.status !== 204) {
        setError("privacyRequests.confirmationError");
        return;
      }
      setRequests((current) =>
        current?.filter((item) => item.requestId !== requestId),
      );
    } catch (error) {
      console.error("Privacy export failed", {
        stage,
        status,
        mediaType:
          mediaType && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mediaType)
            ? mediaType
            : undefined,
        errorType: error instanceof Error ? error.name : "UnknownError",
      });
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
        {notice && (
          <p role="status">
            {i18n.t(notice)}
            {noMatchIdentifier && (
              <>
                <br />
                {i18n.t(noMatchIdentifier.label, {
                  identifier: noMatchIdentifier.value,
                })}
              </>
            )}
          </p>
        )}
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
