export type AnalyticsSale = { date: string; orderId: string; amount: number; product?: string; cost?: number; expenses?: number };
export type SalesAnalytics = {
  weeks: Array<{ label: string; revenue: number }>;
  dailyRevenue: Array<{ label: string; revenue: number; date: string }>;
  topProducts: Array<{ name: string; revenue: number; orders: number; share: number }>;
  currentRevenue: number;
  previousRevenue: number;
  currentOrders: number;
  previousOrders: number;
  currentAverageOrderValue: number;
  change: number | null;
  orderChange: number | null;
  latest: number | null;
  dailyAverageRevenue: number;
  forecast30Days: number;
  forecastConfidence: 'low' | 'medium' | 'high';
  daysWithSales: number;
  grossProfit: number | null;
  grossMargin: number | null;
  operatingExpenses: number | null;
  netProfit: number | null;
  netMargin: number | null;
  costCoverage: number;
  expenseCoverage: number;
};

const DAY_MS = 86_400_000;
const emptyAnalytics = (): SalesAnalytics => ({
  weeks: [], dailyRevenue: [], topProducts: [], currentRevenue: 0, previousRevenue: 0,
  currentOrders: 0, previousOrders: 0, currentAverageOrderValue: 0, change: null,
  orderChange: null, latest: null, dailyAverageRevenue: 0, forecast30Days: 0,
  forecastConfidence: 'low', daysWithSales: 0,
  grossProfit: null, grossMargin: null, operatingExpenses: null, netProfit: null, netMargin: null,
  costCoverage: 0, expenseCoverage: 0,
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
    .filter((sale) => Number.isFinite(sale.stamp) && Number.isFinite(sale.amount) && sale.amount >= 0)
    .sort((a, b) => a.stamp - b.stamp);
  if (!dated.length) return emptyAnalytics();

  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const start = today - (range - 1) * DAY_MS;
  const end = today + DAY_MS;
  const previousStart = start - range * DAY_MS;
  const currentRows = dated.filter((sale) => sale.stamp >= start && sale.stamp < end);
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

  const dailyRevenue = Array.from({ length: range }, (_, index) => {
    const stamp = start + index * DAY_MS;
    const day = new Date(stamp).toISOString().slice(0, 10);
    const revenue = currentRows
      .filter((sale) => new Date(sale.stamp).toISOString().slice(0, 10) === day)
      .reduce((total, sale) => total + sale.amount, 0);
    return {
      date: day,
      label: new Date(stamp).toLocaleDateString('pt-PT', { day: '2-digit', month: 'short', timeZone: 'UTC' }),
      revenue: Math.round(revenue * 100) / 100,
    };
  });

  const currentRevenue = sum(start, end);
  const previousRevenue = sum(previousStart, start);
  const currentOrders = count(start, end);
  const previousOrders = count(previousStart, start);
  const productTotals = new Map<string, { revenue: number; orders: Set<string> }>();
  for (const sale of currentRows) {
    const name = sale.product?.trim();
    if (!name || name === 'Sem produto') continue;
    const current = productTotals.get(name) ?? { revenue: 0, orders: new Set<string>() };
    current.revenue += sale.amount;
    current.orders.add(sale.orderId);
    productTotals.set(name, current);
  }
  const topProducts = [...productTotals.entries()]
    .map(([name, value]) => ({
      name,
      revenue: Math.round(value.revenue * 100) / 100,
      orders: value.orders.size,
      share: currentRevenue > 0 ? (value.revenue / currentRevenue) * 100 : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 8);
  const daysWithSales = dailyRevenue.filter((day) => day.revenue > 0).length;
  const rowsWithCost = currentRows.filter((sale) => Number.isFinite(sale.cost));
  const rowsWithExpenses = currentRows.filter((sale) => Number.isFinite(sale.expenses));
  const costCoverage = currentRows.length ? rowsWithCost.length / currentRows.length : 0;
  const expenseCoverage = currentRows.length ? rowsWithExpenses.length / currentRows.length : 0;
  const totalCost = currentRows.length && rowsWithCost.length === currentRows.length ? rowsWithCost.reduce((sum, sale) => sum + (sale.cost || 0), 0) : null;
  const operatingExpenses = currentRows.length && rowsWithExpenses.length === currentRows.length ? Math.round(rowsWithExpenses.reduce((sum, sale) => sum + (sale.expenses || 0), 0) * 100) / 100 : null;
  const grossProfit = totalCost === null ? null : Math.round((currentRevenue - totalCost) * 100) / 100;
  const netProfit = grossProfit !== null && operatingExpenses !== null ? Math.round((grossProfit - operatingExpenses) * 100) / 100 : null;
  const grossMargin = grossProfit !== null && currentRevenue > 0 ? Math.round((grossProfit / currentRevenue) * 10000) / 100 : null;
  const netMargin = netProfit !== null && currentRevenue > 0 ? Math.round((netProfit / currentRevenue) * 10000) / 100 : null;
  const dailyAverageRevenue = currentRevenue / range;
  const forecastConfidence = currentOrders >= 30 && daysWithSales >= Math.min(14, Math.ceil(range / 2))
    ? 'high'
    : currentOrders >= 10 && daysWithSales >= 3 ? 'medium' : 'low';

  return {
    weeks, dailyRevenue, topProducts, currentRevenue, previousRevenue, currentOrders, previousOrders,
    currentAverageOrderValue: currentOrders ? currentRevenue / currentOrders : 0,
    change: previousRevenue > 0 ? ((currentRevenue - previousRevenue) / previousRevenue) * 100 : null,
    orderChange: previousOrders > 0 ? ((currentOrders - previousOrders) / previousOrders) * 100 : null,
    latest: today,
    dailyAverageRevenue: Math.round(dailyAverageRevenue * 100) / 100,
    forecast30Days: Math.round(dailyAverageRevenue * 30 * 100) / 100,
    forecastConfidence,
    daysWithSales,
    grossProfit, grossMargin, operatingExpenses, netProfit, netMargin, costCoverage, expenseCoverage,
  };
}
