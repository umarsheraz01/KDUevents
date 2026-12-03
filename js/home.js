// =============================================================================
// js/home.js — HOMEPAGE (index.html)
// -----------------------------------------------------------------------------
// 1. Hero video slider           (the full-screen videos at the top)
// 2. Event category filter       (All / Technology / Arts & Culture / …)
// 3. Upcoming events             (the admin's events, loaded live from the database)
// 4. Newsletter sign-up          (email box + "subscribed" pop-up)
// 5. "Coming soon" links         (menu links for pages that don't exist yet)
// 6. Mobile menu button          (☰ / ✕ on phones)
// 7. Featured event              (banner filled from the database + its pop-up)
// 8. Previously on campus        (the 3 newest past events from the database)
//
// Needs js/config.js first (it sets window.KDU_API_BASE = the server address).
// =============================================================================


// =============================================================================
// 1. HERO VIDEO SLIDER
// Each slide shows for 6 seconds, counted from when its video actually starts
// playing (so a slow-loading video is never skipped).
// =============================================================================
document.addEventListener('DOMContentLoaded', () => {
  const slides = document.querySelectorAll('.slide');
  const nextBtn = document.getElementById('nextSlide');
  const prevBtn = document.getElementById('prevSlide');
  let currentSlide = 0;

  const SLIDE_TIME = 6000;  // how long each slide stays
  const MAX_WAIT = 12000;   // move on anyway if a video can't load
  let slideTimer = null;

  // Show one slide, play its video and pause the others
  function showSlide(index) {
    if (slides.length === 0) return;
    slides.forEach(slide => slide.classList.remove('active'));

    if (index >= slides.length) currentSlide = 0;
    else if (index < 0) currentSlide = slides.length - 1;
    else currentSlide = index;

    const activeSlide = slides[currentSlide];
    activeSlide.classList.add('active');

    // Pause videos that are no longer visible, play the active one
    slides.forEach((slide, i) => {
      const v = slide.querySelector('video');
      if (v && i !== currentSlide) v.pause();
    });
    const video = activeSlide.querySelector('video');
    if (video) {
      video.play().catch(err => console.log("Video play delayed:", err));
    }

    // Start downloading the next video so it is ready when its turn comes
    const nextVideo = slides[(currentSlide + 1) % slides.length].querySelector('video');
    if (nextVideo && nextVideo.preload !== 'auto') {
      nextVideo.preload = 'auto';
      nextVideo.load();
    }
  }

  // Start the 6-second timer once the current video is playing
  function scheduleNext() {
    clearTimeout(slideTimer);
    const video = slides[currentSlide] && slides[currentSlide].querySelector('video');
    const startTimer = () => {
      clearTimeout(slideTimer);
      slideTimer = setTimeout(() => goTo(currentSlide + 1), SLIDE_TIME);
    };
    if (!video || (!video.paused && video.readyState >= 3)) return startTimer();
    const thisSlide = currentSlide;
    video.addEventListener('playing', () => { if (currentSlide === thisSlide) startTimer(); }, { once: true });
    slideTimer = setTimeout(() => goTo(currentSlide + 1), MAX_WAIT);
  }

  function goTo(index) {
    showSlide(index);
    scheduleNext();
  }

  // ‹ and › arrow buttons
  if (nextBtn) nextBtn.addEventListener('click', () => goTo(currentSlide + 1));
  if (prevBtn) prevBtn.addEventListener('click', () => goTo(currentSlide - 1));

  // Start with the first video right away
  goTo(0);
});


// =============================================================================
// 2. EVENT CATEGORY FILTER (the tabs above "Upcoming events")
// The grid's data-limit="3" (homepage) shows only the first 3 matching cards;
// the "See all events" button appears when there are more and opens events.html.
// events.html uses the same grid without a limit, so it shows every card.
// =============================================================================
function filterEventCards() {
  const grid = document.getElementById('homeEventsGrid');
  if (!grid) return;
  const active = document.querySelector('.filter-tab.active');
  const filterValue = active ? active.getAttribute('data-filter') : 'all';
  const limit = Number(grid.dataset.limit) || Infinity;

  // Categories that have their own tab; "Other" also catches every category without one
  const tabKeys = [...document.querySelectorAll('.filter-tab')].map(t => t.getAttribute('data-filter')).filter(k => k !== 'all' && k !== 'other');

  // Look up the cards every time: some are loaded from the server after the page opens
  let matched = 0;
  grid.querySelectorAll('.event-card').forEach(card => {
    // data-category can hold several keys separated by spaces ("technology academic")
    const keys = (card.getAttribute('data-category') || '').split(/\s+/).filter(Boolean);
    const matches = filterValue === 'all'
      || keys.includes(filterValue)
      || (filterValue === 'other' && !keys.some(k => tabKeys.includes(k)));
    if (matches) matched++;
    card.classList.toggle('hidden', !matches || matched > limit);
  });

  const seeAll = document.getElementById('seeAllEvents');
  if (seeAll) seeAll.hidden = matched <= limit;
  const empty = document.getElementById('eventsEmpty');
  if (empty) empty.hidden = matched > 0 || !grid.dataset.loaded; // wait until the cards have loaded
}

document.addEventListener('DOMContentLoaded', () => {
  const filterTabs = document.querySelectorAll('.filter-tab');
  filterTabs.forEach(tab => {
    tab.addEventListener('click', function () {
      filterTabs.forEach(t => t.classList.remove('active'));
      this.classList.add('active');
      filterEventCards();
    });
  });
  filterEventCards();
});


// =============================================================================
// 3. UPCOMING EVENTS FROM THE DATABASE
// The events the admin manages in the portal are the source of truth: when the
// server answers, its upcoming events REPLACE the cards written in index.html.
// The hand-written cards are only a fallback for when the server can't be reached.
//
// An event counts as "past" as soon as its start date & time has passed
// (the same rule the server uses for the archive and for closing registration).
// While the page stays open, a card is removed the moment its event starts and
// "Previously on campus" is refreshed; the list is also re-checked every
// 2 minutes so events the admin adds or edits show up without a reload.
// =============================================================================
const KDU_HOME = {
  esc: (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
  origin: () => (window.KDU_API_BASE || '').replace(/\/api\/?$/, ''),
  // When an event starts (ms), from startsAt or the older "date" text
  startTime: (e) => new Date(e.startsAt || e.date).getTime(),
  // Called when an event moves to the past (set by section 8 on the homepage)
  onEventEnded: null
};

document.addEventListener('DOMContentLoaded', () => {
  const grid = document.getElementById('homeEventsGrid');
  if (!grid || !window.KDU_API_BASE) return;
  const esc = KDU_HOME.esc;
  const time = KDU_HOME.startTime;

  // Uploaded banners are stored on the server as "/api/images/<id>"
  const imageUrl = (src) => !src ? 'assets/WhatsApp Image 2026-10-12 at 11.01.35.jpeg' : (String(src).startsWith('/api/images/') ? KDU_HOME.origin() + src : src);
  // Category name -> filter tab key (data-filter="…").
  // An event can have several categories separated by commas, e.g. "Technology, Academic":
  // it then gets several keys ("technology academic") and shows under each tab.
  const oneKey = (c) => ({ 'Technology': 'technology', 'Arts & Culture': 'arts', 'Entrepreneurship': 'entrepreneurship', 'Sports': 'sports', 'Academic': 'academic', 'Other': 'other' }[c] || String(c || 'other').toLowerCase().replace(/[^a-z]+/g, '-'));
  const categoryList = (c) => String(c || '').split(',').map(x => x.trim()).filter(Boolean);
  const categoryKey = (c) => (categoryList(c).length ? categoryList(c) : ['other']).map(oneKey).join(' ');

  const done = () => { grid.dataset.loaded = '1'; filterEventCards(); };
  let shownFromServer = false; // false while the hand-written fallback cards are showing
  let lastSignature = '';

  // Server unreachable on first load: keep the hand-written cards (events.html copies them from index.html)
  async function showFallbackCards() {
    if (grid.dataset.importFrom) {
      try {
        const html = await (await fetch(grid.dataset.importFrom)).text();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        doc.querySelectorAll('#homeEventsGrid .event-card').forEach(card => grid.appendChild(document.importNode(card, true)));
      } catch (err) { /* homepage could not be read */ }
    }
    done();
  }

  // One card per event (same design as the cards written in index.html)
  function cardHtml(e) {
    const d = new Date(e.startsAt || e.date);
    const valid = !isNaN(d.getTime());
    const day = valid ? String(d.getDate()).padStart(2, '0') : '--';
    const month = valid ? d.toLocaleString('en-US', { month: 'short' }) : '';
    const hm = (x) => x.toLocaleString('en-US', { hour: 'numeric', minute: '2-digit' });
    const end = e.endsAt ? new Date(e.endsAt) : null;
    // "10:00 AM — 4:00 PM" when the admin gave an end time, otherwise just the start
    const clock = valid ? hm(d) + (end && !isNaN(end.getTime()) ? ' — ' + hm(end) : '') : esc(e.date);
    const left = Math.max(0, (Number(e.seats) || 0) - (Number(e.registeredCount) || 0));
    return `
      <div class="event-card${e.featured ? ' is-featured' : ''}" data-category="${esc(categoryKey(e.category))}" data-starts="${valid ? d.getTime() : ''}">
          <div class="event-card-img-container">
              <img src="${esc(imageUrl(e.image))}" alt="${esc(e.title)}" loading="lazy">
              ${e.featured ? '<span class="featured-flag">★ Featured</span>' : ''}
              <div class="date-badge"><span class="day">${day}</span><span class="month">${esc(month)}</span></div>
          </div>
          <div class="event-card-body">
              <span class="card-category">${esc(categoryList(e.category).join(' · '))}</span>
              <h3 class="card-title">${esc(e.title)}</h3>
              <div class="card-divider"></div>
              <div class="card-info-list">
                  <span><i class="fa-regular fa-clock"></i> ${esc(clock)}</span>
                  <span><i class="fa-solid fa-location-dot"></i> ${esc(e.venue)}</span>
              </div>
              <div class="card-footer-flex">
                  <span class="spots-left">${Number(e.price) > 0 ? '₩' + Number(e.price).toLocaleString('ko-KR') + ' · ' : ''}${left > 0 ? left + ' spot' + (left === 1 ? '' : 's') + ' left' : 'Fully booked'}</span>
                  <a href="login.html?event=${encodeURIComponent(e._id)}" target="_blank" rel="noopener noreferrer" class="view-event-link">${left > 0 ? 'Register' : 'View'} <i class="fa-solid fa-arrow-right"></i></a>
              </div>
          </div>
      </div>`;
  }

  // Loads the events from the server and shows the upcoming ones
  async function loadUpcoming() {
    let events;
    try {
      const res = await fetch(`${window.KDU_API_BASE}/events`);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      events = await res.json();
      if (!Array.isArray(events)) throw new Error('Bad response');
    } catch (err) {
      // First load: show the fallback cards. Later refreshes: keep what is on screen.
      if (!shownFromServer && !grid.dataset.loaded) showFallbackCards();
      return;
    }

    // Only events that haven't started yet (past ones are in the archive), soonest first.
    // The homepage shows 3 of them; "See all events" opens events.html with the rest.
    const now = Date.now();
    events = events.filter(e => !(time(e) <= now)).sort((a, b) => (time(a) || 0) - (time(b) || 0));

    // The featured (main) event: on the homepage it has its own big banner, so it
    // isn't repeated in this list. On events.html (no banner) it comes first, highlighted.
    if (document.getElementById('featured-event')) events = events.filter(e => !e.featured);
    else events.sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0));

    // Redraw only when something changed (avoids the images flickering)
    const signature = JSON.stringify(events);
    if (shownFromServer && signature === lastSignature) return;
    lastSignature = signature;
    shownFromServer = true;

    // Show exactly what the admin has published (replaces the hand-written cards)
    grid.innerHTML = events.map(cardHtml).join('');
    done(); // re-apply the selected filter tab (and the 3-card limit)
  }

  // Removes cards whose event has started, so they move to the past straight away
  function removeStartedEvents() {
    if (!shownFromServer) return;
    const now = Date.now();
    let removed = 0;
    grid.querySelectorAll('.event-card[data-starts]').forEach(card => {
      const starts = Number(card.dataset.starts);
      if (starts && starts <= now) { card.remove(); removed++; }
    });
    if (!removed) return;
    lastSignature = ''; // next refresh redraws from the server
    filterEventCards();  // the next upcoming event fills the free slot
    if (typeof KDU_HOME.onEventEnded === 'function') KDU_HOME.onEventEnded();
  }

  loadUpcoming();
  setInterval(removeStartedEvents, 10 * 1000);  // every 10 seconds (no server call)
  setInterval(loadUpcoming, 2 * 60 * 1000);     // every 2 minutes (picks up admin changes)
  // Coming back to the tab: check straight away
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { removeStartedEvents(); loadUpcoming(); }
  });
});


// =============================================================================
// 4. NEWSLETTER SIGN-UP
// Sends the email to the server (POST /api/subscribe), which saves it and sends
// the welcome email, then shows the result in a small pop-up.
// =============================================================================
document.addEventListener('DOMContentLoaded', () => {
  const subscribeForm = document.getElementById('subscribeForm');
  const emailInput = document.getElementById('subscriberEmail');

  // Pop-up elements
  const modalOverlay = document.getElementById('sub-modal-overlay');
  const modalTitle = document.getElementById('modal-title');
  const modalMessage = document.getElementById('modal-message');
  const modalCloseBtn = document.getElementById('modal-close-btn');

  function showModal(title, text, isError = false) {
    modalTitle.textContent = title;
    modalMessage.textContent = text;
    modalOverlay.classList.add('active');
  }

  function hideModal() {
    modalOverlay.classList.remove('active');
  }

  if (modalCloseBtn) modalCloseBtn.addEventListener('click', hideModal);
  if (modalOverlay) {
    // Clicking the dark background also closes the pop-up
    modalOverlay.addEventListener('click', (e) => {
      if (e.target === modalOverlay) hideModal();
    });
  }

  if (subscribeForm) {
    subscribeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = emailInput.value;
      const btn = subscribeForm.querySelector('button[type="submit"]');
      if (btn.disabled) return; // already sending
      const btnHtml = btn.innerHTML;
      btn.disabled = true;
      btn.textContent = 'Subscribing…';

      try {
        const response = await fetch(`${window.KDU_API_BASE}/subscribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email })
        });
        const data = await response.json();

        if (response.ok) {
          showModal('Subscribed Successfully! 🎉', 'Check your inbox for your official KDU Events welcome email.');
          emailInput.value = ''; // clear the input field
        } else {
          showModal('Notice', data.message || 'This email is already on our list!', true);
        }
      } catch (err) {
        showModal('Connection Error', 'Subscriptions are unavailable right now. Please try again later.', true);
      } finally {
        btn.disabled = false;
        btn.innerHTML = btnHtml;
      }
    });
  }
});


// =============================================================================
// 5. "COMING SOON" LINKS (menu items for pages that don't exist yet)
// =============================================================================
document.querySelectorAll('.coming-soon').forEach(link => {
  link.addEventListener('click', e => e.preventDefault());
});


// =============================================================================
// 5b. SERVICES DROPDOWN — opens/closes on click or tap (hover also works on desktop)
// =============================================================================
document.querySelectorAll('.nav-dropdown').forEach(dropdown => {
  const trigger = dropdown.querySelector('.dropdown-trigger');
  if (!trigger) return;
  trigger.setAttribute('role', 'button');
  trigger.setAttribute('aria-haspopup', 'true');
  trigger.setAttribute('aria-expanded', 'false');

  trigger.addEventListener('click', e => {
    e.preventDefault();               // the trigger is href="#": don't jump to the top
    e.stopPropagation();
    const isOpen = dropdown.classList.toggle('open');
    trigger.setAttribute('aria-expanded', String(isOpen));
  });
});

// Close any open dropdown when clicking elsewhere or pressing Esc
function closeDropdowns() {
  document.querySelectorAll('.nav-dropdown.open').forEach(d => {
    d.classList.remove('open');
    const t = d.querySelector('.dropdown-trigger');
    if (t) t.setAttribute('aria-expanded', 'false');
  });
}
document.addEventListener('click', e => {
  if (!e.target.closest('.nav-dropdown')) closeDropdowns();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeDropdowns();
});


// =============================================================================
// 6. MOBILE MENU BUTTON (☰ opens the menu, ✕ closes it)
// =============================================================================
document.addEventListener('DOMContentLoaded', () => {
  const hamburgerBtn = document.getElementById('hamburgerBtn');
  const mainNav = document.getElementById('mainNav');
  const hamburgerIcon = document.getElementById('hamburgerIcon');

  if (hamburgerBtn && mainNav) {
    hamburgerBtn.addEventListener('click', () => {
      mainNav.classList.toggle('active');

      // Switch the icon between bars (fa-bars) and close 'X' (fa-xmark)
      if (mainNav.classList.contains('active')) {
        hamburgerIcon.classList.remove('fa-bars');
        hamburgerIcon.classList.add('fa-xmark');
      } else {
        hamburgerIcon.classList.remove('fa-xmark');
        hamburgerIcon.classList.add('fa-bars');
      }
    });
  }
});


// =============================================================================
// 7. FEATURED EVENT POP-UP
// The arrow on the featured event banner opens a pop-up with the event's
// details. "Register for this event" takes the visitor to the portal sign-in.
// Closes with the ✕ button, the Escape key, or a click on the dark background.
// =============================================================================
document.addEventListener('DOMContentLoaded', () => {
  const openBtn = document.getElementById('featuredOpenBtn');
  const overlay = document.getElementById('featured-modal-overlay');
  const closeBtn = document.getElementById('featuredCloseBtn');
  if (!openBtn || !overlay) return;

  function openPopup(e) {
    e.preventDefault();
    overlay.classList.add('active');
    overlay.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden'; // stop the page scrolling behind it
    if (closeBtn) closeBtn.focus();
  }

  function closePopup() {
    overlay.classList.remove('active');
    overlay.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    openBtn.focus();
  }

  openBtn.addEventListener('click', openPopup);
  if (closeBtn) closeBtn.addEventListener('click', closePopup);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closePopup();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && overlay.classList.contains('active')) closePopup();
  });
});

// -----------------------------------------------------------------------------
// 7b. FEATURED EVENT FROM THE DATABASE
// The banner shows the upcoming event the admin ticked "Feature this event on
// the homepage" (admin portal → Manage events). Register opens that event in
// the portal. No featured upcoming event → the banner is hidden. Server
// unreachable → the text written in index.html stays.
// Re-checked every 2 minutes, and hidden as soon as the event starts.
// -----------------------------------------------------------------------------
document.addEventListener('DOMContentLoaded', () => {
  const wrap = document.getElementById('featured-event');
  if (!wrap || !window.KDU_API_BASE) return;
  const esc = KDU_HOME.esc;
  const set = (id, fn) => { const el = document.getElementById(id); if (el) fn(el); };
  const imageUrl = (src) => !src ? 'assets/WhatsApp Image 2026-10-12 at 11.01.35.jpeg' : (String(src).startsWith('/api/images/') ? KDU_HOME.origin() + src : src);
  let shown = null; // the featured event on screen

  function show(e) {
    shown = e;
    const d = new Date(e.startsAt || e.date);
    const valid = !isNaN(d.getTime());
    const end = e.endsAt ? new Date(e.endsAt) : null;
    const hm = (x) => x.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    const cats = String(e.category || '').split(',').map(c => c.trim()).filter(Boolean).join(' · ');
    const left = Math.max(0, (Number(e.seats) || 0) - (Number(e.registeredCount) || 0));

    set('featuredImg', el => { el.src = imageUrl(e.image); el.alt = e.title || ''; });
    set('featuredDate', el => { el.textContent = valid ? d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : (e.date || ''); });
    set('featuredVenue', el => { el.textContent = e.venue || ''; });
    set('featuredTitle', el => { el.textContent = e.title || ''; });

    set('featuredModalImg', el => { el.src = imageUrl(e.image); el.alt = e.title || ''; });
    set('featuredModalBadge', el => { el.textContent = 'Featured Event' + (cats ? ' · ' + cats : ''); });
    set('featured-modal-title', el => { el.textContent = e.title || ''; });
    set('featuredModalDesc', el => { el.textContent = e.description || ''; });
    set('featuredModalFacts', el => {
      el.innerHTML = [
        valid && `<li><i class="fa-regular fa-calendar"></i> ${esc(d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))}</li>`,
        valid && `<li><i class="fa-regular fa-clock"></i> ${esc(hm(d) + (end && !isNaN(end.getTime()) ? ' – ' + hm(end) : ''))}</li>`,
        e.venue && `<li><i class="fa-solid fa-location-dot"></i> ${esc(e.venue)}</li>`,
        e.dept && `<li><i class="fa-solid fa-building-columns"></i> ${esc(e.dept)}</li>`,
        `<li><i class="fa-solid fa-users"></i> ${left > 0 ? left + ' spot' + (left === 1 ? '' : 's') + ' left' : 'Fully booked'}</li>`,
        `<li><i class="fa-solid fa-ticket"></i> ${Number(e.price) > 0 ? '₩' + esc(Number(e.price).toLocaleString('ko-KR')) + ' (pay by bank transfer after registering)' : 'Free'}</li>`
      ].filter(Boolean).join('');
    });
    set('featuredRegister', el => { el.href = 'login.html?event=' + encodeURIComponent(e._id); });
    wrap.hidden = false;
  }

  function hide() {
    shown = null;
    wrap.hidden = true;
  }

  async function loadFeatured() {
    let events;
    try {
      const res = await fetch(`${window.KDU_API_BASE}/events`);
      if (!res.ok) return;
      events = await res.json();
      if (!Array.isArray(events)) return;
    } catch (err) {
      return; // server unreachable: keep what is on screen
    }
    const now = Date.now();
    const featured = events
      .filter(e => e.featured && !(KDU_HOME.startTime(e) <= now))
      .sort((a, b) => KDU_HOME.startTime(a) - KDU_HOME.startTime(b))[0];
    featured ? show(featured) : hide();
  }

  loadFeatured();
  setInterval(loadFeatured, 2 * 60 * 1000);
  // Hide the banner once the featured event has started
  setInterval(() => { if (shown && KDU_HOME.startTime(shown) <= Date.now()) hide(); }, 10 * 1000);
});


// =============================================================================
// 8. SMOOTH SCROLL FOR NAV LINKS
// Clicking "Upcoming", "Past Event", "About us" (navbar, footer, buttons) glides
// down to the section instead of jumping, stopping just below the sticky header.
// =============================================================================
document.addEventListener('click', (e) => {
  const link = e.target.closest('a[href^="#"]');
  if (!link || e.defaultPrevented) return;
  // Links that open a dropdown or pop-up handle themselves
  if (link.classList.contains('dropdown-trigger') || link.getAttribute('role') === 'button') return;

  const id = link.getAttribute('href').slice(1);
  const target = id ? document.getElementById(id) : null;
  if (id && !target) return;
  e.preventDefault();

  const header = document.querySelector('header');
  const offset = header ? header.offsetHeight + 16 : 0;
  const top = target ? target.getBoundingClientRect().top + window.scrollY - offset : 0;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top, behavior: reduceMotion ? 'auto' : 'smooth' });
  history.replaceState(null, '', id ? '#' + id : location.pathname + location.search);

  // Highlight the clicked navbar item
  if (link.closest('#mainNav')) {
    document.querySelectorAll('#mainNav a.active').forEach(a => a.classList.remove('active'));
    link.classList.add('active');
  }

  // On phones, close the menu after choosing a section
  const mainNav = document.getElementById('mainNav');
  const icon = document.getElementById('hamburgerIcon');
  if (mainNav && mainNav.classList.contains('active') && link.closest('#mainNav')) {
    mainNav.classList.remove('active');
    if (icon) { icon.classList.remove('fa-xmark'); icon.classList.add('fa-bars'); }
  }
});


// =============================================================================
// 8. PREVIOUSLY ON CAMPUS
// Shows the 3 newest past events from the database (GET /api/events/past?limit=3).
// "View archive" opens past-events.html, which shows all of them.
// If the server can't be reached, the cards written in index.html stay.
// Refreshed when an upcoming event starts (section 3) and every 2 minutes.
// =============================================================================
document.addEventListener('DOMContentLoaded', () => {
  const grid = document.getElementById('homeArchiveGrid');
  if (!grid || !window.KDU_API_BASE) return;
  const esc = KDU_HOME.esc;
  const imageUrl = (src) => !src ? 'assets/logo.svg' : (String(src).startsWith('/api/images/') ? KDU_HOME.origin() + src : src);
  let lastSignature = '';

  async function loadArchive() {
    try {
      const res = await fetch(`${window.KDU_API_BASE}/events/past?limit=3`);
      if (!res.ok) return;
      const events = await res.json();
      if (!Array.isArray(events) || !events.length) return;
      const signature = JSON.stringify(events);
      if (signature === lastSignature) return; // nothing changed
      lastSignature = signature;

      grid.innerHTML = events.map(e => {
        const d = new Date(e.startsAt || e.date);
        const when = isNaN(d.getTime()) ? esc(e.date) : d.toLocaleDateString('en-US', { month: 'long', day: '2-digit' });
        const people = Number(e.attendees) || Number(e.registeredCount) || 0;
        return `
            <a class="archive-card" href="past-events.html" style="text-decoration:none">
                <div class="archive-img">
                    <img src="${esc(imageUrl(e.image))}" alt="${esc(e.title)}" loading="lazy">
                </div>
                <h3 class="archive-title">${esc(e.title)}</h3>
                <p class="archive-meta">${when}${people ? ` &bull; ${people} attendees` : ''}</p>
            </a>`;
      }).join('');
    } catch (err) {
      // Server unreachable: the cards on screen stay
    }
  }

  KDU_HOME.onEventEnded = loadArchive;
  loadArchive();
  setInterval(loadArchive, 2 * 60 * 1000);
});
