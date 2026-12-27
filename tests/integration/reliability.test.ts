import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import WebSocket from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmberServer } from '../../server.ts';
import { EmberStore } from '../../server/store.ts';

describe('Health probes & graceful shutdown reliability', () => {
  const dirsToClean: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of dirsToClean.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exposes /healthz and /readyz and reports degraded status when persistence fails', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-health-'));
    dirsToClean.push(tmpDir);
    const store = new EmberStore(tmpDir);
    const srv = createEmberServer({ store });

    try {
      const health = await request(srv.app).get('/healthz').expect(200);
      expect(health.body.ok).toBe(true);
      expect(health.body.status).toBe('ok');
      expect(typeof health.body.uptimeSec).toBe('number');
      expect(health.headers['cache-control']).toBe('no-store');

      const ready = await request(srv.app).get('/readyz').expect(200);
      expect(ready.body.ok).toBe(true);
      expect(ready.body.status).toBe('ready');

      // Simulate persistence failure -> /readyz reports 503 degraded without leaking internal details
      vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
        const err = new Error('Disk error') as NodeJS.ErrnoException;
        err.code = 'EIO';
        throw err;
      });
      store.scheduleSave();
      expect(store.flushSync().ok).toBe(false);
      expect(errSpy).toHaveBeenCalled();

      const degraded = await request(srv.app).get('/readyz').expect(503);
      expect(degraded.body.ok).toBe(false);
      expect(degraded.body.status).toBe('degraded');
      expect(JSON.stringify(degraded.body)).not.toContain(tmpDir);
    } finally {
      await srv.close({ flush: false });
    }
  });

  it('closes WebSockets cleanly with 1001, flips /readyz to 503, and flushes pending writes on graceful shutdown', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-shutdown-'));
    dirsToClean.push(tmpDir);
    const store = new EmberStore(tmpDir);
    const srv = createEmberServer({ store, wsShutdownGraceMs: 400 });

    await new Promise<void>((resolve) => {
      srv.httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = srv.httpServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    // Register user (schedules debounced save, not yet flushed to disk)
    const reg = await request(srv.app)
      .post('/api/auth/register')
      .send({
        email: 'shutdown@ember.test',
        username: 'shutdown_u',
        displayName: 'Shutdown Test',
        password: 'StrongPassword123!',
      })
      .expect(201);

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
      headers: { Authorization: `Bearer ${reg.body.token}` },
    });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    const closeEventPromise = new Promise<{ code: number; reason: string }>((resolve) => {
      ws.once('close', (code, reason) => resolve({ code, reason: reason.toString() }));
    });

    expect(store.hasPendingChanges()).toBe(true);

    // Trigger graceful shutdown
    const shutdownPromise = srv.close({ flush: true });
    expect(srv.isShuttingDown()).toBe(true);
    await request(srv.app).get('/readyz').expect(503);

    const closedEvent = await closeEventPromise;
    expect(closedEvent.code).toBe(1001);
    expect(closedEvent.reason).toBe('Server shutting down');

    await shutdownPromise;
    expect(store.hasPendingChanges()).toBe(false);
    expect(srv.wasLastFlushOk()).toBe(true);
    expect(srv.httpServer.listening).toBe(false);

    // Confirm pending registration was flushed safely to disk
    const reloaded = new EmberStore(tmpDir);
    expect(reloaded.getUserByEmail('shutdown@ember.test')?.username).toBe('shutdown_u');
    reloaded.cancelScheduledSave();
  });
});
