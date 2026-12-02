// The outbox: entries saved on the phone, waiting to be sent.
//
// This one file is loaded by both the page (index.html) and the service
// worker (sw.js), so the same sending code runs whether the app is open or
// Chrome wakes the service worker in the background when signal returns.
//
// Storage is IndexedDB, which keeps text and photo blobs on the phone
// across restarts and with no connection.
//
// Sending order for each entry: the text first (small, most important), then
// photos one at a time. Every entry and photo has an id made on the phone, and
// the server ignores ids it already has, so a retry after a dropped
// connection never creates a duplicate.

/* exported Outbox */
var Outbox = (function () {
  'use strict';

  var DB_NAME = 'srca-field';
  var base = self.registration ? self.registration.scope : new URL('./', location.href).href;
  var channel = 'BroadcastChannel' in self ? new BroadcastChannel('srca-outbox') : null;
  var dbPromise = null;
  var syncing = null;

  function promisify(request) {
    return new Promise(function (resolve, reject) {
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error); };
    });
  }

  function done(tx) {
    return new Promise(function (resolve, reject) {
      tx.oncomplete = function () { resolve(); };
      tx.onerror = tx.onabort = function () { reject(tx.error); };
    });
  }

  function open() {
    if (!dbPromise) {
      // Version 2 added 'drafts': reports still being written, never sent.
      var request = indexedDB.open(DB_NAME, 2);
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains('entries')) db.createObjectStore('entries', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id' }).createIndex('entryId', 'entryId');
        if (!db.objectStoreNames.contains('drafts')) db.createObjectStore('drafts', { keyPath: 'id' });
      };
      dbPromise = promisify(request).then(function (db) {
        // Let a newer version of the app upgrade the storage.
        db.onversionchange = function () { db.close(); dbPromise = null; };
        return db;
      });
    }
    return dbPromise;
  }

  function changed() {
    if (channel) channel.postMessage('changed');
    if (typeof self.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      self.dispatchEvent(new CustomEvent('outbox-changed'));
    }
  }

  // ---------- Drafts (unfinished reports) ----------
  // A draft and the entry it becomes share one id, and its photos are stored
  // under that id from the moment they are taken. Saving a draft only moves
  // its text into 'entries'; the photos are already in place.

  async function saveDraft(draft) {
    var db = await open();
    var tx = db.transaction('drafts', 'readwrite');
    tx.objectStore('drafts').put(draft);
    await done(tx);
  }

  async function getDraft(id) {
    var db = await open();
    return promisify(db.transaction('drafts').objectStore('drafts').get(id));
  }

  async function listDrafts() {
    var db = await open();
    var drafts = await promisify(db.transaction('drafts').objectStore('drafts').getAll());
    return drafts.sort(function (a, b) { return b.updatedAt.localeCompare(a.updatedAt); });
  }

  // Deletes an unfinished report and its photos.
  async function removeDraft(id) {
    var db = await open();
    var tx = db.transaction(['drafts', 'photos'], 'readwrite');
    tx.objectStore('drafts').delete(id);
    var keys = await promisify(tx.objectStore('photos').index('entryId').getAllKeys(id));
    keys.forEach(function (k) { tx.objectStore('photos').delete(k); });
    await done(tx);
    changed();
  }

  // Deletes a report that hasn't reached the office, and its photos. Refused
  // (resolves false) once sending has started, because the office may
  // already have part of it.
  async function removeEntry(id) {
    var db = await open();
    var tx = db.transaction(['entries', 'photos'], 'readwrite');
    var entry = await promisify(tx.objectStore('entries').get(id));
    if (!entry || entry.status === 'sending' || entry.status === 'sent' || entry.entrySent) {
      tx.abort();
      return false;
    }
    tx.objectStore('entries').delete(id);
    var keys = await promisify(tx.objectStore('photos').index('entryId').getAllKeys(id));
    keys.forEach(function (k) { tx.objectStore('photos').delete(k); });
    await done(tx);
    changed();
    return true;
  }

  // Takes a report back out of the send queue so it can be edited: the entry
  // becomes a draft again (same id, same photos). toDraft(entry) builds the
  // draft. Refused (resolves null) once sending has started.
  async function reopen(id, toDraft) {
    var db = await open();
    var tx = db.transaction(['entries', 'drafts'], 'readwrite');
    var entry = await promisify(tx.objectStore('entries').get(id));
    if (!entry || entry.status === 'sending' || entry.status === 'sent' || entry.entrySent) {
      tx.abort();
      return null;
    }
    var draft = toDraft(entry);
    tx.objectStore('drafts').put(draft);
    tx.objectStore('entries').delete(id);
    await done(tx);
    changed();
    return draft;
  }

  // photo: { id, blob, addedAt }
  async function addPhoto(ownerId, photo) {
    var db = await open();
    var tx = db.transaction('photos', 'readwrite');
    tx.objectStore('photos').put({ id: photo.id, entryId: ownerId, blob: photo.blob, type: photo.blob.type, addedAt: photo.addedAt || Date.now() });
    await done(tx);
  }

  // Turns a finished draft into an entry waiting to send. entry.id is the
  // draft's id, and entry.photoIds are the photos already stored for it.
  async function submit(entry) {
    var db = await open();
    var tx = db.transaction(['entries', 'drafts'], 'readwrite');
    entry.status = 'waiting';
    entry.photosTotal = entry.photoIds.length;
    entry.photosSent = 0;
    tx.objectStore('entries').put(entry);
    tx.objectStore('drafts').delete(entry.id);
    await done(tx);
    changed();
  }

  async function list() {
    var db = await open();
    var entries = await promisify(db.transaction('entries').objectStore('entries').getAll());
    return entries.sort(function (a, b) { return b.createdAt.localeCompare(a.createdAt); });
  }

  async function update(id, fields) {
    var db = await open();
    var tx = db.transaction('entries', 'readwrite');
    var store = tx.objectStore('entries');
    var entry = await promisify(store.get(id));
    if (entry) store.put(Object.assign(entry, fields));
    await done(tx);
    changed();
    return entry;
  }

  async function photosFor(entryId) {
    var db = await open();
    var photos = await promisify(db.transaction('photos').objectStore('photos').index('entryId').getAll(entryId));
    return photos.sort(function (a, b) { return (a.addedAt || 0) - (b.addedAt || 0); });
  }

  async function deletePhoto(id) {
    var db = await open();
    var tx = db.transaction('photos', 'readwrite');
    tx.objectStore('photos').delete(id);
    await done(tx);
  }

  // Removes entries that were sent more than `days` ago, to free space.
  async function clearSent(days) {
    var cutoff = Date.now() - (days || 0) * 86400000;
    var db = await open();
    var tx = db.transaction('entries', 'readwrite');
    var store = tx.objectStore('entries');
    var all = await promisify(store.getAll());
    all.forEach(function (e) {
      if (e.status === 'sent' && Date.parse(e.sentAt) <= cutoff) store.delete(e.id);
    });
    await done(tx);
    changed();
  }

  // A problem the server rejected (bad data) won't fix itself by retrying;
  // anything else (no signal, timeout, server down) is retried later.
  function isPermanent(status) {
    return status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;
  }

  async function request(url, init) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 60000);
    try {
      return await fetch(new URL(url, base), Object.assign({ signal: controller.signal, cache: 'no-store' }, init));
    } finally {
      clearTimeout(timer);
    }
  }

  async function errorText(res) {
    var fallback = res.status === 413
      ? 'File is too large to upload.'
      : 'Upload request rejected (HTTP ' + res.status + ').';
    try { return (await res.json()).error || fallback; } catch (e) { return fallback; }
  }

  async function uploadPhoto(entry, photo) {
    var path = 'api/entries/' + entry.id + '/photos/' + photo.id;
    var details = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contentType: photo.type, size: photo.blob.size }),
    };
    var prepare = await request(path + '/upload', details);
    if (!prepare.ok && prepare.status !== 404) return prepare;
    var upload = prepare.ok ? await prepare.json() : { direct: false };
    if (upload.direct === false) {
      return request(path, {
        method: 'PUT',
        headers: { 'Content-Type': photo.type },
        body: photo.blob,
      });
    }
    var put = await request(upload.url, {
      method: 'PUT',
      credentials: 'omit',
      headers: { 'Content-Type': photo.type, 'If-None-Match': '*' },
      body: photo.blob,
    });
    // The object can already exist if the prior attempt lost its response.
    if (!put.ok && put.status !== 412) throw new Error('Photo storage rejected the upload (' + put.status + ')');
    return request(path + '/complete', details);
  }

  function requireSession(response) {
    if (response.status !== 401) return;
    var error = new Error('Sign in again to send your saved reports.');
    error.needsLogin = true;
    throw error;
  }

  async function sendOne(entry) {
    if (!(await update(entry.id, { status: 'sending', needsLogin: false }))) return null; // deleted meanwhile

    if (!entry.entrySent) {
      var payload = Object.assign({}, entry);
      ['status', 'photosTotal', 'photosSent', 'entrySent', 'error', 'sentAt', 'needsLogin'].forEach(function (k) { delete payload[k]; });
      var res = await request('api/entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      requireSession(res);
      if (!res.ok) {
        if (isPermanent(res.status)) return update(entry.id, { status: 'failed', error: await errorText(res) });
        throw new Error('Server busy (' + res.status + ')');
      }
      var acknowledgement = await res.json();
      var updateFields = { entrySent: true };
      if (Number.isInteger(acknowledgement.entryId)) updateFields.auroraEntryId = acknowledgement.entryId;
      entry = await update(entry.id, updateFields);
    }

    var photos = await photosFor(entry.id);
    for (var i = 0; i < photos.length; i++) {
      var photo = photos[i];
      var put = await uploadPhoto(entry, photo);
      requireSession(put);
      if (!put.ok) {
        if (isPermanent(put.status)) return update(entry.id, { status: 'failed', error: 'Photo: ' + await errorText(put) });
        throw new Error('Server busy (' + put.status + ')');
      }
      // Once the server has it, the photo no longer needs space on the phone.
      await deletePhoto(photo.id);
      entry = await update(entry.id, { photosSent: entry.photosTotal - (photos.length - i - 1) });
    }

    return update(entry.id, { status: 'sent', sentAt: new Date().toISOString(), error: null });
  }

  // Tries to send everything not yet sent. Resolves to counts. Only one run
  // happens at a time in this page or worker; if the page and the worker both
  // run at once, the server's duplicate check keeps the data correct.
  function sync() {
    if (syncing) return syncing;
    syncing = (async function () {
      var result = { sent: 0, waiting: 0, failed: 0, needsLogin: false };
      var entries = await list();
      for (var i = 0; i < entries.length; i++) {
        var entry = entries[i];
        if (entry.status === 'sent' || entry.status === 'failed') continue;
        try {
          var after = await sendOne(entry);
          if (!after) continue;
          if (after.status === 'sent') result.sent++;
          else result.failed++;
        } catch (err) {
          // Pause the queue until the connection or session is restored.
          result.needsLogin = err.needsLogin === true;
          await update(entry.id, { status: 'waiting', needsLogin: result.needsLogin });
          break;
        }
      }
      result.waiting = (await list()).filter(function (e) { return e.status === 'waiting'; }).length;
      return result;
    })().finally(function () { syncing = null; });
    return syncing;
  }

  async function retry(id) {
    await update(id, { status: 'waiting', error: null });
    return sync();
  }

  return {
    list: list, sync: sync, retry: retry, clearSent: clearSent, removeEntry: removeEntry, reopen: reopen, channel: channel,
    saveDraft: saveDraft, getDraft: getDraft, listDrafts: listDrafts, removeDraft: removeDraft,
    addPhoto: addPhoto, deletePhoto: deletePhoto, photosFor: photosFor, submit: submit,
  };
})();
