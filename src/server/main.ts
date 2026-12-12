import { existsSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';

export const HOST = '127.0.0.1'; // localhost only
export const PORT = Number(process.env.DNA_PORT ?? 4317);

const webDir = existsSync('dist/web/index.html') ? 'dist/web' : undefined;
serve({ fetch: createApp({ webDir }).fetch, hostname: HOST, port: PORT }, (info) => {
  console.log(`Design DNA Studio API on http://${HOST}:${info.port}${webDir ? ' (serving dist/web)' : ''}`);
});
