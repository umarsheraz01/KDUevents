// =============================================================================
// js/pwa.js — "INSTALL THE APP" (loaded on every page)
// -----------------------------------------------------------------------------
//   • registers the service worker (sw.js) so the site can be installed as an
//     app and opens even without internet
//   • Android / Chrome / Edge / Samsung Internet: shows an "Install app" bar
//     that opens the browser's own install window
//   • iPhone / iPad (Safari): shows how to do it by hand (Share → Add to Home Screen)
//   • the bar only appears on student pages, never inside the installed app,
//     and "Not now" hides it for 14 days
//   • inside the installed app, links that would open a new browser tab open
//     inside the app instead
// =============================================================================
(function () {
  if (!('serviceWorker' in navigator)) return;

  window.addEventListener('load', function () {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  });

  var DISMISS_KEY = 'kdu-install-dismissed';
  var HIDE_DAYS = 14;
  var STAFF_PAGES = /(admin-portal|verify)\.html$/i;

  var isStandalone = function () {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  };
  var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var isIOSSafari = isIOS && !/crios|fxios|edgios/i.test(navigator.userAgent);

  var recentlyDismissed = function () {
    try {
      var at = Number(localStorage.getItem(DISMISS_KEY)) || 0;
      return Date.now() - at < HIDE_DAYS * 864e5;
    } catch (e) { return false; }
  };
  var canShowBar = function () {
    return !isStandalone() && !STAFF_PAGES.test(location.pathname) && !recentlyDismissed();
  };

  // ---------- inside the installed app: keep same-site links inside the app ----------
  if (isStandalone()) {
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[target="_blank"]');
      if (a && a.origin === location.origin) a.removeAttribute('target');
    }, true);
  }

  // ---------- the install bar ----------
  var bar = null;
  var addStyles = function () {
    if (document.getElementById('kduInstallStyles')) return;
    var css =
      '.kdu-install{position:fixed;left:12px;right:12px;bottom:12px;z-index:9999;max-width:460px;margin:0 auto;' +
      'display:flex;align-items:center;gap:12px;padding:12px 14px;border-radius:16px;background:#0B192C;color:#fff;' +
      'box-shadow:0 10px 30px rgba(0,0,0,.35);font-family:"Plus Jakarta Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;' +
      'animation:kduInstallIn .3s ease-out}' +
      '@keyframes kduInstallIn{from{transform:translateY(20px);opacity:0}to{transform:none;opacity:1}}' +
      '.kdu-install img{width:44px;height:44px;border-radius:10px;background:#fff;flex-shrink:0}' +
      '.kdu-install-text{flex:1;min-width:0;font-size:.85rem;line-height:1.4}' +
      '.kdu-install-text strong{display:block;font-size:.95rem}' +
      '.kdu-install-text span{color:#b8c2d3}' +
      '.kdu-install-go{background:#ff3b30;color:#fff;border:0;border-radius:999px;padding:9px 16px;font:inherit;font-weight:700;font-size:.85rem;cursor:pointer;white-space:nowrap}' +
      '.kdu-install-go:hover{background:#e03228}' +
      '.kdu-install-x{background:none;border:0;color:#b8c2d3;font-size:1.3rem;line-height:1;padding:4px;cursor:pointer}' +
      '.kdu-install-ios{display:inline-block;width:14px;height:14px;vertical-align:-2px}';
    var style = document.createElement('style');
    style.id = 'kduInstallStyles';
    style.textContent = css;
    document.head.appendChild(style);
  };

  var hideBar = function (remember) {
    if (remember) { try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch (e) {} }
    if (bar) { bar.remove(); bar = null; }
  };

  var showBar = function (message, buttonLabel, onButton) {
    if (bar || !canShowBar()) return;
    addStyles();
    bar = document.createElement('div');
    bar.className = 'kdu-install';
    bar.setAttribute('role', 'dialog');
    bar.setAttribute('aria-label', 'Install the KDU Events app');
    bar.innerHTML =
      '<img src="assets/icons/icon-192.png" alt="">' +
      '<div class="kdu-install-text"><strong>KDU Events app</strong><span>' + message + '</span></div>' +
      (buttonLabel ? '<button type="button" class="kdu-install-go">' + buttonLabel + '</button>' : '') +
      '<button type="button" class="kdu-install-x" aria-label="Not now">&times;</button>';
    bar.querySelector('.kdu-install-x').addEventListener('click', function () { hideBar(true); });
    if (buttonLabel) bar.querySelector('.kdu-install-go').addEventListener('click', onButton);
    document.body.appendChild(bar);
  };

  // Android / Chrome / Edge: the browser says the site can be installed
  var installPrompt = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    installPrompt = e;
    showBar('Quick access to events and your QR passes.', 'Install', function () {
      if (!installPrompt) return hideBar(false);
      installPrompt.prompt();
      installPrompt.userChoice.then(function (choice) {
        hideBar(choice.outcome !== 'accepted');
        installPrompt = null;
      });
    });
  });
  window.addEventListener('appinstalled', function () { hideBar(false); installPrompt = null; });

  // iPhone / iPad: Safari has no install window, so explain the two taps
  if (isIOSSafari) {
    window.addEventListener('load', function () {
      var shareIcon = '<svg class="kdu-install-ios" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';
      setTimeout(function () {
        showBar('Tap ' + shareIcon + ' Share, then <b>Add to Home Screen</b>.', '', null);
      }, 1500);
    });
  }
})();
