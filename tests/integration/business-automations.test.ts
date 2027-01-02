import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';
import { runDueBusinessAutomations } from '../../server/businessAutomations.ts';

describe('Business automation API', () => {
  let ctx: TestEmberContext;
  beforeEach(() => { ctx = createTestEmberServer(); });
  afterEach(async () => { await ctx.close(); });

  it('runs a weekly report with current-day ISO timestamps and persists actions', async () => {
    const { token, user } = await ctx.registerUser({ email: 'automation@ember.test', username: 'automation_owner' });
    const auth = { Authorization: `Bearer ${token}` };
    const initial = await request(ctx.app).get('/api/business/automations').set(auth).expect(200);
    expect(initial.body.automation.weeklySummaryEnabled).toBe(false);
    await request(ctx.app).post('/api/business/automations/run').set(auth).expect(409);

    const workspaceId = ctx.store.db.businessWorkspaces.find((workspace) => workspace.ownerId === user.id)!.id;
    const today = new Date().toISOString();
    ctx.store.db.businessSales.push({
      workspaceId, importedBy: user.id, filename: 'sales.csv', importedAt: today,
      rows: [
        { orderId: 'ORDER-1', date: today, total: 45, currency: 'EUR', product: 'Camisa' },
        { orderId: 'ORDER-2', date: today, total: 65, currency: 'EUR', product: 'Sapatos' },
      ],
    });
    await request(ctx.app).patch('/api/business/automations').set(auth).send({ weeklySummaryEnabled: true }).expect(200);
    const run = await request(ctx.app).post('/api/business/automations/run').set(auth).expect(200);
    expect(run.body.report.orders).toBe(2);
    expect(run.body.report.revenue).toBe(110);
    expect(run.body.report.actions.length).toBeGreaterThan(0);
    expect(run.body.report.actions[0].recommendation).toBeTruthy();

    const persisted = await request(ctx.app).get('/api/business/automations').set(auth).expect(200);
    expect(persisted.body.automation.lastRun.actions.length).toBeGreaterThan(0);
  });

  it('does not consume a scheduled weekly run when there are no recent sales', async () => {
    const { token, user } = await ctx.registerUser({ email: 'empty-schedule@ember.test', username: 'empty_schedule' });
    const auth = { Authorization: `Bearer ${token}` };
    await request(ctx.app).patch('/api/business/automations').set(auth).send({ weeklySummaryEnabled: true }).expect(200);
    const automation = ctx.store.db.businessAutomations.find((item) => item.workspaceId === ctx.store.db.businessWorkspaces.find((workspace) => workspace.ownerId === user.id)!.id)!;
    automation.updatedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();

    const completed = runDueBusinessAutomations(ctx.store, new Date());
    expect(completed).toBe(0);
    expect(automation.lastRun).toBeNull();
    expect(automation.weeklySummaryEnabled).toBe(true);
  });

  it('does not aggregate different currencies in a manually run weekly report', async () => {
    const { token, user } = await ctx.registerUser({ email: 'mixed-auto@ember.test', username: 'mixed_auto' });
    const auth = { Authorization: `Bearer ${token}` };
    await request(ctx.app).get('/api/business/automations').set(auth).expect(200);
    const workspaceId = ctx.store.db.businessWorkspaces.find((workspace) => workspace.ownerId === user.id)!.id;
    const today = new Date().toISOString();
    ctx.store.db.businessSales.push({
      workspaceId, importedBy: user.id, filename: 'mixed.csv', importedAt: today,
      rows: [
        { orderId: 'EUR-1', date: today, total: 80, currency: 'EUR', product: 'Camisa' },
        { orderId: 'USD-1', date: today, total: 100, currency: 'USD', product: 'Sapatos' },
      ],
    });
    await request(ctx.app).patch('/api/business/automations').set(auth).send({ weeklySummaryEnabled: true }).expect(200);
    const run = await request(ctx.app).post('/api/business/automations/run').set(auth).expect(200);
    expect(run.body.report.currency).toBe('MIXED');
    expect(run.body.report.revenue).toBe(0);
    expect(run.body.report.averageOrderValue).toBe(0);
    expect(run.body.report.topProduct).toBeNull();
    expect(run.body.report.actions).toHaveLength(1);
    expect(run.body.report.actions[0].id).toBe('separate-currencies');
  });

  it('persists action decisions per workspace and rejects invalid decisions', async () => {
    const first = await ctx.registerUser({ email: 'decision-owner@ember.test', username: 'decision_owner' });
    const second = await ctx.registerUser({ email: 'decision-other@ember.test', username: 'decision_other' });
    const firstAuth = { Authorization: `Bearer ${first.token}` };
    const secondAuth = { Authorization: `Bearer ${second.token}` };

    const csv = `order_id,date,total,currency,product\nDECISION-1,${new Date().toISOString()},25,EUR,Produto`;
    await request(ctx.app).post('/api/business/sales/import').set(firstAuth).send({ csv, filename: 'decision.csv' }).expect(201);
    await request(ctx.app).patch('/api/business/actions/product-concentration/decision').set(firstAuth).send({ status: 'approved' }).expect(200);
    const saved = await request(ctx.app).get('/api/business/automations').set(firstAuth).expect(200);
    expect(saved.body.automation.actionDecisions['product-concentration'].status).toBe('approved');
    expect(saved.body.automation.actionDecisions['product-concentration'].decidedBy).toBe(first.user.id);

    await request(ctx.app).patch('/api/business/actions/product-concentration/decision').set(firstAuth).send({ status: 'maybe' }).expect(400);
    const isolated = await request(ctx.app).get('/api/business/automations').set(secondAuth).expect(200);
    expect(isolated.body.automation.actionDecisions || {}).toEqual({});
  });

  it('clears decisions and the previous report when a new sales dataset is imported', async () => {
    const { token } = await ctx.registerUser({ email: 'replace-sales@ember.test', username: 'replace_sales' });
    const auth = { Authorization: `Bearer ${token}` };
    await request(ctx.app).patch('/api/business/actions/import-sales/decision').set(auth).send({ status: 'approved' }).expect(200);
    await request(ctx.app).post('/api/business/automations/run').set(auth).expect(409);
    const csv = `order_id,date,total,currency,product\nNEW-1,${new Date().toISOString()},25,EUR,Produto novo`;
    await request(ctx.app).post('/api/business/sales/import').set(auth).send({ csv, filename: 'new-sales.csv' }).expect(201);
    const saved = await request(ctx.app).get('/api/business/automations').set(auth).expect(200);
    expect(saved.body.automation.actionDecisions || {}).toEqual({});
    expect(saved.body.automation.lastRun).toBeNull();
  });

  it('keeps sales and automation reports separate for two projects in one workspace', async () => {
    const { token, user } = await ctx.registerUser({ email: 'project-scope@ember.test', username: 'project_scope' });
    const auth = { Authorization: `Bearer ${token}` };
    const payload = (projectName: string) => ({ projectName, description: '', projectType: 'Loja online', goalTitle: 'Meta', goalTarget: 100, dueDate: '' });
    const first = await request(ctx.app).post('/api/business/onboarding').set(auth).send(payload('Loja A')).expect(201);
    const second = await request(ctx.app).post('/api/business/onboarding').set(auth).send(payload('Loja B')).expect(201);
    const projectA = first.body.projects[0].id;
    const projectB = second.body.projects[1].id;
    const today = new Date().toISOString();
    const csvA = `order_id,date,total,currency,product\nA-1,${today},30,EUR,Produto A`;
    const csvB = `order_id,date,total,currency,product\nB-1,${today},90,EUR,Produto B`;

    await request(ctx.app).post('/api/business/sales/import').set(auth).send({ csv: csvA, filename: 'a.csv', projectId: projectA }).expect(201);
    await request(ctx.app).post('/api/business/sales/import').set(auth).send({ csv: csvB, filename: 'b.csv', projectId: projectB }).expect(201);
    const salesA = await request(ctx.app).get('/api/business/sales').query({ projectId: projectA }).set(auth).expect(200);
    const salesB = await request(ctx.app).get('/api/business/sales').query({ projectId: projectB }).set(auth).expect(200);
    expect(salesA.body.dataset.rows[0].orderId).toBe('A-1');
    expect(salesB.body.dataset.rows[0].orderId).toBe('B-1');

    await request(ctx.app).patch('/api/business/automations').set(auth).send({ weeklySummaryEnabled: true, projectId: projectA }).expect(200);
    await request(ctx.app).post('/api/business/automations/run').set(auth).send({ projectId: projectA }).expect(200);
    const reportA = await request(ctx.app).get('/api/business/automations').query({ projectId: projectA }).set(auth).expect(200);
    const reportB = await request(ctx.app).get('/api/business/automations').query({ projectId: projectB }).set(auth).expect(200);
    expect(reportA.body.automation.lastRun.revenue).toBe(30);
    expect(reportB.body.automation.weeklySummaryEnabled).toBe(false);
    expect(reportB.body.automation.lastRun).toBeNull();

    await request(ctx.app).get('/api/business/sales').query({ projectId: 'not-this-workspaces-project' }).set(auth).expect(404);
    const other = await ctx.registerUser({ email: 'project-scope-other@ember.test', username: 'project_scope_other' });
    await request(ctx.app).get('/api/business/sales').query({ projectId: projectA }).set({ Authorization: `Bearer ${other.token}` }).expect(404);
    expect(ctx.store.db.businessSales.filter((item) => item.workspaceId === ctx.store.db.businessWorkspaces.find((workspace) => workspace.ownerId === user.id)!.id)).toHaveLength(2);
  });

  it('keeps scheduled automation reports isolated by project', async () => {
    const { token, user } = await ctx.registerUser({ email: 'scheduled-projects@ember.test', username: 'scheduled_projects' });
    const auth = { Authorization: `Bearer ${token}` };
    const payload = (projectName: string) => ({ projectName, description: '', projectType: 'Loja online', goalTitle: 'Meta', goalTarget: 100, dueDate: '' });
    const first = await request(ctx.app).post('/api/business/onboarding').set(auth).send(payload('Projeto programado A')).expect(201);
    const second = await request(ctx.app).post('/api/business/onboarding').set(auth).send(payload('Projeto programado B')).expect(201);
    const projectA = first.body.projects[0].id;
    const projectB = second.body.projects[1].id;
    const workspaceId = ctx.store.db.businessWorkspaces.find((workspace) => workspace.ownerId === user.id)!.id;
    const now = new Date();
    const today = now.toISOString();
    ctx.store.db.businessSales.push(
      { workspaceId, projectId: projectA, importedBy: user.id, filename: 'a.csv', importedAt: today, rows: [{ orderId: 'S-A', date: today, total: 15, currency: 'EUR', product: 'A' }] },
      { workspaceId, projectId: projectB, importedBy: user.id, filename: 'b.csv', importedAt: today, rows: [{ orderId: 'S-B', date: today, total: 75, currency: 'EUR', product: 'B' }] },
    );
    const dueAt = new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString();
    ctx.store.db.businessAutomations.push(
      { workspaceId, projectId: projectA, weeklySummaryEnabled: true, updatedAt: dueAt, lastRun: null },
      { workspaceId, projectId: projectB, weeklySummaryEnabled: true, updatedAt: dueAt, lastRun: null },
    );
    expect(runDueBusinessAutomations(ctx.store, now)).toBe(2);
    const reports = ctx.store.db.businessAutomations.filter((item) => item.projectId === projectA || item.projectId === projectB);
    expect(reports.find((item) => item.projectId === projectA)?.lastRun?.revenue).toBe(15);
    expect(reports.find((item) => item.projectId === projectB)?.lastRun?.revenue).toBe(75);
  });

  it('keeps automation settings isolated between workspaces', async () => {
    const first = await ctx.registerUser({ email: 'first-auto@ember.test', username: 'first_auto' });
    const second = await ctx.registerUser({ email: 'second-auto@ember.test', username: 'second_auto' });
    await request(ctx.app).patch('/api/business/automations').set('Authorization', `Bearer ${first.token}`).send({ weeklySummaryEnabled: true }).expect(200);
    const secondWorkspace = await request(ctx.app).get('/api/business/automations').set('Authorization', `Bearer ${second.token}`).expect(200);
    expect(secondWorkspace.body.automation.weeklySummaryEnabled).toBe(false);
    expect(secondWorkspace.body.automation.lastRun).toBeNull();
  });
});
