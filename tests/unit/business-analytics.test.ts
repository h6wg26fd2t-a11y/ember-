import { describe, expect, it } from 'vitest';
import { calculateSalesAnalytics } from '../../src/business/analytics';

const DAY = 86_400_000;
const today = Date.UTC(2026, 11, 31);

describe('sales analytics calendar windows', () => {
  it('anchors the selected period to today rather than the newest imported sale', () => {
    const result = calculateSalesAnalytics([
      { date: '2026-11-01T12:00:00.000Z', orderId: 'OLD', amount: 120 },
    ], 7, today);
    expect(result.currentRevenue).toBe(0);
    expect(result.currentOrders).toBe(0);
    expect(result.latest).toBe(today);
    expect(result.weeks).toHaveLength(4);
  });

  it('compares the current window with the immediately preceding equal window', () => {
    const result = calculateSalesAnalytics([
      { date: new Date(today - 2 * DAY).toISOString(), orderId: 'A', amount: 100 },
      { date: new Date(today - 8 * DAY).toISOString(), orderId: 'B', amount: 50 },
    ], 7, today);
    expect(result.currentRevenue).toBe(100);
    expect(result.previousRevenue).toBe(50);
    expect(result.currentOrders).toBe(1);
    expect(result.previousOrders).toBe(1);
    expect(result.currentAverageOrderValue).toBe(100);
    expect(result.change).toBe(100);
    expect(result.orderChange).toBe(0);
  });

  it('does not compare mixed currencies or invent a zero-percent change', () => {
    const mixed = calculateSalesAnalytics([
      { date: '2026-12-30T12:00:00.000Z', orderId: 'A', amount: 20 },
    ], 7, today, true);
    expect(mixed.currentRevenue).toBe(0);
    expect(mixed.change).toBeNull();
    const noBaseline = calculateSalesAnalytics([
      { date: '2026-12-30T12:00:00.000Z', orderId: 'A', amount: 20 },
    ], 7, today);
    expect(noBaseline.change).toBeNull();
    expect(noBaseline.orderChange).toBeNull();
  });
});


describe('sales analytics decision insights', () => {
  it('builds daily revenue, top products and a clearly labelled run-rate forecast', () => {
    const rows = [
      { date: new Date(today - 2 * DAY).toISOString(), orderId: 'A', amount: 100, product: 'Hoodie' },
      { date: new Date(today - 2 * DAY).toISOString(), orderId: 'A', amount: 20, product: 'Cap' },
      { date: new Date(today - DAY).toISOString(), orderId: 'B', amount: 80, product: 'Hoodie' },
    ];
    const result = calculateSalesAnalytics(rows, 7, today);
    expect(result.dailyRevenue).toHaveLength(7);
    expect(result.dailyRevenue.reduce((sum, day) => sum + day.revenue, 0)).toBe(200);
    expect(result.topProducts[0]).toMatchObject({ name: 'Hoodie', revenue: 180, orders: 2 });
    expect(result.topProducts[1]).toMatchObject({ name: 'Cap', revenue: 20, orders: 1 });
    expect(result.forecast30Days).toBe(857.14);
    expect(result.forecastConfidence).toBe('low');
    expect(result.daysWithSales).toBe(2);
  });

  it('never creates forecast or product metrics for mixed currencies', () => {
    const result = calculateSalesAnalytics([
      { date: '2026-12-30T12:00:00.000Z', orderId: 'A', amount: 20, product: 'Hoodie' },
    ], 7, today, true);
    expect(result.dailyRevenue).toEqual([]);
    expect(result.topProducts).toEqual([]);
    expect(result.forecast30Days).toBe(0);
    expect(result.forecastConfidence).toBe('low');
  });
});


describe('sales analytics profitability', () => {
  it('calculates gross and net profit only with complete per-order cost coverage', () => {
    const rows = [
      { date: new Date(today - DAY).toISOString(), orderId: 'A', amount: 100, cost: 40, expenses: 10 },
      { date: new Date(today - DAY).toISOString(), orderId: 'B', amount: 200, cost: 80, expenses: 20 },
    ];
    const result = calculateSalesAnalytics(rows, 7, today);
    expect(result.grossProfit).toBe(180);
    expect(result.grossMargin).toBe(60);
    expect(result.operatingExpenses).toBe(30);
    expect(result.netProfit).toBe(150);
    expect(result.netMargin).toBe(50);
    expect(result.costCoverage).toBe(1);
    expect(result.expenseCoverage).toBe(1);
  });

  it('does not present profit or margins when any order cost is missing', () => {
    const result = calculateSalesAnalytics([
      { date: new Date(today - DAY).toISOString(), orderId: 'A', amount: 100, cost: 40 },
      { date: new Date(today - DAY).toISOString(), orderId: 'B', amount: 200 },
    ], 7, today);
    expect(result.grossProfit).toBeNull();
    expect(result.grossMargin).toBeNull();
    expect(result.costCoverage).toBe(0.5);
  });
});
