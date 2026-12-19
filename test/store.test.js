import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, checkInterview } from '../src/store.js';
import { sweep, due } from '../src/retention.js';
import { folderMedia, parseRange } from '../src/media.js';
import { tmpDir, INTERVIEW } from './helpers.js';
import fs from 'node:fs';
import path from 'node:path';

test('checkInterview keeps question ids across edits', () => {
  const a = checkInterview(INTERVIEW);
  const b = checkInterview({ ...a, questions: [...a.questions, { text: 'New one' }] }, a);
  assert.equal(b.questions[0].id, a.questions[0].id);
  assert.equal(b.questions[2].maxSeconds, 120);
});

test('links are long and random, and only the right one finds the candidate', () => {
  const s = new Store(tmpDir());
  const i = s.addInterview(INTERVIEW);
  const c = s.invite(i.id, { name: 'A' });
  assert.equal(c.token.length, 32);
  assert.equal(s.byToken(c.token).id, c.id);
  assert.equal(s.byToken(c.token.slice(0, -1) + (c.token.endsWith('A') ? 'B' : 'A')), null);
  assert.equal(s.byToken(''), null);
});

test('recordings are deleted after the kept days; names and ratings stay', async () => {
  const dir = tmpDir();
  const s = new Store(dir);
  const media = folderMedia(path.join(dir, 'rec'));
  const i = s.addInterview(INTERVIEW);
  const c = s.invite(i.id, { name: 'A' });
  const tmp = path.join(dir, 't'); fs.writeFileSync(tmp, 'x');
  await media.saveFile('recordings/a.webm', tmp);
  s.update(c.id, (x) => { x.answers[i.questions[0].id] = { key: 'recordings/a.webm', type: 'video/webm' }; x.submittedAt = '2026-01-01T00:00:00Z'; x.ratings[i.questions[0].id] = 4; });
  assert.equal(due(s.candidate(c.id), 90, Date.parse('2026-03-01T00:00:00Z')), false);
  assert.equal(await sweep({ store: s, media, keepDays: 90, now: Date.parse('2026-04-15T00:00:00Z') }), 1);
  assert.equal(fs.existsSync(path.join(dir, 'rec', 'recordings', 'a.webm')), false);
  const after = s.candidate(c.id);
  assert.deepEqual(after.answers, {});
  assert.equal(after.ratings[i.questions[0].id], 4);
  assert.ok(after.recordingsDeletedAt);
});

test('parseRange handles the usual forms', () => {
  assert.deepEqual(parseRange('bytes=0-9', 100), { start: 0, end: 9 });
  assert.deepEqual(parseRange('bytes=90-', 100), { start: 90, end: 99 });
  assert.deepEqual(parseRange('bytes=-10', 100), { start: 90, end: 99 });
  assert.equal(parseRange('bytes=200-300', 100), false);
  assert.equal(parseRange(undefined, 100), null);
});

test('media keys cannot escape the folder', async () => {
  const media = folderMedia(tmpDir());
  await assert.rejects(media.remove('../x'), /Bad media key/);
});

test('bucket storage uploads from a file and cleans up the temporary copy', async () => {
  const { bucketMedia } = await import('../src/media.js');
  const calls = [];
  const client = { async putFile(key, file, size, type) { calls.push({ key, size, type, data: fs.readFileSync(file, 'utf8') }); }, async get() { return null; }, async remove(key) { calls.push({ removed: key }); } };
  const media = bucketMedia({ client });
  const tmp = path.join(tmpDir(), 'up.part');
  fs.writeFileSync(tmp, 'video-bytes');
  await media.saveFile('recordings/x.webm', tmp, 'video/webm');
  assert.deepEqual(calls[0], { key: 'recordings/x.webm', size: 11, type: 'video/webm', data: 'video-bytes' });
  assert.equal(fs.existsSync(tmp), false);
  assert.equal(await media.open('recordings/x.webm'), null);
  await media.remove('recordings/x.webm');
  assert.deepEqual(calls[1], { removed: 'recordings/x.webm' });
});

test('mediaFromEnv explains a half-set bucket', async () => {
  const { mediaFromEnv } = await import('../src/media.js');
  assert.throws(() => mediaFromEnv({ S3_BUCKET: 'b' }, tmpDir()), /Also set S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY/);
  assert.equal(mediaFromEnv({}, tmpDir()).name, 'folder');
});
