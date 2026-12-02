// Installing SR&C Field on a phone, used by both install.html and the app.
//
// Chrome on Android fires 'beforeinstallprompt' when the app can be
// installed. We keep that event so our own "Install" button can show
// Chrome's install dialog. Other browsers (or a phone where the app is
// already installed) never fire it; the pages then show manual steps.

/* exported SrcaInstall */
var SrcaInstall = (function () {
  'use strict';

  var deferred = null;
  var listeners = [];

  function notify() { listeners.forEach(function (fn) { fn(); }); }

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault(); // show our button instead of Chrome's mini bar
    deferred = e;
    // Chrome only offers this when the app isn't installed (e.g. it was removed).
    try { localStorage.removeItem('srca-installed'); } catch (err) { /* ignore */ }
    notify();
  });

  window.addEventListener('appinstalled', function () {
    deferred = null;
    try { localStorage.setItem('srca-installed', '1'); } catch (err) { /* ignore */ }
    notify();
  });

  return {
    // True when running as the installed app (opened from the home screen).
    isInstalledApp: function () {
      return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    },
    // True once this browser has installed the app.
    wasInstalled: function () {
      try { return localStorage.getItem('srca-installed') === '1'; } catch (err) { return false; }
    },
    // True when we can show Chrome's install dialog right now.
    canPrompt: function () { return !!deferred; },
    // Shows the install dialog. Resolves to 'accepted', 'dismissed' or 'unavailable'.
    prompt: async function () {
      if (!deferred) return 'unavailable';
      var e = deferred;
      deferred = null;
      e.prompt();
      var choice = await e.userChoice;
      notify();
      return choice.outcome;
    },
    onChange: function (fn) { listeners.push(fn); },
    isAndroid: /Android/i.test(navigator.userAgent),
    isIOS: /iPhone|iPad|iPod/i.test(navigator.userAgent),
    // Samsung Internet, Firefox and others: Chrome is the reliable way.
    isChrome: /Chrome\//.test(navigator.userAgent) && !/SamsungBrowser|EdgA|OPR|Firefox|FxiOS|CriOS/i.test(navigator.userAgent),
  };
})();
