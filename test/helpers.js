import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server.mjs';

export const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'screentest-'));

export const INTERVIEW = {
  title: 'Customer support lead',
  intro: 'Thanks for applying. Three short questions.',
  retakes: 1,
  questions: [
    { text: 'Tell us about a time you calmed an upset customer.', thinkSeconds: 30, maxSeconds: 120 },
    { text: 'How would you organise a queue of 200 open tickets?', thinkSeconds: 30, maxSeconds: 120 },
  ],
};

export async function start(env = {}, opts = {}) {
  const dataDir = tmpDir();
  const server = createServer({ env, dataDir, log: () => {}, ...opts });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (p, { method = 'GET', body, headers = {}, raw } = {}) => fetch(base + p, {
    method,
    headers: { ...(method !== 'GET' && method !== 'HEAD' ? { 'X-Screentest': '1' } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  return { server, base, call, dataDir, close: () => new Promise((r) => server.close(r)) };
}

/** Bytes that stand in for a recording: big enough to pass the empty check. */
export const fakeVideo = (n = 5000, fill = 7) => Buffer.alloc(n, fill);
