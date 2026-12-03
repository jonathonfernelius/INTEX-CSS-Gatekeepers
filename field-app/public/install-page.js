// The install page (install.html): one Install button, and steps under
// "Need help installing?" for the phone and browser in use.

(function () {
  'use strict';

  var $ = function (sel) { return document.querySelector(sel); };

  // The service worker makes the app installable and ready to work offline.
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});

  var toastTimer;
  function toast(message) {
    $('#toast-text').textContent = message;
    $('#toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { $('#toast').hidden = true; }, 4000);
  }
  $('#toast').addEventListener('click', function () { clearTimeout(toastTimer); $('#toast').hidden = true; });

  var MENU = '<svg class="inline-icon" width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-label="three dots"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>';

  function helpSteps() {
    var items;
    $('#copy-for-chrome').hidden = true;
    if (SrcaInstall.isAndroid && !SrcaInstall.isChrome) {
      items = ['Tap <strong>Copy link</strong>.', 'Open <strong>Chrome</strong> and paste the link.', 'Tap <strong>Install</strong>.'];
      $('#copy-for-chrome').hidden = false;
    } else if (SrcaInstall.isIOS) {
      items = ['Open this page in <strong>Safari</strong>.', 'Tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.', 'Tap <strong>Add</strong>.'];
    } else {
      items = ['Tap the menu ' + MENU + ' at the top right of Chrome.', 'Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.', 'Tap <strong>Install</strong>.'];
    }
    var list = $('#manual-steps');
    list.textContent = '';
    items.forEach(function (html) {
      var li = document.createElement('li');
      li.innerHTML = html; // fixed text above, never user input
      list.appendChild(li);
    });
  }

  function render() {
    var installed = SrcaInstall.isInstalledApp() || (SrcaInstall.wasInstalled() && !SrcaInstall.canPrompt());
    $('#state-installed').hidden = !installed;
    $('#state-ready').hidden = installed;
    $('#help').hidden = installed;
  }

  // Install: Chrome's own dialog when it allows it, otherwise open the help.
  $('#install-btn').addEventListener('click', async function () {
    var outcome = await SrcaInstall.prompt();
    if (outcome === 'accepted') toast('Installing…');
    if (outcome === 'unavailable') {
      $('#help').open = true;
      $('#help').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    render();
  });

  $('#copy-for-chrome').addEventListener('click', async function () {
    var link = new URL('install', location.href).href;
    try {
      await navigator.clipboard.writeText(link);
      toast('Link copied.');
    } catch (e) {
      window.prompt('Copy this link:', link);
    }
  });

  // "How to use the app": swipe the screens, or use Back and Next.
  var track = $('#tour-track');
  if (track) {
    var slides = track.children;
    var current = function () { return Math.round(track.scrollLeft / slides[0].offsetWidth); };
    var dots = $('#tour-dots');
    for (var d = 0; d < slides.length; d++) dots.appendChild(document.createElement('span'));
    var mark = function (i) {
      $('#tour-count').textContent = (i + 1) + ' of ' + slides.length;
      for (var k = 0; k < dots.children.length; k++) dots.children[k].className = k === i ? 'on' : '';
    };
    var target = null; // where a Back/Next tap is heading, while it scrolls
    var update = function () {
      target = null;
      var i = Math.max(0, Math.min(slides.length - 1, current()));
      mark(i);
      $('#tour-prev').disabled = i === 0;
      $('#tour-next').disabled = i === slides.length - 1;
    };
    var go = function (step) {
      var i = Math.max(0, Math.min(slides.length - 1, (target === null ? current() : target) + step));
      target = i;
      mark(i);
      track.scrollTo({ left: slides[i].offsetLeft - track.offsetLeft, behavior: 'smooth' });
    };
    $('#tour-prev').addEventListener('click', function () { go(-1); });
    $('#tour-next').addEventListener('click', function () { go(1); });
    var t;
    track.addEventListener('scroll', function () { clearTimeout(t); t = setTimeout(update, 120); }, { passive: true });
    update();
  }

  helpSteps();
  SrcaInstall.onChange(render);
  render();
})();
