// Deletes recordings after the number of days you choose (SCREENTEST_KEEP_DAYS,
// 90 by default), counted from when the candidate finished, or from when they
// were invited if they never finished. Names, ratings and notes stay, so you
// still have your hiring record; the videos are gone.

export function due(candidate, keepDays, now = Date.now()) {
  if (candidate.recordingsDeletedAt || !Object.keys(candidate.answers).length) return false;
  const from = Date.parse(candidate.submittedAt || candidate.invitedAt);
  return now - from > keepDays * 864e5;
}

/** Deletes every candidate's recordings that are past their time. Returns how many candidates were cleared. */
export async function sweep({ store, media, keepDays, now = Date.now(), log = () => {} }) {
  let n = 0;
  for (const c of store.candidates) {
    if (!due(c, keepDays, now)) continue;
    try {
      await deleteRecordings(c, media);
      store.update(c.id, (x) => { x.answers = {}; x.recordingsDeletedAt = new Date(now).toISOString(); });
      n++;
    } catch (e) { log(`Screentest: couldn't delete recordings for a candidate: ${e.message}`); }
  }
  return n;
}

export async function deleteRecordings(candidate, media) {
  for (const a of Object.values(candidate.answers)) await media.remove(a.key);
}
