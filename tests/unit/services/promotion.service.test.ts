import { createLogger } from "@modainteract/moda-interact-shared/logging";
import { describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";

import {
  getMerchantPromotionPage,
  getCurrentPromotionSelectionState,
  getEligiblePromotionOffers,
  getPromotionHistory,
  projectPromotionHistoryRow,
  selectPromotionOffer,
} from "@/services/promotions/promotion.service";

const now = new Date("2026-09-13T12:00:00.000Z");

function context() {
  return {
    id: "shop-1",
    status: "ACTIVE",
    subscription: {
      status: "ACTIVE",
      planId: "plan-1",
      plan: { id: "plan-1", name: "Paid", active: true },
    },
  };
}

function campaign(overrides = {}) {
  return {
    id: "campaign-1",
    name: "Recovery launch",
    merchantDescription: "A launch offer",
    translations: [
      {
        locale: "en",
        merchantTitle: "Localized launch",
        merchantDescription: "A localized launch offer",
      },
    ],
    scope: "GLOBAL",
    eligibilityType: "STANDARD",
    quantity: 25,
    startsAt: new Date("2026-09-01T00:00:00.000Z"),
    expiresAt: new Date("2026-09-30T00:00:00.000Z"),
    status: "ACTIVE",
    targetPlanId: null,
    targetShopId: null,
    promotionalCreditGrants: [],
    ...overrides,
  };
}

describe("promotion service", () => {
  it.each([true, false])(
    "binds the launch grant to the verified first term (eligible=%s)",
    async (eligible) => {
      const period = {
        id: "period-1",
        planId: "plan-1",
        periodStart: new Date("2026-09-10T12:00:00.000Z"),
        periodEnd: new Date("2026-10-10T12:00:00.000Z"),
      };
      const tx = {
        subscription: {
          findUnique: vi.fn().mockResolvedValue({
            id: "subscription-1",
            status: "ACTIVE",
            planId: period.planId,
            providerSubscriptionId: "shopify-subscription",
            currentPeriodStart: period.periodStart,
            currentPeriodEnd: period.periodEnd,
            trialEndsAt: null,
            plan: { active: true },
            shop: { status: "ACTIVE" },
            billingPeriod: {
              ...period,
              shopId: "shop-1",
              subscriptionId: "subscription-1",
              openingPlanId: period.planId,
              planKindSnapshot: "PAID_METERED",
              status: "OPEN",
            },
          }),
        },
        billingPeriod: {
          findFirst: vi
            .fn()
            .mockResolvedValue(eligible ? null : { id: "prior-paid" }),
        },
        shopRemoval: { findUnique: vi.fn().mockResolvedValue(null) },
        shop: { findUnique: vi.fn().mockResolvedValue(context()) },
        promotionCampaign: {
          findUnique: vi.fn().mockResolvedValue(
            campaign({
              scope: "PLAN",
              targetPlanId: "plan-1",
              quantity: 5,
              eligibilityType: "FIRST_PAID_BILLING_CYCLE",
            }),
          ),
        },
        promotionalCreditGrant: {
          upsert: vi.fn().mockResolvedValue({
            id: "bonus",
            quantity: 5,
            reservedQuantity: 0,
            committedQuantity: 0,
          }),
          update: vi.fn(),
        },
        merchantPromotionSelection: {
          findUnique: vi.fn().mockResolvedValue(null),
          upsert: vi.fn(),
        },
      };
      const database = {
        $transaction: vi.fn(async (callback) => callback(tx)),
      };
      if (eligible) {
        await expect(
          selectPromotionOffer("shop-1", "campaign-1", now, database as never),
        ).resolves.toEqual({ campaignId: "campaign-1", remainingQuantity: 5 });
        expect(tx.promotionalCreditGrant.upsert).toHaveBeenCalledWith(
          expect.objectContaining({
            create: {
              campaignId: "campaign-1",
              shopId: "shop-1",
              quantity: 5,
              billingPeriodId: period.id,
            },
            update: {},
          }),
        );
      } else {
        await expect(
          selectPromotionOffer("shop-1", "campaign-1", now, database as never),
        ).rejects.toMatchObject({ code: "PROMOTION_NOT_ELIGIBLE" });
        expect(tx.promotionalCreditGrant.upsert).not.toHaveBeenCalled();
      }
    },
  );

  it("projects selected, used, exhausted, expired, closed, and reopened history safely", () => {
    const reopenedAt = new Date("2026-09-13T12:01:00.000Z");
    const baseGrant = {
      quantity: 25,
      reservedQuantity: 3,
      committedQuantity: 2,
      selectionCount: 1,
      firstSelectedAt: now,
      lastSelectedAt: now,
      firstUsedAt: null,
      lastUsedAt: null,
      exhaustedAt: null as Date | null,
      selection: { shopId: "shop-1" },
      campaign: {
        id: "campaign-1",
        translations: [{ merchantTitle: "Localized launch" }],
        scope: "GLOBAL",
        expiresAt: new Date("2026-09-30T00:00:00.000Z"),
        status: "ACTIVE",
        targetPlanId: null as string | null,
        targetShopId: null,
      },
    };
    expect(
      projectPromotionHistoryRow(baseGrant, "shop-1", "plan-1", now),
    ).toEqual(
      expect.objectContaining({
        status: "SELECTED",
        quantityGranted: 25,
        committedQuantity: 2,
        remainingQuantity: 20,
        campaignId: "campaign-1",
        currentlySelected: true,
      }),
    );
    expect(
      projectPromotionHistoryRow(
        { ...baseGrant, firstUsedAt: now, lastUsedAt: now },
        "shop-1",
        "plan-1",
        now,
      ).status,
    ).toBe("USED");
    expect(
      projectPromotionHistoryRow(
        { ...baseGrant, exhaustedAt: now },
        "shop-1",
        "plan-1",
        now,
      ).status,
    ).toBe("EXHAUSTED");
    expect(
      projectPromotionHistoryRow(
        {
          ...baseGrant,
          campaign: {
            ...baseGrant.campaign,
            expiresAt: new Date("2026-09-01T00:00:00.000Z"),
          },
        },
        "shop-1",
        "plan-1",
        now,
      ).status,
    ).toBe("EXPIRED");
    expect(
      projectPromotionHistoryRow(
        {
          ...baseGrant,
          campaign: {
            ...baseGrant.campaign,
            expiresAt: new Date("2026-09-01T00:00:00.000Z"),
          },
        },
        "shop-1",
        "plan-1",
        now,
      ).currentlySelected,
    ).toBe(false);
    expect(
      projectPromotionHistoryRow(
        { ...baseGrant, campaign: { ...baseGrant.campaign, status: "CLOSED" } },
        "shop-1",
        "plan-1",
        now,
      ).status,
    ).toBe("CLOSED");
    expect(
      projectPromotionHistoryRow(
        { ...baseGrant, selection: null, selectionCount: 2 },
        "shop-1",
        "plan-1",
        now,
      ).status,
    ).toBe("SELECTED");
    expect(
      projectPromotionHistoryRow(
        { ...baseGrant, reopenedAt },
        "shop-1",
        "plan-1",
        now,
      ).status,
    ).toBe("REOPENED");
    expect(
      projectPromotionHistoryRow(
        { ...baseGrant, reopenedAt: new Date("2026-09-13T11:59:00.000Z") },
        "shop-1",
        "plan-1",
        now,
      ).status,
    ).toBe("SELECTED");
    expect(
      projectPromotionHistoryRow(
        { ...baseGrant, selection: null, reopenedAt },
        "shop-1",
        "plan-1",
        now,
      ).status,
    ).toBe("REOPENED");
    expect(
      projectPromotionHistoryRow(
        { ...baseGrant, reopenedAt, exhaustedAt: now },
        "shop-1",
        "plan-1",
        now,
      ).status,
    ).toBe("EXHAUSTED");
    expect(
      projectPromotionHistoryRow(
        {
          ...baseGrant,
          reopenedAt,
          campaign: { ...baseGrant.campaign, status: "CLOSED" },
        },
        "shop-1",
        "plan-1",
        now,
      ).status,
    ).toBe("CLOSED");
    expect(
      projectPromotionHistoryRow(
        {
          ...baseGrant,
          reopenedAt,
          campaign: {
            ...baseGrant.campaign,
            expiresAt: new Date("2026-09-01T00:00:00.000Z"),
          },
        },
        "shop-1",
        "plan-1",
        now,
      ).status,
    ).toBe("EXPIRED");
    expect(
      projectPromotionHistoryRow(
        {
          ...baseGrant,
          reopenedAt,
          campaign: {
            ...baseGrant.campaign,
            scope: "PLAN",
            targetPlanId: "plan-other",
          },
        },
        "shop-1",
        "plan-1",
        now,
      ).status,
    ).toBe("NO_LONGER_ELIGIBLE");
  });

  it("reads only the authenticated shop's campaign-linked grants with bounded pagination", async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        quantity: 25,
        reservedQuantity: 3,
        committedQuantity: 2,
        selectionCount: 1,
        firstSelectedAt: now,
        lastSelectedAt: now,
        firstUsedAt: null,
        lastUsedAt: null,
        exhaustedAt: null as Date | null,
        selection: { shopId: "shop-1" },
        campaign: {
          id: "campaign-1",
          translations: [{ merchantTitle: "Localized launch" }],
          scope: "GLOBAL",
          expiresAt: new Date("2026-09-30T00:00:00.000Z"),
          status: "ACTIVE",
          targetPlanId: null as string | null,
          targetShopId: null,
          events: [{ createdAt: new Date("2026-09-13T12:01:00.000Z") }],
        },
      },
    ]);
    const count = vi.fn().mockResolvedValue(26);
    const database = {
      shop: { findUnique: vi.fn().mockResolvedValue(context()) },
      promotionalCreditGrant: { count, findMany },
    };

    const history = await getPromotionHistory(
      "shop-1",
      "en",
      2,
      now,
      database as never,
    );

    expect(count).toHaveBeenCalledWith({ where: { shopId: "shop-1" } });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { shopId: "shop-1" },
        skip: 6,
        take: 6,
        select: expect.objectContaining({
          campaign: expect.objectContaining({
            select: expect.objectContaining({
              id: true,
              translations: {
                where: { locale: "en" },
                select: { merchantTitle: true },
              },
              expiresAt: true,
              events: {
                where: { kind: "REOPENED" },
                orderBy: { createdAt: "desc" },
                take: 1,
                select: { createdAt: true },
              },
            }),
          }),
        }),
      }),
    );
    expect(history).toEqual(
      expect.objectContaining({
        page: 2,
        pageSize: 6,
        totalEntries: 26,
        totalPages: 5,
      }),
    );
    expect(history.entries[0]).toMatchObject({
      campaignId: "campaign-1",
      status: "REOPENED",
    });
    expect(history.entries[0]).not.toHaveProperty("events");
    expect(history.entries[0]).not.toHaveProperty("reopenedAt");
    expect(history.entries[0]).not.toHaveProperty("platformAdminId");
    expect(history.entries[0]).not.toHaveProperty("targetPlanId");
    expect(history.entries[0]).not.toHaveProperty("targetShopId");
    expect(history.entries[0]).not.toHaveProperty("requestKey");
  });

  it("projects the exact history translation and returns null when it is missing", async () => {
    const historyGrant = (translations: Array<{ merchantTitle: string }>) => ({
      quantity: 25,
      reservedQuantity: 0,
      committedQuantity: 0,
      selectionCount: 1,
      firstSelectedAt: now,
      lastSelectedAt: now,
      firstUsedAt: null,
      lastUsedAt: null,
      exhaustedAt: null,
      selection: null,
      campaign: {
        id: "campaign-localized",
        translations,
        scope: "GLOBAL",
        expiresAt: new Date("2026-09-30T00:00:00.000Z"),
        status: "ACTIVE",
        targetPlanId: null,
        targetShopId: null,
        events: [],
      },
    });
    const translationRows = [
      { locale: "en", merchantTitle: "Internal English title" },
      { locale: "fr", merchantTitle: "Titre français" },
    ];
    const findMany = vi
      .fn()
      .mockImplementation((query) =>
        Promise.resolve([
          historyGrant(
            translationRows
              .filter(
                (translation) =>
                  translation.locale ===
                  query.select.campaign.select.translations.where.locale,
              )
              .map(({ merchantTitle }) => ({ merchantTitle })),
          ),
        ]),
      );
    const database = {
      shop: { findUnique: vi.fn().mockResolvedValue(context()) },
      promotionalCreditGrant: { count: vi.fn().mockResolvedValue(1), findMany },
    };

    const history = await getPromotionHistory(
      "shop-1",
      "fr",
      1,
      now,
      database as never,
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          campaign: expect.objectContaining({
            select: expect.objectContaining({
              translations: {
                where: { locale: "fr" },
                select: { merchantTitle: true },
              },
            }),
          }),
        }),
      }),
    );
    expect(history.entries[0].campaignTitle).toBe("Titre français");

    const missingHistory = await getPromotionHistory(
      "shop-1",
      "ja",
      1,
      now,
      database as never,
    );
    expect(missingHistory.entries[0].campaignTitle).toBeNull();
  });

  it("projects lock and spendability independently for the current selection", async () => {
    const grant = {
      quantity: 25,
      reservedQuantity: 3,
      committedQuantity: 2,
      exhaustedAt: null as Date | null,
      campaign: {
        id: "campaign-1",
        status: "ACTIVE",
        startsAt: new Date("2026-09-01T00:00:00.000Z"),
        expiresAt: new Date("2026-09-30T00:00:00.000Z"),
        scope: "GLOBAL",
        targetPlanId: null as string | null,
        targetShopId: null,
        translations: [{ merchantTitle: "Localized launch" }],
      },
    };
    const findUnique = vi
      .fn()
      .mockResolvedValue({ promotionalCreditGrant: grant });
    const database = {
      shop: { findUnique: vi.fn().mockResolvedValue(context()) },
      merchantPromotionSelection: { findUnique },
    };

    await expect(
      getCurrentPromotionSelectionState("shop-1", "en", now, database as never),
    ).resolves.toEqual({
      campaignId: "campaign-1",
      merchantTitle: "Localized launch",
      expiresAt: new Date("2026-09-30T00:00:00.000Z"),
      remainingQuantity: 20,
      exhausted: false,
      campaignStatus: "ACTIVE",
      targetEligible: true,
      spendable: true,
      locked: true,
    });
    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { shopId: "shop-1" } }),
    );

    grant.exhaustedAt = now;
    await expect(
      getCurrentPromotionSelectionState("shop-1", "en", now, database as never),
    ).resolves.toMatchObject({
      locked: true,
      spendable: false,
      exhausted: true,
    });
    grant.exhaustedAt = null;
    grant.campaign.status = "CLOSED";
    await expect(
      getCurrentPromotionSelectionState("shop-1", "en", now, database as never),
    ).resolves.toMatchObject({ locked: true, spendable: false });
    grant.campaign.status = "ACTIVE";
    grant.campaign.scope = "PLAN";
    grant.campaign.targetPlanId = "plan-other";
    await expect(
      getCurrentPromotionSelectionState("shop-1", "en", now, database as never),
    ).resolves.toMatchObject({
      locked: true,
      targetEligible: false,
      spendable: false,
    });
    grant.campaign.expiresAt = new Date("2026-09-01T00:00:00.000Z");
    await expect(
      getCurrentPromotionSelectionState("shop-1", "en", now, database as never),
    ).resolves.toMatchObject({ locked: false, spendable: false });
  });

  it("returns only currently running campaigns targeted to the shop or its plan", async () => {
    const findMany = vi.fn().mockResolvedValue([campaign()]);
    const database = {
      subscription: { findUnique: vi.fn().mockResolvedValue(null) },
      shop: { findUnique: vi.fn().mockResolvedValue(context()) },
      promotionCampaign: { findMany },
    };

    const offers = await getEligiblePromotionOffers(
      "shop-1",
      "en",
      now,
      database as never,
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: "ACTIVE",
          startsAt: { lte: now },
          expiresAt: { gt: now },
          OR: expect.arrayContaining([
            { scope: "GLOBAL" },
            { scope: "SHOP", targetShopId: "shop-1" },
            { scope: "PLAN", targetPlanId: "plan-1" },
          ]),
        }),
      }),
    );
    expect(offers[0]).toEqual(
      expect.objectContaining({
        id: "campaign-1",
        merchantTitle: "Localized launch",
        merchantDescription: "A localized launch offer",
        quantity: 25,
        remainingQuantity: 25,
        eligible: true,
        currentlySelected: false,
        previouslyClaimed: false,
      }),
    );
    expect(offers[0]).not.toHaveProperty("targetPlanId");
    expect(offers[0]).not.toHaveProperty("targetShopId");
  });

  it.each([
    ["fr", "French title", "French description"],
    ["ja", "Japanese title", "Japanese description"],
    ["pt-BR", "Brazilian title", "Brazilian description"],
    ["pt-PT", "Portuguese title", "Portuguese description"],
    ["zh-Hans", "Simplified title", "Simplified description"],
    ["zh-Hant", "Traditional title", "Traditional description"],
  ])(
    "reads the exact %s campaign translation",
    async (locale, title, description) => {
      const translationRows = [
        {
          locale: "en",
          merchantTitle: "Internal English title",
          merchantDescription: "Internal English description",
        },
        { locale, merchantTitle: title, merchantDescription: description },
      ];
      const findMany = vi.fn().mockImplementation((query) =>
        Promise.resolve([
          campaign({
            translations: translationRows.filter(
              (translation) =>
                translation.locale === query.select.translations.where.locale,
            ),
          }),
        ]),
      );
      const database = {
        subscription: { findUnique: vi.fn().mockResolvedValue(null) },
        shop: { findUnique: vi.fn().mockResolvedValue(context()) },
        promotionCampaign: { findMany },
      };

      const offers = await getEligiblePromotionOffers(
        "shop-1",
        locale,
        now,
        database as never,
      );

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            translations: {
              where: { locale },
              select: { merchantTitle: true, merchantDescription: true },
            },
          }),
        }),
      );
      expect(offers[0]).toMatchObject({
        merchantTitle: title,
        merchantDescription: description,
      });
      expect(offers[0]).not.toHaveProperty("name");
    },
  );

  it("omits an active campaign with no exact translation", async () => {
    const findMany = vi.fn().mockResolvedValue([
      campaign({
        translations: [],
      }),
    ]);
    const database = {
      subscription: { findUnique: vi.fn().mockResolvedValue(null) },
      shop: { findUnique: vi.fn().mockResolvedValue(context()) },
      promotionCampaign: { findMany },
    };

    await expect(
      getEligiblePromotionOffers("shop-1", "fr", now, database as never),
    ).resolves.toEqual([]);
  });

  it.each([
    [
      "wrong plan",
      { scope: "PLAN", targetPlanId: "plan-other", targetShopId: null },
    ],
    [
      "wrong shop",
      { scope: "SHOP", targetPlanId: null, targetShopId: "shop-other" },
    ],
  ])(
    "does not include a %s campaign in the catalogue query",
    async (_label, targeting) => {
      const findMany = vi.fn().mockResolvedValue([]);
      const database = {
        subscription: { findUnique: vi.fn().mockResolvedValue(null) },
        shop: { findUnique: vi.fn().mockResolvedValue(context()) },
        promotionCampaign: { findMany },
      };

      await getEligiblePromotionOffers("shop-1", "en", now, database as never);

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: expect.not.arrayContaining([targeting]),
          }),
        }),
      );
    },
  );

  it("projects a historical grant separately from the current selection", async () => {
    const findMany = vi.fn().mockResolvedValue([
      campaign({
        id: "campaign-old",
        promotionalCreditGrants: [
          {
            quantity: 25,
            reservedQuantity: 3,
            committedQuantity: 2,
            exhaustedAt: null,
            firstSelectedAt: now,
            lastSelectedAt: now,
            selection: null,
          },
        ],
      }),
      campaign({
        id: "campaign-current",
        promotionalCreditGrants: [
          {
            quantity: 25,
            reservedQuantity: 0,
            committedQuantity: 0,
            exhaustedAt: null,
            firstSelectedAt: now,
            lastSelectedAt: now,
            selection: { shopId: "shop-1" },
          },
        ],
      }),
    ]);
    const database = {
      subscription: { findUnique: vi.fn().mockResolvedValue(null) },
      shop: { findUnique: vi.fn().mockResolvedValue(context()) },
      promotionCampaign: { findMany },
    };

    const offers = await getEligiblePromotionOffers(
      "shop-1",
      "en",
      now,
      database as never,
    );

    expect(offers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "campaign-old",
          previouslyClaimed: true,
          currentlySelected: false,
          remainingQuantity: 20,
        }),
        expect.objectContaining({
          id: "campaign-current",
          previouslyClaimed: true,
          currentlySelected: true,
        }),
      ]),
    );
  });

  it("creates one exact grant and selection, then blocks a same-campaign request before expiry", async () => {
    const grant = {
      id: "grant-1",
      shopId: "shop-1",
      campaignId: "campaign-1",
      quantity: 25,
      reservedQuantity: 0,
      committedQuantity: 0,
      firstSelectedAt: null,
      lastSelectedAt: null,
      selectionCount: 0,
      exhaustedAt: null,
      campaign: { expiresAt: campaign().expiresAt, status: "ACTIVE" },
    };
    const tx = {
      shop: { findUnique: vi.fn().mockResolvedValue(context()) },
      promotionCampaign: { findUnique: vi.fn().mockResolvedValue(campaign()) },
      merchantPromotionSelection: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValue({ promotionalCreditGrant: grant }),
        upsert: vi.fn(),
      },
      promotionalCreditGrant: {
        upsert: vi.fn().mockResolvedValue(grant),
        update: vi.fn(),
      },
    };
    const database = { $transaction: vi.fn(async (callback) => callback(tx)) };

    await selectPromotionOffer("shop-1", "campaign-1", now, database as never);
    await expect(
      selectPromotionOffer("shop-1", "campaign-1", now, database as never),
    ).rejects.toMatchObject({ code: "ACTIVE_PROMOTION_ALREADY_SELECTED" });

    expect(tx.promotionalCreditGrant.upsert).toHaveBeenCalledOnce();
    expect(tx.promotionalCreditGrant.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          campaignId_shopId: { campaignId: "campaign-1", shopId: "shop-1" },
        },
        create: { campaignId: "campaign-1", shopId: "shop-1", quantity: 25 },
        update: {},
      }),
    );
    expect(tx.promotionalCreditGrant.update).toHaveBeenCalledOnce();
    expect(tx.merchantPromotionSelection.upsert).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "wrong plan",
      { scope: "PLAN", targetPlanId: "plan-other", targetShopId: null },
    ],
    [
      "wrong shop",
      { scope: "SHOP", targetPlanId: null, targetShopId: "shop-other" },
    ],
  ] as const)("rejects a requested %s campaign", async (_label, targeting) => {
    const tx = {
      shop: { findUnique: vi.fn().mockResolvedValue(context()) },
      promotionCampaign: {
        findUnique: vi.fn().mockResolvedValue(campaign(targeting)),
      },
      merchantPromotionSelection: { findUnique: vi.fn() },
      promotionalCreditGrant: { upsert: vi.fn(), update: vi.fn() },
    };
    const database = { $transaction: vi.fn(async (callback) => callback(tx)) };

    await expect(
      selectPromotionOffer("shop-1", "campaign-1", now, database as never),
    ).rejects.toMatchObject({ code: "PROMOTION_NOT_ELIGIBLE" });
    expect(tx.promotionalCreditGrant.upsert).not.toHaveBeenCalled();
    expect(tx.merchantPromotionSelection.findUnique).not.toHaveBeenCalled();
  });

  it.each([
    [
      "future",
      { status: "ACTIVE", startsAt: new Date("2026-09-14T00:00:00.000Z") },
    ],
    [
      "expired",
      { status: "ACTIVE", expiresAt: new Date("2026-09-01T00:00:00.000Z") },
    ],
    ["closed", { status: "CLOSED" }],
  ] as const)(
    "rejects a requested %s campaign lifecycle",
    async (_label, lifecycle) => {
      const tx = {
        shop: { findUnique: vi.fn().mockResolvedValue(context()) },
        promotionCampaign: {
          findUnique: vi.fn().mockResolvedValue(campaign(lifecycle)),
        },
        merchantPromotionSelection: { findUnique: vi.fn() },
        promotionalCreditGrant: { upsert: vi.fn(), update: vi.fn() },
      };
      const database = {
        $transaction: vi.fn(async (callback) => callback(tx)),
      };

      await expect(
        selectPromotionOffer("shop-1", "campaign-1", now, database as never),
      ).rejects.toMatchObject({ code: "PROMOTION_NOT_ELIGIBLE" });
      expect(tx.promotionalCreditGrant.upsert).not.toHaveBeenCalled();
      expect(tx.merchantPromotionSelection.findUnique).not.toHaveBeenCalled();
    },
  );

  it("blocks switching away from a different still-usable selection", async () => {
    const currentGrant = {
      id: "grant-old",
      shopId: "shop-1",
      campaignId: "campaign-old",
      quantity: 25,
      reservedQuantity: 0,
      committedQuantity: 1,
      exhaustedAt: null,
      campaign: {
        id: "campaign-old",
        startsAt: new Date("2026-09-01T00:00:00.000Z"),
        expiresAt: new Date("2026-09-30T00:00:00.000Z"),
        status: "ACTIVE",
        scope: "GLOBAL",
        targetPlanId: null,
        targetShopId: null,
      },
    };
    const tx = {
      shop: { findUnique: vi.fn().mockResolvedValue(context()) },
      promotionCampaign: { findUnique: vi.fn().mockResolvedValue(campaign()) },
      merchantPromotionSelection: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ promotionalCreditGrant: currentGrant }),
      },
    };
    const database = { $transaction: vi.fn(async (callback) => callback(tx)) };

    await expect(
      selectPromotionOffer("shop-1", "campaign-1", now, database as never),
    ).rejects.toMatchObject({ code: "ACTIVE_PROMOTION_ALREADY_SELECTED" });
  });

  it("blocks switching when the current campaign no longer matches the merchant plan", async () => {
    const currentGrant = {
      id: "grant-old",
      campaignId: "campaign-old",
      quantity: 25,
      reservedQuantity: 0,
      committedQuantity: 1,
      exhaustedAt: null,
      campaign: {
        id: "campaign-old",
        startsAt: new Date("2026-09-01T00:00:00.000Z"),
        expiresAt: new Date("2026-09-30T00:00:00.000Z"),
        status: "ACTIVE",
        scope: "PLAN",
        targetPlanId: "plan-old",
        targetShopId: null,
      },
    };
    const grant = {
      ...currentGrant,
      id: "grant-new",
      campaignId: "campaign-1",
      quantity: 25,
      reservedQuantity: 0,
      committedQuantity: 0,
    };
    const tx = {
      shop: { findUnique: vi.fn().mockResolvedValue(context()) },
      promotionCampaign: { findUnique: vi.fn().mockResolvedValue(campaign()) },
      merchantPromotionSelection: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ promotionalCreditGrant: currentGrant }),
        upsert: vi.fn(),
      },
      promotionalCreditGrant: {
        upsert: vi.fn().mockResolvedValue(grant),
        update: vi.fn(),
      },
    };
    const database = { $transaction: vi.fn(async (callback) => callback(tx)) };

    await expect(
      selectPromotionOffer("shop-1", "campaign-1", now, database as never),
    ).rejects.toMatchObject({ code: "ACTIVE_PROMOTION_ALREADY_SELECTED" });
    expect(tx.promotionalCreditGrant.upsert).not.toHaveBeenCalled();
  });

  it.each([
    [
      "matching plan",
      { scope: "PLAN", targetPlanId: "plan-1", targetShopId: null },
    ],
    [
      "matching shop",
      { scope: "SHOP", targetPlanId: null, targetShopId: "shop-1" },
    ],
    [
      "different shop",
      { scope: "SHOP", targetPlanId: null, targetShopId: "shop-other" },
    ],
  ] as const)(
    "blocks switching while the current %s campaign is unexpired",
    async (_label, targeting) => {
      const currentGrant = {
        id: "grant-old",
        campaignId: "campaign-old",
        quantity: 25,
        reservedQuantity: 0,
        committedQuantity: 1,
        exhaustedAt: null,
        campaign: {
          id: "campaign-old",
          startsAt: new Date("2026-09-01T00:00:00.000Z"),
          expiresAt: new Date("2026-09-30T00:00:00.000Z"),
          status: "ACTIVE",
          ...targeting,
        },
      };
      const newGrant = {
        ...currentGrant,
        id: "grant-new",
        campaignId: "campaign-1",
        committedQuantity: 0,
        campaign: campaign(),
      };
      const tx = {
        shop: { findUnique: vi.fn().mockResolvedValue(context()) },
        promotionCampaign: {
          findUnique: vi.fn().mockResolvedValue(campaign()),
        },
        merchantPromotionSelection: {
          findUnique: vi
            .fn()
            .mockResolvedValue({ promotionalCreditGrant: currentGrant }),
          upsert: vi.fn(),
        },
        promotionalCreditGrant: {
          upsert: vi.fn().mockResolvedValue(newGrant),
          update: vi.fn(),
        },
      };
      const database = {
        $transaction: vi.fn(async (callback) => callback(tx)),
      };

      await expect(
        selectPromotionOffer("shop-1", "campaign-1", now, database as never),
      ).rejects.toMatchObject({ code: "ACTIVE_PROMOTION_ALREADY_SELECTED" });
      expect(tx.promotionalCreditGrant.upsert).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      "partially used",
      {
        quantity: 25,
        reservedQuantity: 3,
        committedQuantity: 7,
        exhaustedAt: null,
      },
      15,
    ],
    [
      "exhausted",
      {
        quantity: 25,
        reservedQuantity: 0,
        committedQuantity: 25,
        exhaustedAt: now,
      },
      0,
    ],
  ] as const)(
    "reopens a same-campaign grant without changing quantity when %s",
    async (_label, quantities, remainingQuantity) => {
      const existingGrant = {
        id: "grant-1",
        shopId: "shop-1",
        campaignId: "campaign-1",
        ...quantities,
        firstSelectedAt: now,
        lastSelectedAt: now,
        selectionCount: 3,
        campaign: {
          status: "ACTIVE",
          startsAt: campaign().startsAt,
          expiresAt: campaign().expiresAt,
        },
      };
      const tx = {
        shop: { findUnique: vi.fn().mockResolvedValue(context()) },
        promotionCampaign: {
          findUnique: vi.fn().mockResolvedValue(campaign()),
        },
        merchantPromotionSelection: {
          findUnique: vi.fn().mockResolvedValue(null),
          upsert: vi.fn(),
        },
        promotionalCreditGrant: {
          upsert: vi.fn().mockResolvedValue(existingGrant),
          update: vi.fn(),
        },
      };
      const database = {
        $transaction: vi.fn(async (callback) => callback(tx)),
      };

      await expect(
        selectPromotionOffer("shop-1", "campaign-1", now, database as never),
      ).resolves.toMatchObject({ remainingQuantity });
      expect(tx.promotionalCreditGrant.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: {},
          create: { campaignId: "campaign-1", shopId: "shop-1", quantity: 25 },
        }),
      );
      expect(tx.promotionalCreditGrant.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.not.objectContaining({
            quantity: expect.anything(),
            reservedQuantity: expect.anything(),
            committedQuantity: expect.anything(),
          }),
        }),
      );
    },
  );

  it.each([
    [
      "closed",
      {
        status: "CLOSED",
        startsAt: new Date("2026-09-01T00:00:00.000Z"),
        expiresAt: new Date("2026-09-30T00:00:00.000Z"),
        scope: "GLOBAL",
        targetPlanId: null,
        targetShopId: null,
      },
    ],
    [
      "exhausted",
      {
        status: "ACTIVE",
        startsAt: new Date("2026-09-01T00:00:00.000Z"),
        expiresAt: new Date("2026-09-30T00:00:00.000Z"),
        scope: "GLOBAL",
        targetPlanId: null,
        targetShopId: null,
      },
    ],
  ] as const)(
    "blocks replacement when the old campaign is %s before expiry",
    async (label, oldCampaign) => {
      const exhaustedAt = label === "exhausted" ? now : null;
      const currentGrant = {
        id: "grant-old",
        campaignId: "campaign-old",
        quantity: 25,
        reservedQuantity: exhaustedAt ? 25 : 0,
        committedQuantity: 0,
        exhaustedAt,
        campaign: { id: "campaign-old", ...oldCampaign },
      };
      const grant = {
        ...currentGrant,
        id: "grant-new",
        campaignId: "campaign-1",
        quantity: 25,
        reservedQuantity: 0,
        exhaustedAt: null,
      };
      const tx = {
        shop: { findUnique: vi.fn().mockResolvedValue(context()) },
        promotionCampaign: {
          findUnique: vi.fn().mockResolvedValue(campaign()),
        },
        merchantPromotionSelection: {
          findUnique: vi
            .fn()
            .mockResolvedValue({ promotionalCreditGrant: currentGrant }),
          upsert: vi.fn(),
        },
        promotionalCreditGrant: {
          upsert: vi.fn().mockResolvedValue(grant),
          update: vi.fn(),
        },
      };
      const database = {
        $transaction: vi.fn(async (callback) => callback(tx)),
      };

      await expect(
        selectPromotionOffer("shop-1", "campaign-1", now, database as never),
      ).rejects.toMatchObject({ code: "ACTIVE_PROMOTION_ALREADY_SELECTED" });
      expect(tx.promotionalCreditGrant.upsert).not.toHaveBeenCalled();
    },
  );

  it("permits replacement after expiry without pointer cleanup", async () => {
    const currentGrant = {
      id: "grant-old",
      campaignId: "campaign-old",
      quantity: 25,
      reservedQuantity: 0,
      committedQuantity: 0,
      exhaustedAt: now,
      campaign: {
        id: "campaign-old",
        status: "CLOSED",
        startsAt: campaign().startsAt,
        expiresAt: new Date("2026-09-01T00:00:00.000Z"),
        scope: "PLAN",
        targetPlanId: "plan-other",
        targetShopId: null,
      },
    };
    const grant = {
      ...currentGrant,
      id: "grant-new",
      campaignId: "campaign-1",
      exhaustedAt: null,
      campaign: campaign(),
    };
    const tx = {
      shop: { findUnique: vi.fn().mockResolvedValue(context()) },
      promotionCampaign: { findUnique: vi.fn().mockResolvedValue(campaign()) },
      merchantPromotionSelection: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ promotionalCreditGrant: currentGrant }),
        upsert: vi.fn(),
      },
      promotionalCreditGrant: {
        upsert: vi.fn().mockResolvedValue(grant),
        update: vi.fn(),
      },
    };
    const database = { $transaction: vi.fn(async (callback) => callback(tx)) };

    await expect(
      selectPromotionOffer("shop-1", "campaign-1", now, database as never),
    ).resolves.toMatchObject({ campaignId: "campaign-1" });
  });

  it.each([
    [
      "suspended shop",
      { shopStatus: "SUSPENDED", subscription: context().subscription },
    ],
    [
      "frozen subscription",
      {
        shopStatus: "ACTIVE",
        subscription: { ...context().subscription, status: "FROZEN" },
      },
    ],
    [
      "no contract",
      {
        shopStatus: "ACTIVE",
        subscription: { ...context().subscription, status: "NO_CONTRACT" },
      },
    ],
    [
      "inactive plan",
      {
        shopStatus: "ACTIVE",
        subscription: {
          ...context().subscription,
          plan: { ...context().subscription.plan, active: false },
        },
      },
    ],
  ])("fails closed for an %s", async (_label, unavailableContext) => {
    const tx = {
      shop: {
        findUnique: vi.fn().mockResolvedValue({
          id: "shop-1",
          status: unavailableContext.shopStatus,
          subscription: unavailableContext.subscription,
        }),
      },
    };
    const database = { $transaction: vi.fn(async (callback) => callback(tx)) };

    await expect(
      selectPromotionOffer("shop-1", "campaign-1", now, database as never),
    ).rejects.toMatchObject({ code: "PROMOTION_SELECTION_UNAVAILABLE" });
  });

  it("retries serialization conflicts three times and then returns unavailable", async () => {
    const conflict = () =>
      new Prisma.PrismaClientKnownRequestError("serialization failure", {
        code: "P2034",
        clientVersion: "test",
      });
    const database = {
      $transaction: vi
        .fn()
        .mockRejectedValueOnce(conflict())
        .mockRejectedValueOnce(conflict())
        .mockRejectedValueOnce(conflict()),
    };

    await expect(
      selectPromotionOffer("shop-1", "campaign-1", now, database as never),
    ).rejects.toMatchObject({ code: "PROMOTION_SELECTION_UNAVAILABLE" });
    expect(database.$transaction).toHaveBeenCalledTimes(3);
  });

  it("retries once and returns the successful same-campaign selection", async () => {
    const conflict = new Prisma.PrismaClientKnownRequestError(
      "serialization failure",
      { code: "P2034", clientVersion: "test" },
    );
    const grant = {
      id: "grant-1",
      quantity: 25,
      reservedQuantity: 0,
      committedQuantity: 0,
      exhaustedAt: null,
      firstSelectedAt: null,
      lastSelectedAt: null,
    };
    const tx = {
      shop: { findUnique: vi.fn().mockResolvedValue(context()) },
      promotionCampaign: { findUnique: vi.fn().mockResolvedValue(campaign()) },
      merchantPromotionSelection: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn(),
      },
      promotionalCreditGrant: {
        upsert: vi.fn().mockResolvedValue(grant),
        update: vi.fn(),
      },
    };
    const database = {
      $transaction: vi
        .fn()
        .mockRejectedValueOnce(conflict)
        .mockImplementationOnce(async (callback) => callback(tx)),
    };

    await expect(
      selectPromotionOffer("shop-1", "campaign-1", now, database as never),
    ).resolves.toMatchObject({ campaignId: "campaign-1" });
    expect(database.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.promotionalCreditGrant.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          firstSelectedAt: now,
          lastSelectedAt: now,
        }),
      }),
    );
  });
});

describe("promotion page and selection failure ownership", () => {
  function sink(throws = false) {
    const records: unknown[] = [];
    const logger = createLogger({
      serviceName: "moda-interact",
      environment: "test",
      sink: (record) => {
        if (throws) throw new Error("sink unavailable");
        records.push(JSON.parse(JSON.stringify(record)));
      },
    });
    return { records, logger };
  }
  it.each(["count", "offers", "selection", "history"])(
    "retains original %s database errors in actual Shared JSON",
    async (stage) => {
      const failure = Object.assign(
        new Error("promotion database marker email=person@example.test", {
          cause: new Error("promotion cause access_token=secret-sentinel"),
        }),
        { code: "P2010" },
      );
      const database = {
        subscription: { findUnique: vi.fn().mockResolvedValue(null) },
        promotionCampaign: {
          count: vi.fn(async () => 0),
          findMany: vi.fn(async () => []),
        },
        merchantPromotionSelection: { findUnique: vi.fn(async () => null) },
        promotionalCreditGrant: {
          count: vi.fn(async () => 0),
          findMany: vi.fn(async () => []),
        },
        shop: { findUnique: vi.fn() },
      };
      const target =
        stage === "count"
          ? database.promotionCampaign.count
          : stage === "offers"
            ? database.promotionCampaign.findMany
            : stage === "selection"
              ? database.merchantPromotionSelection.findUnique
              : database.promotionalCreditGrant.findMany;
      target.mockRejectedValue(failure);
      const capture = sink();
      await expect(
        getMerchantPromotionPage(
          {
            shopId: "shop-1",
            shopStatus: "ACTIVE",
            subscriptionStatus: "ACTIVE",
            planId: "plan-1",
            locale: "en",
            offerPage: 1,
            historyPage: 1,
            now: new Date("2026-09-15"),
          },
          database as never,
          capture.logger,
        ),
      ).rejects.toBe(failure);
      expect(capture.records).toHaveLength(1);
      for (const marker of [
        "promotion database marker",
        "promotion cause",
        "P2010",
        "shop-1",
        "database",
      ])
        expect(JSON.stringify(capture.records)).toContain(marker);
      for (const secret of ["person@example.test", "secret-sentinel"])
        expect(JSON.stringify(capture.records)).not.toContain(secret);
      expect(database.shop.findUnique).not.toHaveBeenCalled();
    },
  );
  it.each([false, true])(
    "keeps bounded selection retries and the original final cause with broken sink=%s",
    async (broken) => {
      const errors = Array.from({ length: 3 }, (_, attempt) =>
        Object.assign(
          new Prisma.PrismaClientKnownRequestError(
            `selection conflict ${attempt}`,
            { code: "P2034", clientVersion: "6" },
          ),
          { cause: new Error("actual conflict cause") },
        ),
      );
      let attempt = 0;
      const database = {
        $transaction: vi.fn(async () => {
          throw errors[attempt++];
        }),
      };
      const capture = sink(broken);
      let thrown: unknown;
      try {
        await selectPromotionOffer(
          "shop-1",
          "campaign-1",
          new Date("2026-09-15"),
          database as never,
          capture.logger,
        );
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toMatchObject({
        code: "PROMOTION_SELECTION_UNAVAILABLE",
        cause: errors[2],
      });
      expect(database.$transaction).toHaveBeenCalledTimes(3);
      if (!broken) {
        expect(
          (capture.records as Array<{ level: string }>).map(
            (record) => record.level,
          ),
        ).toEqual(["warn", "warn", "error"]);
        process.stdout.write(
          JSON.stringify({
            evidence: "promotion_retries",
            records: capture.records,
          }) + "\n",
        );
        for (const marker of [
          "P2034",
          "selection conflict 2",
          "actual conflict cause",
        ])
          expect(JSON.stringify(capture.records)).toContain(marker);
      }
    },
  );
});
