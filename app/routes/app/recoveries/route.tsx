import {
  data as routeData,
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
import { RecoveryListContent } from "./RecoveryList";
import { RecoveryPage } from "./RecoveryPage";
import { RecoveryViewTabs } from "./RecoveryViewTabs";
import { ManualApprovalPanel } from "./ManualApprovalPanel";
import { recoveryListUrl } from "./recovery-list-state";
import type { RecoveryView } from "../../../services/recoveries/recovery-views";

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
  const awaitingApproval = data.view === "awaiting-approval";
  const { embed, merchantUi } = awaitingApproval ? data : data.history;
  const { t } = createMerchantI18n(merchantUi);
  const approvalsUrl = (page = 1) =>
    "/app/recoveries?" +
    new URLSearchParams({
      ...embed,
      view: "awaiting-approval",
      approvalPage: String(page),
    });
  const viewUrl = (view: RecoveryView) =>
    view === "awaiting-approval"
      ? approvalsUrl()
      : awaitingApproval
        ? "/app/recoveries?" + new URLSearchParams({ ...embed, delivery: view })
        : recoveryListUrl({ ...data.history.filters, delivery: view, cursor: null }, embed);
  const afterHeader = (
    <>
      <RecoveryViewTabs
        view={awaitingApproval ? "awaiting-approval" : (data.history.filters.delivery ?? "confirmed")}
        viewUrl={viewUrl}
        merchantUi={merchantUi}
      />
      {actionResult && (
        <p role={actionResult.ok ? "status" : "alert"}>
          {t(
            actionResult.ok
              ? "recoveries.manualSaved"
              : "recoveries.manualUnavailable",
          )}
        </p>
      )}
    </>
  );
  const busy = navigation.state !== "idle" || revalidator.state !== "idle";
  const refresh = () => revalidator.revalidate();

  return (
    <RecoveryPage
      merchantUi={merchantUi}
      busy={busy}
      onRefresh={refresh}
      afterHeader={afterHeader}
    >
      {awaitingApproval ? (
        <ManualApprovalPanel
          key={data.approvals?.page}
          approvals={data.approvals}
          merchantUi={merchantUi}
          busy={busy}
          approvalsUrl={approvalsUrl}
          embed={embed}
        />
      ) : (
        <RecoveryListContent
          data={data.history}
          busy={busy}
          onRefresh={refresh}
        />
      )}
    </RecoveryPage>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}
export const headers: HeadersFunction = (args) => boundary.headers(args);
