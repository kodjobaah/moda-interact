import { useState } from "react";
import { Form, Link } from "react-router";
import { createMerchantI18n } from "../../../utils/merchant-i18n";
import type { readManualApprovals } from "./manual-approval.server";
import type { EmbedContext, RecoveryListData } from "./recovery-list-state";
import { RecoveryCycleHistory } from "./RecoveryCycleHistory";

type ApprovalPage = NonNullable<
  Awaited<ReturnType<typeof readManualApprovals>>
>;

export function ManualApprovalPanel({
  approvals,
  merchantUi,
  busy,
  approvalsUrl,
  embed,
}: {
  approvals: ApprovalPage | null;
  merchantUi: RecoveryListData["merchantUi"];
  busy: boolean;
  approvalsUrl: (page: number) => string;
  embed?: EmbedContext;
}) {
  const i18n = createMerchantI18n(merchantUi);
  const { t } = i18n;
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const hasSelection = approvals?.items.some((item) => selected.has(item.id));
  const changeSelection = (id: string, checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  return (
    <section
      className="recovery-list__results"
      aria-labelledby="recoveries-approvals-title"
    >
      <div className="recovery-list__results-heading">
        <div>
          <h2 id="recoveries-approvals-title">
            {t("recoveries.manualAwaiting")}
          </h2>
          <p>{t("recoveries.manualHelp")}</p>
        </div>
        {approvals && (
          <Form method="post" preventScrollReset>
            <button
              className="recovery-list__button"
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
        )}
      </div>
      {!approvals ? (
        <p className="recovery-list__notice" role="alert">
          {t("common.unavailable")}
        </p>
      ) : (
        <>
          {approvals.items.length > 0 ? (
            <Form method="post" preventScrollReset>
              <ul className="recovery-list__rows">
                {approvals.items.map((item) => (
                  <ManualApprovalRow
                    key={item.id}
                    item={item}
                    i18n={i18n}
                    embed={embed}
                    busy={busy}
                    checked={selected.has(item.id)}
                    onSelectionChange={changeSelection}
                  />
                ))}
              </ul>
              <button
                className="recovery-list__button recovery-list__button--primary recovery-list__approval-submit"
                type="submit"
                disabled={busy || !hasSelection}
              >
                {t("recoveries.manualSendSelected")}
              </button>
            </Form>
          ) : (
            <div className="recovery-list__notice" role="status">
              <p>{t("recoveries.manualEmpty")}</p>
            </div>
          )}
          {(approvals.page > 1 || approvals.hasNext) && (
            <nav
              className="recovery-list__pagination"
              aria-label={t("recoveries.manualAwaiting")}
            >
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
            </nav>
          )}
        </>
      )}
    </section>
  );
}

function ManualApprovalRow({
  item,
  i18n,
  busy,
  checked,
  onSelectionChange,
  embed,
}: {
  item: ApprovalPage["items"][number];
  i18n: ReturnType<typeof createMerchantI18n>;
  busy: boolean;
  checked: boolean;
  onSelectionChange: (id: string, checked: boolean) => void;
  embed?: EmbedContext;
}) {
  const { t } = i18n;
  const { displayName, email, phone } = item.customer;
  const amount = () => {
    if (item.amount === null || !item.currency) return t("common.unavailable");
    try {
      return i18n.formatMoney(item.amount, item.currency);
    } catch {
      return t("common.unavailable");
    }
  };

  return (
    <li className="recovery-list__row recovery-list__approval-row">
      <label className="recovery-list__approval-choice">
        <input
          type="checkbox"
          name="selectedRecoveryId"
          value={item.id}
          checked={checked}
          disabled={busy}
          onChange={(event) =>
            onSelectionChange(item.id, event.currentTarget.checked)
          }
        />
        <span className="recovery-list__approval-checkout">
          <strong dir="auto">{displayName || email || t("chart.guest")}</strong>
          {displayName && email && <span dir="auto">{email}</span>}
          {phone && <span dir="ltr">{phone}</span>}
          <span className="recovery-list__approval-meta">
            <strong>{amount()}</strong>
            <time dateTime={item.detectedAt}>
              {i18n.formatDateTime(item.detectedAt, { year: "numeric" })}
            </time>
          </span>
          {item.titles.length > 0 && (
            <span dir="auto">{item.titles.join(", ")}</span>
          )}
        </span>
      </label>
      <button
        className="recovery-list__button"
        type="submit"
        name="recoveryId"
        value={item.id}
        disabled={busy}
      >
        {t("recoveries.manualSend")}
      </button>
      {item.cycle > 0 && <p>{t("recoveries.cycle", { cycle: item.cycle })}</p>}
      {item.cycle > 1 && embed && <RecoveryCycleHistory id={item.id} embed={embed} i18n={i18n} />}
    </li>
  );
}
