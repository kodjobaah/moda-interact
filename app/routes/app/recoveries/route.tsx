import {
  data as routeData,
  Form,
  Link,
  useActionData,
  useLoaderData,
  useNavigation,
  useRevalidator,
  useRouteError,
} from "react-router";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import db from "../../../db.server";
import { createMerchantI18n } from "../../../utils/merchant-i18n";
import { requireRecoveryHistory } from "./access.server";
import {
  approveManualRecovery,
  readManualApprovals,
  setManualApprovalMode,
} from "./manual-approval.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { loadRecoveryList } from "./loader.server";
import RecoveryList from "./RecoveryList";

export async function loader(args: LoaderFunctionArgs) {
  const params = new URL(args.request.url).searchParams;
  if (params.get("view") !== "awaiting-approval") {
    return { view: "history" as const, history: await loadRecoveryList(args) };
  }
  const { shopId, merchantUi, embed } = await requireRecoveryHistory(
    args.request,
    args.context,
  );
  const page = params.get("approvalPage") ?? "1";
  if (!/^[1-9][0-9]{0,3}$/.test(page))
    throw new Response(null, { status: 400 });
  const approvals = await readManualApprovals(db, shopId, Number(page));
  return { view: "awaiting-approval" as const, merchantUi, embed, approvals };
}

export async function action({ request, context }: ActionFunctionArgs) {
  const { shopId } = await requireRecoveryHistory(request, context);
  const raw = await request.text();
  if (raw.length > 4096) return routeData({ ok: false }, { status: 400 });
  const submitted = new URLSearchParams(raw);
  if (
    [...submitted.keys()].some(
      (key) => !["recoveryId", "selectedRecoveryId", "enabled"].includes(key),
    )
  )
    return routeData({ ok: false }, { status: 400 });
  const recoveryId = submitted.get("recoveryId");
  const recoveryIds = recoveryId
    ? [recoveryId]
    : submitted.getAll("selectedRecoveryId");
  const enabled = submitted.get("enabled");
  const ok =
    recoveryIds.length > 0 &&
    recoveryIds.length <= 25 &&
    recoveryIds.every((id) => /^[A-Za-z0-9_-]{1,128}$/.test(id)) &&
    enabled === null
      ? (await approveManualRecovery(db, shopId, recoveryIds)) > 0
      : submitted.size === 1 && (enabled === "true" || enabled === "false")
        ? await setManualApprovalMode(db, shopId, enabled === "true")
        : false;
  return routeData({ ok }, { status: ok ? 200 : 409 });
}
export default function RecoveryListRoute() {
  const data = useLoaderData<typeof loader>();
  const navigation = useNavigation();
  const revalidator = useRevalidator();
  const actionResult = useActionData<typeof action>();
  const selected = data.view === "awaiting-approval";
  const embed = data.view === "history" ? data.history.embed : data.embed;
  const merchantUi =
    data.view === "history" ? data.history.merchantUi : data.merchantUi;
  const i18n = createMerchantI18n(merchantUi);
  const t = i18n.t;
  const approvalsUrl = (page = 1) =>
    "/app/recoveries?" +
    new URLSearchParams({
      ...embed,
      view: "awaiting-approval",
      approvalPage: String(page),
    });
  const approvals = data.view === "awaiting-approval" ? data.approvals : null;
  const busy = navigation.state !== "idle" || revalidator.state !== "idle";
  const formatAmount = (amount: string | null, currency: string | null) => {
    if (amount === null || !currency) return t("common.unavailable");
    try {
      return i18n.formatMoney(amount, currency);
    } catch {
      return t("common.unavailable");
    }
  };
  return (
    <>
      <nav aria-label={t("recoveries.title")}>
        <Link
          to={"/app/recoveries?" + new URLSearchParams(embed)}
          aria-current={!selected ? "page" : undefined}
        >
          {t("recoveries.title")}
        </Link>
        {" · "}
        <Link to={approvalsUrl()} aria-current={selected ? "page" : undefined}>
          {t("recoveries.manualAwaiting")}
        </Link>
      </nav>
      {data.view === "history" ? (
        <>
          {actionResult && (
            <p role="status">
              {t(
                actionResult.ok
                  ? "recoveries.manualSaved"
                  : "recoveries.manualUnavailable",
              )}
            </p>
          )}
          <RecoveryList
            data={data.history}
            busy={busy}
            onRefresh={() => revalidator.revalidate()}
          />
        </>
      ) : (
        <main
          className="recovery-list moda-page-shell moda-page-shell--wide"
          aria-busy={busy}
        >
          <h1>{t("recoveries.manualAwaiting")}</h1>
          {actionResult && (
            <p role="status">
              {t(
                actionResult.ok
                  ? "recoveries.manualSaved"
                  : "recoveries.manualUnavailable",
              )}
            </p>
          )}
          {!approvals ? (
            <p>{t("common.unavailable")}</p>
          ) : (
            <>
              <Form method="post">
                <button
                  type="submit"
                  name="enabled"
                  value={String(!approvals.enabled)}
                  disabled={busy}
                >
                  {t(
                    approvals.enabled
                      ? "recoveries.manualSwitchAutomatic"
                      : "recoveries.manualEnable",
                  )}
                </button>
              </Form>
              <p>{t("recoveries.manualHelp")}</p>
              {!approvals.items.length && <p>{t("recoveries.manualEmpty")}</p>}
              <Form method="post">
                <ul>
                  {approvals.items.map((item) => (
                    <li key={item.id}>
                      <label>
                        <input
                          type="checkbox"
                          name="selectedRecoveryId"
                          value={item.id}
                          disabled={busy}
                        />
                        {formatAmount(item.amount, item.currency)}
                      </label>{" "}
                      <time dateTime={item.detectedAt}>
                        {i18n.formatDate(item.detectedAt, {})}
                      </time>
                      {item.titles.length > 0 && (
                        <p>{item.titles.join(", ")}</p>
                      )}
                      <button
                        type="submit"
                        name="recoveryId"
                        value={item.id}
                        disabled={busy}
                      >
                        {t("recoveries.manualSend")}
                      </button>
                    </li>
                  ))}
                </ul>
                {approvals.items.length > 0 && (
                  <button type="submit" disabled={busy}>
                    {t("recoveries.manualSendSelected")}
                  </button>
                )}
              </Form>
              {approvals.page > 1 && (
                <Link to={approvalsUrl(approvals.page - 1)}>
                  {t("usage.previous")}
                </Link>
              )}
              {approvals.hasNext && (
                <Link to={approvalsUrl(approvals.page + 1)}>
                  {t("usage.next")}
                </Link>
              )}
            </>
          )}
        </main>
      )}
    </>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}
export const headers: HeadersFunction = (args) => boundary.headers(args);
