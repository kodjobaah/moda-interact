import { useEffect, type ReactNode } from "react";
import { useFetcher } from "react-router";
import type { Section } from "../recovery-detail/state";
import type { Translate } from "../recovery-detail/recovery-ui-types";

type ArchivePage = {
  items: readonly unknown[];
  previousCursor: string | null;
  nextCursor: string | null;
};

/** Bounded read-only panels for cycle and message pages. */
export function CycleArchivePage<T extends ArchivePage>({
  firstUrl,
  pageUrl,
  render,
  t,
  empty,
}: {
  firstUrl: string;
  pageUrl: (cursor: string) => string;
  render: (page: T) => ReactNode;
  t: Translate;
  empty: string;
}) {
  const { load, data, state } = useFetcher<Section<T>>();
  useEffect(() => {
    void load(firstUrl);
  }, [firstUrl, load]);
  if (state !== "idle" || !data)
    return <p role="status">{t("recoveries.loading")}</p>;
  const page = data.page;
  if (data.state !== "ready" || !page)
    return (
      <div role="alert">
        <p>{t("recoveries.error")}</p>
        <button
          className="recovery-list__button"
          type="button"
          onClick={() => void load(firstUrl)}
        >
          {t("pending.refresh")}
        </button>
      </div>
    );
  return (
    <>
      {page.items.length ? render(page) : <p role="status">{empty}</p>}
      {(page.previousCursor || page.nextCursor) && (
        <div className="recovery-list__pagination">
          {page.previousCursor && (
            <button
              className="recovery-list__button"
              type="button"
              onClick={() => void load(pageUrl(page.previousCursor!))}
            >
              {t("usage.previous")}
            </button>
          )}
          {page.nextCursor && (
            <button
              className="recovery-list__button"
              type="button"
              onClick={() => void load(pageUrl(page.nextCursor!))}
            >
              {t("usage.next")}
            </button>
          )}
        </div>
      )}
    </>
  );
}
