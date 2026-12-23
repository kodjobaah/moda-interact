import type { RecoveryDeliveryProjection } from "../../../services/recoveries/delivery-projection";
import type {
  readRecoveryDetail,
  readRecoveryMessages,
  readRelatedRecoveries,
} from "../../../services/recoveries/recovery-detail.server";
import {
  recoveryListUrl,
  type ListFilters,
  type EmbedContext,
} from "../recoveries/recovery-list-state";
export type Detail = NonNullable<
  Awaited<ReturnType<typeof readRecoveryDetail>>
>;
export type Messages = NonNullable<
  Awaited<ReturnType<typeof readRecoveryMessages>>
>;
export type Related = NonNullable<
  Awaited<ReturnType<typeof readRelatedRecoveries>>
>;
export type Section<T> = {
  state: "ready" | "error" | "invalid" | "unavailable";
  page: T | null;
};
export type DetailData = {
  exportView?: boolean;
  merchantUi: { locale: string; timeZone: string; fallbackLocale: string };
  embed: EmbedContext;
  filters: ListFilters;
  detail: Detail | null;
  state: "ready" | "error" | "unavailable";
  messages: Section<Messages>;
  related: Section<Related>;
  delivery: Section<RecoveryDeliveryProjection>;
  templates: Array<{
    id: string;
    name: string;
    language: string;
    purpose?:
      | "FOLLOW_UP_NO_OFFER"
      | "FOLLOW_UP_CODE_OFFER"
      | "FOLLOW_UP_AUTOMATIC_OFFER";
  }>;
};
export function recoveryDetailUrl(
  id: string,
  filters: ListFilters,
  embed: EmbedContext,
  exportView = false,
) {
  const url = recoveryListUrl(filters, embed).replace(
    "/app/recoveries?",
    `/app/recoveries/${encodeURIComponent(id)}?`,
  );
  return exportView ? `${url}&view=pdf` : url;
}
export function sectionUrl(
  id: string,
  kind: "messages" | "related" | "cycles",
  embed: EmbedContext,
  cursor?: string | null,
  latest = false,
) {
  const params = new URLSearchParams(embed);
  if (cursor) params.set("cursor", cursor);
  if (latest) params.set("window", "latest");
  return `/app/recoveries/${encodeURIComponent(id)}/${kind}?${params}`;
}
