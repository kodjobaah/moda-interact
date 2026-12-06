import type { DeliveryHistory, DeliverySlot } from "../../../services/recoveries/delivery-projection";

// Explicit maps prevent exposing wire enum values as UI text. These keys are
// present in every merchant catalogue. Only the read model supplies state.
export const deliveryStateKeys = {
  NO_RECORDED_SUBMISSION: "recoveryDelivery.noSubmission",
  UNCONFIRMED: "recoveryDetail.sendStatus.UNKNOWN",
  PROVIDER_ACCEPTED: "recoveryDelivery.accepted",
  DELIVERED: "recoveryDetail.sendStatus.DELIVERED",
  READ: "recoveryDetail.sendStatus.READ",
  FAILED: "recoveryDetail.sendStatus.FAILED",
} satisfies Record<DeliveryHistory["deliveryState"], string>;

export const retryStatusKeys = {
  NONE: "recoveryDelivery.retry.NONE",
  NOT_RECORDED: "recoveryDelivery.retry.NOT_RECORDED",
  OUTCOME_UNKNOWN: "recoveryDetail.sendStatus.UNKNOWN",
  RETRY_PREPARED: "recoveryDelivery.retry.RETRY_PREPARED",
  SUPERSEDED: "recoveryDelivery.retry.SUPERSEDED",
  CANCELLED: "recoveryDelivery.retry.CANCELLED",
  RECOVERY_CLOSED: "recoveryDelivery.retry.RECOVERY_CLOSED",
  CUSTOMER_RESPONDED: "recoveryDelivery.retry.CUSTOMER_RESPONDED",
  CONTACT_RESTRICTED: "recoveryDelivery.retry.CONTACT_RESTRICTED",
  HUMAN_CONTROL: "recoveryDetail.humanMode",
  DO_NOT_RETRY: "recoveryDelivery.retry.DO_NOT_RETRY",
  EXHAUSTED: "recoveryDelivery.retry.EXHAUSTED",
  CONFIGURATION_UNAVAILABLE: "recoveryDelivery.retry.CONFIGURATION_UNAVAILABLE",
  DISABLED_BY_CONFIG: "recoveryDelivery.retry.DISABLED_BY_CONFIG",
  REPAIR_REQUIRED: "recoveryDelivery.retry.REPAIR_REQUIRED",
  REVIEW_REQUIRED: "recoveryDelivery.retry.REVIEW_REQUIRED",
  COOLDOWN: "recoveryDelivery.retry.COOLDOWN",
  AWAITING_REVALIDATION: "recoveryDelivery.retry.AWAITING_REVALIDATION",
} satisfies Record<DeliverySlot["retryStatus"], string>;

export const failureReasonKeys = {
  RECOVERY_SETTING_DISABLED: "recoveryDelivery.failure.RECOVERY_SETTING_DISABLED",
  RECOVERY_ACCESS_UNAVAILABLE: "recoveryDelivery.failure.RECOVERY_ACCESS_UNAVAILABLE",
  MARKETING_RESTRICTED: "recoveryDelivery.failure.MARKETING_RESTRICTED",
  RECIPIENT_UNDELIVERABLE: "recoveryDelivery.failure.RECIPIENT_UNDELIVERABLE",
  MARKETING_OPT_OUT: "recoveryDelivery.failure.MARKETING_OPT_OUT",
  SERVICE_CONFIGURATION: "recoveryDelivery.failure.SERVICE_CONFIGURATION",
  TEMPORARY_SERVICE_FAILURE: "recoveryDelivery.failure.TEMPORARY_SERVICE_FAILURE",
  RATE_LIMITED: "recoveryDelivery.failure.RATE_LIMITED",
  PERMANENT_FAILURE: "recoveryDelivery.failure.PERMANENT_FAILURE",
  OTHER_FAILURE: "recoveryDelivery.failure.OTHER_FAILURE",
} satisfies Record<NonNullable<DeliveryHistory["failureReason"]>, string>;

export const creditStateKeys = {
  NOT_RECORDED: "recoveryDelivery.credit.NOT_RECORDED",
  UNKNOWN: "recoveryDelivery.credit.UNKNOWN",
  RESERVED: "recoveryDelivery.credit.RESERVED",
  AMBIGUOUS: "recoveryDelivery.credit.AMBIGUOUS",
  RELEASED: "recoveryDelivery.credit.RELEASED",
  DEBIT_RECORDED: "recoveryDelivery.credit.DEBIT_RECORDED",
  RESTORED_SPENDABLE: "recoveryDelivery.credit.RESTORED_SPENDABLE",
  HELD_FOR_REFUND: "recoveryDelivery.credit.HELD_FOR_REFUND",
  HISTORICAL_ONLY: "recoveryDelivery.credit.HISTORICAL_ONLY",
} satisfies Record<DeliveryHistory["credit"]["state"], string>;
