// A small client for S3-compatible storage (Amazon S3, Cloudflare R2,
// Backblaze B2, MinIO, Wasabi and others). It signs each request with AWS
// Signature Version 4, using only Node's crypto. No SDK needed.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { Readable } from 'node:stream';

const hash = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
// S3 wants every character escaped except unreserved ones, and "/" kept in paths.
const enc = (s, keepSlash = false) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(keepSlash ? /%2F/g : /$^/, '/');

export class S3Error extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

/** The SigV4 signing key for a day, region and service. */
export function signingKey(secret, date, region, service = 's3') {
  return hmac(hmac(hmac(hmac(`AWS4${secret}`, date), region), service), 'aws4_request');
}

/**
 * Signs one request. Returns the headers to send, Authorization included.
 * `payloadHash` is the SHA-256 of the body, or "UNSIGNED-PAYLOAD" for streamed uploads.
 */
export function sign({ method, host, path, query = {}, headers = {}, payloadHash, accessKeyId, secretAccessKey, region, now = new Date() }) {
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const date = amzDate.slice(0, 8);
  const all = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])), host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  const names = Object.keys(all).sort();
  const canonicalQuery = Object.keys(query).sort().map((k) => `${enc(k)}=${enc(query[k])}`).join('&');
  const canonical = [method, enc(path, true), canonicalQuery, names.map((n) => `${n}:${all[n]}\n`).join(''), names.join(';'), payloadHash].join('\n');
  const scope = `${date}/${region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, hash(canonical)].join('\n');
  const signature = hmac(signingKey(secretAccessKey, date, region), toSign).toString('hex');
  return { ...all, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope},SignedHeaders=${names.join(';')},Signature=${signature}` };
}

/**
 * @param {{ endpoint: string, bucket: string, region?: string, accessKeyId: string, secretAccessKey: string, pathStyle?: boolean, fetch?: typeof fetch }} o
 * endpoint is like https://s3.us-east-1.amazonaws.com or https://<account>.r2.cloudflarestorage.com
 */
export function s3Client({ endpoint, bucket, region = 'auto', accessKeyId, secretAccessKey, pathStyle = true, fetch = globalThis.fetch, now = () => new Date() }) {
  const base = new URL(endpoint);
  if (base.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(base.hostname)) throw new S3Error('The storage endpoint must start with https://.');
  const host = pathStyle ? base.host : `${bucket}.${base.host}`;
  const keyPath = (key) => (pathStyle ? `/${bucket}/${key}` : `/${key}`);

  async function send(method, key, { body, contentType, payloadHash = 'UNSIGNED-PAYLOAD', extra = {} } = {}) {
    const path = keyPath(key);
    const headers = { ...extra };
    if (contentType) headers['content-type'] = contentType;
    const signed = sign({ method, host, path, headers, payloadHash, accessKeyId, secretAccessKey, region, now: now() });
    delete signed.host; // fetch sets it
    const url = `${base.protocol}//${host}${enc(path, true)}`;
    const res = await fetch(url, { method, headers: signed, body, duplex: body && typeof body.getReader === 'function' ? 'half' : undefined });
    if (res.status === 404 && (method === 'GET' || method === 'HEAD')) return null;
    if (!res.ok && !(method === 'DELETE' && res.status === 404)) {
      const text = await res.text().catch(() => '');
      const code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1] || '';
      throw new S3Error(`The storage bucket refused the request (${res.status}${code ? ` ${code}` : ''}). Check the bucket name, region and keys.`, res.status);
    }
    return res;
  }

  return {
    name: 's3',
    /** Uploads a Buffer. */
    async put(key, buffer, contentType) {
      await send('PUT', key, { body: buffer, contentType, payloadHash: hash(buffer), extra: { 'content-length': String(buffer.length) } });
    },
    /** Uploads a file from disk without loading it all into memory. */
    async putFile(key, file, size, contentType) {
      const body = Readable.toWeb(fs.createReadStream(file));
      await send('PUT', key, { body, contentType, extra: { 'content-length': String(size) } });
    },
    /** Returns the fetch Response (for streaming), or null if missing. `range` is an optional Range header. */
    async get(key, range) {
      return send('GET', key, { extra: range ? { range } : {} });
    },
    async remove(key) { await send('DELETE', key); },
  };
}
