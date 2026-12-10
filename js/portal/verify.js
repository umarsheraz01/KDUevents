// =============================================================================
// js/portal/verify.js — DOOR CHECK-IN (verify.html)
// -----------------------------------------------------------------------------
// 1. Sign-in: once per phone. The admin login is remembered on this device
//    (localStorage, valid 12 hours like any login). Opened from the admin
//    portal ("Door check-in"), the portal's login is reused: no sign-in at all.
// 2. Scan mode: choose the event, start the camera, every pass is read in the
//    page and checked in at once (POST /api/admin/verify). The camera keeps
//    scanning, so the manager never leaves this page or signs in again.
// 3. Opened from a pass link (verify.html?pass=CODE): shows that one pass with a
//    "Check in" button, and "Scan more passes here" to switch to scan mode.
// QR codes are read with the browser's BarcodeDetector when it has one,
// otherwise with jsQR (js/vendor/jsQR.min.js).
// =============================================================================
const API = window.KDU_API_BASE;
const DOOR_KEY = 'kdu-door-token';
const PORTAL_KEY = 'kdu-portal-token';
const EVENT_KEY = 'kdu-door-event';
const params = new URLSearchParams(location.search);
const openedPass = params.get('pass') || '';
const $ = (id) => document.getElementById(id);
const escapeHtml = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---- Sign-in kept on this phone ----
function getDoorToken() {
  try {
    const t = localStorage.getItem(DOOR_KEY);
    if (t) return t;
    // Opened from the admin portal in the same tab: reuse that login
    const portal = sessionStorage.getItem(PORTAL_KEY);
    if (portal) { localStorage.setItem(DOOR_KEY, portal); return portal; }
  } catch (e) {}
  return '';
}
const setDoorToken = (t) => { try { t ? localStorage.setItem(DOOR_KEY, t) : localStorage.removeItem(DOOR_KEY); } catch (e) {} };

async function api(path, options = {}) {
  const res = await fetch(API + path, {
    ...options,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getDoorToken(), ...(options.headers || {}) }
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) {
    setDoorToken('');
    try { sessionStorage.removeItem(PORTAL_KEY); } catch (e) {}
    throw Object.assign(new Error('signin'), { signin: true });
  }
  return { ok: res.ok, status: res.status, data };
}

function askSignIn(message) {
  stopCamera();
  ['vfResult', 'vfScanner'].forEach(id => $(id).classList.add('hidden'));
  $('vfLogin').classList.remove('hidden');
  $('vfSignOut').classList.add('hidden');
  const err = $('vfLoginError');
  err.textContent = message || '';
  err.classList.toggle('hidden', !message);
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
    $('vfLogin').classList.add('hidden');
    start();
  } catch (err) {
    askSignIn('Could not reach the server. Please try again.');
  } finally {
    btn.disabled = false;
  }
}

async function doorSignOut() {
  const token = getDoorToken();
  setDoorToken('');
  try { sessionStorage.removeItem(PORTAL_KEY); } catch (e) {}
  if (token) fetch(API + '/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }).catch(() => {});
  askSignIn();
}

// ---- Result card ----
const time = (v) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

function show(kind, title, text, d) {
  const card = $('vfResult');
  card.className = 'vf-card vf-' + kind;
  $('vfIcon').textContent = { valid: '✓', done: '✓', already: '!', bad: '✕', loading: '…' }[kind] || '?';
  $('vfTitle').textContent = title;
  $('vfText').textContent = text || '';
  $('vfHint').textContent = '';
  $('vfCheckIn').classList.add('hidden');
  $('vfScanMore').classList.add('hidden');
  const has = d && d.student;
  // Scan mode: one short line (name · ID · department) so the camera stays on screen
  if (document.body.classList.contains('scan-mode')) {
    $('vfDetails').classList.add('hidden');
    if (has) $('vfText').textContent = [d.student.name, d.student.studentId, d.student.dept].filter(Boolean).join(' · ') + (text ? ' — ' + text : '');
    $('vfSignOut').classList.remove('hidden');
    return;
  }
  $('vfDetails').classList.toggle('hidden', !has);
  if (has) {
    $('vfName').textContent = d.student.name || '—';
    $('vfStudentId').textContent = d.student.studentId || '—';
    $('vfDept').textContent = d.student.dept || '—';
    $('vfEventName').textContent = d.event ? `${d.event.title}${d.event.date ? ' · ' + d.event.date : ''}` : '—';
  }
  $('vfSignOut').classList.remove('hidden');
}

function showVerdict(d) {
  if (d.result === 'checked-in') show('done', 'Checked in', `Welcome! Checked in at ${time(d.checkedInAt)}.`, d);
  else if (d.result === 'valid') show('valid', 'Valid pass', 'Check the name and student ID, then let the student in.', d);
  else if (d.result === 'already') show('already', 'Already checked in', `This pass was used at ${time(d.checkedInAt)}. Do not let it in twice.`, d);
  else if (d.result === 'unpaid') show('bad', 'Not paid yet', d.paymentStatus === 'submitted'
    ? 'The receipt has not been approved yet (Manage events → Attendees → Approve payment).'
    : 'This student has not paid for the event yet.', d);
  else if (d.result === 'other-dept') show('bad', 'Other department', `This student is in ${d.student && d.student.dept ? d.student.dept : 'another department'}. Their department head or the main admin can check them in.`, d);
  else if (d.result === 'wrong-event') show('bad', 'Wrong event', `This pass is for "${d.event ? d.event.title : 'another event'}".`, d);
  else show('bad', 'Not valid', d.message || 'This is not a valid KDU Events pass.');
}

function bumpCount() { $('vfCount').textContent = ++count; }
function buzz(p) { if (navigator.vibrate) navigator.vibrate(p); }

// ---- One pass opened from its link ----
async function checkOpenedPass() {
  $('vfResult').classList.remove('hidden');
  show('loading', 'Checking pass…', 'If the server was asleep this can take up to a minute.');
  try {
    const { status, data } = await api('/admin/verify?pass=' + encodeURIComponent(openedPass));
    if (status >= 500) return show('bad', 'Could not check', data.message || 'Please try again.');
    showVerdict(data);
    if (data.result === 'valid') $('vfCheckIn').classList.remove('hidden');
    else $('vfScanMore').classList.remove('hidden');
  } catch (e) {
    if (e.signin) return askSignIn('Please sign in again.');
    show('bad', 'No connection', 'Could not reach the server. Check the internet and try again.');
  }
}

async function checkInOpenedPass() {
  const btn = $('vfCheckIn');
  btn.disabled = true;
  try {
    const { data } = await api('/admin/verify', { method: 'POST', body: JSON.stringify({ pass: openedPass }) });
    showVerdict(data);
    if (data.result === 'checked-in') { buzz(120); bumpCount(); }
    $('vfScanMore').classList.remove('hidden');
  } catch (e) {
    if (e.signin) return askSignIn('Please sign in again.');
    show('bad', 'No connection', 'Could not reach the server. Try again.');
  } finally {
    btn.disabled = false;
  }
}

// ---- Scan mode ----
let doorEventId = '';
let count = 0;

async function startScanMode() {
  if (openedPass) history.replaceState(null, '', location.pathname);   // leave the single-pass link
  document.body.classList.add('scan-mode');
  $('vfScanner').classList.remove('hidden');
  $('vfResult').classList.add('hidden');
  $('vfSignOut').classList.remove('hidden');
  await loadEvents();
}

// Events to choose from: the one happening now (or the next one) is picked first
async function loadEvents() {
  const sel = $('vfEvent');
  try {
    const res = await fetch(API + '/events');
    const events = (await res.json()).filter(e => e.startsAt);
    const t = (e) => new Date(e.startsAt).getTime();
    const now = Date.now();
    const relevant = events.filter(e => t(e) > now - 24 * 3600 * 1000).sort((a, b) => t(a) - t(b));
    const endOf = (e) => e.endsAt ? new Date(e.endsAt).getTime() : t(e) + 6 * 3600 * 1000;
    const live = relevant.find(e => t(e) - 3 * 3600 * 1000 <= now && now <= endOf(e));
    let saved = '';
    try { saved = localStorage.getItem(EVENT_KEY) || ''; } catch (e) {}
    doorEventId = relevant.some(e => e._id === saved) ? saved : ((live || relevant[0] || {})._id || '');
    sel.innerHTML = relevant.map(e => `<option value="${escapeHtml(e._id)}">${escapeHtml(e.title)} — ${escapeHtml(e.date || '')}</option>`).join('')
      + '<option value="">Any event (don\'t check which event)</option>';
    sel.value = doorEventId;
  } catch (e) {
    sel.innerHTML = '<option value="">Any event</option>';
    doorEventId = '';
  }
}

function chooseEvent(id) {
  doorEventId = id;
  try { localStorage.setItem(EVENT_KEY, id); } catch (e) {}
}

// Camera
let stream = null, timer = 0, detector = null, canvas = null, busy = false, reading = false, lastText = '', lastAt = 0;

async function toggleCamera() {
  if (stream) return stopCamera();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    $('vfResult').classList.remove('hidden');
    return show('bad', 'Camera not available', 'This browser cannot use the camera here. Open kduevents.co.kr/verify.html in Chrome or Safari.');
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  } catch (err) {
    stream = null;
    $('vfResult').classList.remove('hidden');
    return show('bad', 'Camera blocked', err && err.name === 'NotAllowedError'
      ? "Camera access was blocked. Allow it in the browser's settings for this site, then press Start scanning again."
      : "Couldn't start the camera. Close other apps that use it and try again.");
  }
  const video = $('vfVideo');
  video.srcObject = stream;
  await video.play().catch(() => {});
  $('vfVideoWrap').classList.add('on');
  $('vfCamBtn').textContent = 'Stop scanning';
  if (!detector && 'BarcodeDetector' in window) {
    try { detector = new BarcodeDetector({ formats: ['qr_code'] }); } catch (e) { detector = null; }
  }
  timer = setInterval(scanFrame, 200);
}

function stopCamera() {
  clearInterval(timer);
  timer = 0;
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = null;
  const video = $('vfVideo');
  if (video) video.srcObject = null;
  $('vfVideoWrap').classList.remove('on');
  $('vfCamBtn').textContent = 'Start scanning';
}

async function scanFrame() {
  const video = $('vfVideo');
  if (reading || busy || !stream || video.readyState < 2) return;
  reading = true;
  try {
    let text = '';
    if (detector) {
      const codes = await detector.detect(video);
      text = codes && codes[0] ? codes[0].rawValue : '';
    }
    if (!text && window.jsQR) {
      // Read the middle of the picture at a smaller size (faster on phones)
      const vw = video.videoWidth, vh = video.videoHeight;
      const side = Math.min(vw, vh), sx = (vw - side) / 2, sy = (vh - side) / 2, size = Math.min(600, side);
      if (!canvas) canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(video, sx, sy, side, side, 0, 0, size, size);
      const found = window.jsQR(ctx.getImageData(0, 0, size, size).data, size, size, { inversionAttempts: 'attemptBoth' });
      text = found ? found.data : '';
    }
    if (text) await handleScan(text);
  } catch (e) {
    // a frame that can't be read is simply skipped
  } finally {
    reading = false;
  }
}

// A pass was read: check the student in straight away
async function handleScan(text) {
  const now = Date.now();
  if (text === lastText && now - lastAt < 4000) return;   // same pass still in front of the camera
  lastText = text;
  lastAt = now;
  busy = true;
  $('vfResult').classList.remove('hidden');
  show('loading', 'Checking pass…', '');
  try {
    const { data } = await api('/admin/verify', { method: 'POST', body: JSON.stringify({ pass: text, eventId: doorEventId || undefined }) });
    showVerdict(data);
    if (data.result === 'checked-in') { buzz(120); bumpCount(); }
    else buzz([200, 80, 200]);
    $('vfHint').textContent = 'Ready for the next pass.';
  } catch (e) {
    if (e.signin) return askSignIn('Please sign in again.');
    show('bad', 'No connection', 'Could not reach the server. Scan the pass again.');
  } finally {
    setTimeout(() => { busy = false; }, 1200);   // a moment to read the result
  }
}

window.addEventListener('pagehide', stopCamera);

// ---- Start ----
function start() {
  if (!getDoorToken()) return askSignIn();
  if (openedPass) checkOpenedPass();
  else startScanMode();
}
start();
