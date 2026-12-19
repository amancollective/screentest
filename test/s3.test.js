import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { sign, signingKey, s3Client } from '../src/s3.js';

// The worked example from AWS's own Signature Version 4 documentation for S3 ("GET Object").
test('matches AWS\'s published example signature', () => {
  const h = sign({
    method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt',
    headers: { range: 'bytes=0-9' },
    payloadHash: crypto.createHash('sha256').update('').digest('hex'),
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1', now: new Date('2013-05-24T00:00:00Z'),
  });
  assert.equal(h.authorization, 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
});

test('signingKey matches AWS\'s documented example', () => {
  const k = signingKey('wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', '20150830', 'us-east-1', 'iam');
  assert.equal(k.toString('hex'), 'c4afb1cc5771d871763a393e44b703571b55cc28424d1a5e86da6ed3c154a4b9');
});

test('the client puts, gets and deletes with signed requests', async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    if (init.method === 'GET') return new Response('video', { status: 200, headers: { 'content-type': 'video/webm' } });
    return new Response('', { status: 200 });
  };
  const s3 = s3Client({ endpoint: 'https://s3.example.com', bucket: 'hiring', region: 'eu-west-1', accessKeyId: 'AK', secretAccessKey: 'SK', fetch });
  await s3.put('rec/a b.webm', Buffer.from('abc'), 'video/webm');
  const got = await s3.get('rec/a b.webm', 'bytes=0-1');
  await s3.remove('rec/a b.webm');
  assert.equal(calls[0].url, 'https://s3.example.com/hiring/rec/a%20b.webm');
  assert.match(calls[0].init.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AK\/\d{8}\/eu-west-1\/s3\/aws4_request,SignedHeaders=content-length;content-type;host;x-amz-content-sha256;x-amz-date,/);
  assert.equal(calls[0].init.headers['x-amz-content-sha256'], crypto.createHash('sha256').update('abc').digest('hex'));
  assert.equal(await got.text(), 'video');
  assert.equal(calls[1].init.headers.range, 'bytes=0-1');
  assert.equal(calls[2].init.method, 'DELETE');
});

test('errors name the problem, and a missing object is null', async () => {
  const s3 = s3Client({ endpoint: 'https://s3.example.com', bucket: 'b', accessKeyId: 'a', secretAccessKey: 's', fetch: async (u, i) => (i.method === 'GET' ? new Response('', { status: 404 }) : new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 })) });
  assert.equal(await s3.get('x'), null);
  await assert.rejects(s3.put('x', Buffer.from('a'), 'video/webm'), /refused the request \(403 AccessDenied\)/);
  assert.throws(() => s3Client({ endpoint: 'http://s3.example.com', bucket: 'b', accessKeyId: 'a', secretAccessKey: 's' }), /https/);
});

test('putFile streams a file with its length and an unsigned payload', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 's3-')), 'v.webm');
  fs.writeFileSync(f, 'hello video');
  let seen;
  const s3 = s3Client({ endpoint: 'https://s3.example.com', bucket: 'b', accessKeyId: 'a', secretAccessKey: 's', fetch: async (url, init) => { seen = { init, body: await new Response(init.body).text() }; return new Response('', { status: 200 }); } });
  await s3.putFile('rec/v.webm', f, 11, 'video/webm');
  assert.equal(seen.body, 'hello video');
  assert.equal(seen.init.headers['content-length'], '11');
  assert.equal(seen.init.headers['x-amz-content-sha256'], 'UNSIGNED-PAYLOAD');
  assert.equal(seen.init.duplex, 'half');
});
