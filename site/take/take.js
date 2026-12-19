// The candidate's page: consent, camera check, then each question with its
// thinking time, recording, a look back, and upload. The link's secret is
// after the # so it never reaches server logs or other sites.
(() => {
  const $ = (id) => document.getElementById(id);
  const token = location.hash.slice(1);
  // "#demo" runs a made-up interview with nothing sent anywhere, for trying the page.
  const DEMO = token === 'demo';
  const DEMO_INFO = {
    company: 'Example Co (a demo)', keepDays: 90, name: 'there', closed: false, consented: false, submitted: false, answered: [],
    interview: {
      title: 'Customer support lead', retakes: 1,
      intro: 'This is a demo with made-up questions. Your camera works as it would in a real interview, but nothing is uploaded: recordings stay in this browser tab and vanish when you close it.',
      questions: [
        { id: 'q1', text: 'Tell us about a time you turned an upset customer around.', thinkSeconds: 20, maxSeconds: 60 },
        { id: 'q2', text: 'You come back from a week off to 200 open tickets. What do you do first?', thinkSeconds: 20, maxSeconds: 60 },
      ],
    },
  };
  const state = { info: null, stream: null, i: 0, takesLeft: 0, recorder: null, chunks: [], blob: null, type: '', timer: null, objectUrl: null };
  const SECTIONS = ['loading', 'problem', 'welcome', 'camera', 'question', 'done'];
  const show = (id) => { for (const s of SECTIONS) $(s).hidden = s !== id; window.scrollTo(0, 0); };
  const problem = (msg) => { $('problem-text').textContent = msg; show('problem'); };
  const mins = (s) => (s >= 60 && s % 60 === 0 ? `${s / 60} ${s === 60 ? 'minute' : 'minutes'}` : `${s} seconds`);
  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;

  async function api(path, { method = 'GET', body, type } = {}) {
    if (DEMO) return path === '' ? JSON.parse(JSON.stringify(DEMO_INFO)) : { ok: true };
    const res = await fetch(`/api/take/${token}${path}`, { method, headers: method === 'GET' ? {} : { 'X-Screentest': '1', ...(type ? { 'Content-Type': type } : {}) }, body });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Something went wrong (${res.status}).`);
    return data;
  }

  /** Uploads with progress, which fetch can't report. */
  function upload(qid, blob, type, onProgress) {
    if (DEMO) return new Promise((resolve) => { let p = 0; const t = setInterval(() => { p += 0.25; onProgress(Math.min(1, p)); if (p >= 1) { clearInterval(t); resolve({ ok: true }); } }, 150); });
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('PUT', `/api/take/${token}/answers/${qid}`);
      x.setRequestHeader('X-Screentest', '1');
      x.setRequestHeader('Content-Type', type);
      x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
      x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch {} x.status < 300 ? resolve(d) : reject(new Error(d.error || `Upload failed (${x.status}).`)); };
      x.onerror = () => reject(new Error('The upload stopped. Check your connection, then press Use this answer again.'));
      x.send(blob);
    });
  }

  function pickType() {
    const options = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4;codecs=avc1,mp4a', 'video/mp4'];
    return options.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
  }

  // ---------- start ----------
  async function load() {
    if (!DEMO && !/^[A-Za-z0-9_-]{32}$/.test(token)) return problem('This interview link is incomplete. Open the whole link from your invitation.');
    let info;
    try { info = await api(''); } catch (e) { return problem(e.message); }
    state.info = info;
    const iv = info.interview;
    document.title = `${iv.title}: video interview`;
    $('company').textContent = info.company;
    if (info.submitted) return show('done');
    if (info.closed) return problem('This interview is closed. Contact the person who invited you if you think that is a mistake.');
    $('w-title').textContent = DEMO ? `Welcome to a demo ${iv.title} interview` : `Hi ${info.name.split(' ')[0]}, welcome to your ${iv.title} interview`;
    $('w-intro').textContent = iv.intro;
    $('w-intro').hidden = !iv.intro;
    const total = iv.questions.reduce((a, q) => a + q.thinkSeconds + q.maxSeconds, 0);
    $('w-count').textContent = `${iv.questions.length} ${iv.questions.length === 1 ? 'question' : 'questions'}, one at a time. You'll see each question only when you get to it.`;
    $('w-time').textContent = `Each question gives you time to think, then up to ${mins(Math.max(...iv.questions.map((q) => q.maxSeconds)))} to answer. Allow about ${Math.ceil(total / 60) + 5} minutes in all.`;
    $('w-retakes').textContent = iv.retakes ? `You can record each answer up to ${iv.retakes + 1} times and send the one you like.` : 'Each answer is recorded once, like a real conversation.';
    $('w-who').textContent = info.company || 'the company that invited you';
    $('w-keep').textContent = `Recordings are deleted ${info.keepDays} days after you send them.`;
    // Pick up where they left off after a reload.
    state.i = info.interview.questions.findIndex((q) => !info.answered.includes(q.id));
    if (state.i < 0) state.i = iv.questions.length;
    $('agree').checked = info.consented;
    $('begin').disabled = !info.consented;
    show('welcome');
  }

  $('agree').addEventListener('change', (e) => { $('begin').disabled = !e.target.checked; });
  $('begin').addEventListener('click', async () => {
    try { await api('/consent', { method: 'POST' }); } catch (e) { return problem(e.message); }
    show('camera');
    state.type = pickType();
    if (!navigator.mediaDevices?.getUserMedia || !state.type) {
      $('camera-error').textContent = "This browser can't record video. Please open the link in a recent Chrome, Edge, Firefox or Safari.";
      $('camera-error').hidden = false;
      return;
    }
    try {
      state.stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: true });
      $('preview').srcObject = state.stream;
      $('ready').disabled = false;
    } catch {
      $('camera-error').textContent = 'Screentest needs your camera and microphone. Allow them in your browser (look for the camera icon near the address bar), then reload this page.';
      $('camera-error').hidden = false;
    }
  });
  $('ready').addEventListener('click', () => { $('preview').srcObject = null; next(); });

  // ---------- one question ----------
  function buttons(which) { for (const b of ['record', 'stop', 'use', 'again']) $(b).hidden = !which.includes(b); }
  function badge(text, rec) { $('badge').hidden = !text; $('badge-text').textContent = text || ''; $('badge').className = `badge${rec ? ' rec' : ''}`; }
  const stopTimer = () => { clearInterval(state.timer); state.timer = null; };

  function next() {
    const qs = state.info.interview.questions;
    if (state.i >= qs.length) return finish();
    const q = qs[state.i];
    state.takesLeft = state.info.interview.retakes;
    $('q-progress').textContent = `Question ${state.i + 1} of ${qs.length}`;
    $('q-title').textContent = q.text;
    show('question');
    $('replay').hidden = true;
    $('live').hidden = false;
    $('live').srcObject = state.stream;
    think(q);
  }

  function think(q) {
    buttons(['record']);
    $('record').textContent = 'Start recording now';
    if (!q.thinkSeconds) { $('q-status').textContent = 'Press Start recording when you are ready.'; badge(''); return; }
    let left = q.thinkSeconds;
    $('q-status').textContent = `Take a moment to think. Recording starts on its own when the time is up, or press Start recording now.`;
    badge(`Thinking ${clock(left)}`);
    stopTimer();
    state.timer = setInterval(() => { left--; badge(`Thinking ${clock(left)}`); if (left <= 0) record(q); }, 1000);
  }

  function record(q = state.info.interview.questions[state.i]) {
    stopTimer();
    state.chunks = [];
    state.recorder = new MediaRecorder(state.stream, { mimeType: state.type, videoBitsPerSecond: 1_000_000 });
    state.recorder.ondataavailable = (e) => e.data.size && state.chunks.push(e.data);
    state.recorder.onstop = review;
    state.recorder.start(1000);
    buttons(['stop']);
    let left = q.maxSeconds;
    badge(`Recording ${clock(left)}`, true);
    $('q-status').textContent = `Recording. It stops on its own after ${mins(q.maxSeconds)}.`;
    state.timer = setInterval(() => { left--; badge(`Recording ${clock(left)}`, true); if (left <= 0) stop(); }, 1000);
  }

  function stop() { stopTimer(); if (state.recorder?.state === 'recording') state.recorder.stop(); }

  function review() {
    badge('');
    state.blob = new Blob(state.chunks, { type: state.type.split(';')[0] });
    if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
    state.objectUrl = URL.createObjectURL(state.blob);
    $('live').hidden = true;
    $('replay').src = state.objectUrl;
    $('replay').hidden = false;
    buttons(state.takesLeft > 0 ? ['use', 'again'] : ['use']);
    $('again').textContent = `Record again (${state.takesLeft} left)`;
    $('q-status').textContent = state.takesLeft > 0 ? 'Watch your answer back if you like, then use it or record it again.' : 'This was your last take. Press Use this answer to send it.';
  }

  $('record').addEventListener('click', () => record());
  $('stop').addEventListener('click', stop);
  $('again').addEventListener('click', () => {
    state.takesLeft--;
    $('replay').pause();
    $('replay').hidden = true;
    $('live').hidden = false;
    record();
  });
  $('use').addEventListener('click', async () => {
    const q = state.info.interview.questions[state.i];
    $('use').disabled = true; $('again').disabled = true;
    $('replay').pause();
    try {
      await upload(q.id, state.blob, state.blob.type, (p) => { $('q-status').textContent = `Sending your answer… ${Math.round(p * 100)}%`; });
      state.i++;
      next();
    } catch (e) {
      $('q-status').textContent = e.message;
    } finally {
      $('use').disabled = false; $('again').disabled = false;
    }
  });

  async function finish() {
    try { await api('/submit', { method: 'POST' }); } catch (e) { return problem(e.message); }
    for (const t of state.stream?.getTracks() ?? []) t.stop();
    if (DEMO) $('done').querySelector('p').textContent = 'That is what a candidate sees. In a real interview, their answers now wait for your team to watch, rate and shortlist. Nothing from this demo was uploaded.';
    show('done');
  }

  load();
})();
