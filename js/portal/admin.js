// =============================================================================
// js/portal/admin.js — THE ADMIN PORTAL
// -----------------------------------------------------------------------------
//   1. Loading the admin data (dashboard, students, activity, updates)
//   2. Drawing each admin tab
//   3. Creating and deleting events
//   4. Event banner upload (resize, preview, drag & drop)
//   3b. APPROVING events submitted by department heads (approve / reject with a reason)
//   5. PARTICIPANT LIST + CSV download, by department, with check-in
//   6. Sending updates to students
// =============================================================================

// =============================================================================
// 1. LOADING THE ADMIN DATA (one request per admin tab, all at once)
// =============================================================================
async function loadAdminData() {
  if (!isAdmin()) return;
  try {
    // Department heads: no activity log, updates or payments (main admin only)
    const none = Promise.resolve({ ok: false, data: {} });
    const main = isMainAdmin();
    const [summary, students, activity, updates, pending] = await Promise.all([
      apiFetch('/admin/summary'),
      apiFetch('/admin/students'),
      main ? apiFetch('/admin/activity?limit=200') : none,
      main ? apiFetch('/announcements') : none,
      main ? apiFetch('/admin/payments/pending') : none,
      fetchEvents()
    ]);
    // { eventId: receipts waiting for approval } (badge on the event cards)
    adminData.pendingPayments = pending.ok && pending.data && typeof pending.data === 'object' ? pending.data : {};
    if (!isAdmin()) return; // signed out while loading
    if (summary.ok) adminData.summary = summary.data;
    if (students.ok) adminData.students = students.data;
    if (activity.ok) adminData.activity = activity.data;
    if (updates.ok) adminData.updates = updates.data;
    if (!summary.ok) showToast(summary.data.message || "Couldn't load the dashboard.", true);
  } catch (e) {
    showToast("Couldn't reach the server. Please try again.", true);
  }
  renderAdminAll();
}

// =============================================================================
// 2. DRAWING EACH ADMIN TAB (Dashboard, Manage events, Students, Activity, Updates)
// =============================================================================
function renderAdminAll() {
  if (!isAdmin()) return;
  if (isDeptHead()) {
    // Department heads: the events tab is for attendance, not for editing events
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set("navEventsLabel", "Events & attendance");
    set("eventsTabTitle", "Events & attendance");
    set("eventsTabIntro", `Submit events for your department (the main admin approves them), see which ${activeUser.dept} students registered, check them in, and download your attendance list.`);
    if (!editingEvent) {
      set("adminEventFormTitle", "Submit an event for approval");
      setEventSubmitLabel();
    }
  }
  renderAdminOverview();
  renderAdminEvents();
  renderAdminStudents();
  renderAdminActivity();
  renderAdminUpdates();
  refreshIcons();
}

const ACTIVITY_ICONS = {
  signup: 'user-plus', login: 'log-in', admin_login: 'shield-check', register: 'ticket',
  password_reset_requested: 'mail', password_reset: 'key-round',
  cancel: 'x-circle', save: 'heart', event_created: 'calendar-plus', event_updated: 'image', event_deleted: 'trash-2',
  update_posted: 'megaphone', update_deleted: 'trash-2', checkin: 'scan-line', event_approved: 'calendar-check', event_rejected: 'calendar-x', event_change_emailed: 'mail', event_cancel_emailed: 'mail',
  payment_submitted: 'receipt', payment_approved: 'badge-check', payment_rejected: 'badge-x', payment_expired: 'hourglass'
};

// Receipts waiting for approval for one event
const reviewCount = (evt) => (adminData.pendingPayments || {})[eventId(evt)] || 0;

function activityItemHtml(a) {
  const icon = ACTIVITY_ICONS[a.type] || 'activity';
  const tone = a.role === 'admin' ? 'tone-admin' : (a.type === 'cancel' ? 'tone-red' : 'tone-blue');
  return `
    <div class="activity-item">
      <div class="activity-icon ${tone}"><i data-lucide="${icon}"></i></div>
      <div class="activity-body">
        <p>${escapeHtml(a.message)}</p>
        <span>${escapeHtml(a.actorEmail || '')}${a.actorEmail ? ' • ' : ''}${escapeHtml(timeAgo(a.createdAt))}</span>
      </div>
    </div>`;
}

// Admin lists show the most recently ADDED event first (a new event appears at the top).
// Students and the homepage keep "soonest event first".
function newestAddedFirst(list) {
  const added = (e) => new Date(e.createdAt || 0).getTime() || 0;
  return list.slice().sort((a, b) => added(b) - added(a));
}

function renderAdminOverview() {
  const s = adminData.summary;
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  if (s) {
    set("adminStatStudents", s.students);
    set("adminStatEvents", s.events);
    set("adminStatRegistrations", s.registrations);
    if (isDeptHead()) {
      // Department head: numbers for their own department
      set("adminDeptTag", activeUser.dept);
      set("adminWelcomeHeading", `Welcome, ${activeUser.dept.replace(/\s*\(.*\)\s*$/, '')} department.`);
      set("adminStatUpdates", s.checkedIn || 0);
      set("adminStatUpdatesLabel", "Checked in");
      set("adminOverviewSubText", `${s.students} student${s.students === 1 ? '' : 's'} • ${s.registrations} registration${s.registrations === 1 ? '' : 's'} • ${s.checkedIn || 0} checked in, in your department.`);
    } else {
      set("adminStatUpdates", s.announcements);
      set("adminOverviewSubText", `${s.students} student${s.students === 1 ? '' : 's'} • ${s.events} event${s.events === 1 ? '' : 's'} • ${s.registrations} registration${s.registrations === 1 ? '' : 's'} across campus.`
        + (s.pendingReview ? ` ${s.pendingReview} event${s.pendingReview === 1 ? '' : 's'} from department heads waiting for your approval (Manage events).` : ''));
    }
  }

  const recent = document.getElementById("adminRecentActivity");
  if (recent) {
    const items = (s && s.recent) || adminData.activity.slice(0, 8);
    recent.innerHTML = items.length ? items.map(activityItemHtml).join('') : emptyState("No activity yet. It will appear here as students sign up and register.");
  }

  const cap = document.getElementById("adminCapacityList");
  if (cap) {
    const live = eventsData.filter(isLiveEvent);
    cap.innerHTML = live.length ? newestAddedFirst(live).map(evt => {
      const taken = Number(evt.registeredCount) || 0;
      const total = Number(evt.seats) || 0;
      const pct = total ? Math.min(100, Math.round((taken / total) * 100)) : 0;
      return `
        <div class="capacity-item">
          <div class="capacity-top"><strong>${escapeHtml(evt.title)}</strong><span>${taken}/${total}</span></div>
          <div class="progress"><div class="progress-bar ${pct >= 90 ? 'full' : ''}" style="width:${pct}%"></div></div>
        </div>`;
    }).join('') : emptyState("No events yet. Create your first event.");
  }
}

// Public = approved (events made before approvals existed have no status)
const isLiveEvent = (e) => e.status !== 'pending' && e.status !== 'rejected';
const STATUS_LABELS = { pending: 'Waiting for approval', rejected: 'Not approved', approved: 'Approved' };

function renderAdminEvents() {
  renderReviewLists();
  // The featured (main) event gets its own card above the list
  const featured = getFeaturedEvent();
  const spot = document.getElementById("adminFeaturedEvent");
  if (spot) {
    if (featured) {
      const fid = escapeHtml(eventId(featured));
      spot.innerHTML = featuredSpotlightHtml(featured, isMainAdmin() ? `
        <button type="button" class="btn-gray flex-center" data-action="edit-event" data-id="${fid}"><i data-lucide="pencil"></i> Edit</button>
        <button type="button" class="btn-gray flex-center" data-action="attendees" data-id="${fid}"><i data-lucide="users"></i> Attendees${reviewCount(featured) ? ` · ${reviewCount(featured)} to check` : ''}</button>
        <button type="button" class="btn-danger flex-center" data-action="delete-event" data-id="${fid}"><i data-lucide="trash-2"></i> Delete</button>`
        : `<button type="button" class="btn-gray flex-center" data-action="attendees" data-id="${fid}"><i data-lucide="users"></i> Attendance (your department)</button>`);
    } else {
      spot.innerHTML = emptyState(isMainAdmin()
        ? 'No featured event. Edit an upcoming event and tick "Feature this event on the homepage" to make it the main event.'
        : 'No featured event right now.');
    }
  }

  // Main admin: approved + not-approved events (pending ones are in "Waiting for approval").
  // Department head: approved events only (their submissions have their own list).
  const list = newestAddedFirst(eventsData.filter(e => e !== featured && e.status !== 'pending' && (isMainAdmin() || isLiveEvent(e))));
  const container = document.getElementById("adminEventsList");
  const count = document.getElementById("adminEventsCount");
  if (count) count.textContent = `(${list.length})`;
  if (!container) return;
  if (!list.length) {
    container.className = '';
    container.innerHTML = emptyState(isMainAdmin() ? "No other events yet. Use the form above to publish one." : "No other events yet.");
    return;
  }
  container.className = 'events-grid';
  container.innerHTML = list.map(evt => {
    const id = escapeHtml(eventId(evt));
    const taken = Number(evt.registeredCount) || 0;
    const total = Number(evt.seats) || 0;
    const pct = total ? Math.min(100, Math.round((taken / total) * 100)) : 0;
    return `
      <div class="stat-card admin-event-card">
        <div class="admin-event-img"><img src="${escapeHtml(imageUrl(evt.image))}" alt="${escapeHtml(evt.title)}" loading="lazy"></div>
        ${evt.featured ? '<span class="featured-badge">★ Featured on homepage</span>' : ''}
        ${evt.status === 'rejected' ? `<span class="status-badge rejected">Not approved</span>` : ''}
        ${reviewCount(evt) ? `<span class="review-badge">${reviewCount(evt)} payment${reviewCount(evt) === 1 ? '' : 's'} to check</span>` : ''}
        <span class="eyebrow-red">${escapeHtml(evt.category)}</span>
        <h3>${escapeHtml(evt.title)}</h3>
        ${isPaid(evt) ? `<span class="ticket-tag paid">${escapeHtml(formatPrice(evt))}</span>` : ''}
        <p class="admin-event-meta">${escapeHtml(evt.date)} • ${escapeHtml(evt.venue)}</p>
        <div class="capacity-top"><span>Registered</span><span>${taken}/${total}</span></div>
        <div class="progress"><div class="progress-bar ${pct >= 90 ? 'full' : ''}" style="width:${pct}%"></div></div>
        <div class="admin-card-actions">
          ${isMainAdmin() ? `
          <button type="button" class="btn-gray flex-center" data-action="edit-event" data-id="${id}"><i data-lucide="pencil"></i> Edit</button>
          <button type="button" class="btn-gray flex-center" data-action="attendees" data-id="${id}"><i data-lucide="users"></i> Attendees</button>
          <button type="button" class="btn-danger flex-center" data-action="delete-event" data-id="${id}"><i data-lucide="trash-2"></i> Delete</button>`
          : `<button type="button" class="btn-gray flex-center" data-action="attendees" data-id="${id}"><i data-lucide="users"></i> Attendance (your department)</button>`}
        </div>
      </div>`;
  }).join('');
}

function renderAdminStudents() {
  const body = document.getElementById("adminStudentsBody");
  if (!body) return;
  const q = (document.getElementById("adminStudentSearch")?.value || '').toLowerCase().trim();
  // Main admin: department filter (department heads already get only their own department)
  const sel = document.getElementById("adminStudentDept");
  const chosen = sel ? (sel.value || 'all') : 'all';
  if (sel) {
    const depts = [...new Set(adminData.students.map(st => (st.dept || '').trim() || 'No department'))].sort();
    sel.innerHTML = `<option value="all">All departments (${adminData.students.length})</option>` +
      depts.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)} (${adminData.students.filter(st => ((st.dept || '').trim() || 'No department') === d).length})</option>`).join('');
    sel.value = depts.includes(chosen) ? chosen : 'all';
  }
  const dept = sel ? sel.value : 'all';
  const rows = adminData.students.filter(st =>
    (dept === 'all' || ((st.dept || '').trim() || 'No department') === dept) &&
    (!q || [st.name, st.email, st.studentId, st.dept].some(v => (v || '').toLowerCase().includes(q))));
  const intro = document.getElementById("adminStudentsIntro");
  if (intro && isDeptHead()) intro.textContent = `Students of ${activeUser.dept} who have a KDU Events account.`;

  const label = document.getElementById("adminStudentsCount");
  if (label) label.textContent = `${rows.length} student${rows.length === 1 ? '' : 's'}${q || dept !== 'all' ? ' found' : ' in total'}`;

  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="6">${emptyState(q ? "No students match your search." : "No students have signed up yet.")}</td></tr>`;
    return;
  }
  body.innerHTML = rows.map(st => {
    const name = st.name || st.email;
    const initials = name.split(/\s+/).filter(Boolean).map(n => n[0]).join('').slice(0, 2).toUpperCase();
    return `
      <tr>
        <td data-label="Student">
          <div class="student-cell">
            <div class="avatar avatar-sm">${escapeHtml(initials)}</div>
            <div><strong>${escapeHtml(name)}</strong><span>${escapeHtml(st.email)}</span></div>
          </div>
        </td>
        <td data-label="Student ID">${escapeHtml(st.studentId || '—')}</td>
        <td data-label="Department">${escapeHtml(st.dept || '—')}</td>
        <td data-label="Registered"><span class="pill-count">${st.registeredCount}</span></td>
        <td data-label="Joined">${escapeHtml(formatDateTime(st.createdAt))}</td>
        <td data-label="Last sign-in">${escapeHtml(st.lastLoginAt ? timeAgo(st.lastLoginAt) : '—')}</td>
      </tr>`;
  }).join('');
}

function renderAdminActivity() {
  const list = document.getElementById("adminActivityList");
  if (!list) return;
  const filter = document.getElementById("adminActivityFilter")?.value || 'all';
  const items = adminData.activity.filter(a =>
    filter === 'all' ? true : filter === 'admin' ? a.role === 'admin' : a.type === filter);
  list.innerHTML = items.length ? items.map(activityItemHtml).join('') : emptyState("No activity to show.");
}

function renderAdminUpdates() {
  const list = document.getElementById("adminUpdatesList");
  if (!list) return;
  list.innerHTML = adminData.updates.length ? adminData.updates.map(a => `
    <div class="notification-card">
      <div class="icon-box icon-red"><i data-lucide="megaphone"></i></div>
      <div class="notification-main">
        <h4>${escapeHtml(a.title)}</h4>
        <p>${escapeHtml(a.message)}</p>
        <span class="timestamp">Sent ${escapeHtml(formatDateTime(a.createdAt))}</span>
      </div>
      <button type="button" class="btn-icon-danger" data-action="delete-update" data-id="${escapeHtml(a._id)}" aria-label="Delete update"><i data-lucide="trash-2"></i></button>
    </div>`).join('') : emptyState("You haven't sent any updates yet.");
}

// =============================================================================
// 3. CREATING, EDITING AND DELETING EVENTS (the "Create a new event" form)
// -----------------------------------------------------------------------------
// The same form is used to edit: "Edit" on a card fills it in and switches the
// button to "Save changes".
// =============================================================================

let editingEvent = null; // the event being edited, or null when creating

// "2026-12-12T10:00" / "16:00" in the admin's local time, for the date inputs
function toLocalInput(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function startEditEvent(id) {
  const evt = findEvent(id);
  if (!evt) return;
  editingEvent = evt;
  const form = document.getElementById("adminEventForm");
  form.reset();
  pendingBanner = null;
  document.getElementById("adminEventError").classList.add("hidden");

  document.getElementById("evTitle").value = evt.title || '';
  const cats = String(evt.category || '').split(',').map(c => c.trim());
  document.querySelectorAll('input[name="evCategory"]').forEach(c => { c.checked = cats.includes(c.value); });
  const start = evt.startsAt ? new Date(evt.startsAt) : null;
  if (start && !isNaN(start.getTime())) document.getElementById("evDate").value = toLocalInput(start);
  const end = evt.endsAt ? new Date(evt.endsAt) : null;
  if (end && !isNaN(end.getTime())) document.getElementById("evEndTime").value = toLocalInput(end).slice(11);
  document.getElementById("evVenue").value = evt.venue || '';
  document.getElementById("evDept").value = evt.dept || '';
  document.getElementById("evSeats").value = evt.seats || '';
  document.getElementById("evDescription").value = evt.description || '';
  document.getElementById("evFeatured").checked = !!evt.featured;
  document.getElementById("evPrice").value = Number(evt.price) || '';
  document.getElementById("evPaymentInfo").value = evt.paymentInfo || '';
  togglePaymentInfo();
  showCurrentPoster();

  document.getElementById("adminEventFormTitle").textContent = `Edit event: ${evt.title}`;
  setEventSubmitLabel();
  document.getElementById("adminEventCancel").classList.remove("hidden");
  const panel = document.getElementById("adminEventPanel");
  panel.classList.add("admin-event-panel-editing");
  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  document.getElementById("evTitle").focus({ preventScroll: true });
}

// Payment details are only needed (and shown) when the ticket price is above 0
function togglePaymentInfo() {
  const paid = Number(document.getElementById("evPrice").value) > 0;
  document.getElementById("evPaymentInfoGroup").classList.toggle("hidden", !paid);
  document.getElementById("evPaymentInfo").required = paid;
}
document.addEventListener('DOMContentLoaded', () => { if (document.getElementById("evPrice")) togglePaymentInfo(); });

function cancelEditEvent() {
  editingEvent = null;
  document.getElementById("adminEventForm").reset();
  togglePaymentInfo();
  clearBanner();
  document.getElementById("adminEventError").classList.add("hidden");
  document.getElementById("adminEventFormTitle").textContent = isDeptHead() ? "Submit an event for approval" : "Create a new event";
  setEventSubmitLabel();
  document.getElementById("adminEventCancel").classList.add("hidden");
  document.getElementById("adminEventPanel").classList.remove("admin-event-panel-editing");
}

function setEventSubmitLabel(text) {
  const label = document.getElementById("adminEventSubmit").querySelector("span");
  const dept = isDeptHead();
  if (label) label.textContent = text || (editingEvent ? (dept ? "Save and resubmit for approval" : "Save changes") : (dept ? "Submit for approval" : "Publish event"));
}

// While editing, the banner area shows the event's current poster
function showCurrentPoster() {
  if (!editingEvent || !editingEvent.image) return false;
  document.getElementById("bannerPreviewImg").src = imageUrl(editingEvent.image);
  document.getElementById("bannerFileInfo").textContent = "Current poster (choose an image or paste a link to replace it)";
  document.getElementById("bannerEmpty").classList.add("hidden");
  document.getElementById("bannerPreview").classList.remove("hidden");
  document.getElementById("bannerRemoveBtn").classList.add("hidden");
  return true;
}

async function handleSaveEvent(e) {
  e.preventDefault();
  const errEl = document.getElementById("adminEventError");
  errEl.classList.add("hidden");

  // Categories: every ticked box, saved as "Technology, Academic"
  const categories = [...document.querySelectorAll('input[name="evCategory"]:checked')].map(c => c.value);
  if (!categories.length) {
    errEl.textContent = "Please choose at least one category.";
    errEl.classList.remove("hidden");
    return;
  }

  const dateValue = document.getElementById("evDate").value;
  const startsAt = new Date(dateValue);

  // Optional end time: same day as the start (e.g. 10:00 AM – 4:00 PM)
  const endTime = document.getElementById("evEndTime").value;
  let endsAt = null;
  if (endTime && !isNaN(startsAt.getTime())) {
    const [h, m] = endTime.split(':').map(Number);
    endsAt = new Date(startsAt);
    endsAt.setHours(h, m, 0, 0);
    if (endsAt <= startsAt) {
      errEl.textContent = "The end time must be later than the start time.";
      errEl.classList.remove("hidden");
      return;
    }
  }
  const endLabel = endsAt ? ' – ' + endsAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';

  const body = {
    title: document.getElementById("evTitle").value.trim(),
    category: categories.join(', '),
    startsAt: isNaN(startsAt.getTime()) ? '' : startsAt.toISOString(),
    endsAt: endsAt ? endsAt.toISOString() : '',
    // Readable date shown everywhere, e.g. "Dec 12, 2026, 10:00 AM – 4:00 PM"
    date: isNaN(startsAt.getTime()) ? '' : formatDateTime(startsAt) + endLabel,
    venue: document.getElementById("evVenue").value.trim(),
    dept: document.getElementById("evDept").value.trim(),
    seats: document.getElementById("evSeats").value,
    image: document.getElementById("evImage").value.trim(),
    description: document.getElementById("evDescription").value.trim(),
    featured: document.getElementById("evFeatured").checked,
    price: Number(document.getElementById("evPrice").value) || 0,
    paymentInfo: document.getElementById("evPaymentInfo").value.trim()
  };

  const btn = document.getElementById("adminEventSubmit");
  btn.disabled = true;
  try {
    // 1) Upload the banner (if one was chosen), 2) create / save the event with it
    if (pendingBanner) {
      setEventSubmitLabel("Uploading banner…");
      const up = await apiFetch('/admin/images', { method: 'POST', body: JSON.stringify({ image: pendingBanner.dataUrl }) });
      if (!up.ok) {
        errEl.textContent = up.data.message || "Couldn't upload the banner image.";
        errEl.classList.remove("hidden");
        return;
      }
      body.image = up.data.url;
    }
    const editing = editingEvent;
    setEventSubmitLabel(editing ? "Saving…" : "Publishing…");
    const { ok, data } = editing
      ? await apiFetch(`/admin/events/${encodeURIComponent(eventId(editing))}`, { method: 'PUT', body: JSON.stringify(body) })
      : await apiFetch('/admin/events', { method: 'POST', body: JSON.stringify(body) });
    if (!ok) {
      errEl.textContent = data.message || (editing ? "Couldn't save the changes." : "Couldn't create the event.");
      errEl.classList.remove("hidden");
      return;
    }
    cancelEditEvent(); // back to an empty "Create a new event" form
    showToast(isDeptHead()
      ? `"${data.title}" was sent to the main admin for approval.`
      : (editing
        ? `Changes to "${data.title}" are saved.${data.notified ? ` ${data.notified} registered student${data.notified === 1 ? ' is' : 's are'} being emailed about the change.` : ''}`
        : `"${data.title}" is now live for students.`));
    await loadAdminData();
  } catch (err) {
    errEl.textContent = "Couldn't reach the server. Please try again.";
    errEl.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    setEventSubmitLabel();
  }
}

// =============================================================================
// 4. EVENT BANNER UPLOAD (resize in the browser, preview, drag & drop)
// =============================================================================

let pendingBanner = null; // { dataUrl, info }
const MAX_BANNER_SOURCE_BYTES = 10 * 1024 * 1024;
const BANNER_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Couldn't read the file."));
    reader.readAsDataURL(file);
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("That file doesn't look like a valid image."));
    img.src = src;
  });
}

// Shrinks big photos to banner size (max 1600px wide) so uploads are quick
async function prepareBanner(file) {
  const original = await readFileAsDataUrl(file);
  const img = await loadImage(original);
  const maxW = 1600, maxH = 1200;
  const scale = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
  // Small enough already (and keep GIF animations): upload as-is
  if (scale === 1 && file.size <= 1.5 * 1024 * 1024) {
    return { dataUrl: original, width: img.naturalWidth, height: img.naturalHeight, bytes: file.size };
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; // transparent PNGs get a white background in JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  const bytes = Math.round((dataUrl.length - dataUrl.indexOf(',') - 1) * 0.75);
  return { dataUrl, width: canvas.width, height: canvas.height, bytes };
}

function formatBytes(n) {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

async function handleBannerFile(file) {
  const errEl = document.getElementById("adminEventError");
  errEl.classList.add("hidden");
  if (!file) return;
  const showErr = (msg) => { errEl.textContent = msg; errEl.classList.remove("hidden"); };
  if (!BANNER_TYPES.includes(file.type)) return showErr("Please choose a JPG, PNG, WebP or GIF image.");
  if (file.size > MAX_BANNER_SOURCE_BYTES) return showErr("That image is larger than 10 MB. Please choose a smaller one.");

  try {
    const prepared = await prepareBanner(file);
    if (prepared.bytes > 2.5 * 1024 * 1024) return showErr("That image is still too large after resizing. Please choose a smaller one.");
    pendingBanner = prepared;
    document.getElementById("bannerPreviewImg").src = prepared.dataUrl;
    document.getElementById("bannerFileInfo").textContent = `${file.name} • ${prepared.width}×${prepared.height} • ${formatBytes(prepared.bytes)}`;
    document.getElementById("bannerEmpty").classList.add("hidden");
    document.getElementById("bannerPreview").classList.remove("hidden");
    document.getElementById("bannerRemoveBtn").classList.remove("hidden");
    document.getElementById("evImage").value = ''; // the upload replaces any pasted link
    refreshIcons();
  } catch (e) {
    showErr(e.message || "Couldn't read that image.");
  } finally {
    document.getElementById("evBannerFile").value = ''; // allow choosing the same file again
  }
}

function clearBanner() {
  pendingBanner = null;
  if (showCurrentPoster()) return; // editing: go back to the current poster
  const img = document.getElementById("bannerPreviewImg");
  if (img) img.src = '';
  document.getElementById("bannerPreview")?.classList.add("hidden");
  document.getElementById("bannerEmpty")?.classList.remove("hidden");
}

// Pasting a link removes a chosen upload (only one banner per event)
function handleImageLinkInput() {
  const link = document.getElementById("evImage").value.trim();
  if (pendingBanner && link) clearBanner();
  // Editing: preview the pasted link in place of the current poster
  if (editingEvent) {
    if (/^https?:\/\//i.test(link)) {
      document.getElementById("bannerPreviewImg").src = link;
      document.getElementById("bannerFileInfo").textContent = "New poster from the pasted link";
    } else if (!link) showCurrentPoster();
  }
}

// Drag & drop onto the banner area
document.addEventListener('DOMContentLoaded', () => {
  const zone = document.getElementById("bannerDropZone");
  if (!zone) return;
  ['dragenter', 'dragover'].forEach(t => zone.addEventListener(t, (e) => {
    e.preventDefault();
    zone.classList.add("dragging");
  }));
  ['dragleave', 'drop'].forEach(t => zone.addEventListener(t, (e) => {
    e.preventDefault();
    zone.classList.remove("dragging");
  }));
  zone.addEventListener('drop', (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleBannerFile(file);
  });
});

// Past events are deleted quietly; upcoming ones email the registered students
const isOverForEmail = (evt) => {
  const end = evt.endsAt || evt.startsAt;
  return Boolean(end) && new Date(end).getTime() < Date.now();
};

// ---- Delete an event (the red "Delete" button on each admin event card) ----
async function handleDeleteEvent(id) {
  const evt = findEvent(id);
  if (!evt) return;
  const taken = Number(evt.registeredCount) || 0;
  const warning = taken ? `\n\n${taken} student${taken === 1 ? ' is' : 's are'} registered. Their registrations will be removed${isOverForEmail(evt) ? '' : ' and they will get an email that the event is cancelled'}.` : '';
  if (!confirm(`Delete "${evt.title}"?${warning}`)) return;
  try {
    const { ok, data } = await apiFetch(`/admin/events/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!ok) return showToast(data.message || "Couldn't delete the event.", true);
    if (editingEvent && eventId(editingEvent) === id) cancelEditEvent();
    showToast(`"${evt.title}" was deleted.${data.notified ? ` ${data.notified} registered student${data.notified === 1 ? ' is' : 's are'} being emailed that it's cancelled.` : ''}`);
    await loadAdminData();
  } catch (e) {
    showToast("Couldn't reach the server. Please try again.", true);
  }
}

// =============================================================================
// 3b. APPROVING EVENTS FROM DEPARTMENT HEADS
// Main admin: "Waiting for approval" list → Approve, or Reject with a written reason.
// Department head: "Your submissions" list → status + the admin's reason; edit/delete
// while not approved (editing sends it back for approval).
// =============================================================================
function reviewCardHtml(evt, buttons, extra) {
  const by = evt.createdBy || {};
  return `
    <div class="review-card status-${escapeHtml(evt.status || 'approved')}">
      <div class="review-img"><img src="${escapeHtml(imageUrl(evt.image))}" alt="${escapeHtml(evt.title)}" loading="lazy"></div>
      <div class="review-body">
        <div class="review-top">
          <span class="status-badge ${escapeHtml(evt.status || 'approved')}">${escapeHtml(STATUS_LABELS[evt.status] || 'Approved')}</span>
          ${by.dept ? `<span class="review-by">From ${escapeHtml(by.dept)}</span>` : ''}
        </div>
        <h4>${escapeHtml(evt.title)}</h4>
        <p class="review-meta">${escapeHtml(evt.date)} • ${escapeHtml(evt.venue)} • ${Number(evt.seats) || 0} seats${isPaid(evt) ? ' • ' + escapeHtml(formatPrice(evt)) : ''}</p>
        <p class="review-desc">${escapeHtml(evt.description || '')}</p>
        ${extra || ''}
        <div class="review-actions">${buttons}</div>
      </div>
    </div>`;
}

function renderReviewLists() {
  // Main admin: events waiting for approval
  const reviewBox = document.getElementById("adminReviewList");
  if (reviewBox && isMainAdmin()) {
    const pending = eventsData.filter(e => e.status === 'pending');
    document.getElementById("adminReviewCount").textContent = `(${pending.length})`;
    reviewBox.innerHTML = pending.length ? pending.map(evt => {
      const id = escapeHtml(eventId(evt));
      return reviewCardHtml(evt, `
        <button type="button" class="btn-primary flex-center review-btn" data-action="approve-event" data-id="${id}"><i data-lucide="check"></i> Approve</button>
        <button type="button" class="btn-danger flex-center review-btn" data-action="reject-event" data-id="${id}"><i data-lucide="x"></i> Reject</button>
        <button type="button" class="btn-gray flex-center review-btn" data-action="edit-event" data-id="${id}"><i data-lucide="pencil"></i> Edit</button>`,
        evt.createdBy && evt.createdBy.name ? `<p class="review-meta">Submitted by ${escapeHtml(evt.createdBy.name)} (${escapeHtml(evt.createdBy.email || '')})</p>` : '');
    }).join('') : emptyState("Nothing to approve. Events that department heads submit appear here.");
    const nav = document.getElementById("navEventsLabel");
    if (nav) nav.textContent = pending.length ? `Manage events (${pending.length})` : 'Manage events';
  }

  // Department head: their own submissions
  const mine = document.getElementById("deptSubmissionsList");
  if (mine && isDeptHead()) {
    const list = newestAddedFirst(eventsData.filter(e => e.createdBy && e.createdBy.email === activeUser.email));
    document.getElementById("deptSubmissionsCount").textContent = `(${list.length})`;
    mine.innerHTML = list.length ? list.map(evt => {
      const id = escapeHtml(eventId(evt));
      const canChange = evt.status !== 'approved';
      const reason = evt.status === 'rejected' && evt.rejectionReason
        ? `<div class="reject-reason"><strong>Reason from the main admin:</strong><p>${escapeHtml(evt.rejectionReason)}</p></div>` : '';
      const note = evt.status === 'pending' ? '<p class="review-meta">The main admin will review it soon. Students can\'t see it yet.</p>'
        : evt.status === 'approved' ? '<p class="review-meta">Approved: students can see it and register.</p>' : '';
      return reviewCardHtml(evt, canChange ? `
        <button type="button" class="btn-gray flex-center review-btn" data-action="edit-event" data-id="${id}"><i data-lucide="pencil"></i> ${evt.status === 'rejected' ? 'Edit and resubmit' : 'Edit'}</button>
        <button type="button" class="btn-danger flex-center review-btn" data-action="delete-event" data-id="${id}"><i data-lucide="trash-2"></i> Delete</button>`
        : `<button type="button" class="btn-gray flex-center review-btn" data-action="attendees" data-id="${id}"><i data-lucide="users"></i> Attendance</button>`, reason + note);
    }).join('') : emptyState("You haven't submitted any events yet. Use the form above to submit one for approval.");
  }
}

async function approveEvent(id) {
  const evt = findEvent(id);
  if (!evt || !isMainAdmin()) return;
  if (!confirm(`Approve "${evt.title}"? Students will be able to see it and register.`)) return;
  try {
    const { ok, data } = await apiFetch(`/admin/events/${encodeURIComponent(id)}/review`, { method: 'POST', body: JSON.stringify({ action: 'approve' }) });
    if (!ok) return showToast(data.message || "Couldn't approve the event.", true);
    showToast(`"${data.title}" is approved and now live for students.`);
    await loadAdminData();
  } catch (e) {
    showToast("Couldn't reach the server. Please try again.", true);
  }
}

let rejectingId = null;
function openRejectModal(id) {
  const evt = findEvent(id);
  if (!evt || !isMainAdmin()) return;
  rejectingId = id;
  document.getElementById("rejectTitle").textContent = evt.title;
  document.getElementById("rejectSub").textContent = `${evt.date} • ${evt.venue}${evt.createdBy && evt.createdBy.dept ? ' • from ' + evt.createdBy.dept : ''}`;
  document.getElementById("rejectReason").value = '';
  document.getElementById("rejectError").classList.add("hidden");
  document.getElementById("rejectModal").classList.remove("hidden");
  refreshIcons();
  document.getElementById("rejectReason").focus();
}
function closeRejectModal() {
  document.getElementById("rejectModal").classList.add("hidden");
  rejectingId = null;
}
async function submitReject(e) {
  e.preventDefault();
  const reason = document.getElementById("rejectReason").value.trim();
  const err = document.getElementById("rejectError");
  if (reason.length < 3) { err.textContent = "Please write why the event is not approved."; err.classList.remove("hidden"); return; }
  const btn = document.getElementById("rejectSubmit");
  btn.disabled = true;
  try {
    const { ok, data } = await apiFetch(`/admin/events/${encodeURIComponent(rejectingId)}/review`, { method: 'POST', body: JSON.stringify({ action: 'reject', reason }) });
    if (!ok) { err.textContent = data.message || "Couldn't save the decision."; err.classList.remove("hidden"); return; }
    closeRejectModal();
    showToast(`"${data.title}" was not approved. The department head can see your reason.`);
    await loadAdminData();
  } catch (e2) {
    err.textContent = "Couldn't reach the server. Please try again.";
    err.classList.remove("hidden");
  } finally {
    btn.disabled = false;
  }
}

// =============================================================================
// 5. PARTICIPANT LIST + CSV DOWNLOAD (the "Attendees" button)
// =============================================================================

let attendeesCache = { event: null, list: [] };

async function openAttendeesModal(id) {
  const evt = findEvent(id);
  if (!evt) return;
  attendeesCache = { event: evt, list: [] };
  document.getElementById("attendeesTitle").textContent = evt.title;
  document.getElementById("attendeesSub").textContent = `${evt.date} • ${evt.venue}` + (isDeptHead() ? ` • ${activeUser.dept} students only` : '');
  document.getElementById("attendeesCount").textContent = '';
  document.getElementById("attendeesCsvBtn").disabled = true;
  const list = document.getElementById("attendeesList");
  list.innerHTML = emptyState("Loading…");
  document.getElementById("attendeesModal").classList.remove("hidden");
  refreshIcons();
  try {
    const { ok, data } = await apiFetch(`/admin/events/${encodeURIComponent(id)}/attendees`);
    if (!ok) { list.innerHTML = emptyState(data.message || "Couldn't load the participant list."); return; }
    attendeesCache.list = data;
    document.getElementById("attendeesDept").value = 'all';
    renderAttendees();
  } catch (e) {
    list.innerHTML = emptyState("Couldn't reach the server.");
  }
}

const NO_DEPT = 'No department';
const deptOf = (st) => (st.dept || '').trim() || NO_DEPT;
const shortTime = (v) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

// Draws the participant list: attendance per department, then the students
// (grouped by department), each with Check in / Undo.
function renderAttendees() {
  const { event: evt, list: data } = attendeesCache;
  const box = document.getElementById("attendeesList");
  if (!evt || !box) return;
  const select = document.getElementById("attendeesDept");
  const chosen = select.value || 'all';

  // Departments in this event, A–Z
  const depts = {};
  data.forEach(st => {
    const d = deptOf(st);
    depts[d] = depts[d] || { registered: 0, came: 0 };
    depts[d].registered++;
    if (st.checkedInAt) depts[d].came++;
  });
  const names = Object.keys(depts).sort((a, b) => (a === NO_DEPT) - (b === NO_DEPT) || a.localeCompare(b));
  select.innerHTML = `<option value="all">All departments (${data.length})</option>` +
    names.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)} (${depts[d].registered})</option>`).join('');
  select.value = names.includes(chosen) ? chosen : 'all';
  const dept = select.value;

  const total = Number(evt.seats) || 0;
  const came = data.filter(st => st.checkedInAt).length;
  const toCheck = data.filter(st => st.paymentStatus === 'submitted').length;
  document.getElementById("attendeesCount").textContent = (isDeptHead()
    ? `${data.length} registered from your department • ${came} checked in`
    : `${data.length} of ${total} seats taken • ${came} checked in`)
    + (isPaid(evt) ? ` • ${data.filter(st => st.paymentStatus === 'paid').length} paid${toCheck ? ` • ${toCheck} receipt${toCheck === 1 ? '' : 's'} to check` : ''}` : '');

  // Attendance per department (click a row to show only that department)
  document.getElementById("attendeesDeptSummary").innerHTML = names.length ? `
    <table class="dept-table">
      <thead><tr><th>Department</th><th>Registered</th><th>Checked in</th><th>Attendance</th></tr></thead>
      <tbody>${names.map(d => {
        const r = depts[d], pct = r.registered ? Math.round(r.came / r.registered * 100) : 0;
        return `<tr class="${d === dept ? 'active' : ''}" data-dept="${escapeHtml(d)}">
          <td>${escapeHtml(d)}</td><td>${r.registered}</td><td>${r.came}</td>
          <td><div class="dept-bar"><div style="width:${pct}%"></div></div><span>${pct}%</span></td></tr>`;
      }).join('')}</tbody>
    </table>` : '';

  const shown = data.map((st, i) => ({ st, n: i + 1 })).filter(({ st }) => dept === 'all' || deptOf(st) === dept);
  document.getElementById("attendeesCsvBtn").disabled = !shown.length;
  if (!shown.length) { box.innerHTML = emptyState("No students have registered yet."); return; }

  const row = ({ st, n }) => `
      <div class="attendee-row">
        <span class="attendee-num">${n}</span>
        <div class="attendee-main">
          <strong>${escapeHtml(st.name || st.email)}</strong>
          <span>${escapeHtml(st.email)}${st.studentId ? ' • ' + escapeHtml(st.studentId) : ''}</span>
          ${st.note ? `<em class="attendee-note">“${escapeHtml(st.note)}”</em>` : ''}
        </div>
        <div class="attendee-side">
          <span class="badge-row">
            ${st.paymentStatus && st.paymentStatus !== 'free' ? `<span class="pay-badge ${escapeHtml(st.paymentStatus)}">${escapeHtml(PAY_LABELS[st.paymentStatus] || st.paymentStatus)}</span>` : ''}
            ${st.checkedInAt ? `<span class="in-badge">✓ In ${escapeHtml(shortTime(st.checkedInAt))}</span>` : ''}
          </span>
          ${st.phone ? `<span class="attendee-phone">${escapeHtml(st.phone)}</span>` : ''}
          ${st.paymentMethod === 'card'
            ? `<span class="attendee-time">Paid by card${st.cardInfo ? ' · ' + escapeHtml(st.cardInfo) : ''}${st.amount ? ' · ₩' + Number(st.amount).toLocaleString('ko-KR') : ''}</span>`
            : (st.paymentRef ? `<span class="attendee-time">Memo ${escapeHtml(st.paymentRef)}${st.amount ? ' · ₩' + Number(st.amount).toLocaleString('ko-KR') : ''}</span>` : '')}
          ${st.registeredAt ? `<span class="attendee-time">${escapeHtml(formatDateTime(st.registeredAt))}</span>` : ''}
          ${attendeeButtons(st)}
        </div>
      </div>`;

  // One heading per department (when all departments are shown)
  const groups = dept === 'all' ? names : [dept];
  box.innerHTML = groups.map(d => {
    const rows = shown.filter(({ st }) => deptOf(st) === d);
    if (!rows.length) return '';
    return `<h4 class="dept-heading">${escapeHtml(d)} <span>${depts[d].came} of ${depts[d].registered} checked in</span></h4>` + rows.map(row).join('');
  }).join('');
  refreshIcons();
}

const PAY_LABELS = { pending: 'Awaiting payment', submitted: 'Receipt to check', paid: 'Paid', rejected: 'Payment rejected' };
const UNPAID_STATUSES = ['pending', 'submitted', 'rejected'];

// Buttons next to a student: payment (paid events) and check-in
function attendeeButtons(st) {
  if (!st.regId) return '';
  const reg = escapeHtml(st.regId);
  const b = [];
  // Department heads: check-in only (payments are main admin only)
  if (isDeptHead()) {
    if (!UNPAID_STATUSES.includes(st.paymentStatus)) b.push(st.checkedInAt
      ? `<button type="button" class="link-btn" data-att="undo" data-reg="${reg}">Undo check-in</button>`
      : `<button type="button" class="btn-gray att-btn" data-att="checkin" data-reg="${reg}">Check in</button>`);
    return b.length ? `<div class="attendee-actions">${b.join('')}</div>` : '';
  }
  if (['submitted', 'rejected'].includes(st.paymentStatus)) b.push(`<button type="button" class="btn-gray att-btn" data-att="receipt" data-reg="${reg}">View receipt</button>`);
  if (UNPAID_STATUSES.includes(st.paymentStatus)) b.push(`<button type="button" class="btn-primary att-btn" data-att="approve" data-reg="${reg}">Approve payment</button>`);
  if (st.paymentStatus === 'submitted') b.push(`<button type="button" class="btn-danger att-btn" data-att="reject" data-reg="${reg}">Reject</button>`);
  if (!UNPAID_STATUSES.includes(st.paymentStatus)) b.push(st.checkedInAt
    ? `<button type="button" class="link-btn" data-att="undo" data-reg="${reg}">Undo check-in</button>`
    : `<button type="button" class="btn-gray att-btn" data-att="checkin" data-reg="${reg}">Check in</button>`);
  return `<div class="attendee-actions">${b.join('')}</div>`;
}

// Click a department row → show only that department
document.addEventListener('click', (e) => {
  const tr = e.target.closest('#attendeesDeptSummary tr[data-dept]');
  if (!tr) return;
  const select = document.getElementById("attendeesDept");
  select.value = select.value === tr.dataset.dept ? 'all' : tr.dataset.dept;
  renderAttendees();
});

// Check in by hand (no phone) or undo
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-att]');
  if (!btn) return;
  const st = attendeesCache.list.find(x => x.regId === btn.dataset.reg);
  if (!st) return;
  const action = btn.dataset.att;

  // View the receipt (it needs the admin login, so it is fetched, then opened)
  if (action === 'receipt') {
    const win = window.open('', '_blank');
    try {
      const res = await fetch(`${API_BASE}/admin/registrations/${encodeURIComponent(st.regId)}/receipt`, { headers: { Authorization: `Bearer ${getToken()}` } });
      if (!res.ok) { if (win) win.close(); return showToast("Couldn't open the receipt.", true); }
      const url = URL.createObjectURL(await res.blob());
      if (win) win.location.href = url; else window.open(url, '_blank');
    } catch (err) {
      if (win) win.close();
      showToast("Couldn't reach the server.", true);
    }
    return;
  }

  let path, body;
  if (action === 'approve') {
    if (!confirm(`Approve the payment of ${st.name || st.email}${st.paymentRef ? ` (memo ${st.paymentRef})` : ''}? Their QR pass will appear and they will get an email.`)) return;
    path = 'payment'; body = { action: 'approve' };
  } else if (action === 'reject') {
    const note = prompt(`Why can't this payment be confirmed? ${st.name || st.email} will see this message.`, 'The amount or the transfer memo does not match. Please check and upload the receipt again.');
    if (note === null) return;
    path = 'payment'; body = { action: 'reject', note };
  } else {
    const undo = action === 'undo';
    if (undo && !confirm(`Undo the check-in of ${st.name || st.email}?`)) return;
    path = 'checkin'; body = { undo };
  }
  btn.disabled = true;
  try {
    const { ok, data } = await apiFetch(`/admin/registrations/${encodeURIComponent(st.regId)}/${path}`, { method: 'POST', body: JSON.stringify(body) });
    if (!ok) return showToast(data.message || "Couldn't save the change.", true);
    if (path === 'payment') {
      st.paymentStatus = data.paymentStatus; st.paidAt = data.paidAt; st.paymentNote = data.paymentNote;
      showToast(data.paymentStatus === 'paid' ? "Payment approved. The student's pass is ready." : 'Payment rejected. The student was told why.');
      apiFetch('/admin/payments/pending').then(r => { if (r.ok) { adminData.pendingPayments = r.data; renderAdminEvents(); refreshIcons(); } });
    } else {
      st.checkedInAt = data.checkedInAt;
    }
    renderAttendees();
  } catch (err) {
    showToast("Couldn't reach the server. Please try again.", true);
  } finally {
    btn.disabled = false;
  }
});

// Download the participant list as a CSV file (opens in Excel / Google Sheets).
// With a department chosen, only that department's list is downloaded.
function downloadAttendeesCsv() {
  const { event, list } = attendeesCache;
  const dept = document.getElementById("attendeesDept").value || 'all';
  const rowsIn = list
    .filter(st => dept === 'all' || deptOf(st) === dept)
    .sort((a, b) => deptOf(a).localeCompare(deptOf(b)));
  if (!event || !rowsIn.length) return;
  const cell = (v) => {
    let t = String(v == null ? '' : v);
    if (/^[=+\-@]/.test(t)) t = "'" + t; // stop spreadsheet formulas
    return '"' + t.replace(/"/g, '""') + '"';
  };
  const rows = [["#", "Department", "Name", "Email", "Student ID", "Phone", "Note", "Registered at", "Payment", "Paid by", "Amount (KRW)", "Transfer memo", "Attended", "Checked in at"]];
  rowsIn.forEach((st, i) => rows.push([i + 1, deptOf(st), st.name, st.email, st.studentId, st.phone, st.note,
    st.registeredAt ? formatDateTime(st.registeredAt) : '', st.paymentStatus === 'free' ? 'Free' : (PAY_LABELS[st.paymentStatus] || ''), st.paymentMethod === 'card' ? 'Card' + (st.cardInfo ? ' (' + st.cardInfo + ')' : '') : (st.paymentMethod === 'transfer' ? 'Bank transfer' : ''), st.amount || '', st.paymentRef || '',
    st.checkedInAt ? 'Yes' : 'No', st.checkedInAt ? formatDateTime(st.checkedInAt) : '']));
  const csv = '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const slug = (t) => String(t).replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
  a.download = `${slug(event.title) || 'event'}${dept === 'all' ? '' : '-' + slug(dept)}-attendance.csv`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

function closeAttendeesModal() {
  document.getElementById("attendeesModal").classList.add("hidden");
}

// =============================================================================
// 6. SENDING UPDATES TO STUDENTS (announcements)
// =============================================================================

async function handleSendUpdate(e) {
  e.preventDefault();
  const errEl = document.getElementById("adminUpdateError");
  errEl.classList.add("hidden");
  const body = {
    title: document.getElementById("updTitle").value.trim(),
    message: document.getElementById("updMessage").value.trim(),
    emailStudents: document.getElementById("updEmail").checked
  };
  const btn = document.getElementById("adminUpdateSubmit");
  btn.disabled = true;
  try {
    const { ok, data } = await apiFetch('/admin/announcements', { method: 'POST', body: JSON.stringify(body) });
    if (!ok) {
      errEl.textContent = data.message || "Couldn't send the update.";
      errEl.classList.remove("hidden");
      return;
    }
    document.getElementById("adminUpdateForm").reset();
    if (body.emailStudents && !data.emailReady) showToast("Update posted, but email isn't set up on the server, so no emails were sent.", true);
    else showToast(data.emailed
      ? `Update sent to all students. Emailing ${data.emailed} student${data.emailed === 1 ? '' : 's'} now.`
      : "Update sent to all students.");
    await loadAdminData();
  } catch (err) {
    errEl.textContent = "Couldn't reach the server. Please try again.";
    errEl.classList.remove("hidden");
  } finally {
    btn.disabled = false;
  }
}

async function handleDeleteUpdate(id) {
  if (!confirm("Remove this update? Students will no longer see it.")) return;
  try {
    const { ok, data } = await apiFetch(`/admin/announcements/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!ok) return showToast(data.message || "Couldn't remove the update.", true);
    showToast("Update removed.");
    await loadAdminData();
  } catch (e) {
    showToast("Couldn't reach the server. Please try again.", true);
  }
}

// Close the participant list with the Escape key
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeAttendeesModal();
});
