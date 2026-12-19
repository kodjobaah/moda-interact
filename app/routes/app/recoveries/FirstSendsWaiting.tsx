import { Link } from "react-router";
import type { PendingRecoveryPage } from "../../../services/pending-recovery/pending-recovery-reader.server";
import type { MerchantI18n } from "../recovery-detail/recovery-ui-types";
import { RecoverySendTiming } from "./RecoverySendTiming";

export function FirstSendsWaiting({
  page,
  i18n,
  pageUrl,
}: {
  page: PendingRecoveryPage;
  i18n: MerchantI18n;
  pageUrl: (page: number) => string;
}) {
  const { t } = i18n;
  if (!page.available)
    return (
      <section
        className="recovery-list__results"
        aria-label={t("recoveries.firstSends")}
      >
        <h2>{t("recoveries.firstSends")}</h2>
        <p className="recovery-list__notice" role="status">
          {t("common.unavailable")}
        </p>
      </section>
    );
  if (page.total === 0) return null;
  return (
    <section
      className="recovery-list__results"
      aria-labelledby="recovery-first-sends"
    >
      <h2 id="recovery-first-sends">{t("recoveries.firstSends")}</h2>
      <ul className="recovery-list__rows">
        {page.items.map((item) => (
          <li key={item.id} className="recovery-list__row">
            <h3>
              {item.lastActivityAt
                ? t("recoveries.checkout", {
                    date: i18n.formatDateTime(item.lastActivityAt, {
                      year: "numeric",
                    }),
                  })
                : t("recoveries.views.waiting")}
            </h3>
            <dl>
              <RecoverySendTiming
                i18n={i18n}
                dueAt={item.scheduledFor}
                attempts={0}
              />
            </dl>
          </li>
        ))}
      </ul>
      {page.totalPages > 1 && (
        <nav
          className="recovery-list__pagination"
          aria-label={t("recoveries.firstSends")}
        >
          {page.page > 1 && (
            <Link to={pageUrl(page.page - 1)}>{t("usage.previous")}</Link>
          )}
          {page.page < page.totalPages && (
            <Link to={pageUrl(page.page + 1)}>{t("usage.next")}</Link>
          )}
        </nav>
      )}
    </section>
  );
}
