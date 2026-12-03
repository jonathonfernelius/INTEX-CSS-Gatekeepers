// SR&C field app: the "step by step" screens, plus "Quick photo".
//
// Screens are picked by the address hash, so the phone's Back button works:
//   #home, #profile, #r/<report id>/<step 1-5>
// A report being written is a "draft". Drafts and their photos are stored on
// the phone (outbox.js) as soon as anything is entered, so a worker can take
// Quick photos at several sites and add the details later, even after the app
// or phone was closed. Saving and sending also live in outbox.js.

(function () {
  'use strict';

  var $ = function (sel) { return document.querySelector(sel); };
  var $$ = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };

  var MAX_PHOTOS = 10;
  var PHOTO_EDGE = 1600; // longest side in pixels after shrinking
  var PHOTO_QUALITY = 0.72;
  var STEPS = 5;
  var ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

  var ICONS = {
    drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    book: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5z"/><path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z"/>',
    case: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
    camera: '<path d="M3 8a2 2 0 0 1 2-2h2l2-2h6l2 2h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="4"/>',
    check: '<path d="M5 12l5 5 9-10"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    alert: '<path d="M12 8v5M12 16.5h.01"/><circle cx="12" cy="12" r="9"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    minus: '<path d="M5 12h14"/>',
    pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
  };

  function icon(name, size, stroke) {
    return '<svg width="' + (size || 22) + '" height="' + (size || 22) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + (stroke || 2) +
      '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[name] + '</svg>';
  }

  var options = null;
  var draft = null;           // the report open in the steps
  var photos = [];            // [{ id, blob, url }] for that report
  var photosBusy = 0;
  var returnToReview = false; // true when "Edit" was tapped on the review screen
  var homeUrls = [];          // thumbnail URLs on the home screen, freed on redraw

  // ---------- Small helpers ----------

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    var b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    var h = Array.from(b, function (x) { return x.toString(16).padStart(2, '0'); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  function isoDate(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function today() { return isoDate(new Date()); }
  function yesterday() { var d = new Date(); d.setDate(d.getDate() - 1); return isoDate(d); }
  function whenFor(iso) { return iso === today() ? 'today' : iso === yesterday() ? 'yesterday' : 'other'; }
  function friendlyDate(iso) {
    if (iso === today()) return 'Today';
    if (iso === yesterday()) return 'Yesterday';
    var d = new Date(iso + 'T12:00:00');
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }
  function friendlyTime(isoStamp) {
    var d = new Date(isoStamp);
    return friendlyDate(isoDate(d)).toLowerCase().replace(/^(\d)/, 'on $1') + ' at ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }

  function placeLabel(p) {
    return p.city === p.province || p.province === 'Honiara' ? p.city : p.city + ', ' + p.province;
  }

  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') node.textContent = attrs[k];
      else if (k === 'html') node.innerHTML = attrs[k]; // only ever our own icon markup
      else if (k === 'class') node.className = attrs[k];
      else node.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) node.appendChild(c); });
    return node;
  }

  function load(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch (e) { return fallback; }
  }
  function store(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage full or blocked */ }
  }

  var toastTimer;
  function toast(message) {
    var t = $('#toast');
    $('#toast-text').textContent = message;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 4000);
  }

  function profile() { return load('srca-profile', null); }
  function activityById(id) { return options.activities.find(function (a) { return a.id === id; }); }
  function activityForEntry(e) {
    return options.activities.find(function (a) { return a.pillar === e.pillar && a.entryType === e.entryType; }) ||
      options.activities.find(function (a) { return a.pillar === e.pillar; }) || options.activities[0];
  }
  // Metric names are what the office system stores, so they never change.
  // Staff see a plainer name for each (options.json "say").
  function say(metric) { return (options.say && options.say[metric]) || metric; }
  function metricsFor(activity) {
    return options.pillars.find(function (p) { return p.name === activity.pillar; }).metrics;
  }

  // Ask Chrome not to clear saved reports when the phone runs low on space.
  function keepStorage() {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  }

  // ---------- Drafts ----------

  function newDraft() {
    var now = new Date().toISOString();
    return { id: uuid(), activityId: null, when: 'today', date: today(), place: null, newPlace: false, counts: {}, note: '', step: 1, startedAt: now, updatedAt: now };
  }

  function saveDraft() {
    if (!draft) return;
    draft.updatedAt = new Date().toISOString();
    Outbox.saveDraft(draft).catch(function () { toast('Could not save. The phone may be full.'); });
  }

  function closeDraft() {
    photos.forEach(function (p) { URL.revokeObjectURL(p.url); });
    photos = [];
    draft = null;
  }

  // Loads a draft and its photos into the steps. Resolves to false if gone.
  async function openDraft(id) {
    if (draft && draft.id === id) return true;
    var d = await Outbox.getDraft(id);
    if (!d) return false;
    closeDraft();
    draft = d;
    photos = (await Outbox.photosFor(id)).map(function (p) { return { id: p.id, blob: p.blob, url: URL.createObjectURL(p.blob) }; });
    return true;
  }

  function stepHash(id, n) { return '#r/' + id + '/' + n; }

  // ---------- Photos ----------

  // Shrinks a camera photo (often 3-6 MB) to a few hundred KB before it is
  // stored or sent. createImageBitmap applies the phone's rotation info.
  async function shrink(file) {
    var bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    var scale = Math.min(1, PHOTO_EDGE / Math.max(bitmap.width, bitmap.height));
    var canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/webp', PHOTO_QUALITY); });
    if (!blob || blob.type !== 'image/webp') {
      blob = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/jpeg', PHOTO_QUALITY); });
    }
    return blob;
  }

  // Shrinks and stores photos for a report. `already` is how many it has.
  // Calls onAdded(photo) for each one saved. Returns how many were saved.
  async function storePhotos(reportId, fileList, already, onAdded) {
    var files = Array.from(fileList);
    var room = MAX_PHOTOS - already;
    if (files.length > room) toast('Only ' + MAX_PHOTOS + ' photos per report.');
    files = files.slice(0, Math.max(0, room));
    var saved = 0;
    for (var i = 0; i < files.length; i++) {
      try {
        var blob = await shrink(files[i]);
        var photo = { id: uuid(), blob: blob, addedAt: Date.now() };
        await Outbox.addPhoto(reportId, photo);
        saved++;
        if (onAdded) onAdded(photo, files[i]);
      } catch (e) {
        toast('Could not save that photo. Try again.');
      }
    }
    if (saved) keepStorage();
    return saved;
  }

  // ---------- Routing ----------

  function go(hash) {
    if (location.hash === hash) route();
    else location.hash = hash;
  }

  async function route() {
    var hash = location.hash.slice(1) || 'home';
    if (!profile()) hash = 'profile';
    var step = new RegExp('^r/(' + ID + ')/([1-5])$').exec(hash);

    $$('.view').forEach(function (v) { v.hidden = true; });
    if (step) {
      if (!(await openDraft(step[1]))) return go('#home'); // already saved or thrown away
      var n = Number(step[2]);
      if (n > 1 && !draft.activityId) n = 1; // can't skip "what did you do"
      showStep(n);
      $('#view-step').hidden = false;
    } else if (hash === 'profile') {
      fillProfile();
      $('#view-profile').hidden = false;
    } else if (hash === 'settings') {
      renderSettings();
      $('#view-settings').hidden = false;
    } else if (hash === 'password') {
      startPassword();
      $('#view-password').hidden = false;
    } else if (hash === 'history') {
      renderHistory();
      $('#view-history').hidden = false;
    } else if (/^sent\//.test(hash)) {
      if (!(await renderSent(hash.slice(5)))) return go('#history');
      $('#view-sent').hidden = false;
    } else {
      returnToReview = false;
      // A report opened and left without anything in it isn't worth keeping.
      if (draft && !draft.activityId && !photos.length) await Outbox.removeDraft(draft.id);
      closeDraft();
      renderHome();
      $('#view-home').hidden = false;
    }
    window.scrollTo(0, 0);
  }

  // ---------- Log in ----------
  // Accounts are made by the office. Logging in needs a connection once; the
  // name, email and role that come back are kept on the phone, so the app
  // works offline afterwards until the person logs out.

  // Fills in the last email used, without wiping anything already typed.
  function fillProfile() {
    var form = $('#profile-form');
    if (!form.email.value) form.email.value = load('srca-last-email', '');
    renderLoginOffline();
  }

  function renderLoginOffline() {
    $('#login-offline').hidden = navigator.onLine;
    $('#login-btn').disabled = !navigator.onLine;
    $('#login-password-field').hidden = signInOptions.emailCode && !passwordEmail;
  }
  var signInOptions = { emailCode: false, password: true };
  var passwordEmail = '';
  async function refreshSignInOptions() {
    if (!navigator.onLine) return;
    try {
      var result = await fetch('api/sign-in-options', { cache: 'no-store' });
      if (!result.ok) return;
      signInOptions = await result.json();
      renderLoginOffline();
      return signInOptions;
    } catch (err) {
      // Keep the existing sign-in choices when the connection drops.
    }
  }
  function showEmailCodeError(message) {
    var box = $('#email-code-error');
    box.textContent = message;
    box.hidden = false;
  }
  function saveProfile(body) {
    store('srca-profile', { name: body.name, email: body.email, role: body.role });
    store('srca-last-email', body.email);
  }
  async function finishEmailCodeLogin() {
    var hash = location.hash;
    if (hash !== '#mfa-complete' && hash !== '#mfa-error') return false;
    localStorage.removeItem('srca-profile');
    if (hash === '#mfa-complete') {
      try {
        var result = await fetch('api/session?mfa=required', { cache: 'no-store' });
        if (result.ok) {
          saveProfile(await result.json());
          history.replaceState(null, '', '#home');
          return true;
        }
      } catch (err) {
        // Keep local drafts and show the sign-in screen.
      }
    }
    showEmailCodeError('Email code sign-in could not be completed. Try again or contact the SR&C office.');
    history.replaceState(null, '', '#profile');
    return true;
  }
  async function verifySavedProfile() {
    if (!profile() || !navigator.onLine) return;
    try {
      var result = await fetch('api/session', { cache: 'no-store' });
      if (result.ok) {
        var activeProfile = await result.json();
        if (profile()?.email === activeProfile.email) {
          saveProfile(activeProfile);
          return;
        }
      } else if (result.status !== 401) {
        return;
      }
      localStorage.removeItem('srca-profile');
      history.replaceState(null, '', '#profile');
    } catch (err) {
      // A dropped connection still allows the saved profile to work offline.
    }
  }
  ['online', 'offline'].forEach(function (type) {
    window.addEventListener(type, function () {
      if (!$('#view-profile').hidden) renderLoginOffline();
      if (type === 'online') refreshSignInOptions();
    });
  });

  // Show/hide for password boxes.
  function eyeToggle(button, inputs) {
    button.addEventListener('click', function () {
      var show = button.getAttribute('aria-pressed') !== 'true';
      button.setAttribute('aria-pressed', String(show));
      button.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      inputs().forEach(function (i) { i.type = show ? 'text' : 'password'; });
    });
  }
  eyeToggle($('#login-eye'), function () { return [$('#profile-form').password]; });

  $('#profile-form').email.addEventListener('input', function () {
    passwordEmail = '';
    $('#profile-form').password.value = '';
    renderLoginOffline();
  });

  $('#profile-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var form = e.target;
    var box = form.querySelector('[data-error]');
    var email = form.email.value.trim().toLowerCase();
    var needsPassword = !signInOptions.emailCode || passwordEmail === email;
    var fail = function (message) { box.textContent = message; box.hidden = false; };
    box.hidden = true;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail('Type your email.');
    if (needsPassword && !form.password.value) return fail('Type your password.');
    if (!navigator.onLine) return fail('You\'re offline. Connect to Wi-Fi or signal to log in.');

    var button = $('#login-btn');
    button.disabled = true;
    button.textContent = 'Logging in…';
    try {
      var res = await fetch('api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email, password: needsPassword ? form.password.value : '' }),
      });
      var body = await res.json().catch(function () { return {}; });
      if (!res.ok) return fail(body.error || 'Could not log in. Try again.');
      if (body.mfaRequired) {
        var start = el('form', { method: 'post', action: '/staff-auth/start/field' });
        start.appendChild(el('input', { type: 'hidden', name: 'email', value: email }));
        document.body.appendChild(start);
        start.submit();
        return;
      }
      if (body.passwordRequired) {
        passwordEmail = email;
        renderLoginOffline();
        form.password.focus();
        return;
      }
      saveProfile(body);
      passwordEmail = '';
      form.password.value = '';
      go('#home');
      sendNow();
    } catch (err) {
      fail('No connection. Check your signal and try again.');
    } finally {
      button.disabled = !navigator.onLine;
      button.textContent = 'Sign in';
    }
  });

  // ---------- Home ----------

  // The chip at the top right: whether the phone has signal.
  function renderNet() {
    var net = $('#net');
    net.innerHTML = navigator.onLine ? icon('check', 14, 3) + ' Online' : icon('x', 14, 3) + ' No signal';
    net.className = 'net ' + (navigator.onLine ? 'online' : 'offline');
  }

  function reportItem(e) {
    var activity = activityForEntry(e);
    var bits = [e.city, friendlyDate(e.date)];
    if (e.photosTotal) bits.push(plural(e.photosTotal, 'photo'));
    var statusText = { waiting: 'Waiting', sending: 'Sending…', sent: 'Sent', failed: 'Not sent' }[e.status];
    if (e.status === 'sending' && e.photosTotal) statusText = 'Sending ' + e.photosSent + '/' + e.photosTotal;
    var statusIcon = { sent: icon('check', 16, 3), waiting: icon('clock', 15, 2.4), sending: icon('clock', 15, 2.4), failed: icon('alert', 15, 2.4) }[e.status];
    var status = el('span', { class: 'status ' + e.status, html: statusIcon }, [document.createTextNode(statusText)]);
    var parts = [
      el('span', { class: 'icon-tile ' + activity.icon, html: icon(activity.icon) }),
      el('div', { class: 'report-main' }, [el('strong', { text: activity.label }), el('span', { text: bits.join(' · ') })]),
      status,
    ];
    if (e.status === 'sent') {
      // Sent reports open to show the whole report.
      if (e.sentAt) status.lastChild.textContent = 'Sent ' + friendlyDate(isoDate(new Date(e.sentAt))).toLowerCase().replace(/^(\d)/, 'on $1');
      return el('li', {}, [el('a', { class: 'report', href: '#sent/' + e.id, 'aria-label': activity.label + ', ' + bits.join(', ') + '. Open report' }, parts)]);
    }
    // Not sent yet: the status sits under the place and date, and the edit
    // and delete icons take the right-hand side.
    parts[1].appendChild(status);
    var item = el('li', { class: 'report pending' }, parts.slice(0, 2));

    // A report that hasn't reached the office yet can be edited or deleted.
    // Once its text has been received, changing it here would leave the
    // office with a different report, so the buttons go away.
    if ((e.status === 'waiting' || e.status === 'failed') && !e.entrySent) {
      var edit = iconButton('pencil', 'Edit this report');
      edit.addEventListener('click', function () { editEntry(e); });
      var del = iconButton('trash', 'Delete this report', true);
      del.addEventListener('click', async function () {
        if (!confirm('Delete this report' + (e.photosTotal ? ' and its ' + plural(e.photosTotal, 'photo') : '') + '? It was not sent, so the office will not see it.')) return;
        if (!(await Outbox.removeEntry(e.id))) toast('It is sending now, so you cannot delete it.');
        else toast('Report deleted.');
      });
      item.appendChild(el('div', { class: 'tools' }, [edit, del]));
    }

    if (e.status === 'failed') {
      var retry = el('button', { type: 'button', class: 'link', text: 'Try again' });
      retry.addEventListener('click', async function () { showSyncResult(await Outbox.retry(e.id)); });
      item.appendChild(el('div', { class: 'problem' }, [el('span', { text: e.error || 'The office could not take this report.' }), retry]));
    }
    return item;
  }

  function iconButton(name, label, danger) {
    return el('button', { type: 'button', class: 'icon-btn' + (danger ? ' danger' : ''), 'aria-label': label, title: label, html: icon(name, 22, 2.2) });
  }

  // Edit a report that is waiting to send: it goes back to being a draft
  // (same id and photos) and opens on the review screen.
  async function editEntry(e) {
    var activity = activityForEntry(e);
    var recent = load('srca-places', []);
    var known = recent.some(function (p) { return p.city === e.city && p.province === e.province; });
    var d = await Outbox.reopen(e.id, function (entry) {
      var counts = {};
      entry.metrics.forEach(function (m) { counts[m.type] = m.value; });
      return {
        id: entry.id, activityId: activity.id, photoMetric: entry.photoMetric, when: whenFor(entry.date), date: entry.date,
        place: { city: entry.city, province: entry.province }, newPlace: !known,
        counts: counts, note: entry.note || '', step: STEPS,
        startedAt: entry.createdAt, updatedAt: new Date().toISOString(),
      };
    });
    if (!d) return toast('It is sending now, so you cannot change it.');
    go(stepHash(d.id, STEPS));
  }

  function draftItem(d, draftPhotos) {
    var activity = d.activityId && activityById(d.activityId);
    var n = draftPhotos.length;
    var title = activity ? activity.label : n ? plural(n, 'photo') + ', not finished' : 'New report';
    var sub = (activity && n ? plural(n, 'photo') + ' · ' : '') + 'Started ' + friendlyTime(d.startedAt);

    var picture;
    if (n) {
      var url = URL.createObjectURL(draftPhotos[0].blob);
      homeUrls.push(url);
      picture = el('img', { class: 'thumb-sm', src: url, alt: '' });
    } else {
      picture = el('span', { class: 'icon-tile big ' + (activity ? activity.icon : 'drop'), html: icon(activity ? activity.icon : 'camera', 28) });
    }

    var cont = el('button', { type: 'button', class: 'btn small-btn primary', text: activity ? 'Continue' : 'Add details' });
    cont.addEventListener('click', function () { go(stepHash(d.id, d.activityId ? d.step : 1)); });

    var addInput = el('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'visually-hidden' });
    var add = el('label', { class: 'btn small-btn outline', html: icon('camera', 18) }, [document.createTextNode(' Photo'), addInput]);
    addInput.addEventListener('change', async function () {
      var files = Array.from(addInput.files); // copy first: clearing the input empties its list
      addInput.value = '';
      if (!files.length) return;
      toast('Saving photo…');
      var saved = await storePhotos(d.id, files, n);
      if (saved) {
        d.updatedAt = d.lastPhotoAt = new Date().toISOString();
        await Outbox.saveDraft(d);
        toast(plural(saved, 'photo') + ' added.');
      }
      renderHome();
    });

    var discard = iconButton('trash', 'Delete this unfinished report', true);
    discard.addEventListener('click', async function () {
      if (!confirm('Delete this unfinished report' + (n ? ' and its ' + plural(n, 'photo') : '') + '?')) return;
      await Outbox.removeDraft(d.id);
    });

    return el('li', { class: 'unfinished-card' }, [
      el('div', { class: 'unfinished-top' }, [
        picture,
        el('div', { class: 'report-main' }, [el('strong', { text: title }), el('span', { text: sub })]),
      ]),
      el('div', { class: 'unfinished-actions' }, [cont, add, discard]),
    ]);
  }

  var homeRender = 0;
  var lastDrafts = [];       // drafts and photo counts from the latest home redraw
  var selectedDay = null;    // the day shown on the timeline (YYYY-MM-DD)

  function weekdayName(iso) {
    return new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long' });
  }

  // This week, Monday to Sunday. Days with reports get a dot; days still to
  // come can't be picked.
  function renderWeek(entries, drafts) {
    var busy = {};
    entries.forEach(function (e) { busy[e.date] = true; });
    drafts.forEach(function (d) { if (d.date) busy[d.date] = true; });
    var now = new Date();
    var monday = new Date(now);
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    var box = $('#week');
    box.textContent = '';
    for (var i = 0; i < 7; i++) {
      var d = new Date(monday);
      d.setDate(monday.getDate() + i);
      var iso = isoDate(d);
      var btn = el('button', {
        type: 'button',
        class: 'day' + (iso === today() ? ' is-today' : ''),
        'aria-pressed': String(iso === selectedDay),
        'aria-label': d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }) + (busy[iso] ? ', has reports' : ''),
      }, [
        el('span', { text: d.toLocaleDateString(undefined, { weekday: 'narrow' }) }),
        el('b', { text: String(d.getDate()) }),
        el('i', { class: busy[iso] ? 'has' : '' }),
      ]);
      btn.disabled = iso > today();
      btn.addEventListener('click', (function (day) {
        return function () { selectedDay = day; renderHome(); };
      })(iso));
      box.appendChild(btn);
    }
  }

  // One report on the timeline: its time, then the usual report card.
  function timelineItem(e) {
    var card = reportItem(e);
    var inner = card.firstChild && card.firstChild.tagName === 'A' ? card.firstChild : el('div', { class: card.className });
    if (inner.tagName === 'DIV') while (card.firstChild) inner.appendChild(card.firstChild);
    var status = e.status === 'sending' ? 'waiting' : e.status;
    var time = new Date(e.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    return el('li', { class: 'ev ev-' + status }, [el('time', { datetime: e.createdAt, text: time }), inner]);
  }

  async function renderHome() {
    var mine = ++homeRender; // ignore a slower, older redraw
    var p = profile();
    if (!selectedDay || selectedDay > today()) selectedDay = today();
    $('#hello').textContent = p ? 'Hi ' + p.name.split(' ')[0] : '';
    $('#account').textContent = p ? p.name.split(/\s+/).map(function (w) { return w[0]; }).slice(0, 2).join('').toUpperCase() : '';
    $('#day-name').textContent = weekdayName(selectedDay);
    renderInstallCard();

    var entries = await Outbox.list();
    var drafts = await Outbox.listDrafts();
    var draftPhotos = await Promise.all(drafts.map(function (d) { return Outbox.photosFor(d.id); }));
    if (mine !== homeRender) return;
    lastDrafts = drafts.map(function (d, i) { return { draft: d, photos: draftPhotos[i].length }; });

    homeUrls.forEach(function (u) { URL.revokeObjectURL(u); });
    homeUrls = [];

    var groups = { failed: [], waiting: [], sent: [] };
    entries.forEach(function (e) { groups[e.status === 'sending' ? 'waiting' : e.status].push(e); });
    renderNet();
    renderWeek(entries, drafts);

    // Banner: only when something needs fixing. The chip says the rest.
    var banner = $('#banner');
    banner.hidden = !groups.failed.length;
    if (groups.failed.length) {
      banner.className = 'banner bad';
      $('#banner-icon').innerHTML = icon('alert', 22, 2.4);
      $('#banner-title').textContent = plural(groups.failed.length, 'report') + ' not sent';
      $('#banner-text').textContent = 'Tap "Try again". If it still does not send, tell your coordinator.';
    }

    // Unfinished reports, whatever day they're from.
    var list = $('#drafts');
    list.textContent = '';
    drafts.forEach(function (d, i) { list.appendChild(draftItem(d, draftPhotos[i])); });
    $('#unfinished').hidden = !drafts.length;

    // The chosen day's reports, earliest first.
    var dayEntries = entries.filter(function (e) { return e.date === selectedDay; });
    dayEntries.sort(function (a, b) { return a.createdAt.localeCompare(b.createdAt); });
    var timeline = $('#timeline');
    timeline.textContent = '';
    dayEntries.forEach(function (e) { timeline.appendChild(timelineItem(e)); });
    timeline.hidden = !dayEntries.length;
    $('#timeline-title').textContent = 'Reports for ' + weekdayName(selectedDay);
    $('#empty').hidden = dayEntries.length > 0;
    $('#empty-text').textContent = selectedDay === today()
      ? 'No reports today. After a visit, tap New report.'
      : 'No reports for ' + weekdayName(selectedDay) + '.';

    // Reports from other days that haven't reached the office yet.
    var box = $('#groups');
    box.textContent = '';
    var needsLogin = groups.waiting.some(function (e) { return e.needsLogin; });
    var sending = groups.waiting.some(function (e) { return e.status === 'sending'; });
    var waitingHint = !navigator.onLine ? 'Saved on your phone. It sends when you have signal.'
      : needsLogin ? 'Log in again to send your reports.'
      : sending ? 'Sending now…' : 'Saved on your phone. Waiting to send.';
    $('#send-now').textContent = needsLogin ? 'Log in to send' : 'Send now';
    var otherDay = function (e) { return e.date !== selectedDay; };
    [['failed', 'Not sent, other days', ''], ['waiting', 'Waiting to send, other days', waitingHint]].forEach(function (g) {
      var items = groups[g[0]].filter(otherDay);
      if (!items.length) return;
      box.appendChild(el('section', {}, [
        el('h2', { class: 'group-title', text: g[1] }),
        g[2] ? el('p', { class: 'hint group-hint', text: g[2] }) : null,
        el('ul', { class: 'reports' }, items.map(reportItem)),
      ]));
    });
    $('#send-now').hidden = !(groups.waiting.length && navigator.onLine);
    $('#see-all').hidden = !groups.sent.length;
    $('#see-all-count').textContent = plural(groups.sent.length, 'report') + ' in the last 30 days';
  }

  // ---------- Sent reports (history) ----------

  async function renderHistory() {
    var sent = (await Outbox.list()).filter(function (e) { return e.status === 'sent'; });
    sent.sort(function (a, b) { return (b.sentAt || '').localeCompare(a.sentAt || ''); });
    var weekAgo = Date.now() - 7 * 86400000;
    var groups = [
      ['This week', sent.filter(function (e) { return Date.parse(e.sentAt) >= weekAgo; })],
      ['Earlier', sent.filter(function (e) { return !(Date.parse(e.sentAt) >= weekAgo); })],
    ];
    var box = $('#history-groups');
    box.textContent = '';
    groups.forEach(function (g) {
      if (!g[1].length) return;
      box.appendChild(el('section', {}, [
        el('h2', { class: 'group-title', text: g[0] }),
        el('ul', { class: 'reports' }, g[1].map(reportItem)),
      ]));
    });
    $('#history-empty').hidden = sent.length > 0;
  }

  // ---------- One sent report ----------
  // The text is kept on the phone, so it shows without signal. The photos
  // were deleted from the phone once sent, so they come from the server and
  // need a connection. On mobile data (costly) they load only when asked.

  var sentShowing = null;

  function onMobileData() {
    var c = navigator.connection;
    return !!(c && (c.type === 'cellular' || c.saveData));
  }

  async function renderSent(id) {
    var e = (await Outbox.list()).find(function (x) { return x.id === id && x.status === 'sent'; });
    if (!e) return false;
    sentShowing = e;
    var activity = activityForEntry(e);
    $('#sent-title').textContent = activity.label;
    $('#sent-when').textContent = 'Sent ' + friendlyTime(e.sentAt || e.createdAt);

    var rows = [
      ['Where and when', placeLabel(e) + ' · ' + friendlyDate(e.date)],
      ['Numbers', e.metrics.length ? e.metrics.map(function (m) { return say(m.type) + ': ' + m.value; }).join(' · ') : 'No numbers'],
      ['Note', e.note || 'No note'],
      ['Sent by', e.recordedBy.name],
    ];
    var box = $('#sent-details');
    box.textContent = '';
    rows.forEach(function (r) {
      box.appendChild(el('div', { class: 'review-row' }, [el('div', {}, [el('span', { text: r[0] }), el('strong', { text: r[1] })])]));
    });
    renderSentPhotos(false);
    return true;
  }

  function renderSentPhotos(asked) {
    var e = sentShowing;
    var list = $('#sent-photos');
    var note = $('#sent-photos-note');
    list.textContent = '';
    note.textContent = '';
    $('#sent-photos-title').textContent = e.photoIds.length ? plural(e.photoIds.length, 'photo') : 'Photos';
    if (!e.photoIds.length) {
      note.appendChild(el('p', { class: 'hint', text: 'This report had no photos.' }));
      return;
    }
    if (!navigator.onLine) {
      note.appendChild(el('p', { class: 'notice blue', text: 'Sent photos are kept at the office. You need signal to see them.' }));
      return;
    }
    if (onMobileData() && !asked) {
      var show = el('button', { type: 'button', class: 'btn outline', text: 'Show photos (uses mobile data)' });
      show.addEventListener('click', function () { renderSentPhotos(true); });
      note.appendChild(el('div', { class: 'photo-note' }, [el('p', { class: 'hint', text: 'You\'re on mobile data. Photos load when you ask, or by themselves on Wi-Fi.' }), show]));
      return;
    }
    list.className = 'thumbs big';
    e.photoIds.forEach(function (pid, i) {
      var img = el('img', { src: 'api/entries/' + e.id + '/photos/' + pid, alt: 'Photo ' + (i + 1) + ' from this report', loading: 'lazy' });
      img.addEventListener('error', function () {
        img.replaceWith(el('span', { class: 'busy', text: 'Could not load' }));
      });
      list.appendChild(el('li', {}, [img]));
    });
  }

  // ---------- Bottom sheet ----------
  // actions: [{ label, kind: 'primary'|'outline'|'danger', icon, onClick }]
  // An action with onFiles opens the camera instead: it is a <label> around a
  // file input, because phones only open the camera from a real tap on one.

  function openSheet(title, text, actions) {
    $('#sheet-title').textContent = title;
    $('#sheet-text').textContent = text || '';
    $('#sheet-text').hidden = !text;
    var box = $('#sheet-actions');
    box.className = 'sheet-actions';
    box.textContent = '';
    actions.forEach(function (a) {
      var node;
      if (a.onFiles) {
        var input = el('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'visually-hidden' });
        input.addEventListener('change', function () {
          var files = Array.from(input.files); // copy first: clearing the input empties its list
          input.value = '';
          if (files.length) { closeSheet(); a.onFiles(files); }
        });
        node = el('label', { class: 'btn ' + (a.kind || 'outline'), html: a.icon ? icon(a.icon, 22) : '' }, [document.createTextNode(' ' + a.label), input]);
      } else {
        node = el('button', { type: 'button', class: 'btn ' + (a.kind || 'outline'), html: a.icon ? icon(a.icon, 22) : '' }, [document.createTextNode(' ' + a.label)]);
        node.addEventListener('click', function () { closeSheet(); if (a.onClick) a.onClick(); });
      }
      box.appendChild(node);
    });
    $('#sheet-backdrop').hidden = false;
    if (box.firstChild) box.firstChild.focus();
  }

  function closeSheet() {
    $('#sheet-backdrop').hidden = true;
    $('#sheet-actions').className = 'sheet-actions';
    $('#sheet').style.transform = '';
  }

  // Close by: the X, tapping outside, Escape, or swiping the sheet down.
  $('#sheet-close').addEventListener('click', closeSheet);
  $('#sheet-backdrop').addEventListener('click', function (e) { if (e.target === e.currentTarget) closeSheet(); });
  $('#sheet-backdrop').addEventListener('keydown', function (e) { if (e.key === 'Escape') closeSheet(); });
  (function swipeToClose() {
    var sheet = $('#sheet');
    var startY = null;
    var moved = 0;
    sheet.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button, label, input, a')) return; // let buttons work normally
      startY = e.clientY;
      moved = 0;
      sheet.classList.add('dragging');
      sheet.setPointerCapture(e.pointerId);
    });
    sheet.addEventListener('pointermove', function (e) {
      if (startY === null) return;
      moved = Math.max(0, e.clientY - startY);
      sheet.style.transform = 'translateY(' + moved + 'px)';
    });
    var end = function () {
      if (startY === null) return;
      startY = null;
      sheet.classList.remove('dragging');
      if (moved > Math.min(120, sheet.offsetHeight / 3)) closeSheet();
      else sheet.style.transform = '';
    };
    sheet.addEventListener('pointerup', end);
    sheet.addEventListener('pointercancel', end);
  })();

  // Messages at the bottom close with their X (or a tap anywhere on them).
  $('#toast').addEventListener('click', function () { clearTimeout(toastTimer); $('#toast').hidden = true; });

  // ---------- New report and Quick photo ----------

  // New report: "what did you do?" slides up over the day, and picking one
  // goes straight to "where and when". A report started on an earlier day
  // of the week is dated that day.
  $('#new-report').addEventListener('click', function () {
    openSheet('What did you do?', 'Tap one. You can change it later.', []);
    var box = $('#sheet-actions');
    box.className = 'sheet-actions pick-grid';
    options.activities.forEach(function (a) {
      var pick = el('button', { type: 'button', class: 'pick' }, [
        el('span', { class: 'icon-tile big ' + a.icon, html: icon(a.icon, 30) }),
        el('strong', { text: a.label }),
      ]);
      pick.addEventListener('click', async function () {
        closeSheet();
        var d = newDraft();
        d.activityId = a.id;
        if (selectedDay && selectedDay !== today()) { d.date = selectedDay; d.when = whenFor(selectedDay); }
        await Outbox.saveDraft(d);
        go(stepHash(d.id, 2));
      });
      box.appendChild(pick);
    });
    var photoOnly = el('button', { type: 'button', class: 'pick-photo', html: icon('camera', 20) },
      [document.createTextNode(' Just taking photos? Use Quick photo')]);
    photoOnly.addEventListener('click', function () { closeSheet(); $('#quick-photo-btn').click(); });
    box.appendChild(photoOnly);
    box.firstChild.focus();
  });

  var SAME_SITE_MINUTES = 30;

  // Quick photo: snap now, add the details later. If the last quick photo was
  // recent, ask whether this is the same site before opening the camera.
  $('#quick-photo-btn').addEventListener('click', function () {
    var cutoff = Date.now() - SAME_SITE_MINUTES * 60000;
    var recent = lastDrafts.find(function (x) { return x.photos && Date.parse(x.draft.lastPhotoAt) >= cutoff; });
    if (!recent) return $('#quick-photo').click();
    var d = recent.draft;
    var activity = d.activityId && activityById(d.activityId);
    openSheet('Same place?',
      'You took ' + plural(recent.photos, 'photo') + ' ' + friendlyTime(d.lastPhotoAt) + (activity ? ' (' + activity.label + ')' : '') + '.',
      [
        { label: 'Yes, add to those photos', kind: 'primary', icon: 'camera', onFiles: function (files) { quickAdd(d, files); } },
        { label: 'No, a new place', kind: 'outline', icon: 'plus', onFiles: quickNew },
        { label: 'Cancel', kind: 'ghost' },
      ]);
  });

  $('#quick-photo').addEventListener('change', function (e) {
    var files = Array.from(e.target.files); // copy first: clearing the input empties its list
    e.target.value = '';
    if (files.length) quickNew(files);
  });

  // A new unfinished report holding just the photo(s). Its date comes from
  // when the first photo was taken.
  async function quickNew(files) {
    var d = newDraft();
    var taken = new Date(files[0].lastModified || Date.now());
    d.date = isoDate(taken);
    d.when = whenFor(d.date);
    d.startedAt = taken.toISOString();
    d.quick = true;
    await Outbox.saveDraft(d);
    toast('Saving photo…');
    if (!(await storePhotos(d.id, files, 0))) return Outbox.removeDraft(d.id);
    d.updatedAt = d.lastPhotoAt = new Date().toISOString();
    await Outbox.saveDraft(d);
    afterQuick(d);
  }

  async function quickAdd(d, files) {
    var count = (await Outbox.photosFor(d.id)).length;
    toast('Saving photo…');
    if (!(await storePhotos(d.id, files, count))) return;
    d.updatedAt = d.lastPhotoAt = new Date().toISOString();
    await Outbox.saveDraft(d);
    afterQuick(d);
  }

  // After each quick photo: take another at the same site, or finish.
  async function afterQuick(d) {
    var count = (await Outbox.photosFor(d.id)).length;
    $('#toast').hidden = true;
    renderHome();
    var full = count >= MAX_PHOTOS;
    openSheet('Photo saved',
      plural(count, 'photo') + ' at this place.' + (full ? ' That is the most for one report.' : '') + ' Add the details later. Find it under "Unfinished".',
      (full ? [] : [{ label: 'Another photo here', kind: 'primary', icon: 'camera', onFiles: function (files) { quickAdd(d, files); } }])
        .concat([{ label: 'Done', kind: full ? 'primary' : 'outline', icon: 'check' }]));
  }

  // ---------- Settings ----------

  function renderSettings() {
    var p = profile();
    var box = $('#settings-profile');
    box.textContent = '';
    [['Name', p.name], ['Email', p.email], ['Role', p.role || 'Not set']].forEach(function (r) {
      box.appendChild(el('div', { class: 'review-row' }, [el('div', {}, [el('span', { text: r[0] }), el('strong', { text: r[1] })])]));
    });
    renderPasswordLink();
  }

  // Changing a password has to be checked by the office's system, so it
  // needs a connection.
  function renderPasswordLink() {
    var link = $('#password-link');
    link.classList.toggle('disabled', !navigator.onLine);
    link.setAttribute('aria-disabled', String(!navigator.onLine));
    $('#password-hint').textContent = navigator.onLine ? 'Pick a new password for your account' : 'You need signal for this. You have no signal now.';
  }

  function startPassword() {
    var form = $('#password-form');
    form.reset();
    form.querySelector('[data-error]').hidden = true;
    $('#password-result').hidden = true;
    renderPasswordOffline();
  }

  function renderPasswordOffline() {
    $('#password-offline').hidden = navigator.onLine;
    $('#password-form button[type=submit]').disabled = !navigator.onLine;
  }

  ['online', 'offline'].forEach(function (type) {
    window.addEventListener(type, function () {
      if (!$('#view-settings').hidden) renderPasswordLink();
      if (!$('#view-password').hidden) renderPasswordOffline();
    });
  });

  $('#show-passwords').addEventListener('change', function (e) {
    $$('#password-form input[autocomplete$="password"]').forEach(function (i) { i.type = e.target.checked ? 'text' : 'password'; });
  });

  $('#password-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var form = e.target;
    var box = form.querySelector('[data-error]');
    var result = $('#password-result');
    var problem = '';
    result.hidden = true;
    if (!navigator.onLine) problem = 'You\'re offline. Connect to Wi-Fi or signal first.';
    else if (!form.current.value) problem = 'Type your current password.';
    else if (form.next.value.length < 12) problem = 'The new password needs at least 12 characters.';
    else if (form.next.value !== form.again.value) problem = 'The two new passwords are not the same.';
    else if (form.next.value === form.current.value) problem = 'The new password must be different from the current one.';
    box.textContent = problem;
    box.hidden = !problem;
    if (problem) return;

    var button = form.querySelector('button[type=submit]');
    button.disabled = true;
    try {
      var res = await fetch('api/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: profile().email, current: form.current.value, next: form.next.value }),
      });
      var body = await res.json().catch(function () { return {}; });
      if (!res.ok) {
        box.textContent = res.status === 401 ? 'Your current password is wrong.' : (body.error || 'Could not change it. Try again.');
        box.hidden = false;
        return;
      }
      form.reset();
      result.textContent = 'Password changed. Use the new one next time you log in.';
      result.hidden = false;
    } catch (err) {
      box.textContent = 'No connection. Check your signal and try again.';
      box.hidden = false;
    } finally {
      button.disabled = !navigator.onLine;
    }
  });

  $('#log-out').addEventListener('click', logOut);

  async function logOut() {
    var unsent = (await Outbox.list()).filter(function (e) { return e.status !== 'sent'; }).length;
    var unfinished = (await Outbox.listDrafts()).length;
    if (unsent || unfinished) {
      var parts = [];
      if (unsent) parts.push(plural(unsent, 'report') + ' that haven\'t sent yet');
      if (unfinished) parts.push(plural(unfinished, 'unfinished report'));
      if (!confirm('You have ' + parts.join(' and ') + '. They stay on this phone and will be there when you log back in. Log out?')) return;
    }
    fetch('api/logout', { method: 'POST', keepalive: true }).catch(function () {});
    localStorage.removeItem('srca-profile');
    $('#profile-form').password.value = '';
    $('#profile-form [data-error]').hidden = true;
    $('#email-code-error').hidden = true;
    go('#profile');
  }

  // ---------- Install card ----------
  // Shown in Chrome when the app can be installed and the person hasn't
  // said "not now". Never shown inside the installed app.

  function renderInstallCard() {
    var dismissed = load('srca-install-dismissed', 0);
    var snoozed = Date.now() - dismissed < 7 * 86400000; // ask again after a week
    $('#install-card').hidden = SrcaInstall.isInstalledApp() || !SrcaInstall.canPrompt() || snoozed;
  }
  $('#install-app').addEventListener('click', async function () {
    if ((await SrcaInstall.prompt()) === 'accepted') toast('Installing… SR&C Field will appear on your home screen.');
    renderInstallCard();
  });
  $('#install-dismiss').addEventListener('click', function () {
    store('srca-install-dismissed', Date.now());
    renderInstallCard();
  });
  SrcaInstall.onChange(renderInstallCard);

  $('#send-now').addEventListener('click', function () {
    if (this.textContent === 'Log in to send') return promptSyncLogin();
    sendNow();
  });

  function refreshHome() {
    if (!$('#view-home').hidden) renderHome();
    if (!$('#view-history').hidden) renderHistory();
  }
  // Photos on a sent report appear or go away with the connection.
  ['online', 'offline'].forEach(function (type) {
    window.addEventListener(type, function () { if (!$('#view-sent').hidden && sentShowing) renderSentPhotos(false); });
  });
  self.addEventListener('outbox-changed', refreshHome);
  if (Outbox.channel) Outbox.channel.onmessage = refreshHome;

  // ---------- Sending ----------

  function promptSyncLogin() {
    showEmailCodeError('Sign in again to send your saved reports.');
    refreshSignInOptions();
    go('#profile');
  }

  function showSyncResult(result) {
    if (result.needsLogin && !$('#view-home').hidden) promptSyncLogin();
    else if (result.sent) toast(plural(result.sent, 'report') + ' sent.');
  }

  async function sendNow() {
    if (!profile() || !navigator.onLine) return;
    showSyncResult(await Outbox.sync());
  }

  // Ask Chrome to send in the background when signal returns (works even
  // if the app is closed), and also try straight away from the page.
  async function queueSend() {
    sendNow();
    try {
      var reg = await navigator.serviceWorker.ready;
      if (reg.sync) await reg.sync.register('srca-outbox');
    } catch (e) { /* Background Sync not available: the page sends instead */ }
  }

  // ---------- Steps: shared header and footer ----------

  function showStep(n) {
    if (draft.step !== n) { draft.step = n; saveDraft(); }
    $$('.step').forEach(function (s) { s.hidden = Number(s.dataset.step) !== n; });
    $('#step-count').textContent = 'Step ' + n + ' of ' + STEPS;
    $$('.progress span').forEach(function (bar, i) { bar.classList.toggle('done', i < n); });
    showError('');

    var activity = draft.activityId && activityById(draft.activityId);
    var tag = $('#activity-tag');
    tag.hidden = n === 1 || !activity;
    if (activity) {
      tag.innerHTML = icon(activity.icon, 20);
      tag.appendChild(el('span', { text: activity.label }));
    }

    $('#step-back').hidden = n === 1;
    $('#step-next').hidden = n === 1 || n === STEPS;
    $('#step-save').hidden = n !== STEPS;
    $('#step-next-label').textContent = returnToReview ? 'Back to review' : 'Next';
    $('#step-foot').hidden = n === 1;

    if (n === 1) renderActivities();
    if (n === 2) renderWhere();
    if (n === 3) renderCounters();
    if (n === 4) { $('#note-input').value = draft.note || ''; renderThumbs(); }
    if (n === 5) renderReview();
  }

  function showError(message) {
    var box = $('#step-error');
    box.textContent = message;
    box.hidden = !message;
    if (message) box.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function next() {
    var n = draft.step;
    var problem = check(n);
    if (problem) return showError(problem);
    go(stepHash(draft.id, returnToReview ? STEPS : n + 1));
  }

  // Hide the error as soon as the person changes anything.
  ['input', 'change'].forEach(function (type) {
    $('#view-step').addEventListener(type, function () { showError(''); });
  });

  $('#step-next').addEventListener('click', next);
  $('#step-back').addEventListener('click', function () { history.back(); });
  $('#step-cancel').addEventListener('click', function () {
    if (draft && (draft.activityId || photos.length)) toast('Saved under "Unfinished".');
    go('#home');
  });

  // Returns a message if the step isn't complete, else ''.
  function check(n) {
    if (n === 1 && !draft.activityId) return 'Tap what you did.';
    if (n === 2) {
      if (!draft.date) return 'Pick the day you went.';
      if (draft.date > today()) return 'Pick today or a day before today.';
      if (!draft.place || !draft.place.city || !draft.place.province) {
        return draft.newPlace ? 'Pick the province and type the town or village.' : 'Tap where you were.';
      }
    }
    if (n === 3) {
      var bad = Object.keys(draft.counts).find(function (k) { var v = draft.counts[k]; return v !== '' && !(Number(v) >= 0); });
      if (bad) return bad + ' must be a number, 0 or more.';
    }
    if (n === 4 && photosBusy) return 'Wait. The photos are still saving.';
    if (n === 4 && photos.length && !photoMetric()) {
      return countsList().length ? 'Tap what the photos show.' : 'Photos need a number. Go back and add one.';
    }
    return '';
  }

  // ---------- Step 1: what did you do? ----------

  function renderActivities() {
    var box = $('#activities');
    box.textContent = '';
    options.activities.forEach(function (a) {
      var btn = el('button', { type: 'button', class: 'activity', 'aria-pressed': String(draft.activityId === a.id) }, [
        el('span', { class: 'icon-tile big ' + a.icon, html: icon(a.icon, 32) }),
        el('span', {}, [el('strong', { text: a.label }), el('span', { class: 'sub', text: a.hint })]),
      ]);
      btn.addEventListener('click', function () {
        if (draft.activityId !== a.id) draft.counts = {}; // numbers differ per activity
        draft.activityId = a.id;
        saveDraft();
        go(stepHash(draft.id, returnToReview ? STEPS : 2));
      });
      box.appendChild(btn);
    });
  }

  // ---------- Step 2: where and when ----------

  function renderWhere() {
    $$('[data-when]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.when === draft.when)); });
    $('#other-date').hidden = draft.when !== 'other';
    $('#date-input').max = today();
    $('#date-input').value = draft.date || '';

    var recent = load('srca-places', []);
    if (!recent.length) draft.newPlace = true; // first report: nothing to pick from yet
    var box = $('#recent-places');
    box.textContent = '';
    $('#recent-hint').hidden = !recent.length;
    recent.forEach(function (p) {
      var chosen = !draft.newPlace && draft.place && draft.place.city === p.city && draft.place.province === p.province;
      var chip = el('button', { type: 'button', class: 'chip', 'aria-pressed': String(!!chosen), html: chosen ? icon('check', 16, 3) : '' },
        [document.createTextNode(placeLabel(p))]);
      chip.addEventListener('click', function () {
        draft.place = { city: p.city, province: p.province };
        draft.newPlace = false;
        saveDraft();
        renderWhere();
      });
      box.appendChild(chip);
    });

    var other = $('#somewhere-else');
    var showNew = draft.newPlace;
    other.setAttribute('aria-pressed', String(showNew));
    other.hidden = !recent.length;
    $('#new-place').hidden = !showNew;
    if (showNew) {
      $('#province-input').value = (draft.place && draft.place.province) || '';
      $('#city-input').value = (draft.place && draft.place.city) || '';
    }
  }

  $$('[data-when]').forEach(function (b) {
    b.addEventListener('click', function () {
      draft.when = b.dataset.when;
      if (draft.when === 'today') draft.date = today();
      if (draft.when === 'yesterday') draft.date = yesterday();
      if (draft.when === 'other' && (draft.date === today() || draft.date === yesterday())) draft.date = '';
      saveDraft();
      renderWhere();
      if (draft.when === 'other') $('#date-input').focus();
    });
  });
  $('#date-input').addEventListener('change', function (e) { draft.date = e.target.value; saveDraft(); });
  $('#somewhere-else').addEventListener('click', function () {
    draft.newPlace = true;
    draft.place = { city: '', province: '' };
    saveDraft();
    renderWhere();
    $('#province-input').focus();
  });
  function readNewPlace() {
    draft.newPlace = true;
    draft.place = { province: $('#province-input').value, city: $('#city-input').value.trim() };
    saveDraft();
  }
  $('#province-input').addEventListener('change', readNewPlace);
  $('#city-input').addEventListener('input', readNewPlace);

  // ---------- Step 3: how many? ----------

  function renderCounters() {
    var box = $('#counters');
    box.textContent = '';
    metricsFor(activityById(draft.activityId)).forEach(function (name, i) {
      var id = 'count-' + i;
      var input = el('input', { id: id, type: 'number', inputmode: 'decimal', min: '0', step: 'any', placeholder: '–' });
      input.value = draft.counts[name] == null ? '' : draft.counts[name];
      var set = function (v) {
        draft.counts[name] = v;
        input.value = v;
        saveDraft();
      };
      var minus = el('button', { type: 'button', class: 'round minus', 'aria-label': 'Less ' + say(name), html: icon('minus', 20, 3) });
      var plus = el('button', { type: 'button', class: 'round plus', 'aria-label': 'More ' + say(name), html: icon('plus', 20, 3) });
      minus.addEventListener('click', function () {
        if (input.value === '') return;
        set(Math.max(0, Math.ceil(Number(input.value) || 0) - 1));
      });
      plus.addEventListener('click', function () { set(Math.floor(Number(input.value) || 0) + 1); });
      input.addEventListener('input', function () { draft.counts[name] = input.value; saveDraft(); });
      box.appendChild(el('div', { class: 'counter' }, [
        el('label', { for: id, text: say(name) }),
        el('div', { class: 'counter-controls' }, [minus, input, plus]),
      ]));
    });
  }

  // ---------- Step 4: photos and note ----------

  async function addPhotos(fileList) {
    var current = draft;
    photosBusy += fileList.length;
    renderThumbs();
    await storePhotos(current.id, fileList, photos.length, function (photo) {
      photosBusy--;
      if (draft === current) {
        photos.push({ id: photo.id, blob: photo.blob, url: URL.createObjectURL(photo.blob) });
        renderThumbs();
      }
    });
    photosBusy = 0;
    renderThumbs();
    saveDraft();
  }

  function renderThumbs() {
    var list = $('#thumbs');
    list.textContent = '';
    photos.forEach(function (p, i) {
      var remove = el('button', { type: 'button', 'aria-label': 'Remove photo ' + (i + 1), html: icon('x', 16, 3) });
      remove.addEventListener('click', function () {
        URL.revokeObjectURL(p.url);
        photos.splice(photos.indexOf(p), 1);
        Outbox.deletePhoto(p.id);
        renderThumbs();
        saveDraft();
      });
      list.appendChild(el('li', {}, [el('img', { src: p.url, alt: 'Photo ' + (i + 1) }), remove]));
    });
    var metrics = countsList();
    $('#photo-metric-field').hidden = !photos.length || metrics.length < 2;
    var chips = $('#photo-metric');
    chips.textContent = '';
    var chosen = photoMetric();
    metrics.forEach(function (metric) {
      var on = metric.type === chosen;
      var chip = el('button', { type: 'button', class: 'chip', 'aria-pressed': String(on), html: on ? icon('check', 16, 3) : '' },
        [document.createTextNode(say(metric.type))]);
      chip.addEventListener('click', function () {
        draft.photoMetric = metric.type;
        saveDraft();
        renderThumbs();
      });
      chips.appendChild(chip);
    });
    for (var b = 0; b < photosBusy; b++) list.appendChild(el('li', { class: 'busy', text: 'Saving…' }));
  }

  function photoMetric() {
    if (!photos.length) return null;
    var metrics = countsList();
    if (metrics.length === 1) return metrics[0].type;
    return metrics.some(function (metric) { return metric.type === draft.photoMetric; }) ? draft.photoMetric : null;
  }

  ['#camera', '#gallery'].forEach(function (sel) {
    $(sel).addEventListener('change', function (e) {
      var files = Array.from(e.target.files);
      e.target.value = '';
      if (files.length) addPhotos(files);
    });
  });
  $('#note-input').addEventListener('input', function (e) { draft.note = e.target.value; saveDraft(); });

  // ---------- Step 5: review and save ----------

  function countsList() {
    var activity = activityById(draft.activityId);
    return metricsFor(activity)
      .filter(function (name) { var v = draft.counts[name]; return v !== '' && v != null; })
      .map(function (name) { return { type: name, value: Number(draft.counts[name]) }; });
  }

  function renderReview() {
    var activity = activityById(draft.activityId);
    var counts = countsList();
    var note = (draft.note || '').trim();
    var rows = [
      ['What', activity.label, 1],
      ['Where and when', (draft.place && draft.place.city ? placeLabel(draft.place) : '?') + ' · ' + (draft.date ? friendlyDate(draft.date) : '?'), 2],
      ['Numbers', counts.length ? counts.map(function (c) { return say(c.type) + ': ' + c.value; }).join(' · ') : 'No numbers', 3],
      ['Photos and note', (photos.length ? plural(photos.length, 'photo') : 'No photos') + (note ? ' · "' + (note.length > 40 ? note.slice(0, 40) + '…' : note) + '"' : ''), 4],
    ];
    var box = $('#review');
    box.textContent = '';
    rows.forEach(function (r) {
      var edit = el('button', { type: 'button', class: 'link', text: 'Edit', 'aria-label': 'Edit ' + r[0].toLowerCase() });
      edit.addEventListener('click', function () { returnToReview = true; go(stepHash(draft.id, r[2])); });
      box.appendChild(el('div', { class: 'review-row' }, [
        el('div', {}, [el('span', { text: r[0] }), el('strong', { text: r[1] })]),
        edit,
      ]));
    });
  }

  $('#step-save').addEventListener('click', async function () {
    for (var n = 1; n < STEPS; n++) {
      var problem = check(n);
      if (problem) return showError(problem);
    }
    var activity = activityById(draft.activityId);
    var p = profile();
    var entry = {
      id: draft.id, // the draft's photos are already stored under this id
      recordedBy: { name: p.name, email: p.email },
      entryType: activity.entryType,
      pillar: activity.pillar,
      date: draft.date,
      province: draft.place.province,
      city: draft.place.city.trim(),
      metrics: countsList(),
      note: (draft.note || '').trim(),
      photoMetric: photoMetric(),
      photoIds: photos.map(function (ph) { return ph.id; }),
      createdAt: new Date().toISOString(),
    };

    try {
      await Outbox.submit(entry);
    } catch (err) {
      return showError('Could not save (' + (err && err.name) + '). The phone may be full.');
    }

    // Remember this place for next time (most recent first, up to 4).
    var places = load('srca-places', []).filter(function (pl) { return !(pl.city === entry.city && pl.province === entry.province); });
    places.unshift({ city: entry.city, province: entry.province });
    store('srca-places', places.slice(0, 4));
    keepStorage();

    returnToReview = false;
    go('#home');
    toast(navigator.onLine ? 'Saved! Sending now…' : 'Saved on your phone. It sends when you have signal.');
    queueSend();
  });

  // ---------- Start up ----------

  async function init() {
    var signInConfig = refreshSignInOptions();
    if (!(await finishEmailCodeLogin()) && (await signInConfig)?.sessionRequired) await verifySavedProfile();
    options = await (await fetch('options.json')).json();
    options.provinces.forEach(function (p) { $('#province-input').appendChild(el('option', { value: p, text: p })); });
    localStorage.removeItem('srca-draft'); // drafts from the earlier version lived here
    Outbox.clearSent(30); // sent reports are kept on the phone for 30 days
    window.addEventListener('online', function () { renderNet(); refreshHome(); queueSend(); });
    window.addEventListener('offline', function () { renderNet(); refreshHome(); });
    window.addEventListener('hashchange', route);
    route();
    if (navigator.onLine) sendNow();
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(function (err) { console.warn('Service worker failed', err); });
  }
  init();
})();
