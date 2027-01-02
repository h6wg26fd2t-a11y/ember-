import { describe, expect, it } from "vitest";
import { buildBusinessAICommerceContext, calculateCommerceMetrics, calculateEmberCommission, generateWeeklyActions, previewSalesCsv } from "../../src/business/commerce";

describe("EMBER Business commerce core", () => {
  it("previews valid sales and calculates metrics", () => {
    const preview = previewSalesCsv("order_id,date,total,currency,product\nA1,2026-12-01,20,EUR,Shirt\nA2,2026-12-02,30,EUR,Shoes");
    expect(preview.issues).toHaveLength(0);
    expect(calculateCommerceMetrics(preview.rows)).toEqual({ currency: "EUR", revenue: 50, orders: 2, averageOrderValue: 25 });
  });

  it("imports semicolon-delimited European CSV with decimal commas and thousands separators", () => {
    const preview = previewSalesCsv("order_id;date;total;currency;product\nA1;2026-12-01;1.234,56;EUR;Camisa\nA2;2026-12-02;19,99;EUR;Sapatos");
    expect(preview.issues).toHaveLength(0);
    expect(preview.rows.map((row) => row.total)).toEqual([1234.56, 19.99]);
    expect(calculateCommerceMetrics(preview.rows).revenue).toBe(1254.55);
  });

  it("preserves quoted commas in comma-delimited CSV and parses currency values", () => {
    const preview = previewSalesCsv('order_id,date,total,currency,product\nA1,2026-12-01,"1,234.50",EUR,"Camisa, edição especial"');
    expect(preview.issues).toHaveLength(0);
    expect(preview.rows[0]).toMatchObject({ total: 1234.5, product: "Camisa, edição especial" });
  });

  it("preserves line breaks inside quoted product fields", () => {
    const preview = previewSalesCsv('order_id,date,total,currency,product\nA1,2026-12-01,25,EUR,"Camisa\nedição especial"\nA2,2026-12-02,10,EUR,Sapatos');
    expect(preview.issues).toHaveLength(0);
    expect(preview.rows).toHaveLength(2);
    expect(preview.rows[0].product).toBe("Camisa\nedição especial");
  });

  it("rejects unclosed quoted fields", () => {
    expect(() => previewSalesCsv('order_id,date,total,product\nA1,2026-12-01,25,"Camisa')).toThrow(/unclosed quoted field/);
  });

  it("reports invalid rows and ignores duplicate order IDs", () => {
    const preview = previewSalesCsv("order_id,date,total\nA1,2026-12-01,10\nA1,2026-12-02,20\nA2,not-a-date,-4");
    expect(preview.rows).toHaveLength(1);
    expect(preview.duplicates).toEqual(["A1"]);
    expect(preview.issues.length).toBeGreaterThanOrEqual(2);
  });

  it("rejects files without required columns", () => {
    expect(() => previewSalesCsv("date,total\n2026-12-01,20")).toThrow(/orderId/);
  });

  it("does not mix currencies in aggregated metrics", () => {
    const preview = previewSalesCsv("order_id,date,total,currency\nA1,2026-12-01,10,EUR\nA2,2026-12-02,10,USD");
    expect(() => calculateCommerceMetrics(preview.rows)).toThrow(/different currencies/);
  });

  it("calculates the 3% EMBER commission estimate and rounds to cents", () => {
    expect(calculateEmberCommission(125)).toEqual({
      rate: 0.03,
      eligibleRevenue: 125,
      commission: 3.75,
      currency: "EUR",
    });
    expect(calculateEmberCommission(19.99).commission).toBe(0.6);
    expect(calculateEmberCommission(125, "USD")).toMatchObject({ currency: "USD", commission: 3.75 });
    expect(() => calculateEmberCommission(125, "EURO")).toThrow(/3-letter code/);
    expect(() => calculateEmberCommission(-1)).toThrow(/non-negative/);
  });

  it("returns transparent first action when there is no data", () => {
    expect(generateWeeklyActions([])[0].id).toBe("import-sales");
  });

  it("generates evidence-based deterministic actions", () => {
    const preview = previewSalesCsv("order_id,date,total,currency,product\nA1,2026-12-01,20,EUR,Shirt\nA2,2026-12-02,30,EUR,Shoes");
    const actions = generateWeeklyActions(preview.rows);
    expect(actions.length).toBeGreaterThanOrEqual(1);
    expect(actions[0].evidence).toContain("Shoes");
    expect(actions.every((action) => action.recommendation.length > 0)).toBe(true);
  });
});


  it('imports per-order costs and expenses without assuming missing values are zero', () => {
    const preview = previewSalesCsv('order_id,date,total,currency,product,cost,expenses\nA1,2026-12-30,100,EUR,Hoodie,40,10\nA2,2026-12-31,200,EUR,Cap,80,20');
    expect(preview.issues).toHaveLength(0);
    expect(preview.rows).toMatchObject([{ cost: 40, expenses: 10 }, { cost: 80, expenses: 20 }]);
    const partial = previewSalesCsv('order_id,date,total,cost\nA1,2026-12-30,100,40\nA2,2026-12-31,200,');
    expect(partial.issues).toHaveLength(0);
    expect(partial.rows[0].cost).toBe(40);
    expect(partial.rows[1].cost).toBeUndefined();
  });

  it('rejects negative order costs and operating expenses', () => {
    const cost = previewSalesCsv('order_id,date,total,cost\nA1,2026-12-30,100,-1');
    expect(cost.issues).toContainEqual(expect.objectContaining({ field: 'cost' }));
    const expenses = previewSalesCsv('order_id,date,total,expenses\nA1,2026-12-30,100,-5');
    expect(expenses.issues).toContainEqual(expect.objectContaining({ field: 'expenses' }));
  });

  it('gives EMBER AI complete margin data only when the imported rows include costs', () => {
    const complete = previewSalesCsv('order_id,date,total,currency,cost,expenses\nA1,2026-12-30,100,EUR,40,10\nA2,2026-12-31,200,EUR,80,20');
    const context = buildBusinessAICommerceContext(complete.rows);
    expect(context).toMatchObject({ grossProfit: 180, grossMargin: 60, operatingExpenses: 30, netProfit: 150, netMargin: 50 });
    const partial = previewSalesCsv('order_id,date,total,cost\nA1,2026-12-30,100,40\nA2,2026-12-31,200,');
    expect(buildBusinessAICommerceContext(partial.rows)).toMatchObject({ grossProfit: null, grossMargin: null, netProfit: null });
  });
