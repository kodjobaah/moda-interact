import { Form, Link } from "react-router";
import { createMerchantI18n } from "../../../utils/merchant-i18n";
import {
  listStatuses,
  recoveryListUrl,
  type RecoveryListData,
} from "./recovery-list-state";
import { recoveryViews } from "../../../services/recoveries/recovery-views";
import { RecoveryRow } from "./RecoveryRow";
import { FirstSendsWaiting } from "./FirstSendsWaiting";
import { RecoveryPage } from "./RecoveryPage";

type RecoveryListProps = {
  data: RecoveryListData;
  busy?: boolean;
  onRefresh: () => void;
};

export default function RecoveryList({
  data,
  busy = false,
  onRefresh,
}: RecoveryListProps) {
  return (
    <RecoveryPage
      merchantUi={data.merchantUi}
      busy={busy}
      onRefresh={onRefresh}
    >
      <RecoveryListContent data={data} busy={busy} onRefresh={onRefresh} />
    </RecoveryPage>
  );
}

export function RecoveryListContent({
  data,
  busy = false,
  onRefresh,
}: RecoveryListProps) {
  const i18n = createMerchantI18n(data.merchantUi);
  const t = i18n.t;
  const { filters, embed, page } = data;
  const firstSends = filters.delivery === "pending" ? data.firstSends : undefined;
  const hasFirstSends = Boolean(firstSends?.items.length);
  const viewLabel = recoveryViews.find(({ id }) => id === filters.delivery)?.label ?? "recoveries.title";
  const clear = recoveryListUrl(
    {
      ...filters,
      from: data.presets.month,
      to: data.today,
      q: "",
      status: "all",
      pageSize: 25,
      cursor: null,
    },
    embed,
  );
  const preset = (from: string) =>
    recoveryListUrl({ ...filters, from, to: data.today, cursor: null }, embed);
  const money = (value: string | null, currency: string | null) => {
    if (value === null || !currency?.trim()) return t("common.unavailable");
    try {
      return i18n.formatMoney(value, currency);
    } catch {
      return t("common.unavailable");
    }
  };
  const calendarLabel = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
      ? i18n.formatDate(`${value}T12:00:00Z`, { timeZone: "UTC" })
      : value;
  return (
    <>
      <section
        className="recovery-list__filters"
        aria-label={t("recoveries.filters")}
      >
        <nav
          className="recovery-list__presets"
          aria-label={t("recoveries.dates")}
        >
          <Link to={preset(data.presets.today)}>{t("recoveries.today")}</Link>
          <Link to={preset(data.presets.week)}>{t("recoveries.week")}</Link>
          <Link to={preset(data.presets.month)}>{t("recoveries.month")}</Link>
          <a href="#recovery-from">{t("recoveries.custom")}</a>
        </nav>
        <Form
          method="get"
          action="/app/recoveries"
          key={recoveryListUrl(filters, embed)}
          className="recovery-list__form"
          preventScrollReset
        >
          {Object.entries(embed).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <input type="hidden" name="pageSize" value={filters.pageSize} />
          {filters.delivery && <input type="hidden" name="delivery" value={filters.delivery} />}
          <label htmlFor="recovery-from">
            {t("recoveries.from")}
            <input
              id="recovery-from"
              name="from"
              type="date"
              defaultValue={filters.from}
              max={data.today}
              required
            />
          </label>
          <label htmlFor="recovery-to">
            {t("recoveries.to")}
            <input
              id="recovery-to"
              name="to"
              type="date"
              defaultValue={filters.to}
              max={data.today}
              required
            />
          </label>
          <label htmlFor="recovery-search" className="recovery-list__search">
            {t("recoveries.search")}
            <input
              id="recovery-search"
              name="q"
              type="search"
              defaultValue={filters.q}
              maxLength={100}
            />
          </label>
          <label htmlFor="recovery-status">
            {t("pending.status")}
            <select
              id="recovery-status"
              name="status"
              defaultValue={filters.status}
            >
              {listStatuses.map((status) => (
                <option key={status} value={status}>
                  {t(`recoveries.status.${status}`)}
                </option>
              ))}
            </select>
          </label>
          <button
            className="recovery-list__button recovery-list__button--primary"
            type="submit"
            disabled={busy}
          >
            {t("recoveries.apply")}
          </button>
        </Form>
        <div className="recovery-list__filter-footer">
          <p>{t("recoveries.zone", { zone: data.merchantUi.timeZone })}</p>
          <Link to={clear}>{t("recoveries.clear")}</Link>
        </div>
      </section>
      <section
        className="recovery-list__results"
        aria-labelledby="recoveries-results"
      >
        <div className="recovery-list__results-heading">
          <h2 id="recoveries-results">{t(viewLabel)}</h2>
          <p>
            {calendarLabel(filters.from)} — {calendarLabel(filters.to)}
          </p>
        </div>
        {busy ? (
          <div role="status" className="recovery-list__loading">
            <span>{t("recoveries.loading")}</span>
            {[0, 1, 2].map((n) => (
              <div
                className="recovery-list__skeleton"
                key={n}
                aria-hidden="true"
              />
            ))}
          </div>
        ) : (
          <>
            {data.state === "invalid" ? (
              <div role="alert" className="recovery-list__notice">
                <h3>{t(`recoveries.invalid.${data.error}`)}</h3>
                <Link to={clear}>{t("recoveries.clear")}</Link>
              </div>
            ) : null}
            {data.state === "error" ? (
              <div role="alert" className="recovery-list__notice">
                <h3>{t("recoveries.error")}</h3>
                <button
                  type="button"
                  className="recovery-list__button"
                  onClick={onRefresh}
                >
                  {t("pending.refresh")}
                </button>
              </div>
            ) : null}
            {data.state === "never-used" || (data.state === "empty" && !hasFirstSends) ? (
              <div role="status" className="recovery-list__notice">
                <h3>
                  {t(
                    data.state === "never-used"
                      ? "recoveries.never"
                      : "recoveries.empty",
                  )}
                </h3>
                <p>
                  {t(
                    data.state === "never-used"
                      ? "recoveries.neverHint"
                      : "recoveries.emptyHint",
                  )}
                </p>
                {data.state === "empty" ? (
                  <Link to={clear}>{t("recoveries.clear")}</Link>
                ) : null}
              </div>
            ) : null}
            {data.state === "ready" ? (
              <ul className="recovery-list__rows">
                {page.items.map((row) => (
                  <RecoveryRow key={row.id} {...{ row, embed, filters, busy, i18n, money }} />
                ))}
              </ul>
            ) : null}
          </>
        )}
        {(!hasFirstSends || page.items.length > 0) && <nav
          className="recovery-list__pagination"
          aria-label={t("recoveries.pages")}
        >
          {page.previousCursor && !busy ? (
            <Link to={recoveryListUrl(filters, embed, page.previousCursor)}>
              {t("usage.previous")}
            </Link>
          ) : (
            <span aria-disabled="true">{t("usage.previous")}</span>
          )}
          {page.nextCursor && !busy ? (
            <Link to={recoveryListUrl(filters, embed, page.nextCursor)}>
              {t("usage.next")}
            </Link>
          ) : (
            <span aria-disabled="true">{t("usage.next")}</span>
          )}
        </nav>}
      </section>
      {firstSends && (
        <FirstSendsWaiting
          page={firstSends}
          i18n={i18n}
          pageUrl={(firstPage) => recoveryListUrl(filters, embed) + "&firstSendPage=" + firstPage}
        />
      )}
    </>
  );
}
