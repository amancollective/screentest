// The hiring team's pages: interviews, invites, and watching and rating answers.
(() => {
  const $ = (id) => document.getElementById(id);
  const state = { interviews: [], candidates: [], keepDays: 90, current: null, candidate: null, filter: 'all', editing: null };

  function el(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'text') e.textContent = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid);
    return e;
  }
  let toastTimer;
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500); }
  async function api(path, { method = 'GET', body } = {}) {
    const res = await fetch(`/api${path}`, { method, headers: { Accept: 'application/json', ...(method !== 'GET' ? { 'Content-Type': 'application/json', 'X-Screentest': '1' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Something went wrong (${res.status}).`);
    return data;
  }
  const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const STATUS = { new: 'Undecided', shortlist: 'Shortlisted', no: 'Not a fit' };
  const views = ['empty', 'iv-form', 'iv-view', 'cand-view'];
  const view = (id) => { for (const v of views) $(v).hidden = v !== id; };

  async function load() {
    try {
      const s = await api('/state');
      Object.assign(state, { interviews: s.interviews, candidates: s.candidates, keepDays: s.keepDays });
      $('storage').textContent = s.storage === 's3' ? `Recordings in your bucket · kept ${s.keepDays} days` : `Recordings on this server · kept ${s.keepDays} days`;
      renderList();
    } catch (e) { toast(e.message); }
  }

  // ---------- interviews ----------
  function renderList() {
    $('interviews').replaceChildren(...state.interviews.map((i) => {
      const n = state.candidates.filter((c) => c.interviewId === i.id);
      return el('li', {}, el('button', { type: 'button', 'aria-current': state.current === i.id ? 'true' : 'false', onclick: () => openInterview(i.id) },
        i.title, el('span', { class: 'sub', text: `${n.length} invited · ${n.filter((c) => c.submittedAt).length} finished${i.closed ? ' · closed' : ''}` })));
    }));
    if (!state.interviews.length && $('iv-form').hidden) view('empty');
  }

  function qRow(q = { text: '', thinkSeconds: 30, maxSeconds: 120 }) {
    return el('li', { class: 'q-item', 'data-id': q.id || '' },
      el('label', {}, 'Question', el('input', { class: 'q-text', value: q.text, maxlength: '600' })),
      el('label', {}, 'Thinking time (s)', el('input', { class: 'q-think', type: 'number', min: '0', max: '300', value: String(q.thinkSeconds) })),
      el('label', {}, 'Answer up to (s)', el('input', { class: 'q-max', type: 'number', min: '15', max: '600', value: String(q.maxSeconds) })),
      el('button', { class: 'btn small', type: 'button', text: 'Remove', 'aria-label': 'Remove this question', onclick: (e) => e.target.closest('li').remove() }));
  }

  function editInterview(i = null) {
    state.editing = i ? i.id : null;
    const f = $('iv-form');
    $('iv-form-title').textContent = i ? `Edit ${i.title}` : 'New interview';
    f.elements.title.value = i?.title ?? '';
    f.elements.intro.value = i?.intro ?? '';
    f.elements.retakes.value = String(i?.retakes ?? 1);
    f.elements.closed.checked = Boolean(i?.closed);
    $('q-list').replaceChildren(...(i ? i.questions.map(qRow) : [qRow(), qRow(), qRow()]));
    $('iv-delete').hidden = !i;
    $('iv-error').hidden = true;
    view('iv-form');
    f.elements.title.focus();
  }

  $('add-q').addEventListener('click', () => $('q-list').append(qRow()));
  $('iv-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = $('iv-form');
    const body = {
      title: f.elements.title.value, intro: f.elements.intro.value, retakes: Number(f.elements.retakes.value), closed: f.elements.closed.checked,
      questions: [...$('q-list').children].map((li) => ({ id: li.dataset.id || undefined, text: li.querySelector('.q-text').value, thinkSeconds: Number(li.querySelector('.q-think').value), maxSeconds: Number(li.querySelector('.q-max').value) })),
    };
    try {
      const r = state.editing ? await api(`/interviews/${state.editing}`, { method: 'PUT', body }) : await api('/interviews', { method: 'POST', body });
      await load();
      openInterview(r.interview.id);
      toast('Interview saved.');
    } catch (err) { $('iv-error').textContent = err.message; $('iv-error').hidden = false; }
  });
  $('iv-cancel').addEventListener('click', () => (state.current ? openInterview(state.current) : view('empty')));
  $('iv-delete').addEventListener('click', async () => {
    const i = state.interviews.find((x) => x.id === state.editing);
    const n = state.candidates.filter((c) => c.interviewId === i.id).length;
    if (!window.confirm(`Delete "${i.title}"${n ? `, its ${n} ${n === 1 ? 'candidate' : 'candidates'} and all their recordings` : ''}? This can't be undone.`)) return;
    try { await api(`/interviews/${i.id}`, { method: 'DELETE' }); state.current = null; await load(); view('empty'); toast('Interview deleted.'); } catch (e) { toast(e.message); }
  });
  $('new-interview').addEventListener('click', () => editInterview());

  function openInterview(id) {
    state.current = id;
    const i = state.interviews.find((x) => x.id === id);
    if (!i) return view('empty');
    $('iv-title').textContent = i.title;
    $('iv-meta').textContent = `${i.questions.length} ${i.questions.length === 1 ? 'question' : 'questions'} · ${i.retakes ? `${i.retakes} ${i.retakes === 1 ? 'retake' : 'retakes'} per answer` : 'no retakes'}${i.closed ? ' · closed' : ''}`;
    $('new-link').hidden = true;
    renderList();
    renderCandidates();
    view('iv-view');
  }
  $('iv-edit').addEventListener('click', () => editInterview(state.interviews.find((x) => x.id === state.current)));

  // ---------- invites ----------
  const linkFor = (c) => `${location.origin}${c.link}`;
  async function copy(text, msg) { try { await navigator.clipboard.writeText(text); toast(msg); } catch { toast('Select the link and copy it.'); } }
  $('invite').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = $('invite');
    try {
      const { candidate } = await api(`/interviews/${state.current}/candidates`, { method: 'POST', body: { name: f.elements.name.value, email: f.elements.email.value } });
      f.reset();
      $('invite-error').hidden = true;
      await load();
      renderCandidates();
      const url = linkFor(candidate);
      $('new-link').replaceChildren(el('b', { text: `${candidate.name}'s private link: ` }), el('span', { class: 'mono', text: url }), ' ',
        el('button', { class: 'btn small', type: 'button', text: 'Copy link', onclick: () => copy(url, 'Link copied. Send it to the candidate yourself.') }));
      $('new-link').hidden = false;
    } catch (err) { $('invite-error').textContent = err.message; $('invite-error').hidden = false; }
  });

  // ---------- candidates ----------
  for (const b of document.querySelectorAll('[data-filter]')) {
    b.addEventListener('click', () => {
      state.filter = b.dataset.filter;
      for (const x of document.querySelectorAll('[data-filter]')) x.setAttribute('aria-pressed', x === b ? 'true' : 'false');
      renderCandidates();
    });
  }
  function progress(c) {
    if (c.recordingsDeletedAt) return `Recordings deleted ${day(c.recordingsDeletedAt)}`;
    if (c.submittedAt) return `Finished ${day(c.submittedAt)}`;
    if (c.answered) return `${c.answered} of ${c.questions} answered`;
    return c.consentAt ? 'Started' : `Invited ${day(c.invitedAt)}`;
  }
  function renderCandidates() {
    const list = state.candidates.filter((c) => c.interviewId === state.current && (state.filter === 'all' || c.status === state.filter))
      .sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || '') || b.invitedAt.localeCompare(a.invitedAt));
    if (!list.length) { $('cands').replaceChildren(el('tr', {}, el('td', { colspan: '5', class: 'quiet', text: state.filter === 'all' ? 'No candidates yet. Invite one above.' : 'No candidates here.' }))); return; }
    $('cands').replaceChildren(...list.map((c) => el('tr', {},
      el('td', {}, el('b', { text: c.name }), c.email ? el('div', { class: 'quiet', text: c.email }) : null),
      el('td', { text: progress(c) }),
      el('td', { class: 'mono', text: c.average == null ? '-' : `${c.average} / 5` }),
      el('td', {}, el('span', { class: `pill ${c.status}`, text: STATUS[c.status] })),
      el('td', {}, c.answered ? el('button', { class: 'btn small primary', type: 'button', text: 'Watch', onclick: () => openCandidate(c.id) })
        : c.link ? el('button', { class: 'btn small', type: 'button', text: 'Copy link', onclick: () => copy(linkFor(c), 'Link copied.') }) : el('button', { class: 'btn small', type: 'button', text: 'Open', onclick: () => openCandidate(c.id) })))));
  }

  function openCandidate(id) {
    state.candidate = id;
    const c = state.candidates.find((x) => x.id === id);
    const i = state.interviews.find((x) => x.id === c.interviewId);
    $('c-name').textContent = c.name;
    $('c-meta').textContent = `${progress(c)} · ${STATUS[c.status]}${c.email ? ` · ${c.email}` : ''}`;
    $('c-notes').value = c.notes;
    $('answers').replaceChildren(...i.questions.map((q, n) => {
      const a = c.answers[q.id];
      const stars = el('div', { class: 'stars', role: 'group', 'aria-label': `Rate answer ${n + 1}` },
        [1, 2, 3, 4, 5].map((s) => el('button', { type: 'button', text: '★', 'aria-label': `${s} out of 5`, 'aria-pressed': (c.ratings[q.id] ?? 0) >= s ? 'true' : 'false', onclick: () => rate(q.id, c.ratings[q.id] === s ? 0 : s) })),
        el('span', { text: c.ratings[q.id] ? `${c.ratings[q.id]} / 5` : 'Not rated' }));
      return el('div', { class: 'answer' },
        el('h3', { text: `${n + 1}. ${q.text}` }),
        a ? el('video', { controls: true, preload: 'metadata', src: `/api/recordings/${c.id}/${q.id}`, 'aria-label': `${c.name}'s answer to question ${n + 1}` })
          : el('p', { class: 'quiet', text: c.recordingsDeletedAt ? 'This recording was deleted.' : 'Not answered yet.' }),
        a ? stars : null);
    }));
    view('cand-view');
  }

  async function patch(body, msg) {
    try {
      const { candidate } = await api(`/candidates/${state.candidate}`, { method: 'PATCH', body });
      state.candidates = state.candidates.map((x) => (x.id === candidate.id ? candidate : x));
      if (msg) toast(msg);
      return candidate;
    } catch (e) { toast(e.message); return null; }
  }
  async function rate(qid, n) {
    if (await patch({ ratings: { [qid]: n } })) {
      const time = [...document.querySelectorAll('#answers video')].map((v) => v.currentTime);
      openCandidate(state.candidate);
      [...document.querySelectorAll('#answers video')].forEach((v, k) => { if (time[k]) v.currentTime = time[k]; });
    }
  }
  let notesTimer;
  $('c-notes').addEventListener('input', () => { clearTimeout(notesTimer); notesTimer = setTimeout(() => patch({ notes: $('c-notes').value }), 700); });
  for (const b of document.querySelectorAll('#cand-view [data-status]')) {
    b.addEventListener('click', async () => { if (await patch({ status: b.dataset.status }, `Marked ${STATUS[b.dataset.status].toLowerCase()}.`)) openCandidate(state.candidate); });
  }
  $('c-delete').addEventListener('click', async () => {
    const c = state.candidates.find((x) => x.id === state.candidate);
    if (!window.confirm(`Delete ${c.name}, their recordings, ratings and notes? This can't be undone.`)) return;
    try { await api(`/candidates/${c.id}`, { method: 'DELETE' }); await load(); openInterview(state.current); toast('Candidate deleted.'); } catch (e) { toast(e.message); }
  });
  $('back').addEventListener('click', async () => { await load(); openInterview(state.current); });

  load().then(() => { if (state.interviews.length) openInterview(state.interviews[0].id); });
})();
