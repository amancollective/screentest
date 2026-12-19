import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { start, INTERVIEW, fakeVideo } from './helpers.js';
import { staticFile } from '../server.mjs';

async function setup(t, env) {
  const s = await start(env);
  t.after(s.close);
  const interview = (await (await s.call('/api/interviews', { method: 'POST', body: INTERVIEW })).json()).interview;
  const cand = (await (await s.call(`/api/interviews/${interview.id}/candidates`, { method: 'POST', body: { name: 'Riley Example', email: 'riley@example.com' } })).json()).candidate;
  const token = cand.link.split('#')[1];
  return { ...s, interview, cand, token };
}

test('a candidate agrees, records every answer and sends them; the team watches and rates', async (t) => {
  const s = await setup(t);
  const [q1, q2] = s.interview.questions;
  let info = await (await s.call(`/api/take/${s.token}`)).json();
  assert.equal(info.name, 'Riley Example');
  assert.equal(info.interview.questions.length, 2);
  assert.ok(!('email' in info), 'candidates see only what they need');

  // No recording before consent.
  let r = await s.call(`/api/take/${s.token}/answers/${q1.id}`, { method: 'PUT', raw: fakeVideo(), headers: { 'Content-Type': 'video/webm' } });
  assert.equal(r.status, 409);
  assert.equal((await s.call(`/api/take/${s.token}/consent`, { method: 'POST' })).status, 200);

  r = await s.call(`/api/take/${s.token}/answers/${q1.id}`, { method: 'PUT', raw: fakeVideo(5000, 1), headers: { 'Content-Type': 'video/webm;codecs=vp9,opus' } });
  assert.equal(r.status, 200);
  assert.equal((await s.call(`/api/take/${s.token}/submit`, { method: 'POST' })).status, 409, 'every question must be answered');
  // A retake replaces the first take, and the first take's file is gone.
  await s.call(`/api/take/${s.token}/answers/${q1.id}`, { method: 'PUT', raw: fakeVideo(6000, 2), headers: { 'Content-Type': 'video/webm' } });
  await s.call(`/api/take/${s.token}/answers/${q2.id}`, { method: 'PUT', raw: fakeVideo(4000, 3), headers: { 'Content-Type': 'video/mp4' } });
  const files = fs.readdirSync(path.join(s.dataDir, 'recordings', 'recordings', s.interview.id, s.cand.id));
  assert.equal(files.length, 2);
  assert.equal((await s.call(`/api/take/${s.token}/submit`, { method: 'POST' })).status, 200);
  info = await (await s.call(`/api/take/${s.token}`)).json();
  assert.equal(info.submitted, true);
  assert.equal((await s.call(`/api/take/${s.token}/answers/${q1.id}`, { method: 'PUT', raw: fakeVideo(), headers: { 'Content-Type': 'video/webm' } })).status, 409, 'no changes after sending');

  // The team plays it back, with byte ranges for skipping.
  const whole = await s.call(`/api/recordings/${s.cand.id}/${q1.id}`);
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get('content-type'), 'video/webm');
  assert.equal((await whole.arrayBuffer()).byteLength, 6000);
  const part = await s.call(`/api/recordings/${s.cand.id}/${q1.id}`, { headers: { Range: 'bytes=10-19' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 10-19/6000');
  assert.deepEqual([...new Uint8Array(await part.arrayBuffer())], Array(10).fill(2));

  const patched = await (await s.call(`/api/candidates/${s.cand.id}`, { method: 'PATCH', body: { status: 'shortlist', notes: 'Great answers', ratings: { [q1.id]: 5, [q2.id]: 4, nope: 3 } } })).json();
  assert.equal(patched.candidate.status, 'shortlist');
  assert.equal(patched.candidate.average, 4.5);
  assert.equal(patched.candidate.link, null, 'the link is not shown once the candidate is done');
});

test('deleting a candidate deletes their recordings', async (t) => {
  const s = await setup(t);
  await s.call(`/api/take/${s.token}/consent`, { method: 'POST' });
  await s.call(`/api/take/${s.token}/answers/${s.interview.questions[0].id}`, { method: 'PUT', raw: fakeVideo(), headers: { 'Content-Type': 'video/webm' } });
  assert.equal((await s.call(`/api/candidates/${s.cand.id}`, { method: 'DELETE' })).status, 200);
  const dir = path.join(s.dataDir, 'recordings', 'recordings', s.interview.id, s.cand.id);
  assert.deepEqual(fs.existsSync(dir) ? fs.readdirSync(dir) : [], []);
  assert.equal((await s.call(`/api/take/${s.token}`)).status, 404);
});

test('uploads must be video, not empty and not too big', async (t) => {
  const s = await setup(t);
  await s.call(`/api/take/${s.token}/consent`, { method: 'POST' });
  const q = s.interview.questions[0].id;
  assert.equal((await s.call(`/api/take/${s.token}/answers/${q}`, { method: 'PUT', raw: '<html>', headers: { 'Content-Type': 'text/html' } })).status, 415);
  assert.equal((await s.call(`/api/take/${s.token}/answers/${q}`, { method: 'PUT', raw: fakeVideo(10), headers: { 'Content-Type': 'video/webm' } })).status, 400);
  assert.equal((await s.call(`/api/take/${s.token}/answers/ffffffffffffffff`, { method: 'PUT', raw: fakeVideo(), headers: { 'Content-Type': 'video/webm' } })).status, 404);
});

test('wrong links, closed interviews and other sites get nothing', async (t) => {
  const s = await setup(t);
  assert.equal((await s.call(`/api/take/${'A'.repeat(32)}`)).status, 404);
  assert.equal((await fetch(`${s.base}/api/take/${s.token}/consent`, { method: 'POST' })).status, 403, 'needs the page header');
  await s.call(`/api/interviews/${s.interview.id}`, { method: 'PUT', body: { ...s.interview, closed: true } });
  assert.equal((await (await s.call(`/api/take/${s.token}`)).json()).closed, true);
  assert.equal((await s.call(`/api/take/${s.token}/consent`, { method: 'POST' })).status, 409);
});

test('the team pages need the password when one is set, and this computer otherwise', async (t) => {
  const s = await start({ SCREENTEST_PASSWORD: 'pw' });
  t.after(s.close);
  assert.equal((await s.call('/api/state')).status, 401);
  const auth = 'Basic ' + Buffer.from('team:pw').toString('base64');
  assert.equal((await s.call('/api/state', { headers: { Authorization: auth } })).status, 200);
  const open = await start({});
  t.after(open.close);
  assert.equal((await open.call('/api/state', { headers: { 'X-Forwarded-For': '1.2.3.4' } })).status, 401);
  assert.equal((await open.call('/api/state')).status, 200);
});

test('bad interviews are refused with the reason', async (t) => {
  const s = await start({});
  t.after(s.close);
  const r = await s.call('/api/interviews', { method: 'POST', body: { title: '', questions: [{ text: 'Q', maxSeconds: 5 }] } });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /title.*between 15 and 600/);
});

test('pages are served with the camera allowed only on the candidate page', async (t) => {
  const s = await start({});
  t.after(s.close);
  const take = await s.call('/take/');
  assert.equal(take.status, 200);
  assert.match(take.headers.get('permissions-policy'), /camera=\(self\)/);
  assert.match((await s.call('/app/')).headers.get('permissions-policy'), /camera=\(\)/);
  assert.equal(staticFile('/../data/candidates.json'), null);
  assert.equal((await s.call('/data/candidates.json')).status, 404);
});
