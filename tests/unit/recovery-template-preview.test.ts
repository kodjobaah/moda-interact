import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { readConversationTemplatePreviews } from "../../app/services/recoveries/conversation-template-preview.server";
import type { RecoveryDetailDatabase } from "../../app/services/recoveries/recovery-detail.server";

it("renders the sent composite and button parameters for the owning shop and template revision", async () => {
  const shopId = "shop-1";
  const tenant = createHash("sha256").update(shopId).digest("hex");
  const identity = "a".repeat(64);
  const digest = "b".repeat(64);
  const origin = "https://media.example.com";
  const objectKey = `outreach-composites/v1/shopify/demo.myshopify.com/2026/12/07/attempt-1/${tenant}/${identity}/${digest}.jpg`;
  const registration = {
    wabaId: "sender",
    providerTemplateName: "checkout",
    providerLanguageCode: "en",
    submittedContentHash: "original",
    componentsSnapshot: [
      { type: "HEADER", format: "IMAGE" },
      { type: "BODY", text: "Hello {{1}}" },
      { type: "FOOTER", text: "Reply STOP" },
      {
        type: "BUTTONS",
        buttons: [
          {
            type: "URL",
            text: "Resume",
            url: "https://shop.example.com/{{1}}",
          },
        ],
      },
    ],
  };
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([registration]),
  } as unknown as RecoveryDetailDatabase;
  const receipt = {
    contract: "moda.whatsapp.automated-template-parameters.v1",
    templateName: "checkout",
    languageCode: "en",
    bodyParameters: ["Alex"],
    templateContentHash: "original",
    imageHeader: "READY_DERIVATIVE",
    outreachCompositeIdentity: identity,
    outreachCompositeContent: digest,
    outreachCompositeMedia: { origin, objectKey },
    dynamicUrlButton: { index: 0, text: "resume?key=example" },
  };
  function message(parameters: object) {
    return {
      id: "message",
      direction: "OUTBOUND",
      dispatchProviderAccountId: "sender",
      content: JSON.stringify(parameters),
    };
  }

  const matched = await readConversationTemplatePreviews(
    db,
    [message(receipt)],
    shopId,
  );
  expect(matched.get("message")).toEqual({
    headerText: null,
    imageUrl: `${origin}/${objectKey}`,
    body: "Hello Alex",
    footer: "Reply STOP",
    buttons: [
      { label: "Resume", url: "https://shop.example.com/resume?key=example" },
    ],
  });

  const wrongShop = await readConversationTemplatePreviews(
    db,
    [message(receipt)],
    "other-shop",
  );
  expect(wrongShop.get("message")?.imageUrl).toBeNull();
  const wrongRevision = await readConversationTemplatePreviews(
    db,
    [message({ ...receipt, templateContentHash: "different" })],
    shopId,
  );
  expect(wrongRevision.get("message")).toBeNull();
});
