// =============================================================================
// js/portal/student.js — THE STUDENT PORTAL
// -----------------------------------------------------------------------------
//   1. Event cards and lists (Overview, Discover, My events, Passes, Saved)
//   2. Event details pop-up + Register / Cancel / Save buttons
//   3. EVENT REGISTRATION FORM
//   4. QR event pass + paying for paid events (receipt upload)
//   5. Notifications (updates from the admin + the bell badge)
// =============================================================================

// =============================================================================
// 1. EVENT CARDS AND LISTS
// =============================================================================
// EVENT CARD (used by every list)
function eventCardHtml(evt, extraButton) {
  return `
    <div class="stat-card" style="text-align: left;">
      <div style="height: 140px; border-radius: 12px; overflow: hidden; margin-bottom: 12px;">
        <img src="${escapeHtml(imageUrl(evt.image))}" style="width: 100%; height: 100%; object-fit: cover;" alt="${escapeHtml(evt.title)}" loading="lazy">
      </div>
      ${evt.featured ? '<span class="featured-badge">★ Featured event</span><br>' : ''}
      <span class="eyebrow-red">${escapeHtml(evt.category)}</span>
      <h3 style="font-size: 14px; font-weight: 800; margin: 4px 0;">${escapeHtml(evt.title)}</h3>
      <p style="font-size: 11px; color: #64748b; margin-bottom: 12px;">${escapeHtml(evt.date)} • ${escapeHtml(evt.venue)} • <strong style="color: ${isPaid(evt) ? '#b45309' : '#16a34a'};">${escapeHtml(formatPrice(evt))}</strong></p>
      <button type="button" data-action="details" data-id="${escapeHtml(eventId(evt))}" class="btn-primary" style="padding: 8px;">View details</button>
      ${extraButton || ''}
    </div>`;
}

function renderList(containerId, items, emptyText, extraButtonFn) {
  const container = document.getElementById(containerId);
  if (!container) return;
  if (!items.length) {
    container.className = '';
    container.innerHTML = `<p style="font-size: 13px; color: #64748b; padding: 16px 0;">${escapeHtml(emptyText)}</p>`;
    return;
  }
  container.className = 'events-grid';
  container.innerHTML = items.map(evt => eventCardHtml(evt, extraButtonFn ? extraButtonFn(evt) : '')).join('');
}

// While the portal is open, events that have just started drop out of the lists
// (checked every 30 seconds, no server call)
let upcomingIds = '';
setInterval(() => {
  if (typeof eventsData === 'undefined' || !document.getElementById("discoverGrid")) return;
  const ids = eventsData.filter(isUpcoming).map(eventId).join(',');
  if (ids === upcomingIds) return;
  upcomingIds = ids;
  applyDiscoverFilters();
  if (activeUser) renderUserLists();
}, 30 * 1000);

// FEATURED EVENT SPOTLIGHT (Overview + Discover): the admin's main event,
// shown in its own big card instead of in the lists
function renderFeaturedSpotlights() {
  const evt = getFeaturedEvent();
  ['overviewFeatured', 'discoverFeatured'].forEach(id => {
    const box = document.getElementById(id);
    if (!box) return;
    box.innerHTML = evt ? featuredSpotlightHtml(evt,
      `<button type="button" data-action="details" data-id="${escapeHtml(eventId(evt))}" class="btn-red flex-center">View details &amp; register <i data-lucide="arrow-right"></i></button>`) : '';
  });
}

// RENDER DISCOVER GRID (only events that haven't started yet; the featured
// event is in the spotlight above, so it isn't repeated in the grid)
function renderDiscoverGrid(items) {
  renderFeaturedSpotlights();
  const featured = getFeaturedEvent();
  items = items.filter(e => isUpcoming(e) && e !== featured);
  const countLabel = document.getElementById("eventsFoundLabel");
  if (countLabel) countLabel.innerText = `${items.length} event${items.length === 1 ? '' : 's'} found`;
  renderList("discoverGrid", items, "No events match your search.");
  refreshIcons();
}

function applyDiscoverFilters() {
  const query = document.getElementById("searchInput").value.toLowerCase();
  const cat = document.getElementById("categoryFilter").value;
  const status = document.getElementById("statusFilter").value;

  const filtered = eventsData.filter(evt => {
    const matchesQuery = (evt.title || '').toLowerCase().includes(query) || (evt.venue || '').toLowerCase().includes(query);
    // An event can have several categories separated by commas ("Technology, Academic")
    // "Other" also catches categories that aren't in the list
    const cats = String(evt.category || '').split(',').map(c => c.trim()).filter(Boolean);
    const listed = [...document.querySelectorAll('#categoryFilter option')].map(o => o.value).filter(v => v !== 'all' && v !== 'Other');
    const matchesCat = cat === 'all' || cats.includes(cat) || (cat === 'Other' && !cats.some(c => listed.includes(c)));
    const matchesStatus = status === 'all' || seatsLeft(evt) > 0;
    return matchesQuery && matchesCat && matchesStatus;
  });

  renderDiscoverGrid(filtered);
}

// SEATS (registeredCount comes from the server and includes every student)
function seatsLeft(evt) {
  return Math.max(0, (Number(evt.seats) || 0) - (Number(evt.registeredCount) || 0));
}

// OVERVIEW / MY EVENTS / PASSES / SAVED
function renderUserLists() {
  const registered = eventsData.filter(e => isUpcoming(e) && userState.registered.includes(eventId(e)));
  const saved = eventsData.filter(e => isUpcoming(e) && userState.saved.includes(eventId(e)));

  const regCount = document.getElementById("statRegisteredCount");
  const savedCount = document.getElementById("statSavedCount");
  const subText = document.getElementById("overviewSubText");
  if (regCount) regCount.innerText = registered.length;
  loadMyRegistrations();
  if (savedCount) savedCount.innerText = saved.length;
  if (subText) subText.innerText = `You have ${registered.length} upcoming event${registered.length === 1 ? '' : 's'} and ${announcements.length} campus update${announcements.length === 1 ? '' : 's'}.`;

  renderList("overviewUpcomingContainer", registered.slice(0, 3), "You haven't registered for any events yet. Head to Discover to find one.");
  renderList("myUpcomingContainer", registered, "No upcoming registrations.");
  renderList("passesContainer", registered, "Register for an event to get your digital pass.", evt => {
    const st = (myRegs[eventId(evt)] || {}).paymentStatus;
    const label = st === 'pending' || st === 'rejected' ? 'Pay & upload receipt' : st === 'submitted' ? 'Payment being checked' : 'Show pass';
    return `<button type="button" data-action="pass" data-id="${escapeHtml(eventId(evt))}" class="btn-red" style="width: 100%; margin-top: 8px; padding: 8px;">${label}</button>`;
  });
  renderList("savedEventsContainer", saved, "You haven't saved any events yet.");
  refreshIcons();
}

// =============================================================================
// 2. EVENT DETAILS POP-UP
// =============================================================================
// EVENT DETAIL MODAL
function openEventDetailModal(id) {
  const evt = findEvent(id);
  if (!evt) return;
  activeSelectedEventId = eventId(evt);

  document.getElementById("modalEventTitle").innerText = evt.title;
  document.getElementById("modalEventImg").src = imageUrl(evt.image);
  document.getElementById("modalEventImg").alt = evt.title;
  document.getElementById("modalEventCategory").innerText = evt.category;
  document.getElementById("modalEventDescription").innerText = evt.description || '';
  document.getElementById("modalEventDate").innerText = evt.date;
  document.getElementById("modalEventVenue").innerText = evt.venue;
  document.getElementById("modalEventDept").innerText = evt.dept;

  updateModalButtons();
  document.getElementById("eventDetailModal").classList.remove("hidden");
  refreshIcons();
}

function updateModalButtons() {
  const evt = findEvent(activeSelectedEventId);
  if (!evt) return;
  const isRegistered = userState.registered.includes(activeSelectedEventId);
  const isSaved = userState.saved.includes(activeSelectedEventId);
  const left = seatsLeft(evt);

  document.getElementById("modalEventSeats").innerText = `${left} of ${evt.seats} remaining`;
  document.getElementById("modalEventPrice").innerText = isPaid(evt)
    ? `${formatPrice(evt)} (pay by bank transfer after registering)` : 'Free';
  document.querySelector("#eventDetailModal .modal-actions").classList.toggle("hidden", isAdmin());

  const regBtn = document.getElementById("modalRegisterBtn");
  regBtn.innerText = isRegistered ? "Cancel registration" : (left > 0 ? "Register now" : "Fully booked");
  regBtn.disabled = !isRegistered && left <= 0;

  const heartBtn = document.getElementById("modalHeartBtn");
  heartBtn.style.color = isSaved ? '#e63946' : '';
  heartBtn.setAttribute('aria-label', isSaved ? 'Remove from saved' : 'Save event');
  heartBtn.setAttribute('aria-pressed', isSaved ? 'true' : 'false');
}

async function handleModalRegisterAction() {
  if (!activeUser || !activeSelectedEventId || isAdmin()) return;
  const evt = findEvent(activeSelectedEventId);
  if (!evt) return;

  // Already registered -> cancel
  if (userState.registered.includes(activeSelectedEventId)) {
    if (!confirm(`Cancel your registration for "${evt.title}"?`)) return;
    try {
      const { ok, data } = await apiFetch(`/events/${encodeURIComponent(activeSelectedEventId)}/register`, { method: 'DELETE' });
      if (!ok) return showToast(data.message || "Couldn't cancel your registration.", true);
      userState.registered = (data.registered || []).map(String);
      showToast("Registration cancelled.");
    } catch (e) {
      return showToast("Couldn't reach the server. Please try again.", true);
    }
    await fetchEvents();
    updateModalButtons();
    renderUserLists();
    return;
  }

  if (seatsLeft(evt) <= 0) return;
  openRegisterForm(evt);
}

// =============================================================================
// 3. EVENT REGISTRATION FORM
// =============================================================================
function openRegisterForm(evt) {
  const form = document.getElementById("eventRegisterForm");
  form.reset();
  document.getElementById("regFormError").classList.add("hidden");
  document.getElementById("regFormEventTitle").textContent = evt.title;
  document.getElementById("regFormEventMeta").textContent = `${evt.date} • ${evt.venue} • ${seatsLeft(evt)} seat${seatsLeft(evt) === 1 ? '' : 's'} left • ${formatPrice(evt)}`;
  document.getElementById("erName").value = activeUser.name || '';
  document.getElementById("erStudentId").value = activeUser.studentId || '';
  document.getElementById("erDept").value = activeUser.dept || '';
  document.getElementById("erEmail").value = activeUser.email || '';
  // Saved numbers may have dashes (e.g. 010-1234-5678): keep the digits only
  document.getElementById("erPhone").value = String(activeUser.phone || '').replace(/\D/g, '').slice(0, 11);
  document.getElementById("eventDetailModal").classList.add("hidden");
  document.getElementById("registerFormModal").classList.remove("hidden");
  refreshIcons();
  const firstEmpty = ["erName", "erStudentId", "erDept", "erPhone"].map(id => document.getElementById(id)).find(el => !el.value);
  (firstEmpty || document.getElementById("erPhone")).focus();
}

function closeRegisterForm() {
  document.getElementById("registerFormModal").classList.add("hidden");
}

async function handleEventRegistration(e) {
  e.preventDefault();
  const errEl = document.getElementById("regFormError");
  const showErr = (msg) => { errEl.textContent = msg; errEl.classList.remove("hidden"); };
  errEl.classList.add("hidden");

  const body = {
    name: document.getElementById("erName").value.trim(),
    studentId: document.getElementById("erStudentId").value.trim(),
    dept: document.getElementById("erDept").value,
    phone: document.getElementById("erPhone").value.trim(),
    note: document.getElementById("erNote").value.trim(),
    agree: document.getElementById("erAgree").checked
  };
  if (!body.name) return showErr("Please enter your full name.");
  if (!body.studentId) return showErr("Please enter your student ID.");
  if (!body.dept) return showErr("Please choose your department.");
  if (!/^\d{7,11}$/.test(body.phone)) return showErr("Please enter a valid phone number (digits only, up to 11).");
  if (!body.agree) return showErr("Please confirm that you will attend.");

  const id = activeSelectedEventId;
  const btn = document.getElementById("regFormSubmit");
  btn.disabled = true;
  try {
    const { ok, data } = await apiFetch(`/events/${encodeURIComponent(id)}/register`, { method: 'POST', body: JSON.stringify(body) });
    if (!ok) return showErr(data.message || "Couldn't complete your registration.");
    userState.registered = (data.registered || []).map(String);
    if (data.user) activeUser = { ...activeUser, ...data.user };
    closeRegisterForm();
    await fetchEvents();
    await loadMyRegistrations(true);
    renderUserLists();
    if (data.paymentRequired) {
      showToast("You're registered! Pay and upload your receipt to get your pass.");
      document.getElementById("eventDetailModal").classList.add("hidden");
      openQrModal(id);
    } else {
      showToast("You're registered! Your QR pass is in Event passes.");
      openEventDetailModal(id);
    }
  } catch (err) {
    showErr("Couldn't reach the server. Please try again.");
  } finally {
    btn.disabled = false;
  }
}

function handleModalHeartToggle() {
  if (!activeUser || !activeSelectedEventId) return;
  const list = userState.saved;
  const idx = list.indexOf(activeSelectedEventId);
  if (idx >= 0) list.splice(idx, 1);
  else list.push(activeSelectedEventId);
  saveUserState();
  updateModalButtons();
  renderUserLists();
}

function closeEventDetailModal() {
  document.getElementById("eventDetailModal").classList.add("hidden");
}

// =============================================================================
// 4. QR EVENT PASS
// =============================================================================
// The student's registrations: { eventId: { paymentStatus, checkedInAt } }
// (labels in Event passes + the "Attended" count on Overview)
let myRegs = {};
let myRegsLoadedAt = 0;
async function loadMyRegistrations(force) {
  if (!activeUser || isAdmin() || (!force && Date.now() - myRegsLoadedAt < 60 * 1000)) return;
  myRegsLoadedAt = Date.now();
  try {
    const { ok, data } = await apiFetch('/events/me/registrations');
    if (!ok || !Array.isArray(data)) return;
    const before = JSON.stringify(myRegs);
    myRegs = Object.fromEntries(data.map(r => [r.eventId, r]));
    const el = document.getElementById("statAttendedCount");
    if (el) el.textContent = data.filter(r => r.checkedInAt).length;
    if (!force && JSON.stringify(myRegs) !== before) renderUserLists(); // update the button labels
  } catch (e) { /* keep what is shown */ }
}

// QR PASS / PAYMENT WINDOW
// The server says whether the pass is ready (GET /api/events/:id/pass):
//   ready → the QR code holds a link: <site>/verify.html?pass=<secret code>.
//           At the door the admin scans it with the phone's camera (see verify.html).
//   not paid yet → how to pay + "Upload payment receipt".
// The QR is drawn here in the page (js/vendor/qrcode-generator.min.js).
let qrEventId = null;

function drawPassQr(link) {
  const qr = qrcode(0, 'M');      // size chosen automatically, medium error correction
  qr.addData(link);
  qr.make();
  return qr.createDataURL(8, 2);  // 8px per square, 2-square white border
}

async function openQrModal(id) {
  const evt = findEvent(id);
  if (!evt || !activeUser) return;
  qrEventId = id;
  document.getElementById("qrEventTitle").innerText = evt.title;
  document.getElementById("qrEventDate").innerText = evt.date;
  document.getElementById("qrHolderName").innerText = activeUser.name || activeUser.email;
  document.getElementById("qrHolderId").innerText = activeUser.studentId || '—';
  document.getElementById("qrPassBox").classList.remove("hidden");
  document.getElementById("payBox").classList.add("hidden");
  document.getElementById("qrPassImg").classList.add("hidden");
  document.getElementById("qrChecked").classList.add("hidden");
  showQrMsg("Loading your pass…");
  document.getElementById("qrModal").classList.remove("hidden");

  try {
    const { ok, data } = await apiFetch(`/events/${encodeURIComponent(id)}/pass`);
    if (qrEventId !== id) return;                      // another pass was opened meanwhile
    if (!ok) return showQrMsg(data.message || "Couldn't load your pass. Please try again.");
    if (data.pass) return showPass(data);
    showPayment(evt, data);
  } catch (err) {
    showQrMsg("Couldn't reach the server. Please try again.");
  }
}

function showQrMsg(text) {
  const msg = document.getElementById("qrPassMsg");
  msg.textContent = text;
  msg.classList.remove("hidden");
}

function showPass(data) {
  const link = new URL('verify.html', window.location.href).href + '?pass=' + encodeURIComponent(data.pass);
  const img = document.getElementById("qrPassImg");
  img.src = drawPassQr(link);
  img.classList.remove("hidden");
  document.getElementById("qrPassMsg").classList.add("hidden");
  const checked = document.getElementById("qrChecked");
  checked.classList.toggle("hidden", !data.checkedInAt);
  checked.textContent = data.checkedInAt ? `✓ Checked in ${formatDateTime(data.checkedInAt)}` : '';
}

function showPayment(evt, data) {
  document.getElementById("qrPassBox").classList.add("hidden");
  document.getElementById("payBox").classList.remove("hidden");
  const st = data.status;
  const label = { pending: 'Payment needed', submitted: 'Receipt received: being checked', rejected: 'Payment not confirmed' }[st] || st;
  const status = document.getElementById("payStatus");
  status.textContent = label;
  status.className = 'pay-status ' + st;
  document.getElementById("payAmount").textContent = '₩' + Number(data.amount || 0).toLocaleString('ko-KR');
  document.getElementById("payInfo").textContent = data.paymentInfo || 'Ask the organizer (admin@kduevents.co.kr)';
  document.getElementById("payRef").textContent = data.paymentRef || '—';
  document.getElementById("payHint").textContent = st === 'submitted'
    ? 'The organizer will check your receipt. Your QR pass will appear here once the payment is confirmed (you will also get an email).'
    : `Transfer the amount and write the code above in the transfer memo, then upload a screenshot of the receipt.${data.payBy ? ` Pay by ${formatDateTime(data.payBy)}, or your seat is released.` : ''}`;
  const note = document.getElementById("payNote");
  note.classList.toggle("hidden", !(st === 'rejected' && data.paymentNote));
  note.textContent = data.paymentNote ? `Organizer's note: ${data.paymentNote}` : '';
  document.getElementById("payUploadBtn").textContent = st === 'submitted' ? 'Upload a different receipt' : 'Upload payment receipt';
  document.getElementById("payMsg").classList.add("hidden");
}

// Receipt photo → smaller JPEG (max 1600px) → POST /api/events/:id/receipt
async function handleReceiptFile(file) {
  const input = document.getElementById("payReceiptInput");
  const msg = document.getElementById("payMsg");
  const btn = document.getElementById("payUploadBtn");
  const say = (text, bad) => { msg.textContent = text; msg.className = 'pay-msg' + (bad ? ' bad' : ''); };
  if (!file || !qrEventId) return;
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { input.value = ''; return say('Please choose a JPG, PNG or WebP image.', true); }
  if (file.size > 15 * 1024 * 1024) { input.value = ''; return say('That image is too large. Please choose one under 15 MB.', true); }
  btn.disabled = true;
  say('Uploading your receipt…');
  try {
    const dataUrl = await shrinkImage(file, 1600);
    const id = qrEventId;
    const { ok, data } = await apiFetch(`/events/${encodeURIComponent(id)}/receipt`, { method: 'POST', body: JSON.stringify({ image: dataUrl }) });
    if (!ok) return say(data.message || "Couldn't upload the receipt.", true);
    await loadMyRegistrations(true);
    renderUserLists();
    await openQrModal(id);
    say(data.message || 'Receipt received.');
  } catch (err) {
    say("Couldn't upload the receipt. Please try again.", true);
  } finally {
    btn.disabled = false;
    input.value = '';
  }
}

function shrinkImage(file, maxSide) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * scale);
        c.height = Math.round(img.naturalHeight * scale);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.85));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function closeQrModal() {
  document.getElementById("qrModal").classList.add("hidden");
}

// =============================================================================
// 5. NOTIFICATIONS (updates from the admin + bell badge)
// =============================================================================
const seenKey = () => `kdu-portal-seen-${activeUser ? activeUser.email : ''}`;

async function loadAnnouncements() {
  try {
    const { ok, data } = await apiFetch('/announcements');
    if (ok && Array.isArray(data)) announcements = data;
  } catch (e) {}
  renderStudentNotifications();
  renderUserLists();
}

function renderStudentNotifications() {
  const list = document.getElementById("studentNotificationsList");
  if (list) {
    list.innerHTML = announcements.map(a => `
      <div class="notification-card">
        <div class="icon-box icon-red"><i data-lucide="megaphone"></i></div>
        <div>
          <h4>${escapeHtml(a.title)}</h4>
          <p>${escapeHtml(a.message)}</p>
          <span class="timestamp">From KDU Events Admin • ${escapeHtml(formatDateTime(a.createdAt))}</span>
        </div>
      </div>`).join('');
  }
  updateBell();
  refreshIcons();
}

function unseenCount() {
  let seen = 0;
  try { seen = Number(localStorage.getItem(seenKey())) || 0; } catch (e) {}
  return announcements.filter(a => new Date(a.createdAt).getTime() > seen).length;
}

function updateBell() {
  const n = isAdmin() ? 0 : unseenCount();
  const badge = document.getElementById("bellBadge");
  const navCount = document.getElementById("navNotifCount");
  [badge, navCount].forEach(el => {
    if (!el) return;
    el.textContent = n > 9 ? '9+' : String(n);
    el.classList.toggle("hidden", n === 0);
  });
}

function markNotificationsSeen() {
  if (!activeUser || isAdmin()) return;
  try { localStorage.setItem(seenKey(), String(Date.now())); } catch (e) {}
  updateBell();
}

// Close the student pop-ups with the Escape key
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  closeRegisterForm();
  closeQrModal();
  closeEventDetailModal();
});
