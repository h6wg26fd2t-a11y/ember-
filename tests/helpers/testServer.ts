import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { createEmberServer, type CreateEmberServerOptions } from '../../server.ts';
import { EmberStore } from '../../server/store.ts';
import type { AuthUser } from '../../src/types/ember.ts';

export interface TestEmberContext {
  tmpDir: string;
  store: EmberStore;
  app: ReturnType<typeof createEmberServer>['app'];
  httpServer: ReturnType<typeof createEmberServer>['httpServer'];
  close: () => Promise<void>;
  registerUser: (overrides?: Partial<{ email: string; username: string; displayName: string; password: string }>) => Promise<{
    token: string;
    user: AuthUser;
  }>;
}

let userCounter = 0;

export function createTestEmberServer(
  options: Omit<CreateEmberServerOptions, 'store'> = {}
): TestEmberContext {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-int-test-'));
  const store = new EmberStore(tmpDir);
  const { app, httpServer, close: closeServer } = createEmberServer({
    store,
    sendPasswordResetEmail: options.sendPasswordResetEmail,
    allowedWsOrigins: options.allowedWsOrigins,
    wsHeartbeatIntervalMs: options.wsHeartbeatIntervalMs,
    wsRevokeTerminateGraceMs: options.wsRevokeTerminateGraceMs,
    enableWebSockets: options.enableWebSockets,
  });

  const close = async () => {
    await closeServer();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };

  const registerUser = async (
    overrides: Partial<{ email: string; username: string; displayName: string; password: string }> = {}
  ) => {
    userCounter += 1;
    const payload = {
      email: overrides.email || `user${userCounter}@ember.test`,
      username: overrides.username || `ember_u${userCounter}`,
      displayName: overrides.displayName || `Player ${userCounter}`,
      password: overrides.password || 'StrongPass123!',
    };
    const res = await request(app).post('/api/auth/register').send(payload).expect(201);
    return res.body as { token: string; user: AuthUser };
  };

  return { tmpDir, store, app, httpServer, close, registerUser };
}
