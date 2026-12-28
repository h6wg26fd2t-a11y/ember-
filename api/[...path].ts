import { createEmberServer } from '../server.ts';

// Vercel serves the Vite client as static files. This catch-all function exposes
// the existing Express API at /api/* so registration and login do not hit a 404.
// /tmp is writable in serverless functions but is NOT durable across cold starts;
// configure a persistent database before using this deployment for real customers.
if (!process.env.EMBER_DATA_DIR) {
  process.env.EMBER_DATA_DIR = '/tmp/ember-data';
}

const { app } = createEmberServer({ enableWebSockets: false });

export default app;
