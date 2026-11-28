import { describe, expect, it, vi } from "vitest";
vi.mock("../../app/db.server", () => ({ default: {} }));
import { readRecoveryDelivery } from "../../app/services/recoveries/recovery-delivery.server";
import { RecoveryDeliveryIntegrityError } from "../../app/services/recoveries/delivery-read";

const owner = { id: "recovery", shopId: "shop", customerId: null, customer: null, checkoutToken: "checkout",
  generation: 1, lastExternalActivityAt: new Date(), status: "DETECTED", completedAt: null, expiredAt: null,
  admissionBlockReason: null, conversation: null };
function harness(recovery: Record<string, unknown> | null = owner) {
  const tx = {
    checkoutRecovery: { findFirst: vi.fn().mockResolvedValueOnce(recovery).mockResolvedValue(null) },
    recoveryOutreachAttempt: { findMany: vi.fn().mockResolvedValue([]) },
    backgroundRuntimeConfig: { findUnique: vi.fn().mockResolvedValue(null) },
    usageReservation: { findMany: vi.fn() },
  };
  const $transaction = vi.fn(async (read: (value: typeof tx) => Promise<unknown>) => read(tx));
  return { db: { $transaction } as never, tx, $transaction };
}
describe("read-only Shopify delivery reader", () => {
  it("uses authenticated shop scope, bounded history and repeatable read", async () => {
    const h = harness();
    const value = await readRecoveryDelivery({ shopId: "shop", recoveryId: "recovery" }, h.db);
    expect(value?.initial.state).toBe("MISSING");
    expect(value?.initial.additionalAttemptsRemaining).toBeNull();
    expect(h.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "RepeatableRead" });
    expect(h.tx.checkoutRecovery.findFirst).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: { id: "recovery", shopId: "shop", shop: { platform: "SHOPIFY", status: "ACTIVE" } },
    }));
    expect(h.tx.recoveryOutreachAttempt.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { checkoutRecoveryId: "recovery", checkoutRecovery: { shopId: "shop" } }, take: 101,
    }));
    expect(h.tx.usageReservation.findMany).not.toHaveBeenCalled();
  });
  it("missing, foreign, invalid identifiers and contradictory ownership never expose evidence", async () => {
    const absent = harness(null);
    expect(await readRecoveryDelivery({ shopId: "shop", recoveryId: "other" }, absent.db)).toBeNull();
    expect(absent.tx.recoveryOutreachAttempt.findMany).not.toHaveBeenCalled();
    const invalid = harness();
    expect(await readRecoveryDelivery({ shopId: "shop", recoveryId: "a/b" }, invalid.db)).toBeNull();
    expect(invalid.$transaction).not.toHaveBeenCalled();
    const corrupt = harness({ ...owner, shopId: "foreign" });
    await expect(readRecoveryDelivery({ shopId: "shop", recoveryId: "recovery" }, corrupt.db)).rejects.toBeInstanceOf(RecoveryDeliveryIntegrityError);
    expect(corrupt.tx.recoveryOutreachAttempt.findMany).not.toHaveBeenCalled();
  });
  it.each(["", "a/b", "a\\b", "a%2Fb", "a b", "a\n", "a.b", "a?b", "a#b", "x".repeat(192)])(
    "rejects invalid delivery identifiers before opening a transaction: %j",
    async (invalidId) => {
      const h = harness();
      expect(await readRecoveryDelivery({ shopId: "shop", recoveryId: invalidId }, h.db)).toBeNull();
      expect(await readRecoveryDelivery({ shopId: invalidId, recoveryId: "recovery" }, h.db)).toBeNull();
      expect(h.$transaction).not.toHaveBeenCalled();
    },
  );
  it("accepts the identifier alphabet and maximum length used by the API", async () => {
    const shopId = "shop_1-A";
    const recoveryId = "r_" + "X".repeat(188) + "-";
    const h = harness({ ...owner, id: recoveryId, shopId });
    const value = await readRecoveryDelivery({ shopId, recoveryId }, h.db);
    expect(value?.recoveryId).toBe(recoveryId);
    expect(h.$transaction).toHaveBeenCalledTimes(1);
  });
  it("rejects a contradictory recovery identifier before reading outreach evidence", async () => {
    const corrupt = harness({ ...owner, id: "other" });
    await expect(readRecoveryDelivery({ shopId: "shop", recoveryId: "recovery" }, corrupt.db)).rejects.toBeInstanceOf(RecoveryDeliveryIntegrityError);
    expect(corrupt.tx.recoveryOutreachAttempt.findMany).not.toHaveBeenCalled();
  });
});
