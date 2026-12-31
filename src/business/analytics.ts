export type AnalyticsSale = { date: string; orderId: string; amount: number };
export type SalesAnalytics = {
  weeks: Array<{ label: string; revenue: number }>;
  currentRevenue: number;
  previousRevenue: number;
  currentOrders: number;
  previousOrders: number;
  currentAverageOrderValue: number;
  change: number | null;
  orderChange: number | null;
  latest: number | null;
};

const DAY_MS = 86_400_000;
const emptyAnalytics = (): SalesAnalytics => ({
  weeks: [], currentRevenue: 0, previousRevenue: 0, currentOrders: 0,
  previousOrders: 0, currentAverageOrderValue: 0, change: null,
  orderChange: null, latest: null,
});

/** Calculates fixed calendar-day windows ending today, not on the last imported sale. */
export function calculateSalesAnalytics(
  sales: AnalyticsSale[],
  range: 7 | 30 | 90,
  now = Date.now(),
  hasMixedCurrencies = false,
): SalesAnalytics {
  if (hasMixedCurrencies) return emptyAnalytics();
  const dated = sales
    .map((sale) => ({ ...sale, stamp: Date.parse(sale.date) }))
    .filter((sale) => Number.isFinite(sale.stamp) && Number.isFinite(sale.amount))
    .sort((a, b) => a.stamp - b.stamp);
  if (!dated.length) return emptyAnalytics();

  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const start = today - (range - 1) * DAY_MS;
  const end = today + DAY_MS;
  const previousStart = start - range * DAY_MS;
  const sum = (from: number, to: number) => dated
    .filter((sale) => sale.stamp >= from && sale.stamp < to)
    .reduce((total, sale) => total + sale.amount, 0);
  const count = (from: number, to: number) => new Set(dated
    .filter((sale) => sale.stamp >= from && sale.stamp < to)
    .map((sale) => sale.orderId)).size;

  const weeks = Array.from({ length: 4 }, (_, index) => {
    const fromOffset = Math.floor(index * range / 4);
    const toOffset = Math.floor((index + 1) * range / 4);
    const from = start + fromOffset * DAY_MS;
    const to = start + toOffset * DAY_MS;
    const format = (stamp: number) => new Date(stamp).toLocaleDateString('pt-PT', {
      day: '2-digit', month: 'short', timeZone: 'UTC',
    });
    const first = format(from);
    const last = format(to - DAY_MS);
    return { label: fromOffset === toOffset - 1 ? first : first + '–' + last, revenue: sum(from, to) };
  });

  const currentRevenue = sum(start, end);
  const previousRevenue = sum(previousStart, start);
  const currentOrders = count(start, end);
  const previousOrders = count(previousStart, start);
  return {
    weeks, currentRevenue, previousRevenue, currentOrders, previousOrders,
    currentAverageOrderValue: currentOrders ? currentRevenue / currentOrders : 0,
    change: previousRevenue > 0 ? ((currentRevenue - previousRevenue) / previousRevenue) * 100 : null,
    orderChange: previousOrders > 0 ? ((currentOrders - previousOrders) / previousOrders) * 100 : null,
    latest: today,
  };
}
