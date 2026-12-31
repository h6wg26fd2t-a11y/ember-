import type { EmberStore } from './store.ts';
import { generateWeeklyActions } from '../src/business/commerce.ts';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function runDueBusinessAutomations(store: EmberStore, now = new Date()): number {
  let completed = 0;
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const periodEnd = today.toISOString().slice(0, 10);
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - 6);
  const periodStart = start.toISOString().slice(0, 10);

  for (const automation of store.db.businessAutomations) {
    if (!automation.weeklySummaryEnabled) continue;
    const dueBase = automation.lastRun?.ranAt ?? automation.updatedAt;
    const dueAt = Date.parse(dueBase) + WEEK_MS;
    if (!Number.isFinite(dueAt) || now.getTime() < dueAt) continue;

    const primaryProjectId = (store.db.businessProjects ?? []).filter((item) => item.workspaceId === automation.workspaceId).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))[0]?.id ?? null;
    const workspaceSales = store.db.businessSales.filter((item) => item.workspaceId === automation.workspaceId);
    const effectiveProjectId = automation.projectId ?? primaryProjectId;
    const dataset = workspaceSales.find((item) => item.projectId === effectiveProjectId && Boolean(item.projectId))
      ?? (effectiveProjectId === primaryProjectId ? workspaceSales.find((item) => !item.projectId) : undefined);
    if (!automation.projectId && effectiveProjectId) automation.projectId = effectiveProjectId;
    const rows = (dataset?.rows ?? []).filter((row) => { const day = row.date.slice(0, 10); return day >= periodStart && day <= periodEnd; });
    // Do not consume a weekly run when there is no recent sales data to summarize.
    if (rows.length === 0) continue;
    const orderIds = new Set(rows.map((row) => row.orderId));
    const currencies = [...new Set(rows.map((row) => String(row.currency || 'EUR').toUpperCase()))];
    const hasMixedCurrencies = currencies.length > 1;
    const revenue = hasMixedCurrencies ? 0 : rows.reduce((sum, row) => sum + row.total, 0);
    const byProduct = new Map<string, number>();
    if (!hasMixedCurrencies) {
      for (const row of rows) {
        const product = row.product?.trim() || 'Sem produto identificado';
        byProduct.set(product, (byProduct.get(product) ?? 0) + row.total);
      }
    }
    const top = [...byProduct.entries()].sort((a, b) => b[1] - a[1])[0];
    const ranAt = now.toISOString();

    automation.lastRun = {
      ranAt,
      periodStart,
      periodEnd,
      currency: hasMixedCurrencies ? 'MIXED' : currencies[0] || dataset?.rows[0]?.currency || 'EUR',
      revenue,
      orders: orderIds.size,
      averageOrderValue: orderIds.size && !hasMixedCurrencies ? revenue / orderIds.size : 0,
      topProduct: top?.[0] ?? null,
      topProductRevenue: top?.[1] ?? 0,
      actions: (hasMixedCurrencies ? [{
        id: 'separate-currencies',
        title: 'Separa as vendas por moeda',
        evidence: 'O período contém vendas em várias moedas.',
        recommendation: 'Separa os dados por moeda e volta a executar o resumo para obter métricas financeiras fiáveis.',
        confidence: 'high' as const,
      }] : generateWeeklyActions(rows).map((action) => ({
        id: action.id,
        title: action.title,
        evidence: action.evidence,
        recommendation: action.recommendation,
        confidence: action.confidence,
      }))),
    };
    automation.updatedAt = ranAt;
    completed += 1;
  }

  if (completed > 0) store.scheduleSave();
  return completed;
}
