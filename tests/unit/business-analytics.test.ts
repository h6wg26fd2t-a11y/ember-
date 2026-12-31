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
