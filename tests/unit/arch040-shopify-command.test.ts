import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
vi.mock("node:crypto", async (original) => {
  const actual = await original<typeof import("node:crypto")>();
  return { ...actual, randomUUID: vi.fn(actual.randomUUID) };
});
vi.mock("../../app/db.server", () => ({ default: {} }));
vi.mock(
  "../../app/services/recoveries/recovery-follow-up-sender.server",
  () => ({
    trustedRecoverySenderWaba: async () => "1234567890",
  }),
);
import {
  outreachAttempt,
  retryHistory,
  scope as retryScope,
  type AttemptFixture,
} from "../fixtures/retry-aware-outreach";
import {
  validFollowUpVariant,
  createdCommandProjection,
} from "../fixtures/arch047-shopify-follow-up";
const { changeRecoveryControl, admitRecoveryHumanSend, humanSendPayloadHash } =
  await import("../../app/services/recoveries/recovery-human-commands.server");

function fixture(input?: {
  shopId?: string;
  recoveryId?: string;
  conversationId?: string;
  variantId?: string;
  owned?: boolean;
  mode?: "AI" | "HUMAN";
  revision?: number;
  suspended?: boolean;
  inbound?: boolean;
  inboundAt?: Date | null;
  sentAt?: Date | null;
  followUpDueAt?: Date | null;
  existing?: boolean;
  secondClaimed?: boolean;
  secondClaimedAt?: Date | null;
  templateApproved?: boolean;
}) {
  const options = {
    owned: true,
    mode: "HUMAN",
    revision: 1,
    suspended: false,
    inbound: true,
    existing: false,
    secondClaimed: false,
    templateApproved: true,
    ...input,
  };
  const shopId = input?.shopId ?? "shop-1";
  const recoveryId = input?.recoveryId ?? "recovery-1";
  const context = {
    id: input?.conversationId ?? "conversation-1",
    controlMode: options.mode,
    controlRevision: options.revision,
    inboundVersion: 7,
    languageTag: "en",
  };
  const owner = {
    ...retryScope,
    shopId,
    recoveryId,
    conversationId: context.id,
  };
  const sentAt =
    options.sentAt === undefined
      ? new Date("2026-10-17T00:00:00.000Z")
      : options.sentAt;
  const dueAt =
    options.followUpDueAt === undefined
      ? new Date("2026-10-17T01:00:00.000Z")
      : options.followUpDueAt;
  const tx = {
    $queryRawUnsafe: vi.fn(async () => []),
    customerErasure: { findFirst: vi.fn().mockResolvedValue(null) },
    checkoutRecovery: {
      findFirst: vi.fn(async () =>
        options.owned
          ? {
              id: recoveryId,
              shopId,
              status: "ENGAGED",
              customerId: "customer-1",
            }
          : null,
      ),
    },
    $queryRaw: vi.fn(async (query: { strings: string[] }) =>
      query.strings.join("").includes('"commerce"."Shop"')
        ? [
            {
              id: shopId,
              status: "ACTIVE",
              platform: "SHOPIFY",
              defaultLanguageTag: "en",
            },
          ]
        : [context],
    ),
    shop: {
      findFirst: vi.fn().mockResolvedValue({ shopifyShopId: "gid://shopify/Shop/101" }),
      findUnique: vi.fn(async () => ({
        status: "ACTIVE",
        platform: "SHOPIFY",
        defaultLanguageTag: "en",
      })),
    },
    subscription: {
      findUnique: vi.fn(async () => ({
        status: "ACTIVE",
        plan: { active: true, features: [{ featureId: "checkout_recovery" }] },
      })),
    },
    shopHumanMessagingRestriction: {
      findUnique: vi.fn(async () =>
        options.suspended ? { status: "SUSPENDED" } : null,
      ),
    },
    conversation: { updateMany: vi.fn(async () => ({ count: 1 })) },
    conversationControlEvent: {
      create: vi.fn(async () => ({ id: "event-1" })),
    },
    merchantConversationSendCommand: {
      findUnique: vi.fn(async () =>
        options.existing
          ? {
              id: "command-1",
              conversationId: "conversation-1",
              state: "ACCEPTED",
              kind: "HUMAN_TEXT",
              payloadSha256: humanSendPayloadHash("conversation-1", {
                kind: "HUMAN_TEXT",
                idempotencyKey: "send-12345678",
                expectedControlRevision: 1,
                textBody: "Hello",
              }),
            }
          : null,
      ),
      create: vi.fn<
        (args: Prisma.MerchantConversationSendCommandCreateArgs) => Promise<{
          id: string;
          state: string;
          kind: string;
        }>
      >(async ({ data }) => createdCommandProjection(data)),
    },
    recoveryOutreachAttempt: {
      findMany: vi.fn(async (): Promise<AttemptFixture[]> => [
        outreachAttempt(owner, 1, sentAt, { followUpDueAt: dueAt }),
        outreachAttempt(owner, 2, null, {
          initiatedBy:
            options.secondClaimed || options.secondClaimedAt ? "HUMAN" : null,
          initiationKey:
            options.secondClaimed || options.secondClaimedAt
              ? "prior-claim"
              : null,
          claimedAt:
            options.secondClaimedAt ?? (options.secondClaimed ? sentAt : null),
        }),
      ]),
      create: vi.fn(async () => ({ id: "attempt-2" })),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    whatsAppTemplateVariant: {
      findMany: vi.fn(async () =>
        options.templateApproved
          ? [
              {
                ...validFollowUpVariant,
                id: input?.variantId ?? validFollowUpVariant.id,
                shopId,
              },
            ]
          : [],
      ),
    },
    whatsAppTemplatePublicationTarget: {
      findMany: vi.fn(async () => [
        {
          newVariantId: input?.variantId ?? "variant-1",
          metaRegistrationId: "registration-1",
          languageTag: "en",
        },
      ]),
    },
    whatsAppRecipientReachability: { findUnique: vi.fn(async () => null) },
    conversationMessage: {
      findFirst: vi.fn(async () =>
        options.inbound
          ? { createdAt: options.inboundAt ?? new Date(Date.now() - 60_000) }
          : null,
      ),
    },
  };
  const db = {
    $transaction: vi.fn(async (fn: (arg: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  } as unknown as PrismaClient;
  return { tx, db };
}
const sendInput = {
  kind: "HUMAN_TEXT" as const,
  expectedControlRevision: 1,
  idempotencyKey: "send-12345678",
  textBody: "Hello",
};
const error = (code: string) => expect.objectContaining({ code });
const templateInput = {
  kind: "RECOVERY_FOLLOW_UP_TEMPLATE" as const,
  templateVariantId: "variant-1",
  expectedControlRevision: 1,
  idempotencyKey: "template-send-01",
};
afterEach(() => vi.useRealTimers());

describe("ARCH-040 Shopify human commands", () => {
  it("uses recovery ownership even if a conversation is known", async () => {
    const { db, tx } = fixture({ owned: false });
    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", sendInput, db),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(tx.merchantConversationSendCommand.create).not.toHaveBeenCalled();
  });
  it("does not admit merchant sends or control changes during customer erasure", async () => {
    const { tx, db } = fixture();
    tx.customerErasure.findFirst.mockResolvedValue({ id: "active-erasure" });
    await expect(admitRecoveryHumanSend("shop-1", "recovery-1", sendInput, db))
      .rejects.toMatchObject({ code: "not_found", status: 404 });
    await expect(changeRecoveryControl("shop-1", "recovery-1", {
      expectedControlRevision: 1, targetMode: "AI",
    }, db)).rejects.toMatchObject({ code: "not_found", status: 404 });
    expect(tx.merchantConversationSendCommand.create).not.toHaveBeenCalled();
    expect(tx.conversation.updateMany).not.toHaveBeenCalled();
  });
  it("requires a HUMAN CAS revision and does not switch mode as part of send", async () => {
    const { db, tx } = fixture({ mode: "AI" });
    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", sendInput, db),
    ).rejects.toMatchObject({ code: "not_human_controlled" });
    expect(tx.conversation.updateMany).not.toHaveBeenCalled();
  });
  it("denies human sends under platform suspension but permits Resume AI", async () => {
    const { db, tx } = fixture({ suspended: true });
    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", sendInput, db),
    ).rejects.toMatchObject({ code: "human_messaging_suspended" });
    expect(
      await changeRecoveryControl(
        "shop-1",
        "recovery-1",
        { targetMode: "AI", expectedControlRevision: 1 },
        db,
      ),
    ).toEqual({ controlMode: "AI", controlRevision: 2 });
    expect(tx.conversationControlEvent.create).toHaveBeenCalledTimes(1);
  });
  it("rejects free text when no recorded verified customer inbound exists", async () => {
    const { db, tx } = fixture({ inbound: false });
    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", sendInput, db),
    ).rejects.toMatchObject({ code: "service_window_closed" });
    expect(tx.merchantConversationSendCommand.create).not.toHaveBeenCalled();
  });
  it("rejects disallowed C0 controls before writing a command", async () => {
    const { db, tx } = fixture();
    for (const character of [
      "\u0000",
      "\u0008",
      "\u000b",
      "\u000c",
      "\u001f",
    ]) {
      await expect(
        admitRecoveryHumanSend(
          "shop-1",
          "recovery-1",
          {
            ...sendInput,
            textBody: `Before${character}after`,
          },
          db,
        ),
      ).rejects.toMatchObject(error("invalid_request"));
    }
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(tx.merchantConversationSendCommand.create).not.toHaveBeenCalled();
  });
  it("continues to allow TAB, LF and CR inside a human reply", async () => {
    const { db } = fixture();
    await expect(
      admitRecoveryHumanSend(
        "shop-1",
        "recovery-1",
        {
          ...sendInput,
          textBody: "Hello\tthere\nnext\rline",
        },
        db,
      ),
    ).resolves.toMatchObject({ state: "ACCEPTED" });
  });
  it("accepts only one durable command and labels it ACCEPTED, not SENT", async () => {
    const { db, tx } = fixture();
    expect(
      await admitRecoveryHumanSend("shop-1", "recovery-1", sendInput, db),
    ).toMatchObject({
      commandId: expect.any(String),
      state: "ACCEPTED",
      replay: false,
    });
    expect(tx.merchantConversationSendCommand.create).toHaveBeenCalledTimes(1);
    expect(tx.merchantConversationSendCommand.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: "HUMAN_TEXT",
          followUpClaimKey: null,
          textBody: "Hello",
          templateParameters: Prisma.DbNull,
          templateName: null,
          templateLanguageCode: null,
          recoveryOutreachAttemptId: null,
        }),
      }),
    );
    // Prisma null sentinels are structurally similar objects. Vitest deep matching
    // cannot distinguish them; compare their exact runtime identities instead.
    const submitted =
      tx.merchantConversationSendCommand.create.mock.calls[0]?.[0];
    expect(submitted?.data.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(submitted?.data.templateParameters).toBe(Prisma.DbNull);
    expect(submitted?.data.templateParameters).not.toBe(Prisma.JsonNull);
  });
  it("replays an identical command by the same shop key without creating another row", async () => {
    const { db, tx } = fixture({ existing: true });
    expect(
      await admitRecoveryHumanSend("shop-1", "recovery-1", sendInput, db),
    ).toMatchObject({ replay: true, commandId: "command-1" });
    expect(tx.merchantConversationSendCommand.create).not.toHaveBeenCalled();
    await expect(
      admitRecoveryHumanSend(
        "shop-1",
        "recovery-1",
        { ...sendInput, textBody: "Changed" },
        db,
      ),
    ).rejects.toMatchObject(error("idempotency_conflict"));
  });
  it("refuses an old control revision, including during Take Over", async () => {
    const { db, tx } = fixture({ mode: "AI", revision: 2 });
    await expect(
      changeRecoveryControl(
        "shop-1",
        "recovery-1",
        { targetMode: "HUMAN", expectedControlRevision: 1 },
        db,
      ),
    ).rejects.toMatchObject({ code: "stale_control_revision" });
    expect(tx.conversation.updateMany).not.toHaveBeenCalled();
  });
  it("returns the current trusted control state for a stale revision", async () => {
    const { db } = fixture({ mode: "AI", revision: 3 });
    await expect(
      changeRecoveryControl(
        "shop-1",
        "recovery-1",
        { targetMode: "HUMAN", expectedControlRevision: 1 },
        db,
      ),
    ).rejects.toMatchObject({
      code: "stale_control_revision",
      currentControl: { controlMode: "AI", controlRevision: 3 },
    });
  });
  it.each([
    ["AI", "HUMAN"],
    ["HUMAN", "AI"],
  ] as const)(
    "atomically invalidates pending AI and processing state for %s -> %s",
    async (mode, targetMode) => {
      const { db, tx } = fixture({ mode, revision: 4 });
      await expect(
        changeRecoveryControl(
          "shop-1",
          "recovery-1",
          {
            targetMode,
            expectedControlRevision: 4,
          },
          db,
        ),
      ).resolves.toEqual({ controlMode: targetMode, controlRevision: 5 });

      expect(tx.conversation.updateMany).toHaveBeenCalledWith({
        where: {
          id: "conversation-1",
          controlRevision: 4,
          controlMode: mode,
          inboundVersion: 7,
        },
        data: expect.objectContaining({
          controlMode: targetMode,
          controlRevision: { increment: 1 },
          pendingTurnStartedAt: null,
          pendingAiNotBeforeAt: null,
          pendingAiControlRevision: null,
          pendingAiDelayMinutes: null,
          processingInboundVersion: null,
          processingStartedAt: null,
          lastProcessedVersion: 7,
        }),
      });
      expect(tx.conversationControlEvent.create).toHaveBeenCalledWith({
        data: {
          conversationId: "conversation-1",
          fromMode: mode,
          toMode: targetMode,
          fromRevision: 4,
          toRevision: 5,
        },
      });
    },
  );

  it("does not clear a new turn when a concurrent control compare-and-set loses", async () => {
    const { db, tx } = fixture({ mode: "AI", revision: 4 });
    tx.conversation.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      changeRecoveryControl(
        "shop-1",
        "recovery-1",
        {
          targetMode: "HUMAN",
          expectedControlRevision: 4,
        },
        db,
      ),
    ).rejects.toMatchObject({ code: "stale_control_revision" });
    expect(tx.conversationControlEvent.create).not.toHaveBeenCalled();
  });

  it("does not alter pending state or revision for an idempotent control request", async () => {
    const { db, tx } = fixture({ mode: "AI", revision: 4 });
    await expect(
      changeRecoveryControl(
        "shop-1",
        "recovery-1",
        {
          targetMode: "AI",
          expectedControlRevision: 4,
        },
        db,
      ),
    ).rejects.toMatchObject({ code: "control_already_selected" });
    expect(tx.conversation.updateMany).not.toHaveBeenCalled();
    expect(tx.conversationControlEvent.create).not.toHaveBeenCalled();
  });
  it("claims the existing shared sequence-two follow-up in the same command transaction", async () => {
    const { db, tx } = fixture({ inbound: false });
    const result = await admitRecoveryHumanSend(
      "shop-1",
      "recovery-1",
      {
        kind: "RECOVERY_FOLLOW_UP_TEMPLATE",
        templateVariantId: "variant-1",
        idempotencyKey: "template-send-01",
        expectedControlRevision: 1,
      },
      db,
    );
    expect(tx.recoveryOutreachAttempt.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          initiatedBy: "HUMAN",
          initiationKey: result.commandId,
        }),
      }),
    );
    expect(tx.merchantConversationSendCommand.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          id: result.commandId,
          followUpClaimKey: result.commandId,
          idempotencyKey: "template-send-01",
          recoveryOutreachAttemptId: "attempt-2",
          templateName: "recovery_reminder",
          templateParameters: {},
        }),
      }),
    );
  });

  it("rejects stale, forged, retired and unlinked Moda follow-up variants before sequence-two claim", async () => {
    const invalid = [
      { metaRegistrationId: null },
      { providerAccountId: "9999999999" },
      { purpose: "checkout-recovery" },
      {
        metaRegistration: {
          ...validFollowUpVariant.metaRegistration,
          providerStatus: "PAUSED",
        },
      },
      {
        metaRegistration: {
          ...validFollowUpVariant.metaRegistration,
          locale: {
            ...validFollowUpVariant.metaRegistration.locale,
            definition: {
              ...validFollowUpVariant.metaRegistration.locale.definition,
              retiredAt: new Date(),
            },
          },
        },
      },
    ];
    for (const bad of invalid) {
      const { tx, db } = fixture({ inbound: false });
      tx.whatsAppTemplateVariant.findMany.mockResolvedValue([
        { ...validFollowUpVariant, ...bad },
      ] as never);
      await expect(
        admitRecoveryHumanSend("shop-1", "recovery-1", templateInput, db),
      ).rejects.toMatchObject({ code: "template_not_allowed" });
      expect(tx.recoveryOutreachAttempt.updateMany).not.toHaveBeenCalled();
      expect(tx.merchantConversationSendCommand.create).not.toHaveBeenCalled();
    }
  });

  it("never accepts a positive-offer template using only a saved configured discount", async () => {
    const { tx, db } = fixture({ inbound: false });
    tx.whatsAppTemplateVariant.findMany.mockResolvedValue([
      {
        ...validFollowUpVariant,
        purpose: "FOLLOW_UP_CODE_OFFER",
        metaRegistration: {
          ...validFollowUpVariant.metaRegistration,
          locale: {
            ...validFollowUpVariant.metaRegistration.locale,
            definition: {
              ...validFollowUpVariant.metaRegistration.locale.definition,
              offerType: "CODE_OFFER",
            },
          },
        },
      },
    ] as never);
    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", templateInput, db),
    ).rejects.toMatchObject({ code: "template_not_allowed" });
    expect(tx.recoveryOutreachAttempt.updateMany).not.toHaveBeenCalled();
  });
  it("rejects a prior sequence-two claim or an unapproved template without creating a command", async () => {
    const prior = fixture({ inbound: false, secondClaimed: true });
    await expect(
      admitRecoveryHumanSend(
        "shop-1",
        "recovery-1",
        {
          kind: "RECOVERY_FOLLOW_UP_TEMPLATE",
          templateVariantId: "variant-1",
          idempotencyKey: "template-send-02",
          expectedControlRevision: 1,
        },
        prior.db,
      ),
    ).rejects.toMatchObject({ code: "follow_up_unavailable" });
    expect(
      prior.tx.merchantConversationSendCommand.create,
    ).not.toHaveBeenCalled();
    const denied = fixture({ inbound: false, templateApproved: false });
    await expect(
      admitRecoveryHumanSend(
        "shop-1",
        "recovery-1",
        {
          kind: "RECOVERY_FOLLOW_UP_TEMPLATE",
          templateVariantId: "variant-1",
          idempotencyKey: "template-send-03",
          expectedControlRevision: 1,
        },
        denied.db,
      ),
    ).rejects.toMatchObject({ code: "template_not_allowed" });
    expect(denied.tx.recoveryOutreachAttempt.updateMany).not.toHaveBeenCalled();
  });
});

describe("ARCH-040-SHOPIFY-005 verified service-window admission", () => {
  const initialSent = new Date("2026-10-20T10:00:00.000Z");
  const clock = new Date("2026-10-20T12:00:00.000Z");
  function at(time: Date) {
    vi.useFakeTimers();
    vi.setSystemTime(time);
  }

  it("selects only provider-verified CUSTOMER inbound since initial send, bounded by the transaction clock", async () => {
    at(clock);
    const inboundAt = new Date(clock.getTime() - 60_000);
    const { db, tx } = fixture({ sentAt: initialSent, inboundAt });
    await admitRecoveryHumanSend("shop-1", "recovery-1", sendInput, db);
    expect(tx.conversationMessage.findFirst).toHaveBeenCalledWith({
      where: {
        conversationId: "conversation-1",
        direction: "INBOUND",
        senderType: "CUSTOMER",
        providerMessageId: { not: null },
        createdAt: { gte: initialSent, lte: clock },
      },
      select: { createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    expect(tx.whatsAppRecipientReachability.findUnique).toHaveBeenCalledTimes(
      1,
    );
    expect(tx.merchantConversationSendCommand.create).toHaveBeenCalledTimes(1);
  });

  it("denies free text without a sent initial outreach even when an inbound mock exists", async () => {
    at(clock);
    const { db, tx } = fixture({ sentAt: null, inboundAt: clock });
    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", sendInput, db),
    ).rejects.toMatchObject(error("service_window_closed"));
    expect(tx.conversationMessage.findFirst).not.toHaveBeenCalled();
    expect(tx.merchantConversationSendCommand.create).not.toHaveBeenCalled();
  });

  it.each([
    ["just before expiry", 86_400_000 - 1, true],
    ["at expiry", 86_400_000, false],
    ["after expiry", 86_400_000 + 1, false],
  ])("%s uses the exact rolling 24h window", async (_, elapsed, allowed) => {
    const inboundAt = new Date(initialSent.getTime() + 60_000);
    at(new Date(inboundAt.getTime() + (elapsed as number)));
    const { db, tx } = fixture({ sentAt: initialSent, inboundAt });
    if (allowed) {
      await expect(
        admitRecoveryHumanSend("shop-1", "recovery-1", sendInput, db),
      ).resolves.toMatchObject({ replay: false });
    } else {
      await expect(
        admitRecoveryHumanSend("shop-1", "recovery-1", sendInput, db),
      ).rejects.toMatchObject(error("service_window_closed"));
      expect(tx.merchantConversationSendCommand.create).not.toHaveBeenCalled();
    }
  });

  it("a more recent verified inbound resets the window, not control mode or sequence 2", async () => {
    at(clock);
    const recent = new Date(clock.getTime() - 60_000);
    const { db, tx } = fixture({
      sentAt: new Date(clock.getTime() - 4 * 86_400_000),
      inboundAt: recent,
    });
    await admitRecoveryHumanSend("shop-1", "recovery-1", sendInput, db);
    expect(tx.conversation.updateMany).not.toHaveBeenCalled();
    expect(tx.recoveryOutreachAttempt.updateMany).not.toHaveBeenCalled();
    expect(tx.recoveryOutreachAttempt.create).not.toHaveBeenCalled();
    expect(tx.conversationMessage.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }),
    );
  });

  it.each([
    ["pre-initial", new Date(initialSent.getTime() - 1)],
    ["future", new Date(clock.getTime() + 1)],
  ])("%s inbound cannot authorize free text", async (_, inboundAt) => {
    at(clock);
    const { db, tx } = fixture({ sentAt: initialSent, inboundAt });
    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", sendInput, db),
    ).rejects.toMatchObject(error("service_window_closed"));
    expect(tx.merchantConversationSendCommand.create).not.toHaveBeenCalled();
  });

  it.each([
    ["15 minutes already due", 15, 30, true],
    ["60 minutes not due", 60, 30, false],
    ["60 minutes exactly due", 60, 60, true],
    ["48 hours not due", 48 * 60, 30, false],
    ["48 hours due", 48 * 60, 48 * 60, true],
  ])(
    "template follows persisted %s instead of an extra 24h delay",
    async (_, delayMinutes, elapsedMinutes, allow) => {
      const sentAt = new Date("2026-10-15T10:00:00.000Z");
      const due = new Date(
        sentAt.getTime() + (delayMinutes as number) * 60_000,
      );
      at(new Date(sentAt.getTime() + (elapsedMinutes as number) * 60_000));
      const { db, tx } = fixture({
        inbound: false,
        sentAt,
        followUpDueAt: due,
      });
      if (allow) {
        await expect(
          admitRecoveryHumanSend("shop-1", "recovery-1", templateInput, db),
        ).resolves.toMatchObject({ replay: false });
        expect(tx.recoveryOutreachAttempt.updateMany).toHaveBeenCalledTimes(1);
      } else {
        await expect(
          admitRecoveryHumanSend("shop-1", "recovery-1", templateInput, db),
        ).rejects.toMatchObject(error("follow_up_unavailable"));
        expect(tx.recoveryOutreachAttempt.create).not.toHaveBeenCalled();
        expect(tx.recoveryOutreachAttempt.updateMany).not.toHaveBeenCalled();
      }
    },
  );

  it.each([
    ["disabled or unscheduled", null, initialSent],
    ["initial not sent", new Date(initialSent.getTime() + 60_000), null],
  ])(
    "rejects %s follow-up even if there was no customer reply",
    async (_, due, sentAt) => {
      at(clock);
      const { db, tx } = fixture({
        inbound: false,
        sentAt,
        followUpDueAt: due,
      });
      await expect(
        admitRecoveryHumanSend("shop-1", "recovery-1", templateInput, db),
      ).rejects.toMatchObject(error("follow_up_unavailable"));
      expect(tx.whatsAppTemplateVariant.findMany).not.toHaveBeenCalled();
      expect(tx.recoveryOutreachAttempt.updateMany).not.toHaveBeenCalled();
    },
  );

  it("the verified window blocks the template even after the configured due time", async () => {
    at(clock);
    const { db, tx } = fixture({
      sentAt: initialSent,
      followUpDueAt: new Date(initialSent.getTime() + 15 * 60_000),
      inboundAt: new Date(clock.getTime() - 60_000),
    });
    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", templateInput, db),
    ).rejects.toMatchObject(error("follow_up_unavailable"));
    expect(tx.recoveryOutreachAttempt.updateMany).not.toHaveBeenCalled();
  });

  it("already claimed sequence 2 is unavailable even when the configured deadline has passed", async () => {
    at(clock);
    const { db, tx } = fixture({
      inbound: false,
      sentAt: initialSent,
      followUpDueAt: new Date(initialSent.getTime() + 15 * 60_000),
      secondClaimedAt: initialSent,
    });
    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", templateInput, db),
    ).rejects.toMatchObject(error("follow_up_unavailable"));
    expect(tx.recoveryOutreachAttempt.updateMany).not.toHaveBeenCalled();
  });

  it("replay is returned before new eligibility checks, even after the service window closes", async () => {
    at(clock);
    const { db, tx } = fixture({
      existing: true,
      inbound: false,
      sentAt: null,
      followUpDueAt: null,
    });
    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", sendInput, db),
    ).resolves.toMatchObject({ replay: true, commandId: "command-1" });
    expect(tx.recoveryOutreachAttempt.findMany).not.toHaveBeenCalled();
    expect(tx.conversationMessage.findFirst).not.toHaveBeenCalled();
  });
});

describe("ARCH-055 Shopify internal follow-up claim identity", () => {
  it("uses distinct internal identities for two Shops with the same public retry key", async () => {
    const first = fixture({ inbound: false });
    const second = fixture({
      inbound: false,
      shopId: "shop-2",
      recoveryId: "recovery-2",
      conversationId: "conversation-2",
      variantId: "variant-2",
    });
    const a = await admitRecoveryHumanSend(
      "shop-1",
      "recovery-1",
      templateInput,
      first.db,
    );
    const b = await admitRecoveryHumanSend(
      "shop-2",
      "recovery-2",
      { ...templateInput, templateVariantId: "variant-2" },
      second.db,
    );

    expect(a.commandId).not.toBe(b.commandId);
    for (const [result, tx, shopId, conversationId] of [
      [a, first.tx, "shop-1", "conversation-1"],
      [b, second.tx, "shop-2", "conversation-2"],
    ] as const) {
      expect(result.kind).toBe("RECOVERY_FOLLOW_UP_TEMPLATE");
      expect(result.commandId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect(
        tx.merchantConversationSendCommand.findUnique,
      ).toHaveBeenCalledWith({
        where: {
          shopId_idempotencyKey: {
            shopId,
            idempotencyKey: templateInput.idempotencyKey,
          },
        },
        select: {
          id: true,
          conversationId: true,
          payloadSha256: true,
          state: true,
          kind: true,
        },
      });
      const create =
        tx.merchantConversationSendCommand.create.mock.calls[0]![0];
      expect(create.data).toMatchObject({
        id: result.commandId,
        followUpClaimKey: result.commandId,
        shopId,
        conversationId,
        idempotencyKey: templateInput.idempotencyKey,
      });
      expect(create.select).toEqual({ id: true, state: true, kind: true });
      expect(tx.recoveryOutreachAttempt.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            initiationKey: result.commandId,
            initiatedBy: "HUMAN",
          }),
        }),
      );
      expect(result.commandId).not.toBe(templateInput.idempotencyKey);
      expect(Object.keys(result).sort()).toEqual(
        [
          "commandId",
          "conversationId",
          "state",
          "kind",
          "controlRevision",
          "replay",
        ].sort(),
      );
      expect(
        tx.recoveryOutreachAttempt.updateMany.mock.invocationCallOrder[0],
      ).toBeLessThan(
        tx.merchantConversationSendCommand.create.mock.invocationCallOrder[0]!,
      );
    }
  });

  it("returns exact template replay before allocating an ID or a new claim and rejects conflicting reuse", async () => {
    const { tx, db } = fixture({ inbound: false });
    const first = await admitRecoveryHumanSend(
      "shop-1",
      "recovery-1",
      templateInput,
      db,
    );
    const stored = {
      id: first.commandId,
      conversationId: "conversation-1",
      state: "ACCEPTED",
      kind: "RECOVERY_FOLLOW_UP_TEMPLATE",
      followUpClaimKey: first.commandId,
      payloadSha256: humanSendPayloadHash("conversation-1", templateInput),
    };
    tx.merchantConversationSendCommand.findUnique.mockResolvedValue(stored);
    const uuidCount = vi.mocked(randomUUID).mock.calls.length;
    const writes = tx.merchantConversationSendCommand.create.mock.calls.length;
    const claims = tx.recoveryOutreachAttempt.updateMany.mock.calls.length;

    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", templateInput, db),
    ).resolves.toEqual({ ...first, replay: true });
    await expect(
      admitRecoveryHumanSend(
        "shop-1",
        "recovery-1",
        { ...templateInput, templateVariantId: "different-variant" },
        db,
      ),
    ).rejects.toMatchObject({ code: "idempotency_conflict" });
    expect(vi.mocked(randomUUID).mock.calls).toHaveLength(uuidCount);
    expect(tx.merchantConversationSendCommand.create).toHaveBeenCalledTimes(
      writes,
    );
    expect(tx.recoveryOutreachAttempt.updateMany).toHaveBeenCalledTimes(claims);
  });

  it("preserves a historical template command whose backfilled claim is the original public key", async () => {
    const { tx, db } = fixture({ inbound: false });
    const historical = {
      id: "historical-command",
      conversationId: "conversation-1",
      state: "SENT",
      kind: "RECOVERY_FOLLOW_UP_TEMPLATE",
      followUpClaimKey: templateInput.idempotencyKey,
      payloadSha256: humanSendPayloadHash("conversation-1", templateInput),
    };
    tx.merchantConversationSendCommand.findUnique.mockResolvedValue(historical);
    const uuidCount = vi.mocked(randomUUID).mock.calls.length;
    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", templateInput, db),
    ).resolves.toEqual({
      commandId: historical.id,
      conversationId: historical.conversationId,
      state: "SENT",
      kind: "RECOVERY_FOLLOW_UP_TEMPLATE",
      controlRevision: 1,
      replay: true,
    });
    expect(vi.mocked(randomUUID).mock.calls).toHaveLength(uuidCount);
    expect(tx.recoveryOutreachAttempt.findMany).not.toHaveBeenCalled();
    expect(tx.recoveryOutreachAttempt.updateMany).not.toHaveBeenCalled();
    expect(tx.merchantConversationSendCommand.create).not.toHaveBeenCalled();
  });

  it("propagates command-insert failure from the same Serializable transaction after claiming", async () => {
    const { tx, db } = fixture({ inbound: false });
    const failure = new Prisma.PrismaClientKnownRequestError(
      "distinct command insert failure",
      {
        code: "P2002",
        clientVersion: "6.19.3",
      },
    );
    tx.merchantConversationSendCommand.create.mockRejectedValueOnce(failure);
    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", templateInput, db),
    ).rejects.toBe(failure);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
    expect(tx.recoveryOutreachAttempt.updateMany).toHaveBeenCalledTimes(1);
    expect(
      tx.recoveryOutreachAttempt.updateMany.mock.invocationCallOrder[0],
    ).toBeLessThan(
      tx.merchantConversationSendCommand.create.mock.invocationCallOrder[0]!,
    );
    // This verifies rejection/atomic transaction placement, not migrated SQL rollback.
  });

  it("allocates a text-command ID while keeping its private claim null and public projection unchanged", async () => {
    const { tx, db } = fixture();
    const uuidCount = vi.mocked(randomUUID).mock.calls.length;
    const result = await admitRecoveryHumanSend(
      "shop-1",
      "recovery-1",
      sendInput,
      db,
    );
    const create = tx.merchantConversationSendCommand.create.mock.calls[0]![0];
    expect(create.data).toMatchObject({
      id: result.commandId,
      followUpClaimKey: null,
      idempotencyKey: sendInput.idempotencyKey,
      textBody: "Hello",
    });
    expect(create.data.payloadSha256).toBe(
      humanSendPayloadHash("conversation-1", sendInput),
    );
    expect(create.select).toEqual({ id: true, state: true, kind: true });
    expect(result).not.toHaveProperty("followUpClaimKey");
    expect(result).not.toHaveProperty("initiationKey");
    expect(vi.mocked(randomUUID).mock.calls).toHaveLength(uuidCount + 1);
    expect(tx.recoveryOutreachAttempt.updateMany).not.toHaveBeenCalled();
  });
});

it("uses the locked Shop status even when the request/fallback Shop is active", async () => {
  const { tx, db } = fixture();
  tx.$queryRaw.mockImplementation(async (query: { strings: string[] }) =>
    query.strings.join("").includes('"commerce"."Shop"')
      ? [
          {
            id: "shop-1",
            status: "SUSPENDED",
            platform: "SHOPIFY",
            defaultLanguageTag: "en",
          },
        ]
      : ([
          {
            id: "conversation-1",
            controlMode: "HUMAN",
            controlRevision: 1,
            inboundVersion: 7,
            languageTag: "en",
          },
        ] as never),
  );
  await expect(
    admitRecoveryHumanSend("shop-1", "recovery-1", sendInput, db),
  ).rejects.toMatchObject({ code: "human_messaging_unavailable" });
  expect(tx.shop.findUnique).not.toHaveBeenCalled();
  expect(tx.subscription.findUnique).not.toHaveBeenCalled();
  expect(tx.merchantConversationSendCommand.create).not.toHaveBeenCalled();
});

it.each([sendInput, templateInput])(
  "does not reread Shop during new command admission",
  async (input) => {
    const { tx, db } = fixture({ inbound: input.kind === "HUMAN_TEXT" });
    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", input, db),
    ).resolves.toMatchObject({ replay: false });
    expect(tx.shop.findUnique).not.toHaveBeenCalled();
    expect(tx.subscription.findUnique).toHaveBeenCalledTimes(1);
    const shopLock = tx.$queryRaw.mock.calls[0][0].strings.join("");
    expect(shopLock).toContain('"defaultLanguageTag"');
    expect(shopLock).toContain("FOR UPDATE");
  },
);

describe("Shopify merchant admission with physical retry lineage", () => {
  const originalAt = new Date("2026-11-26T10:00:00.000Z");
  const retryAt = new Date("2026-11-26T11:00:00.000Z");
  const due = new Date("2026-11-26T11:30:00.000Z");
  const history = () => retryHistory(retryScope, originalAt, retryAt, due);

  it("uses only the confirmed retry's due time and offer snapshot to claim logical sequence two", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(due);
    const { db, tx } = fixture({ inbound: false });
    const { failed, delivered, accepted } = history();
    tx.recoveryOutreachAttempt.findMany.mockResolvedValue([failed, accepted]);
    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", templateInput, db),
    ).rejects.toMatchObject(error("follow_up_unavailable"));
    tx.recoveryOutreachAttempt.findMany.mockResolvedValue([
      failed,
      { ...delivered, followUpDueAt: new Date(due.getTime() + 1) },
    ]);
    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", templateInput, db),
    ).rejects.toMatchObject(error("follow_up_unavailable"));
    expect(tx.recoveryOutreachAttempt.updateMany).not.toHaveBeenCalled();
    expect(tx.merchantConversationSendCommand.create).not.toHaveBeenCalled();
    tx.recoveryOutreachAttempt.findMany.mockResolvedValue([
      failed,
      { ...delivered, offerSnapshot: { code: "RETRY25" } },
    ]);
    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", templateInput, db),
    ).resolves.toMatchObject({ replay: false });
    expect(tx.recoveryOutreachAttempt.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sequence: 2,
          offerSnapshot: { code: "RETRY25" },
          recipient: delivered.recipient,
        }),
      }),
    );
    expect(tx.recoveryOutreachAttempt.updateMany).toHaveBeenCalledTimes(1);
  });

  it("does not block a verified human reply solely because the initial retry is unconfirmed", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(due);
    const { db, tx } = fixture({ inboundAt: new Date(retryAt.getTime() + 1) });
    const { failed, accepted } = history();
    tx.recoveryOutreachAttempt.findMany.mockResolvedValue([failed, accepted]);
    await expect(
      admitRecoveryHumanSend("shop-1", "recovery-1", sendInput, db),
    ).resolves.toMatchObject({ replay: false });
    expect(tx.recoveryOutreachAttempt.updateMany).not.toHaveBeenCalled();
  });

  it("cannot reopen a consumed follow-up while a retry or conflicting successor exists", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(due);
    const { db, tx } = fixture({ inbound: false });
    const initial = outreachAttempt(retryScope, 1, originalAt, {
      followUpDueAt: originalAt,
    });
    const follow = retryHistory(
      retryScope,
      originalAt,
      retryAt,
      due,
      "FOLLOW_UP",
    );
    for (const rows of [
      [initial, follow.failed, follow.accepted],
      [initial, follow.failed, follow.delivered],
      [initial, follow.accepted],
    ]) {
      tx.recoveryOutreachAttempt.findMany.mockResolvedValue(rows);
      await expect(
        admitRecoveryHumanSend("shop-1", "recovery-1", templateInput, db),
      ).rejects.toMatchObject(error("follow_up_unavailable"));
    }
    expect(tx.recoveryOutreachAttempt.create).not.toHaveBeenCalled();
    expect(tx.recoveryOutreachAttempt.updateMany).not.toHaveBeenCalled();
    expect(tx.merchantConversationSendCommand.create).not.toHaveBeenCalled();
  });
});
