// Runs Screentest.
//   /app/              the hiring team's pages, behind the password
//   /take/#<link>      a candidate's interview page
//   /api/...           the API for both
// Settings:
//   PORT                     port to listen on (default 8080)
//   HOST                     address to listen on (default 127.0.0.1; set 0.0.0.0 on a server, with SCREENTEST_PASSWORD)
//   SCREENTEST_PASSWORD      the hiring team's password (needed when not on your own computer)
//   SCREENTEST_COMPANY       your company's name, shown to candidates
//   SCREENTEST_KEEP_DAYS     days to keep recordings after a candidate finishes (default 90)
//   SCREENTEST_DATA_DIR      where interviews, candidates and (without a bucket) recordings are kept (default ./data)
//   SCREENTEST_TRUST_PROXY   set to 1 behind a proxy such as Render's
//   S3_BUCKET, S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY
//                            to keep recordings in an S3-compatible bucket instead of a folder
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { Store, InputError, STATUSES, VIDEO_TYPES } from './src/store.js';
import { mediaFromEnv } from './src/media.js';
import { sweep, deleteRecordings } from './src/retention.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8' };
const PAGE_CSP = "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const MAX_JSON = 100 * 1024;
export const MAX_VIDEO = 250 * 1024 * 1024;
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());

/** The pages' files, or null. */
export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel === '/app/') rel = '/app/index.html';
  if (rel === '/take/') rel = '/take/index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !['app', 'take', 'shared', 'fonts', 'logo.svg', 'favicon.svg'].includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

export function createServer({ env = process.env, dataDir, media, log = console.log, now = () => Date.now() } = {}) {
  const dir = dataDir ?? env.SCREENTEST_DATA_DIR ?? path.join(here, 'data');
  const store = new Store(dir);
  const storage = media ?? mediaFromEnv(env, dir);
  const tmpDir = path.join(dir, 'uploads-in-progress');
  fs.mkdirSync(tmpDir, { recursive: true });
  const password = env.SCREENTEST_PASSWORD || '';
  const trustProxy = env.SCREENTEST_TRUST_PROXY === '1';
  const company = String(env.SCREENTEST_COMPANY || '').slice(0, 100);
  const keepDays = Math.max(1, Number(env.SCREENTEST_KEEP_DAYS) || 90);

  const send = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const teamAllowed = (req) => {
    const fwd = req.headers['x-forwarded-for'];
    const remote = trustProxy ? String(fwd || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress;
    if (!password) return LOOPBACK(remote) && !(fwd && !trustProxy);
    const m = /^Basic\s+(.+)$/i.exec(String(req.headers.authorization || ''));
    if (!m) return false;
    const decoded = Buffer.from(m[1], 'base64').toString('utf8');
    return same(decoded.slice(decoded.indexOf(':') + 1), password);
  };
  async function readJson(req) {
    const chunks = [];
    let size = 0;
    for await (const c of req) { size += c.length; if (size > MAX_JSON) throw new InputError('That request is too big.'); chunks.push(c); }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw new InputError("The request isn't valid JSON."); }
  }

  const interviewForCandidate = (i) => ({ title: i.title, intro: i.intro, retakes: i.retakes, questions: i.questions.map(({ id, text, thinkSeconds, maxSeconds }) => ({ id, text, thinkSeconds, maxSeconds })) });
  const candidateSummary = (c) => {
    const i = store.interview(c.interviewId);
    const rated = Object.values(c.ratings).filter(Boolean);
    return {
      id: c.id, interviewId: c.interviewId, name: c.name, email: c.email, invitedAt: c.invitedAt, consentAt: c.consentAt, submittedAt: c.submittedAt,
      status: c.status, notes: c.notes, ratings: c.ratings, recordingsDeletedAt: c.recordingsDeletedAt,
      answered: Object.keys(c.answers).length, questions: i ? i.questions.length : 0,
      average: rated.length ? Math.round((rated.reduce((a, b) => a + b, 0) / rated.length) * 10) / 10 : null,
      answers: Object.fromEntries(Object.entries(c.answers).map(([q, a]) => [q, { type: a.type, size: a.size, recordedAt: a.recordedAt, takes: a.takes }])),
      link: c.submittedAt || c.recordingsDeletedAt ? null : `/take/#${c.token}`,
    };
  };

  async function upload(req, res, c, interview, qid) {
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!VIDEO_TYPES[type]) return send(res, 415, { error: 'Recordings must be WebM or MP4 video.' });
    const declared = Number(req.headers['content-length']);
    if (declared > MAX_VIDEO) return send(res, 413, { error: 'That recording is too large.' });
    const prev = c.answers[qid];
    if (prev && prev.takes > interview.retakes + 2) return send(res, 409, { error: 'This answer has already been uploaded.' });
    const tmp = path.join(tmpDir, `${crypto.randomBytes(8).toString('hex')}.part`);
    let size = 0;
    const limit = new TransformLimit(MAX_VIDEO, (n) => { size = n; });
    try {
      await pipeline(req, limit, fs.createWriteStream(tmp));
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      if (e.code === 'TOO_BIG') return send(res, 413, { error: 'That recording is too large.' });
      throw e;
    }
    if (size < 1000) { fs.rmSync(tmp, { force: true }); return send(res, 400, { error: 'That recording is empty. Please record again.' }); }
    const key = `recordings/${c.interviewId}/${c.id}/${qid}-${crypto.randomBytes(4).toString('hex')}.${VIDEO_TYPES[type]}`;
    await storage.saveFile(key, tmp, type);
    if (prev) await storage.remove(prev.key).catch((e) => log(`Screentest: couldn't remove an older take: ${e.message}`));
    store.update(c.id, (x) => { x.answers[qid] = { key, type, size, recordedAt: new Date(now()).toISOString(), takes: (prev?.takes ?? 0) + 1 }; });
    return send(res, 200, { ok: true, size });
  }

  async function api(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    let m;

    // ---------- candidates: their link is their key ----------
    if ((m = /^\/api\/take\/([A-Za-z0-9_-]{32})(\/consent|\/submit|\/answers\/([a-f0-9]{16}))?$/.exec(route))) {
      if (method !== 'GET' && req.headers['x-screentest'] !== '1') return send(res, 403, { error: 'Changes must come from the Screentest page.' });
      const c = store.byToken(m[1]);
      const i = c && store.interview(c.interviewId);
      if (!c || !i) return send(res, 404, { error: "This interview link isn't valid. Check the link you were sent." });
      if (!m[2] && method === 'GET') {
        return send(res, 200, { company, keepDays, name: c.name, interview: interviewForCandidate(i), closed: i.closed && !c.submittedAt, consented: Boolean(c.consentAt), submitted: Boolean(c.submittedAt), answered: Object.keys(c.answers) });
      }
      if (c.submittedAt) return send(res, 409, { error: 'You have already sent your answers. Thank you!' });
      if (i.closed) return send(res, 409, { error: 'This interview is closed.' });
      if (m[2] === '/consent' && method === 'POST') { store.update(c.id, (x) => { x.consentAt = x.consentAt || new Date(now()).toISOString(); }); return send(res, 200, { ok: true }); }
      if (!c.consentAt) return send(res, 409, { error: 'Please agree to be recorded first.' });
      if (m[3] && method === 'PUT') {
        if (!i.questions.some((q) => q.id === m[3])) return send(res, 404, { error: 'No such question.' });
        return upload(req, res, c, i, m[3]);
      }
      if (m[2] === '/submit' && method === 'POST') {
        const missing = i.questions.filter((q) => !c.answers[q.id]).length;
        if (missing) return send(res, 409, { error: `Please answer every question first. ${missing} left.` });
        store.update(c.id, (x) => { x.submittedAt = new Date(now()).toISOString(); });
        return send(res, 200, { ok: true });
      }
      return send(res, 405, { error: 'Not allowed.' });
    }

    // ---------- the hiring team ----------
    if (!teamAllowed(req)) {
      return send(res, 401, { error: password ? 'Sign in with the Screentest password.' : 'Set SCREENTEST_PASSWORD to use Screentest from another computer.' }, password ? { 'WWW-Authenticate': 'Basic realm="Screentest", charset="UTF-8"' } : {});
    }
    if (method !== 'GET' && req.headers['x-screentest'] !== '1') return send(res, 403, { error: 'Changes must come from the Screentest page.' });

    if (route === '/api/state' && method === 'GET') {
      return send(res, 200, { company, keepDays, storage: storage.name, interviews: store.interviews, candidates: store.candidates.map(candidateSummary) });
    }
    if (route === '/api/interviews' && method === 'POST') return send(res, 201, { interview: store.addInterview(await readJson(req)) });
    if ((m = /^\/api\/interviews\/([a-f0-9]{16})(\/candidates)?$/.exec(route))) {
      const i = store.interview(m[1]);
      if (!i) return send(res, 404, { error: 'No such interview.' });
      if (m[2] && method === 'POST') return send(res, 201, { candidate: candidateSummary(store.invite(i.id, await readJson(req))) });
      if (!m[2] && method === 'PUT') return send(res, 200, { interview: store.updateInterview(i.id, await readJson(req)) });
      if (!m[2] && method === 'DELETE') {
        for (const c of store.removeInterview(i.id)) await deleteRecordings(c, storage);
        return send(res, 200, { ok: true });
      }
      return send(res, 405, { error: 'Not allowed.' });
    }
    if ((m = /^\/api\/candidates\/([a-f0-9]{16})$/.exec(route))) {
      const c = store.candidate(m[1]);
      if (!c) return send(res, 404, { error: 'No such candidate.' });
      if (method === 'PATCH') {
        const b = await readJson(req);
        const i = store.interview(c.interviewId);
        if (b.status !== undefined && !STATUSES.includes(b.status)) throw new InputError('Unknown status.');
        const updated = store.update(c.id, (x) => {
          if (b.status !== undefined) x.status = b.status;
          if (b.notes !== undefined) x.notes = String(b.notes).slice(0, 5000);
          for (const [q, r] of Object.entries(b.ratings ?? {})) {
            if (!i?.questions.some((qq) => qq.id === q)) continue;
            const n = Number(r);
            if (r === null || n === 0) delete x.ratings[q]; else if (Number.isInteger(n) && n >= 1 && n <= 5) x.ratings[q] = n;
          }
        });
        return send(res, 200, { candidate: candidateSummary(updated) });
      }
      if (method === 'DELETE') {
        await deleteRecordings(c, storage);
        store.removeCandidate(c.id);
        return send(res, 200, { ok: true });
      }
      return send(res, 405, { error: 'Not allowed.' });
    }
    if ((m = /^\/api\/recordings\/([a-f0-9]{16})\/([a-f0-9]{16})$/.exec(route)) && (method === 'GET' || method === 'HEAD')) {
      const c = store.candidate(m[1]);
      const a = c?.answers[m[2]];
      if (!a) return send(res, 404, { error: 'No such recording.' });
      const out = await storage.open(a.key, req.headers.range, a.type);
      if (!out) return send(res, 404, { error: 'This recording is missing from storage.' });
      res.writeHead(out.status, { ...out.headers, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' });
      if (method === 'HEAD' || !out.stream) return res.end();
      return pipeline(out.stream, res).catch(() => {});
    }
    return send(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/health') return send(res, 200, { ok: true, name: 'screentest' });
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (url.pathname === '/' || url.pathname === '/app') { res.writeHead(302, { Location: '/app/' }); return res.end(); }
      if (url.pathname === '/take') { res.writeHead(302, { Location: '/take/' }); return res.end(); }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      const file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': PAGE_CSP, 'Referrer-Policy': 'no-referrer' };
      // The candidate page may use the camera and microphone; nothing else may.
      headers['Permissions-Policy'] = url.pathname.startsWith('/take') ? 'camera=(self), microphone=(self)' : 'camera=(), microphone=()';
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      if (e instanceof InputError) return send(res, 400, { error: e.message });
      log(e);
      if (!res.headersSent) send(res, 500, { error: 'Something went wrong.' }); else res.end();
    }
  });
  Object.assign(server, { store, storage, keepDays, password, sweep: () => sweep({ store, media: storage, keepDays, now: now(), log }) });
  return server;
}

/** Passes bytes through, and fails once more than `max` have come. */
class TransformLimit extends Transform {
  constructor(max, onSize) { super(); this.max = max; this.n = 0; this.onSize = onSize; }
  _transform(chunk, _enc, cb) {
    this.n += chunk.length;
    if (this.n > this.max) { const e = new Error('too big'); e.code = 'TOO_BIG'; return cb(e); }
    this.onSize(this.n);
    cb(null, chunk);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Screentest is running at http://localhost:${port}/app/`);
    console.log(`  Recordings are kept ${server.storage.name === 's3' ? 'in your S3 bucket' : 'in the data folder'} for ${server.keepDays} days after each candidate finishes.`);
    if (!server.password) console.log('  No SCREENTEST_PASSWORD set, so the team pages only work from this computer.');
  });
  const tidy = () => server.sweep().then((n) => n && console.log(`Screentest: deleted recordings for ${n} candidate(s) past ${server.keepDays} days.`)).catch((e) => console.error(e));
  setTimeout(tidy, 60_000).unref();
  setInterval(tidy, 6 * 3.6e6).unref();
}
