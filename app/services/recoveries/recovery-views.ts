export const recoveryViews = [
  { id: "confirmed", label: "recoveries.title" },
  { id: "awaiting-approval", label: "recoveries.manualAwaiting" },
  { id: "pending", label: "recoveries.views.waiting" },
  { id: "history", label: "recoveries.views.history" },
  { id: "failed", label: "recoveries.views.failed" },
] as const;

export type RecoveryView = (typeof recoveryViews)[number]["id"];
export type RecoveryDeliveryView = Exclude<RecoveryView, "awaiting-approval">;

export function isDeliveryView(value: unknown): value is RecoveryDeliveryView {
  return recoveryViews.some(
    ({ id }) => id !== "awaiting-approval" && id === value,
  );
}
