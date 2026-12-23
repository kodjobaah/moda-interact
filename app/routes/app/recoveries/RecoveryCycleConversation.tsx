import { useState } from "react";
import { RecoveryMessageList } from "../recovery-detail/recovery-message-list";
import { sectionUrl, type Messages } from "../recovery-detail/state";
import type { MerchantI18n } from "../recovery-detail/recovery-ui-types";
import type { EmbedContext } from "./recovery-list-state";
import { CycleArchivePage } from "./CycleArchivePage";
import "../recovery-detail/recovery-conversation.css";

export function RecoveryCycleConversation({
  id,
  embed,
  i18n,
}: {
  id: string;
  embed: EmbedContext;
  i18n: MerchantI18n;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{i18n.t("chart.conversation")}</summary>
      {open && (
        <CycleArchivePage<Messages>
          firstUrl={sectionUrl(id, "messages", embed, null, true)}
          pageUrl={(cursor) => sectionUrl(id, "messages", embed, cursor)}
          t={i18n.t}
          empty={i18n.t("recoveryDetail.noConversation")}
          render={(page) => (
            <RecoveryMessageList
              items={page.items}
              t={i18n.t}
              i18n={i18n}
              stamp={(value) =>
                value
                  ? i18n.formatDateTime(value)
                  : i18n.t("common.unavailable")
              }
            />
          )}
        />
      )}
    </details>
  );
}
