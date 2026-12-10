import {
  MessageContentType,
  MessageDirection,
  MessageSenderType,
  MessageStatus,
  MessageTranscriptionStatus,
  MerchantConversationSendState,
} from "@prisma/client";
import { detectAll } from "tinyld";
import type { ConversationDeliveryPreview } from "./conversation-delivery-preview.server";
import type { ConversationTemplatePreview } from "./conversation-template-preview.server";

export type RecoveryMessageRow = {
  id: string;
  createdAt: Date;
  direction: string | null;
  senderType: string | null;
  status: string | null;
  contentType: string | null;
  content: string | null;
  transcriptionStatus: string | null;
  moderationDecision?: string | null;
  humanCommandState?: string | null;
  commandOnly?: boolean;
  commandKind?: string | null;
  templateName?: string | null;
  deliveryParts?: unknown;
  sentPresentation?: unknown;
  sentAt: Date | null;
  deliveredAt: Date | null;
  readAt: Date | null;
};

function known<T extends string>(
  values: Record<string, T>,
  value: string | null,
): T | null {
  return Object.values(values).includes(value as T) ? (value as T) : null;
}

function detectMessageLanguage(text: string | null) {
  const sample = text?.slice(0, 1000).replace(/https?:\/\/[^\s<>]+/giu, " ");
  if (!sample || (sample.match(/\p{L}/gu)?.length ?? 0) < 16) return;

  const [best, next] = detectAll(sample);
  // Keep manual translation available when the language is unclear.
  if (
    best &&
    best.accuracy >= 0.5 &&
    best.accuracy - (next?.accuracy ?? 0) >= 0.2
  )
    return best.lang;
}

// Plain text only. Render text with React text nodes, never innerHTML/Markdown.
// Labels/localized dates are the consuming UI's responsibility; codes are stable.
export function recoveryMessageDto(
  row: RecoveryMessageRow,
  template?: ConversationTemplatePreview | null,
  parts?: ConversationDeliveryPreview[],
  imageUrl?: string | null,
) {
  const direction = known(MessageDirection, row.direction);
  const sender = known(MessageSenderType, row.senderType);
  const type =
    known(MessageContentType, row.contentType) ??
    MessageContentType.UNSUPPORTED;
  const transcription =
    type === MessageContentType.AUDIO
      ? known(MessageTranscriptionStatus, row.transcriptionStatus)
      : null;
  const sourceLanguageTag =
    sender === MessageSenderType.CUSTOMER && type === MessageContentType.TEXT
      ? detectMessageLanguage(row.content)
      : undefined;
  return {
    id: row.id,
    moderation:
      sender === "CUSTOMER" &&
      ["BLOCK", "REVIEW_REQUIRED"].includes(row.moderationDecision ?? "")
        ? ("FLAGGED" as const)
        : null,
    createdAt: row.createdAt.toISOString(),
    direction,
    sender,
    content: {
      type,
      text:
        type === MessageContentType.TEXT ||
        (type === MessageContentType.AUDIO &&
          transcription === MessageTranscriptionStatus.COMPLETED)
          ? row.content
          : null,
      transcriptionStatus: transcription,
      ...(sourceLanguageTag ? { sourceLanguageTag } : {}),
      ...(template ? { template } : {}),
      ...(direction === MessageDirection.OUTBOUND && imageUrl
        ? { imageUrl }
        : {}),
      ...(direction === MessageDirection.OUTBOUND && parts?.length
        ? { parts }
        : {}),
      ...(row.commandOnly && row.commandKind === "RECOVERY_FOLLOW_UP_TEMPLATE"
        ? { templateName: row.templateName }
        : {}),
    },
    delivery:
      direction === MessageDirection.OUTBOUND
        ? {
            status: known(MessageStatus, row.status),
            // A no-provider-message command is a visible merchant attempt, never a fabricated receipt.
            ...(row.commandOnly
              ? {
                  commandState: known(
                    MerchantConversationSendState,
                    row.humanCommandState ?? null,
                  ),
                }
              : {}),
            // A terminal UNKNOWN send command can leave the historical provider row PENDING.
            // This is a display hint only: never mutate provider evidence or assert failure.
            ...(sender === MessageSenderType.HUMAN &&
            row.status === MessageStatus.PENDING &&
            row.humanCommandState === "UNKNOWN"
              ? { unconfirmed: true as const }
              : {}),
            sentAt: row.sentAt?.toISOString() ?? null,
            deliveredAt: row.deliveredAt?.toISOString() ?? null,
            readAt: row.readAt?.toISOString() ?? null,
          }
        : null,
  };
}

export type RecoveryMessageDto = ReturnType<typeof recoveryMessageDto>;
