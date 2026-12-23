import { Prisma } from "@prisma/client";
import type { RecoveryDeliveryView } from "./recovery-views";

// The outer record is always aliased as r. Check every cycle, including
// newer cycles outside the date or status filters.
export const latestCheckoutCycle = Prisma.sql`NOT EXISTS (
  SELECT 1 FROM "commerce"."CheckoutRecovery" newer
  WHERE newer."shopId" = r."shopId" AND newer."checkoutToken" = r."checkoutToken"
    AND newer.generation > r.generation
)`;

const delivered = Prisma.sql`m."providerMessageId" IS NOT NULL AND (
  (m.status IN ('DELIVERED', 'READ') AND m."deliveredAt" IS NOT NULL)
  OR (m.status = 'READ' AND m."readAt" IS NOT NULL)
)`;

const failed = Prisma.sql`m."providerMessageId" IS NOT NULL AND m.status = 'FAILED'
  AND m."failedAt" IS NOT NULL AND m."deliveredAt" IS NULL AND m."readAt" IS NULL`;

// These are the grouped-list counterparts to the merchant visibility filters.
function hasOutboundMessage(predicate: Prisma.Sql) {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM "whatsapp"."Conversation" c
    JOIN "whatsapp"."ConversationMessage" m ON m."conversationId" = c.id
    WHERE c."checkoutRecoveryId" = r.id AND (c."shopId" = r."shopId" OR c."shopId" IS NULL)
      AND m.direction = 'OUTBOUND' AND (${predicate})
  )`;
}

function hasOutreach(predicate: Prisma.Sql) {
  return hasOutboundMessage(Prisma.sql`(${predicate}) AND (
    EXISTS (
      SELECT 1 FROM "commerce"."RecoveryOutreachAttempt" a
      JOIN "commerce"."CheckoutRecovery" owner ON owner.id = a."checkoutRecoveryId"
      WHERE a."outboundMessageId" = m.id AND owner."shopId" = r."shopId"
    ) OR (m."senderType" = 'AUTOMATION' AND NOT EXISTS (
      SELECT 1 FROM "commerce"."RecoveryOutreachAttempt" a WHERE a."checkoutRecoveryId" = r.id
    ))
  )`);
}

const sendEvidence = Prisma.sql`(
  m."providerMessageId" IS NOT NULL OR m."sentAt" IS NOT NULL
  OR (m.status = 'PENDING' AND m."providerDispatchAdmittedAt" IS NOT NULL)
  OR EXISTS (
    SELECT 1 FROM "whatsapp"."ConversationDeliveryPart" p WHERE p."messageId" = m.id
      AND (p."providerMessageId" IS NOT NULL OR p."acknowledgedAt" IS NOT NULL
        OR p.state IN ('ADMITTED', 'UNKNOWN'))
  )
)`;

export function recoveryDeliveryPredicate(
  delivery: RecoveryDeliveryView,
  pendingIds: readonly string[],
) {
  const pending = Prisma.sql`r.id IN (SELECT jsonb_array_elements_text(${JSON.stringify(pendingIds)}::jsonb))`;
  switch (delivery) {
    case "confirmed":
      return hasOutreach(delivered);
    case "failed":
      return Prisma.sql`${hasOutreach(failed)} AND NOT ${hasOutreach(delivered)} AND NOT ${pending}`;
    case "pending":
      return Prisma.sql`${pending} AND NOT ${hasOutreach(delivered)}`;
    case "history":
      return Prisma.sql`r.status = 'CANCELLED' AND r."messageSentAt" IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM "commerce"."RecoveryOutreachAttempt" a
          LEFT JOIN "whatsapp"."ConversationMessage" m ON m.id = a."outboundMessageId"
          WHERE a."checkoutRecoveryId" = r.id AND (
            a."sentAt" IS NOT NULL OR (m.direction = 'OUTBOUND' AND ${sendEvidence})
          )
        )
        AND NOT EXISTS (
          SELECT 1 FROM "whatsapp"."Conversation" c
          JOIN "whatsapp"."ConversationMessage" m ON m."conversationId" = c.id
          WHERE c."checkoutRecoveryId" = r.id AND m.direction = 'OUTBOUND' AND ${sendEvidence}
        )`;
  }
}

export const recoveryWasResumed = Prisma.sql`(r.status = 'CANCELLED' AND COALESCE((
  SELECT h.reason IN ('CHECKOUT_RESUMED', 'FAILED_OUTREACH_CHECKOUT_RESUMED')
  FROM commerce."CheckoutRecoveryStatusHistory" h
  WHERE h."checkoutRecoveryId" = r.id AND h."toStatus" = 'CANCELLED'
  ORDER BY h."occurredAt" DESC, h.id DESC LIMIT 1
), false))`;

export const recoveryErasurePending = Prisma.sql`EXISTS (
  SELECT 1 FROM commerce."CustomerErasure" e
  WHERE e."shopId" = r."shopId" AND e.source = 'SHOPIFY'
    AND e.status IN ('PENDING', 'RUNNING')
    AND e.selectors->>'resolvedCustomerId' = r."customerId"
)`;
