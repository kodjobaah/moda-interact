import { useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import {
  RouterContextProvider,
  redirect,
  Link,
  useFetcher,
  useLoaderData,
  useNavigate,
  useRevalidator,
} from "react-router";
import {
  AuthoredSupportBodySchema,
  countUnicodeGraphemes,
} from "@modainteract/moda-interact-shared/merchant-communications";
import { getMerchantRequestContext } from "@/services/shop/merchant-request-context.server";
import { assertSupportShop } from "@/services/shop/shop-access-policy";
import {
  merchantUiContext,
  createMerchantI18n,
  merchantUiLocaleQuery,
  shopifyAdminUiLocale,
} from "@/utils/merchant-i18n";
import {
  archiveReadMerchantSystemUpdates,
  composeMerchantMessage,
  markMerchantSupportMessageRead,
  markMerchantSupportMessagesRead,
  readMerchantSupportMessages,
} from "@/services/merchant-support/merchant-support.service";
import {
  getMerchantSystemMessageAction,
  getRecoverySupportMessageAction,
} from "@/services/merchant-support/system-message-actions";
import { resolveMerchantExperienceState } from "@/services/shop/merchant-route-access-policy";
import {
  recordMerchantSupportArchiveFailure,
  recordMerchantSupportSendFailure,
} from "@/services/merchant-support/merchant-support-observability.server";

const SYSTEM_UPDATES_PAGE_SIZE = 10;

/** @param {{ request: Request, context?: Readonly<import("react-router").RouterContextProvider> }} args */
export async function loader({
  request,
  context = new RouterContextProvider(),
}) {
  const merchant = await getMerchantRequestContext({ request, context });
  const {
    shop,
    authentication: { session },
  } = merchant;
  assertSupportShop(shop, {
    route: "/app/merchant-support",
    capability: "read-messages",
    redirectTo: "/auth/login",
  });
  const url = new URL(request.url);
  const requestedView = url.searchParams.get("view");
  const view =
    requestedView === "updates" || requestedView === "archived"
      ? requestedView
      : "conversation";
  const adminLocale = shopifyAdminUiLocale(request);
  const support = await readMerchantSupportMessages({
    shopId: shop.id,
    view,
    systemUpdateLanguageTag: adminLocale,
    page: Number(url.searchParams.get("page") ?? "1"),
    pageSize:
      view === "conversation"
        ? Number(url.searchParams.get("pageSize") ?? "25")
        : SYSTEM_UPDATES_PAGE_SIZE,
  });
  const scalar = await merchant.readSubscription();
  const subscription =
    scalar && ["ACTIVE", "TRIALING"].includes(scalar.status) ? scalar : null;
  const merchantExperienceState = resolveMerchantExperienceState({
    shop,
    subscription,
  });
  return Response.json({
    ...support,
    view,
    merchantUi: merchantUiContext(shop, session, request),
    localeQuery: new URLSearchParams(merchantUiLocaleQuery(request)).toString(),
    merchantExperienceState,
  });
}

/** @param {{ request: Request, context?: Readonly<import("react-router").RouterContextProvider> }} args */
export async function action({
  request,
  context = new RouterContextProvider(),
}) {
  const merchant = await getMerchantRequestContext({ request, context });
  const {
    shop,
    authentication: { session },
  } = merchant;
  assertSupportShop(shop, {
    route: "/app/merchant-support",
    capability: "send-message",
    redirectTo: "/auth/login",
  });
  // Bound bytes before invoking the form parser, including multipart overhead.
  const reader = request.body?.getReader();
  const parts = [];
  let bytes = 0;
  if (reader) {
    try {
      while (bytes <= 65_536) {
        const next = await reader.read();
        if (next.done) break;
        bytes += next.value.byteLength;
        if (bytes > 65_536) {
          await reader.cancel();
          return Response.json(
            { marked: false, errorCode: "SEND_FAILED" },
            { status: 413 },
          );
        }
        parts.push(next.value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  let formData;
  try {
    formData = await new Response(new Blob(parts), {
      headers: { "Content-Type": request.headers.get("content-type") ?? "" },
    }).formData();
  } catch {
    return Response.json({ marked: false }, { status: 400 });
  }

  const intent = String(formData.get("intent") ?? "compose");

  if (intent === "archive-read-updates") {
    if ([...formData.keys()].length !== 1)
      return Response.json({ errorCode: "ARCHIVE_FAILED" }, { status: 400 });
    try {
      await archiveReadMerchantSystemUpdates({ shopId: shop.id });
      return redirect(
        supportHref({
          view: "updates",
          localeQuery: new URLSearchParams(merchantUiLocaleQuery(request)).toString(),
        }),
      );
    } catch (error) {
      recordMerchantSupportArchiveFailure(shop.id, error);
      return Response.json({ errorCode: "ARCHIVE_FAILED" }, { status: 500 });
    }
  }

  if (intent === "read-batch") {
    const keys = [...formData.keys()];
    if (
      keys.length !== 2 ||
      formData.getAll("intent").length !== 1 ||
      formData.getAll("messageIds").length !== 1 ||
      keys.some((key) => !["intent", "messageIds"].includes(key))
    )
      return Response.json({ marked: false }, { status: 400 });
    let messageIds;
    try {
      messageIds = JSON.parse(String(formData.get("messageIds")));
    } catch {
      return Response.json({ marked: false }, { status: 400 });
    }
    if (
      !Array.isArray(messageIds) ||
      messageIds.length < 1 ||
      messageIds.length > 50 ||
      messageIds.some(
        (id) => typeof id !== "string" || !id.trim() || id.length > 191,
      ) ||
      new Set(messageIds).size !== messageIds.length
    )
      return Response.json({ marked: false }, { status: 400 });
    return Response.json(
      await markMerchantSupportMessagesRead({ shopId: shop.id, messageIds }),
    );
  }

  if (intent === "read") {
    return Response.json({
      marked: await markMerchantSupportMessageRead({
        shopId: shop.id,
        messageId: String(formData.get("messageId") ?? ""),
      }),
    });
  }

  if (intent !== "compose") {
    return Response.json({ errorCode: "UNSUPPORTED_ACTION" }, { status: 400 });
  }

  const authoredBody = AuthoredSupportBodySchema.safeParse(
    String(formData.get("body") ?? ""),
  );
  if (!authoredBody.success) {
    return Response.json({ errorCode: "SEND_FAILED" }, { status: 400 });
  }

  try {
    return Response.json(
      await composeMerchantMessage({
        shopId: shop.id,
        body: authoredBody.data,
        shopifyUserId:
          session.onlineAccessInfo?.associated_user?.id?.toString() ?? null,
      }),
    );
  } catch (error) {
    recordMerchantSupportSendFailure(shop.id, error);
    return Response.json({ errorCode: "SEND_FAILED" }, { status: 400 });
  }
}

/** @param {{ view: string, page?: number, pageSize?: number, localeQuery?: string }} options */
function supportHref({ view, page = 1, pageSize = 25, localeQuery }) {
  const params = new URLSearchParams(localeQuery);
  if (view !== "conversation") params.set("view", view);
  if (page > 1) params.set("page", String(page));
  if (view === "conversation" && pageSize !== 25)
    params.set("pageSize", String(pageSize));
  return `/app/merchant-support${params.size ? `?${params}` : ""}`;
}

export default function MerchantSupport() {
  const support = useLoaderData();
  const fetcher = useFetcher();
  const archiveFetcher = useFetcher();
  const navigate = useNavigate();
  const { revalidate } = useRevalidator();
  const i18n = createMerchantI18n(support.merchantUi);
  const archived = support.view === "archived";
  const updates = archived || support.view === "updates";
  const view = archived ? "archived" : updates ? "updates" : "conversation";
  const newer = updates
    ? i18n.t("support.newerUpdates")
    : i18n.t("support.previous");
  const older = updates
    ? i18n.t("support.olderUpdates")
    : i18n.t("support.next");
  const [body, setBody] = useState("");
  const [validationError, setValidationError] = useState("");
  const lastSentMessage = useRef(/** @type {string | null} */ (null));
  const actionError =
    fetcher.data?.errorCode === "UNSUPPORTED_ACTION"
      ? i18n.t("support.unsupportedAction")
      : fetcher.data?.errorCode === "SEND_FAILED"
        ? i18n.t("support.sendFailed")
        : "";
  const messages = support.items ?? [];
  const graphemeCount = useMemo(() => countGraphemes(body), [body]);
  const unreadMessages = messages.filter(
    (/** @type {any} */ message) =>
      ["ADMINISTRATIVE", "SYSTEM"].includes(message.kind) &&
      message.state === "AVAILABLE" &&
      !message.readAt,
  );
  const unreadMessageIds = unreadMessages.map(
    (/** @type {any} */ message) => message.id,
  );
  const unreadMessageKey = JSON.stringify(unreadMessageIds);

  useEffect(() => {
    const messageId = fetcher.data?.messageId;
    if (
      fetcher.state !== "idle" ||
      !messageId ||
      lastSentMessage.current === messageId
    )
      return;
    lastSentMessage.current = messageId;
    setBody("");
    if (!updates && support.page > 1) {
      void navigate(
        supportHref({
          view: "conversation",
          pageSize: support.pageSize,
          localeQuery: support.localeQuery,
        }),
      );
    }
  }, [
    fetcher.data,
    fetcher.state,
    navigate,
    support.localeQuery,
    support.page,
    support.pageSize,
    updates,
  ]);

  useEffect(() => {
    let cancelled = false;
    void markUnreadMessages({
      messageIds: JSON.parse(unreadMessageKey),
      revalidate,
      isCancelled: () => cancelled,
    });
    return () => {
      cancelled = true;
    };
  }, [unreadMessageKey, revalidate]);

  /** @param {import("react").FormEvent<HTMLFormElement>} event */
  function submitMessage(event) {
    event.preventDefault();
    if (fetcher.state !== "idle") return;
    try {
      AuthoredSupportBodySchema.parse(body);
    } catch {
      setValidationError(i18n.t("support.messageLengthError", { max: 500 }));
      return;
    }
    setValidationError("");
    fetcher.submit({ intent: "compose", body }, { method: "post" });
  }

  const pagination =
    support.totalPages > 1 ? (
      <nav
        className="merchant-support-pagination"
        aria-label={
          updates
            ? i18n.t("support.updates")
            : i18n.t("support.paginationLabel")
        }
      >
        {support.page > 1 ? (
          <Link
            to={supportHref({
              localeQuery: support.localeQuery,
              view,
              page: support.page - 1,
              pageSize: support.pageSize,
            })}
          >
            {newer}
          </Link>
        ) : (
          <span aria-disabled="true">{newer}</span>
        )}
        <span>
          {i18n.t("support.page", {
            page: i18n.formatNumber(support.page),
            totalPages: i18n.formatNumber(support.totalPages),
          })}
        </span>
        {support.page < support.totalPages ? (
          <Link
            to={supportHref({
              localeQuery: support.localeQuery,
              view,
              page: support.page + 1,
              pageSize: support.pageSize,
            })}
          >
            {older}
          </Link>
        ) : (
          <span aria-disabled="true">{older}</span>
        )}
      </nav>
    ) : null;

  return (
    <s-page heading={i18n.t("merchantNav.support")}>
      <div className="merchant-support-page moda-page-shell moda-page-shell--narrow">
        <nav
          className="merchant-support-views"
          aria-label={i18n.t("merchantNav.support")}
        >
          <Link
            to={supportHref({
              localeQuery: support.localeQuery,
              view: "conversation",
              pageSize: updates ? undefined : support.pageSize,
            })}
            aria-current={updates ? undefined : "page"}
          >
            {i18n.t("support.thread")}
          </Link>
          <Link
            to={supportHref({ view: "updates", localeQuery: support.localeQuery })}
            aria-current={archived ? "location" : updates ? "page" : undefined}
          >
            {i18n.t("support.updates")}
          </Link>
        </nav>
        {!updates && (
          <s-section heading={i18n.t("support.contactHeading")}>
            <form
              className="merchant-support-compose"
              onSubmit={submitMessage}
              noValidate
            >
              <label htmlFor="message-body">
                {i18n.t("support.messageLabel")}
              </label>
              <textarea
                id="message-body"
                dir="auto"
                rows={3}
                value={body}
                onChange={(event) => {
                  setBody(event.target.value);
                  setValidationError("");
                }}
                disabled={fetcher.state !== "idle"}
                aria-describedby={
                  validationError || actionError
                    ? "message-count message-error"
                    : "message-count"
                }
                aria-invalid={validationError ? true : undefined}
                required
              />
              {validationError || actionError ? (
                <p
                  className="merchant-support-error"
                  id="message-error"
                  role="alert"
                >
                  {validationError || actionError}
                </p>
              ) : null}
              <div className="merchant-support-compose-actions">
                <div id="message-count">
                  {i18n.formatNumber(graphemeCount)}/{i18n.formatNumber(500)}
                </div>
                <button
                  type="submit"
                  disabled={fetcher.state !== "idle" || !body.trim()}
                >
                  {fetcher.state !== "idle"
                    ? i18n.t("support.sending")
                    : i18n.t("support.send")}
                </button>
              </div>
              {fetcher.state === "idle" && fetcher.data?.messageId && !body && (
                <p role="status">{i18n.t("support.messageSent")}</p>
              )}
            </form>
          </s-section>
        )}
        <s-section
          heading={
            archived
              ? i18n.t("support.archivedUpdates")
              : updates
                ? i18n.t("support.updates")
                : i18n.t("support.thread")
          }
        >
          {updates && (
            <>
              <div className="merchant-support-update-actions">
                <Link
                  to={supportHref({
                    view: archived ? "updates" : "archived",
                    localeQuery: support.localeQuery,
                  })}
                >
                  {archived
                    ? i18n.t("support.backToUpdates")
                    : i18n.t("support.archivedUpdates")}
                </Link>
                {!archived && support.total > 0 && (
                  <archiveFetcher.Form method="post">
                    <input
                      type="hidden"
                      name="intent"
                      value="archive-read-updates"
                    />
                    <button
                      type="submit"
                      disabled={archiveFetcher.state !== "idle"}
                    >
                      {i18n.t("support.archiveReadUpdates")}
                    </button>
                  </archiveFetcher.Form>
                )}
              </div>
              {!archived &&
                archiveFetcher.data?.errorCode === "ARCHIVE_FAILED" && (
                  <p className="merchant-support-error" role="alert">
                    {i18n.t("support.archiveFailed")}
                  </p>
                )}
              {pagination}
            </>
          )}
          {messages.length === 0 ? (
            <p>
              {archived
                ? i18n.t("support.archivedUpdatesEmpty")
                : updates
                  ? i18n.t("support.updatesEmpty")
                  : i18n.t("support.empty")}
            </p>
          ) : (
            <ol
              className={
                updates
                  ? "merchant-support-thread merchant-support-updates"
                  : "merchant-support-thread"
              }
            >
              {messages.map((/** @type {any} */ message) => (
                <MessageCard
                  key={message.id}
                  message={message}
                  i18n={i18n}
                  merchantExperienceState={support.merchantExperienceState}
                />
              ))}
            </ol>
          )}
          {!updates && pagination}
        </s-section>
      </div>
    </s-page>
  );
}

export const countGraphemes = countUnicodeGraphemes;

/** @param {{ messageIds: string[], revalidate: () => void, fetchImpl?: typeof fetch, isCancelled?: () => boolean }} args */
export async function markUnreadMessages({
  messageIds,
  revalidate,
  fetchImpl = fetch,
  isCancelled = () => false,
}) {
  const unreadIds = messageIds.filter(Boolean);
  if (unreadIds.length === 0) return false;

  if (isCancelled()) return false;
  try {
    const form = new FormData();
    form.set("intent", "read-batch");
    form.set("messageIds", JSON.stringify(unreadIds));
    const response = await fetchImpl("/app/merchant-support", {
      method: "POST",
      body: form,
      credentials: "include",
    });
    if (!response.ok) return false;
    const result = await response.json();
    if (result?.marked !== true || isCancelled()) return false;
    revalidate();
    return true;
  } catch {
    return false;
  }
}

/** @param {{ message: any, i18n: any, merchantExperienceState: string }} props */
function MessageCard({ message, i18n, merchantExperienceState }) {
  const isMerchant = message.kind === "MERCHANT";
  const label = isMerchant
    ? i18n.t("support.you")
    : i18n.t("support.modaSupport");
  const hasTranslation = message.isTranslated === true;
  const [showOriginal, setShowOriginal] = useState(false);
  const unavailable = !isMerchant && message.displayBody === null;
  const recoveryAction =
    message.kind === "SYSTEM" && message.state === "AVAILABLE"
      ? getRecoverySupportMessageAction({
          systemCode: message.systemCode,
          systemVersion: message.systemVersion,
          checkoutRecoveryId: message.checkoutRecoveryId,
          merchantExperienceState:
            /** @type {import("@/services/shop/merchant-route-access-policy").MerchantExperienceState} */ (
              merchantExperienceState
            ),
        })
      : null;
  const systemAction =
    recoveryAction ??
    (message.kind === "SYSTEM"
      ? getMerchantSystemMessageAction(
          message.systemCode,
          /** @type {import("@/services/shop/merchant-route-access-policy").MerchantExperienceState} */ (
            merchantExperienceState
          ),
        )
      : null);

  return (
    <li
      className={`merchant-support-message merchant-support-message-${message.kind.toLowerCase()}`}
    >
      <div className="merchant-support-message-header">
        {message.kind !== "SYSTEM" && <strong>{label}</strong>}
        <time dateTime={message.createdAt}>
          {i18n.formatDateTime(message.createdAt)}
        </time>
      </div>
      {unavailable ? (
        <p role="status">
          {message.state === "FAILED"
            ? i18n.t("support.translationUnavailable")
            : i18n.t("support.translationProcessing")}
        </p>
      ) : (
        <p dir="auto">
          {showOriginal ? message.originalBody : message.displayBody}
        </p>
      )}
      {hasTranslation ? (
        <button
          type="button"
          onClick={() => setShowOriginal((current) => !current)}
        >
          {showOriginal
            ? i18n.t("support.viewTranslation")
            : i18n.t("support.viewOriginal")}
        </button>
      ) : null}
      {systemAction ? (
        <Link to={systemAction.href}>{i18n.t(systemAction.labelKey)}</Link>
      ) : null}
    </li>
  );
}

MessageCard.propTypes = {
  message: PropTypes.shape({
    id: PropTypes.string.isRequired,
    kind: PropTypes.oneOf(["ADMINISTRATIVE", "SYSTEM", "MERCHANT"]).isRequired,
    state: PropTypes.oneOf(["PROCESSING", "AVAILABLE", "FAILED"]).isRequired,
    originalBody: PropTypes.string.isRequired,
    displayBody: PropTypes.string,
    isTranslated: PropTypes.bool,
    systemCode: PropTypes.string,
    systemVersion: PropTypes.string,
    checkoutRecoveryId: PropTypes.string,
    createdAt: PropTypes.string.isRequired,
  }).isRequired,
  i18n: PropTypes.shape({
    t: PropTypes.func.isRequired,
    formatDateTime: PropTypes.func.isRequired,
  }).isRequired,
  merchantExperienceState: PropTypes.string.isRequired,
};
