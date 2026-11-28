import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RecoveryDeliveryPanel } from "../../app/routes/app/recovery-detail/recovery-delivery-panel";
import { creditStateKeys, deliveryStateKeys, failureReasonKeys, retryStatusKeys } from "../../app/routes/app/recovery-detail/recovery-delivery-copy";
import { isRecoveryDeliveryProjection, type DeliverySlot, type RecoveryDeliveryProjection } from "../../app/services/recoveries/delivery-projection";
import { createMerchantI18n, catalogues, SUPPORTED_ADMIN_LOCALES } from "../../app/utils/merchant-i18n";
import type { Section } from "../../app/routes/app/recovery-detail/state";

const sent = "2026-11-28T11:22:37.757Z";
const failed = "2026-11-28T11:22:39.000Z";
const due = "2026-11-29T11:22:39.000Z";
const empty: DeliverySlot = { state: "MISSING", currentSequence: null, history: [], retryStatus: "NONE", recordedNotBeforeAt: null, additionalAttemptsRecorded: 0, additionalAttemptsRemaining: 3 };
const initial: DeliverySlot = { state: "CURRENT", currentSequence: 1, retryStatus: "COOLDOWN", recordedNotBeforeAt: due, additionalAttemptsRecorded: 0, additionalAttemptsRemaining: 3,
  history: [{ sequence: 1, retry: false, initiatedBy: null, attemptStatus: "FAILED", deliveryState: "FAILED", sentAt: sent, failedAt: failed, deliveredAt: null, readAt: null, failureReason: "MARKETING_RESTRICTED", credit: { state: "RESTORED_SPENDABLE", compensatedAt: failed } }] };
const dto: RecoveryDeliveryProjection = { schemaVersion: 1, recoveryId: "owned-recovery", initial, followUp: empty };
const ready = (page: RecoveryDeliveryProjection = dto): Section<RecoveryDeliveryProjection> => ({ state: "ready", page });
function render(section: Section<RecoveryDeliveryProjection> = ready(), locale = "en-GB") {
  const i18n = createMerchantI18n({ locale, timeZone: "Europe/London" });
  return renderToStaticMarkup(<RecoveryDeliveryPanel section={section} i18n={i18n} stamp={date => <time dateTime={date}>{i18n.formatDateTime(date, { year: "numeric" })}</time>} busy={false} onRefresh={vi.fn()} />);
}
describe("merchant read-only delivery panel", () => {
  it("renders confirmed failure, precise credit, lower-bound date and retry budget without resend controls", () => {
    expect(isRecoveryDeliveryProjection(dto)).toBe(true);
    const html = render();
    for (const text of ["WhatsApp delivery", "Initial outreach", "Follow-up", "Waiting for cooldown", "Credit restored to spendable capacity", "Recorded earliest reconsideration", "Recorded dates are not guaranteed send times", "Remaining retry budget", "WhatsApp temporarily restricted marketing delivery", due, failed]) expect(html).toContain(text);
    expect(html).toContain("No delivery attempts recorded.");
    expect(html.match(/<button\b/g)).toHaveLength(1);
    expect(html).toContain(">Refresh</button>");
    expect(html).not.toMatch(/<form|<input|<textarea|131049|MARKETING_RESTRICTED|RESTORED_SPENDABLE|PROVIDER_POLICY_HOLD/);
  });
  it.each(["HELD_FOR_REFUND", "HISTORICAL_ONLY", "UNKNOWN", "AMBIGUOUS", "RELEASED"] as const)("does not equate %s with spendable compensation", state => {
    const html = render(ready({ ...dto, initial: { ...initial, history: [{ ...initial.history[0]!, credit: { state, compensatedAt: ["HELD_FOR_REFUND", "HISTORICAL_ONLY"].includes(state) ? failed : null } }] } }));
    expect(html).toContain(createMerchantI18n({ locale: "en-GB" }).t(creditStateKeys[state]));
    expect(html).not.toContain("Credit restored to spendable capacity");
  });
  it("does not imply confirmed delivery for accepted submissions or invent a retry date", () => {
    const html = render(ready({ ...dto, initial: { ...initial, retryStatus: "NONE", recordedNotBeforeAt: null, history: [{ ...initial.history[0]!, attemptStatus: "WAITING_FOR_RESPONSE", deliveryState: "PROVIDER_ACCEPTED", failureReason: null, failedAt: null, credit: { state: "DEBIT_RECORDED", compensatedAt: null } }] } }));
    expect(html).toContain("Accepted by WhatsApp — delivery not confirmed");
    expect(html).not.toContain("Recorded earliest reconsideration");
    expect(html).not.toContain("Credit restored");
  });
  it("renders independent unavailable and error states without fabricated financial data", () => {
    for (const state of ["unavailable", "error", "invalid"] as const) {
      const html = render({ state, page: null });
      expect(html).toContain(state === "error" ? "This section could not be loaded." : "Unavailable");
      expect(html).not.toContain("Credit restored");
      expect(html).not.toContain("Remaining retry budget");
    }
  });
  it("does not present conflicting lineage as a confirmed current credit or delivery", () => {
    const html = render(ready({ ...dto, initial: { ...initial, state: "CONFLICT", currentSequence: null, retryStatus: "OUTCOME_UNKNOWN", recordedNotBeforeAt: null, additionalAttemptsRecorded: null, additionalAttemptsRemaining: null } }));
    expect(html).toContain("Delivery not confirmed");
    expect(html).not.toContain("Credit restored to spendable capacity");
    expect(html).not.toContain("Recorded earliest reconsideration");
    expect(html).not.toContain("Delivery history");
  });
  it("renders initial and follow-up histories separately including additional attempts", () => {
    const retry = { ...initial.history[0]!, sequence: 4, retry: true, initiatedBy: "AUTOMATION" as const, attemptStatus: "WAITING_FOR_RESPONSE" as const, deliveryState: "DELIVERED" as const, failureReason: null, failedAt: null, deliveredAt: due, credit: { state: "DEBIT_RECORDED" as const, compensatedAt: null } };
    const follow = { ...initial.history[0]!, sequence: 2, initiatedBy: "AUTOMATION" as const };
    const payload: RecoveryDeliveryProjection = { ...dto, initial: { ...initial, currentSequence: 4, retryStatus: "NONE", recordedNotBeforeAt: null, additionalAttemptsRecorded: 1, additionalAttemptsRemaining: 2, history: [...initial.history, retry] }, followUp: { ...initial, currentSequence: 2, history: [follow] } };
    expect(isRecoveryDeliveryProjection(payload)).toBe(true);
    const html = render(ready(payload));
    expect(html).toContain("Additional attempt");
    expect(html).toContain("Credit deduction recorded");
    expect(html.match(/<summary>Delivery history<\/summary>/g)).toHaveLength(2);
  });
  it("uses the merchant locale and time zone", () => {
    const html = render(ready(), "fr-FR");
    expect(html).toContain("Livraison WhatsApp");
    expect(html).toContain("Crédit restauré et utilisable");
    expect(html).not.toContain("Credit restored to spendable capacity");
  });
  it("resolves every wire enum and all new text across all 20 catalogues", () => {
    const en = catalogues.en as Record<string, string>;
    const keys = [...new Set([...Object.keys(en).filter(k => k.startsWith("recoveryDelivery.")), ...Object.values(deliveryStateKeys), ...Object.values(retryStatusKeys), ...Object.values(failureReasonKeys), ...Object.values(creditStateKeys)])];
    expect(SUPPORTED_ADMIN_LOCALES).toHaveLength(20);
    for (const locale of SUPPORTED_ADMIN_LOCALES) {
      const catalogue = (catalogues as Record<string, Record<string, string>>)[locale]!;
      for (const key of keys) expect(catalogue[key], `${locale}: ${key}`).toBeTruthy();
      if (locale !== "en") expect(catalogue["recoveryDelivery.guidance"]).not.toEqual(en["recoveryDelivery.guidance"]);
    }
  });
});
