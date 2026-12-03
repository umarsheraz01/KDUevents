// =============================================================================
// js/portal/verify.js — DOOR CHECK (verify.html)
// -----------------------------------------------------------------------------
// 1. Reads ?pass=<code> from the link in the student's QR pass
// 2. Asks the server (GET /api/admin/verify) whether the pass is valid
// 3. "Check in" → POST /api/admin/verify marks the student as attended
// The door phone stays signed in (localStorage) so each scan opens straight away.
// The sign-in itself expires on the server after 12 hours, like any login.
// =============================================================================
const API = window.KDU_API_BASE;
const DOOR_KEY = 'kdu-door-token';
const passCode = new URLSearchParams(location.search).get('pass') || '';
const $ = (id) => document.getElementById(id);

const getDoorToken = () => { try { return localStorage.getItem(DOOR_KEY) || ''; } catch (e) { return ''; } };
const setDoorToken = (t) => { try { t ? localStorage.setItem(DOOR_KEY, t) : localStorage.removeItem(DOOR_KEY); } catch (e) {} };

async function api(path, options = {}) {
  const res = await fetch(API + path, {
    ...options,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getDoorToken(), ...(options.headers || {}) }
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

function show(kind, title, text, hint) {
  $('vfLogin').classList.add('hidden');
  const card = $('vfResult');
  card.classList.remove('hidden');
  card.className = 'vf-card vf-' + kind;
  $('vfIcon').textContent = { valid: '✓', done: '✓', already: '!', bad: '✕', loading: '…' }[kind] || '?';
  $('vfTitle').textContent = title;
  $('vfText').textContent = text || '';
  $('vfHint').textContent = hint || '';
  $('vfSignOut').classList.toggle('hidden', !getDoorToken());
}

function fillDetails(d) {
  const has = d && d.student;
  $('vfDetails').classList.toggle('hidden', !has);
  if (!has) return;
  $('vfName').textContent = d.student.name || '—';
  $('vfStudentId').textContent = d.student.studentId || '—';
  $('vfDept').textContent = d.student.dept || '—';
  $('vfEvent').textContent = d.event ? `${d.event.title}${d.event.date ? ' · ' + d.event.date : ''}` : '—';
}

const time = (v) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

function showVerdict(d) {
  fillDetails(d);
  $('vfCheckIn').classList.add('hidden');
  if (d.result === 'valid') {
    show('valid', 'Valid pass', 'Check the name and student ID, then let the student in.');
    $('vfCheckIn').classList.remove('hidden');
  } else if (d.result === 'checked-in') {
    show('done', 'Checked in', `Welcome! Checked in at ${time(d.checkedInAt)}.`, 'Scan the next pass with the camera.');
  } else if (d.result === 'already') {
    show('already', 'Already checked in', `This pass was used at ${time(d.checkedInAt)}. Do not let it in twice.`);
  } else if (d.result === 'unpaid') {
    const why = d.paymentStatus === 'submitted' ? 'The receipt has not been approved yet (Manage events → Attendees).' : 'This student has not paid for the event.';
    show('bad', 'Not paid yet', why);
  } else {
    show('bad', 'Not valid', d.message || 'This is not a valid KDU Events pass.');
  }
}

function askSignIn(message) {
  $('vfResult').classList.add('hidden');
  $('vfLogin').classList.remove('hidden');
  $('vfSignOut').classList.add('hidden');
  const err = $('vfLoginError');
  err.textContent = message || '';
  err.classList.toggle('hidden', !message);
}

async function verify() {
  if (!passCode) return show('bad', 'No pass in this link', 'Open this page by scanning a student\'s QR event pass.');
  if (!getDoorToken()) return askSignIn();
  show('loading', 'Checking pass…', 'If the server was asleep this can take up to a minute.');
  try {
    const { ok, status, data } = await api('/admin/verify?pass=' + encodeURIComponent(passCode));
    if (status === 401 || status === 403) { setDoorToken(''); return askSignIn('Please sign in again.'); }
    if (!ok && status !== 404) return show('bad', 'Could not check', data.message || 'Please try again.');
    showVerdict(data);
  } catch (e) {
    show('bad', 'No connection', 'Could not reach the server. Check the internet and scan again.');
  }
}

async function checkIn() {
  const btn = $('vfCheckIn');
  btn.disabled = true;
  try {
    const { status, data } = await api('/admin/verify', { method: 'POST', body: JSON.stringify({ pass: passCode }) });
    if (status === 401 || status === 403) { setDoorToken(''); return askSignIn('Please sign in again.'); }
    showVerdict(data);
    if (navigator.vibrate && data.result === 'checked-in') navigator.vibrate(120);
  } catch (e) {
    show('bad', 'No connection', 'Could not reach the server. Try again.');
  } finally {
    btn.disabled = false;
  }
}

async function doorSignIn(e) {
  e.preventDefault();
  const btn = $('vfLoginBtn');
  btn.disabled = true;
  try {
    const res = await fetch(API + '/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: $('vfEmail').value.trim(), password: $('vfPass').value, role: 'admin' })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.token) return askSignIn(data.message || 'Sign-in failed.');
    setDoorToken(data.token);
    $('vfPass').value = '';
    verify();
  } catch (err) {
    askSignIn('Could not reach the server. Please try again.');
  } finally {
    btn.disabled = false;
  }
}

async function doorSignOut() {
  const token = getDoorToken();
  setDoorToken('');
  if (token) fetch(API + '/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }).catch(() => {});
  askSignIn();
}

verify();
