// Where recordings live. Two choices, set when Screentest starts:
//   folder   a folder on your server (the default)
//   s3       an S3-compatible bucket: Amazon S3, Cloudflare R2, Backblaze B2, MinIO and others
// Both have the same small interface: save a finished upload, stream it back
// (with byte ranges, so videos can be skipped through), and delete it.
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { s3Client } from './s3.js';

const SAFE_KEY = /^[a-z0-9][a-z0-9/_.-]{0,200}$/;
const check = (key) => { if (!SAFE_KEY.test(key) || key.includes('..')) throw new Error(`Bad media key: ${key}`); return key; };

/** Parses a Range header against a size. Returns { start, end } or null for the whole file, or false if unsatisfiable. */
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m) return null;
  let start, end;
  if (m[1] === '' && m[2] === '') return false;
  if (m[1] === '') { const n = Number(m[2]); start = Math.max(0, size - n); end = size - 1; } else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (start > end || start >= size) return false;
  return { start, end };
}

export function folderMedia(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = (key) => path.join(dir, ...check(key).split('/'));
  return {
    name: 'folder',
    async saveFile(key, tmpFile) {
      const f = file(key);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.renameSync(tmpFile, f);
    },
    /** Returns { status, headers, stream } or null. */
    async open(key, range, contentType) {
      const f = file(key);
      if (!fs.existsSync(f)) return null;
      const size = fs.statSync(f).size;
      const r = parseRange(range, size);
      if (r === false) return { status: 416, headers: { 'Content-Range': `bytes */${size}` }, stream: null };
      const base = { 'Content-Type': contentType, 'Accept-Ranges': 'bytes' };
      if (!r) return { status: 200, headers: { ...base, 'Content-Length': String(size) }, stream: fs.createReadStream(f) };
      return { status: 206, headers: { ...base, 'Content-Length': String(r.end - r.start + 1), 'Content-Range': `bytes ${r.start}-${r.end}/${size}` }, stream: fs.createReadStream(f, { start: r.start, end: r.end }) };
    },
    async remove(key) { fs.rmSync(file(key), { force: true }); },
  };
}

export function bucketMedia(options) {
  const s3 = options.client ?? s3Client(options);
  return {
    name: 's3',
    async saveFile(key, tmpFile, contentType) {
      const size = fs.statSync(tmpFile).size;
      try { await s3.putFile(check(key), tmpFile, size, contentType); } finally { fs.rmSync(tmpFile, { force: true }); }
    },
    async open(key, range, contentType) {
      const res = await s3.get(check(key), range || undefined);
      if (!res) return null;
      const headers = { 'Content-Type': contentType, 'Accept-Ranges': 'bytes' };
      for (const h of ['content-length', 'content-range']) { const v = res.headers.get(h); if (v) headers[h.replace(/(^|-)\w/g, (c) => c.toUpperCase())] = v; }
      return { status: res.status, headers, stream: res.body ? Readable.fromWeb(res.body) : null };
    },
    async remove(key) { await s3.remove(check(key)); },
  };
}

/** Picks the storage from settings. With S3_BUCKET set, recordings go to the bucket. */
export function mediaFromEnv(env, dataDir) {
  if (!env.S3_BUCKET) return folderMedia(path.join(dataDir, 'recordings'));
  const missing = ['S3_ENDPOINT', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'].filter((k) => !env[k]);
  if (missing.length) throw new Error(`S3_BUCKET is set, so recordings go to a bucket. Also set ${missing.join(', ')}.`);
  return bucketMedia({ endpoint: env.S3_ENDPOINT, bucket: env.S3_BUCKET, region: env.S3_REGION || 'auto', accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY, pathStyle: env.S3_PATH_STYLE !== '0' });
}
