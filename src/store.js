// Keeps interviews and candidates as JSON files in one folder.
//   data/interviews.json   the questions and settings for each interview
//   data/candidates.json   who was invited, their answers' storage keys, ratings and notes
// Recordings themselves live in the media storage (see media.js).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export class InputError extends Error {}

export const newId = () => crypto.randomBytes(8).toString('hex');
/** Candidate links are long and random, so nobody can guess another one. */
export const newToken = () => crypto.randomBytes(24).toString('base64url');
export const STATUSES = ['new', 'shortlist', 'no'];
export const VIDEO_TYPES = { 'video/webm': 'webm', 'video/mp4': 'mp4' };

const text = (v, max) => String(v ?? '').trim().slice(0, max);

/** Checks an interview from the form and returns it cleaned up. */
export function checkInterview(input, existing = {}) {
  const problems = [];
  const title = text(input.title, 120);
  const intro = text(input.intro, 2000);
  if (!title) problems.push('Give the interview a title, like the job title.');
  const raw = Array.isArray(input.questions) ? input.questions : [];
  const old = new Map((existing.questions ?? []).map((q) => [q.id, q]));
  const questions = raw.map((q) => ({
    id: old.has(q.id) ? q.id : newId(),
    text: text(q.text, 600),
    thinkSeconds: Math.round(Number(q.thinkSeconds ?? 30)),
    maxSeconds: Math.round(Number(q.maxSeconds ?? 120)),
  })).filter((q) => q.text);
  if (!questions.length) problems.push('Add at least one question.');
  if (questions.length > 10) problems.push('Use up to 10 questions.');
  if (questions.some((q) => !(q.thinkSeconds >= 0 && q.thinkSeconds <= 300))) problems.push('Thinking time should be between 0 and 300 seconds.');
  if (questions.some((q) => !(q.maxSeconds >= 15 && q.maxSeconds <= 600))) problems.push('Answers should be allowed between 15 and 600 seconds.');
  const retakes = Math.round(Number(input.retakes ?? 1));
  if (!(retakes >= 0 && retakes <= 3)) problems.push('Allow between 0 and 3 retakes.');
  if (problems.length) throw new InputError(problems.join(' '));
  return { id: existing.id ?? newId(), createdAt: existing.createdAt ?? new Date().toISOString(), closed: Boolean(input.closed), title, intro, questions, retakes };
}

export class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.interviews = this.#read('interviews.json').interviews ?? [];
    this.candidates = this.#read('candidates.json').candidates ?? [];
  }

  #read(name) { const f = path.join(this.dir, name); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}; }
  #write(name, data) { const f = path.join(this.dir, name); const tmp = `${f}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(data, null, 1)); fs.renameSync(tmp, f); }
  saveInterviews() { this.#write('interviews.json', { interviews: this.interviews }); }
  saveCandidates() { this.#write('candidates.json', { candidates: this.candidates }); }

  interview(id) { return this.interviews.find((i) => i.id === id) ?? null; }
  candidate(id) { return this.candidates.find((c) => c.id === id) ?? null; }
  byToken(token) { return typeof token === 'string' && token.length >= 30 ? this.candidates.find((c) => c.token && crypto.timingSafeEqual(Buffer.from(c.token.padEnd(64)), Buffer.from(token.padEnd(64).slice(0, 64)))) ?? null : null; }

  addInterview(input) { const i = checkInterview(input); this.interviews.push(i); this.saveInterviews(); return i; }
  updateInterview(id, input) {
    const n = this.interviews.findIndex((i) => i.id === id);
    if (n < 0) throw new InputError('No such interview.');
    this.interviews[n] = checkInterview(input, this.interviews[n]);
    this.saveInterviews();
    return this.interviews[n];
  }
  /** Removes an interview and returns its candidates, so their recordings can be deleted too. */
  removeInterview(id) {
    const gone = this.candidates.filter((c) => c.interviewId === id);
    this.interviews = this.interviews.filter((i) => i.id !== id);
    this.candidates = this.candidates.filter((c) => c.interviewId !== id);
    this.saveInterviews(); this.saveCandidates();
    return gone;
  }

  invite(interviewId, input) {
    if (!this.interview(interviewId)) throw new InputError('No such interview.');
    const name = text(input.name, 120);
    if (!name) throw new InputError("Add the candidate's name.");
    const c = { id: newId(), interviewId, name, email: text(input.email, 200), token: newToken(), invitedAt: new Date().toISOString(), consentAt: null, submittedAt: null, answers: {}, ratings: {}, status: 'new', notes: '', recordingsDeletedAt: null };
    this.candidates.push(c);
    this.saveCandidates();
    return c;
  }

  update(id, fn) {
    const c = this.candidate(id);
    if (!c) throw new InputError('No such candidate.');
    fn(c);
    this.saveCandidates();
    return c;
  }

  removeCandidate(id) {
    const c = this.candidate(id);
    this.candidates = this.candidates.filter((x) => x.id !== id);
    this.saveCandidates();
    return c;
  }
}
