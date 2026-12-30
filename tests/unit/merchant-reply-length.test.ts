import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MerchantReplyComposer } from "../../app/routes/app/recovery-detail/merchant-reply-composer";
import { merchantReplyMaxLength } from "../../app/services/recoveries/merchant-reply-limit.server";

describe("merchant reply length", () => {
  it("counts the shop name and both links toward the WhatsApp text fallback", () => {
    const checkoutUrl = "https://shop.example/checkout/" + "a".repeat(200);
    const maxLength = merchantReplyMaxLength({
      shopId: "shop-1",
      conversationId: "conversation-1",
      shopDomain: "shop.example",
      brandName: "Demo Shop",
      checkoutUrl,
      customerFirstName: null,
      conversationLanguageTag: "fi",
      merchantLanguageTag: "de",
      slots: [],
    });
    expect(maxLength).toBe(4096 - `Demo Shop\n\n\n\nhttps://shop.example\n${checkoutUrl}`.length);
  });

  it("preserves an oversized draft and disables queueing until it fits", () => {
    const props = {
      conversation: {
        controlMode: "HUMAN",
        merchantReplyMaxLength: 5,
        followUp: { used: false, eligible: false, hasApprovedTemplate: false },
      },
      open: true,
      terminal: false,
      suspended: false,
      busy: false,
      templates: [],
      variant: "",
      body: "Too long",
      onBodyChange: vi.fn(),
      onVariantChange: vi.fn(),
      onReply: vi.fn(),
      t: (key: string) => key,
    } as Parameters<typeof MerchantReplyComposer>[0];
    const oversized = renderToStaticMarkup(createElement(MerchantReplyComposer, props));
    expect(oversized).toContain("Too long</textarea>");
    expect(oversized).toContain("recoveryDetail.replyTooLong");
    expect(oversized).toMatch(/<button[^>]+disabled/);
    const withinLimit = renderToStaticMarkup(createElement(MerchantReplyComposer, { ...props, body: "Hello" }));
    expect(withinLimit).not.toMatch(/<button[^>]+disabled/);
  });
});
