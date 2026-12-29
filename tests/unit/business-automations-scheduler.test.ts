import { describe, expect, it, vi } from "vitest";
import { runDueBusinessAutomations } from "../../server/businessAutomations";
import type { EmberStore } from "../../server/store";

function makeStore() {
  const store = {
    db: {
      businessAutomations: [{
        workspaceId: "workspace-1",
        weeklySummaryEnabled: true,
        updatedAt: "2026-12-01T09:00:00.000Z",
        lastRun: null,
      }],
      businessSales: [{
        workspaceId: "workspace-1",
        importedBy: "user-1",
        filename: "sales.csv",
        importedAt: "2026-12-01T09:00:00.000Z",
        rows: [
          { orderId: "A1", date: "2026-12-27", total: 20, currency: "EUR", product: "Camisa" },
          { orderId: "A2", date: "2026-12-28", total: 30, currency: "EUR", product: "Sapatos" },
        ],
      }],
    },
    scheduleSave: vi.fn(),
  };
  return store as unknown as EmberStore;
}

describe("scheduled business automations", () => {
  it("runs an enabled weekly summary once it is due and persists the report", () => {
    const store = makeStore();
    const now = new Date("2026-12-28T10:00:00.000Z");
    expect(runDueBusinessAutomations(store, now)).toBe(1);
    const report = store.db.businessAutomations[0].lastRun;
    expect(report?.revenue).toBe(50);
    expect(report?.orders).toBe(2);
    expect(report?.topProduct).toBe("Sapatos");
    expect(report?.actions).toBeDefined();
    expect(report?.actions?.length).toBeGreaterThan(0);
    expect(report?.actions?.every((action) => action.recommendation.length > 0)).toBe(true);
    expect(store.scheduleSave).toHaveBeenCalledTimes(1);
  });

  it("does not aggregate sales or product totals across different currencies", () => {
    const store = makeStore();
    store.db.businessSales[0].rows.push({
      orderId: "A3", date: "2026-12-28", total: 40, currency: "USD", product: "Casaco",
    });
    const now = new Date("2026-12-28T10:00:00.000Z");
    expect(runDueBusinessAutomations(store, now)).toBe(1);
    const report = store.db.businessAutomations[0].lastRun;
    expect(report?.currency).toBe("MIXED");
    expect(report?.revenue).toBe(0);
    expect(report?.averageOrderValue).toBe(0);
    expect(report?.topProduct).toBeNull();
    expect(report?.topProductRevenue).toBe(0);
    expect(report?.actions).toHaveLength(1);
    expect(report?.actions?.[0].id).toBe("separate-currencies");
    expect(store.scheduleSave).toHaveBeenCalledTimes(1);
  });

  it("does not rerun a summary before another seven days have elapsed", () => {
    const store = makeStore();
    const now = new Date("2026-12-28T10:00:00.000Z");
    runDueBusinessAutomations(store, now);
    expect(runDueBusinessAutomations(store, new Date("2027-01-03T10:00:00.000Z"))).toBe(0);
    expect(store.scheduleSave).toHaveBeenCalledTimes(1);
  });

  it("does not run disabled automations", () => {
    const store = makeStore();
    store.db.businessAutomations[0].weeklySummaryEnabled = false;
    expect(runDueBusinessAutomations(store, new Date("2027-01-01T10:00:00.000Z"))).toBe(0);
    expect(store.scheduleSave).not.toHaveBeenCalled();
  });
});
