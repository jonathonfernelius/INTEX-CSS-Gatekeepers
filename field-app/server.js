// SR&C Field — the staff app's server.
//
// Runs two ways:
//   - inside the main site, mounted at /field (see server.js at the repo root)
//   - on its own for local testing:  node field-app/server.js -> http://localhost:3200
//
// The optional Aurora pilot saves reports and metrics to PostgreSQL.
// Photos and prototype accounts still use local storage.

const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { pipeline } = require('node:stream/promises');
const http = require('node:http');
const path = require('node:path');

const PORT = Number(process.env.PORT ?? 3200);
const PUBLIC = path.join(__dirname, 'public');
const STORAGE = process.env.FIELD_STORAGE ?? path.join(__dirname, 'storage');
const options = require('./public/options.json');
const auth = require('./auth');
const { isWebsitePassword, requiresPasswordChange, verifyPassword } = require('../services/staffPasswords');
const { saveReport, readReport } = require('./aurora');
const photoStorage = require('./photos');

const pilotEmail = process.env.FIELD_AURORA_STAFF_EMAIL?.trim().toLowerCase();
const sessions = new Map();
const sessionLifetime = 8 * 60 * 60 * 1000;
const mfaFieldRoles = ['Admin', 'FieldStaff'];

function sessionToken(req) {
  return (req.headers.cookie || '').match(/(?:^|; *)field_session=([a-f0-9]{64})(?:;|$)/)?.[1];
}

function sessionCookie(token, age) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `field_session=${token}; Path=/field/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}`;
}

function issueSession(req, person, mfa) {
  const now = Date.now();
  for (const [token, session] of sessions) {
    if (session.expires <= now) sessions.delete(token);
  }
  sessions.delete(sessionToken(req));
  const token = randomBytes(32).toString('hex');
  const staff = { name: person.name, email: person.email, role: person.role };
  sessions.set(token, { staff, mfa, expires: now + sessionLifetime });
  return sessionCookie(token, sessionLifetime / 1000);
}

async function signInFieldWithMfa(db, req, res, email) {
  if (!db) return false;
  const staff = await db('Staff').where({ StaffEmail: email, StaffMFA: true })
    .whereIn('Clearance', mfaFieldRoles).first('StaffFirst', 'StaffLast', 'Clearance');
  if (!staff) return false;
  const person = { email, name: [staff.StaffFirst, staff.StaffLast].filter(Boolean).join(' '), role: staff.Clearance };
  res.append('Set-Cookie', issueSession(req, person, true));
  return true;
}

async function signInFieldWithPassword(db, req, res, email) {
  if (!db) return false;
  const staff = await db('Staff').where({ StaffEmail: email, StaffMFA: false })
    .whereIn('Clearance', mfaFieldRoles).first('StaffFirst', 'StaffLast', 'Clearance', 'StaffPasswordHash');
  if (!staff || requiresPasswordChange(staff.StaffPasswordHash)) return false;
  res.append('Set-Cookie', issueSession(req, {
    email, name: [staff.StaffFirst, staff.StaffLast].filter(Boolean).join(' '), role: staff.Clearance,
  }, false));
  return true;
}

async function authorizedFieldSession(req, res, db, staffMfaEnabled, requireMfa = false) {
  const token = sessionToken(req);
  const session = sessions.get(token);
  if (!session || session.expires <= Date.now()) {
    if (token) sessions.delete(token);
    send(res, 401, { error: 'Log in again to sync field reports' });
    return null;
  }
  if (requireMfa && !session.mfa) {
    send(res, 401, { error: 'Sign in with an email code to finish logging in' });
    return null;
  }
  if (!db) {
    send(res, 503, { error: 'Aurora is not configured' });
    return null;
  }
  const access = await db('Staff').where({ StaffEmail: session.staff.email }).first('Clearance', 'StaffMFA', 'StaffPasswordHash');
  if (!access || access.Clearance === 'None' || Boolean(access.StaffMFA) !== session.mfa
    || (!session.mfa && requiresPasswordChange(access.StaffPasswordHash))
    || (session.mfa && (!staffMfaEnabled || !mfaFieldRoles.includes(access.Clearance)))) {
    sessions.delete(token);
    send(res, 401, { error: 'Your field sign-in has changed. Sign in again or contact the SR&C office.' }, { 'Set-Cookie': sessionCookie('', 0) });
    return null;
  }
  return session.staff;
}

// Demo accounts are created on first start with this password. Change it
// with FIELD_DEMO_PASSWORD, or add real accounts with scripts/add-staff.js.
const DEMO_PASSWORD = process.env.FIELD_DEMO_PASSWORD ?? 'srca-demo-2026';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_JSON = 64 * 1024;
const MAX_PHOTO = 3 * 1024 * 1024;
const PHOTO_TYPES = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' };
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const send = (res, status, body, headers = {}) => {
  const isJson = typeof body === 'object';
  res.writeHead(status, {
    'Content-Type': isJson ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body) : body);
};

const readBody = (req, limit) => new Promise((resolve, reject) => {
  const chunks = [];
  let size = 0;
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > limit) {
      reject(Object.assign(new Error('Too large'), { status: 413 }));
      req.destroy();
    } else {
      chunks.push(chunk);
    }
  });
  req.on('end', () => resolve(Buffer.concat(chunks)));
  req.on('error', reject);
});

// Checks one entry from the phone. Returns a list of problems (empty = OK).
function validate(e) {
  const problems = [];
  const text = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
  if (!e || typeof e !== 'object') return ['Entry is missing'];
  if (!UUID.test(e.id ?? '')) problems.push('id must be a UUID');
  if (!text(e.recordedBy?.name, 100)) problems.push('Your name is required');
  if (!text(e.recordedBy?.email, 200) || !e.recordedBy.email.includes('@')) problems.push('A valid email is required');
  const type = options.entryTypes.find((t) => t.name === e.entryType);
  if (!type) problems.push('Unknown entry type');
  const pillar = options.pillars.find((p) => p.name === e.pillar);
  if (!pillar) problems.push('Unknown pillar');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date ?? '') || Number.isNaN(Date.parse(e.date))) problems.push('Date is invalid');
  if (!options.provinces.includes(e.province)) problems.push('Unknown province');
  if (!text(e.city, 100)) problems.push('City or village is required');
  if (e.note != null && (typeof e.note !== 'string' || e.note.length > 2000)) problems.push('Note is too long');
  if (!Array.isArray(e.metrics)) problems.push('Metrics must be a list');
  else for (const m of e.metrics) {
    if (!pillar?.metrics.includes(m?.type)) problems.push(`Unknown metric: ${m?.type}`);
    if (typeof m?.value !== 'number' || !Number.isFinite(m.value) || m.value < 0 || m.value > 1e9) problems.push(`Invalid number for ${m?.type}`);
  }
  if (!Array.isArray(e.photoIds) || e.photoIds.length > 10 || !e.photoIds.every((id) => UUID.test(id))) problems.push('Photo list is invalid');
  return problems;
}

async function createEntry(req, res, db, staff) {
  let entry;
  try {
    entry = JSON.parse(await readBody(req, MAX_JSON));
  } catch (err) {
    return send(res, err.status ?? 400, { error: err.status ? 'Entry is too large' : 'Invalid JSON' });
  }
  const problems = validate(entry);
  if (problems.length) return send(res, 422, { error: problems.join('; ') });

  if (staff && entry.recordedBy.email.trim().toLowerCase() !== staff.email) {
    return send(res, 403, { error: 'Log in as the staff member who created this report' });
  }
  if (db && new Set(entry.metrics.map((metric) => metric.type)).size !== entry.metrics.length) {
    return send(res, 422, { error: 'Each metric type may appear only once' });
  }

  let photoMetric;
  if (db && entry.photoIds.length) {
    if (!photoStorage.enabled) return send(res, 503, { error: 'Photo storage is unavailable' });
    photoMetric = entry.photoMetric ?? (entry.metrics.length === 1 ? entry.metrics[0].type : null);
    if (!entry.metrics.some((metric) => metric.type === photoMetric)) {
      return send(res, 422, { error: 'Choose which report metric the photos support' });
    }
  }

  const record = {
    id: staff ? entry.id.toLowerCase() : entry.id,
    staffName: staff?.name ?? entry.recordedBy.name.trim(),
    staffEmail: staff?.email ?? entry.recordedBy.email.trim().toLowerCase(),
    projOrBus: options.entryTypes.find((t) => t.name === entry.entryType).projOrBus,
    pillar: entry.pillar,
    entryType: entry.entryType,
    date: entry.date,
    city: entry.city.trim(),
    province: entry.province,
    metrics: entry.metrics,
    note: (entry.note ?? '').trim(),
    photoIds: staff ? entry.photoIds.map((id) => id.toLowerCase()) : entry.photoIds,
    photoMetric,
    status: 'Pending',
    createdOnPhoneAt: entry.createdAt,
    receivedAt: new Date().toISOString(),
  };

  if (db) {
    const result = await saveReport(db, entryFile(record.id), record);
    if (result.error) return send(res, result.status, { error: result.error });
    return send(res, result.duplicate ? 200 : 201, { ok: true, duplicate: result.duplicate });
  }

  // 'wx' fails if the file exists, so a retried upload of the same entry
  // (same id from the phone) is recognised instead of saved twice.
  try {
    await fsp.writeFile(path.join(STORAGE, 'entries', `${entry.id}.json`), JSON.stringify(record, null, 2), { flag: 'wx' });
    console.log(`Entry ${entry.id} received from ${record.staffEmail}`);
    send(res, 201, { ok: true });
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    send(res, 200, { ok: true, duplicate: true });
  }
}

function entryFile(id) {
  return path.join(STORAGE, 'aurora-entries', `${id.toLowerCase()}.json`);
}

async function handleAuroraPhoto(req, res, db, staff, entryId, photoId, action) {
  if (!UUID.test(entryId) || !UUID.test(photoId)) return send(res, 400, { error: 'Bad id' });
  if (!photoStorage.enabled) return send(res, 503, { error: 'Photo storage is unavailable' });
  const report = await readReport(db, entryFile(entryId), staff.email);
  if (!report?.photoMetric || !report.photoIds.includes(photoId.toLowerCase())) {
    return send(res, 404, { error: 'Photo is not part of this report' });
  }

  if (action) {
    const details = await readJson(req, res);
    if (res.headersSent) return;
    if (!details || typeof details !== 'object') return send(res, 400, { error: 'Photo details are required' });
    const { contentType, size } = details;
    if (typeof contentType !== 'string' || !Object.hasOwn(PHOTO_TYPES, contentType)) {
      return send(res, 415, { error: 'Photos must be WebP, JPEG or PNG' });
    }
    if (!Number.isSafeInteger(size) || size < 12 || size > MAX_PHOTO) {
      return send(res, 422, { error: 'The photo must be an image under 3 MB' });
    }
    if (action === 'upload') {
      const url = await photoStorage.prepareUpload(report, photoId, contentType, size);
      return send(res, 200, { url });
    }
    const duplicate = await photoStorage.completeUpload(db, report, photoId, contentType, size);
    if (duplicate === null) return send(res, 422, { error: 'The uploaded file did not match the expected photo' });
    return send(res, duplicate ? 200 : 201, { ok: true, duplicate });
  }

  if (req.method === 'PUT') {
    const type = (req.headers['content-type'] ?? '').split(';')[0];
    if (!Object.hasOwn(PHOTO_TYPES, type)) return send(res, 415, { error: 'Photos must be WebP, JPEG or PNG' });
    let body;
    try {
      body = await readBody(req, MAX_PHOTO);
    } catch (err) {
      return send(res, err.status ?? 400, { error: 'Could not read the photo' });
    }
    if (!photoStorage.matchesImage(type, body)) return send(res, 415, { error: 'The photo does not match its image format' });
    const duplicate = await photoStorage.savePhoto(db, report, photoId, type, body);
    return send(res, duplicate ? 200 : 201, { ok: true, duplicate });
  }

  const image = await photoStorage.readPhoto(db, report, photoId);
  if (!image) return send(res, 404, { error: 'Photo not found' });
  res.writeHead(200, {
    'Content-Type': image.ContentType,
    'Content-Length': image.ContentLength,
    'Cache-Control': 'private, no-store',
  });
  await pipeline(image.Body, res);
}

async function savePhoto(req, res, entryId, photoId) {
  if (!UUID.test(entryId) || !UUID.test(photoId)) return send(res, 400, { error: 'Bad id' });
  const ext = PHOTO_TYPES[(req.headers['content-type'] ?? '').split(';')[0]];
  if (!ext) return send(res, 415, { error: 'Photos must be WebP, JPEG or PNG' });

  let entry;
  try {
    entry = JSON.parse(await fsp.readFile(path.join(STORAGE, 'entries', `${entryId}.json`), 'utf8'));
  } catch {
    return send(res, 404, { error: 'Send the entry before its photos' });
  }
  if (!entry.photoIds.includes(photoId)) return send(res, 400, { error: 'Photo is not part of this entry' });

  let body;
  try {
    body = await readBody(req, MAX_PHOTO);
  } catch (err) {
    return send(res, err.status ?? 400, { error: 'Photo is too large' });
  }
  const dir = path.join(STORAGE, 'photos', entryId);
  await fsp.mkdir(dir, { recursive: true });
  try {
    await fsp.writeFile(path.join(dir, `${photoId}.${ext}`), body, { flag: 'wx' });
    send(res, 201, { ok: true });
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    send(res, 200, { ok: true, duplicate: true });
  }
}

// For checking what arrived while developing. Not for production: it has no login.
async function listEntries(res) {
  const dir = path.join(STORAGE, 'entries');
  const files = (await fsp.readdir(dir)).filter((f) => f.endsWith('.json'));
  const entries = await Promise.all(files.map(async (f) => JSON.parse(await fsp.readFile(path.join(dir, f), 'utf8'))));
  for (const e of entries) {
    const photoDir = path.join(STORAGE, 'photos', e.id);
    e.photosReceived = fs.existsSync(photoDir) ? (await fsp.readdir(photoDir)).length : 0;
  }
  entries.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  send(res, 200, entries);
}

// ---------- Log in and change password ----------
// Stand-in for the real SR&C login. It checks the email and password and
// returns the person's name and role; the app keeps those on the phone so it
// works offline. It does not issue sessions: the real login must, and the
// other API routes must then require one.

const attempts = new Map(); // email -> [times of failed attempts]
const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;

function tooManyAttempts(email) {
  const since = Date.now() - LOCK_MINUTES * 60000;
  const recent = (attempts.get(email) || []).filter((t) => t > since);
  attempts.set(email, recent);
  return recent.length >= LOCK_AFTER;
}

function failedAttempt(email) { attempts.set(email, [...(attempts.get(email) || []), Date.now()]); }

async function readJson(req, res) {
  try {
    return JSON.parse(await readBody(req, 8 * 1024));
  } catch {
    send(res, 400, { error: 'Invalid request' });
    return null;
  }
}

// Returns the staff record if email + password match, else sends the error.
function verify(res, email, password) {
  const key = String(email || '').trim().toLowerCase();
  if (tooManyAttempts(key)) {
    send(res, 429, { error: `Too many tries. Wait ${LOCK_MINUTES} minutes and try again, or ask the office for help.` });
    return null;
  }
  const person = auth.loadStaff(STORAGE).find((s) => s.email === key);
  // Check a hash even for unknown emails, so the answer takes the same time.
  const ok = auth.checkPassword(String(password || ''), person ? person.passwordHash : auth.hashPassword('x'));
  if (!person || !ok) {
    failedAttempt(key);
    send(res, 401, { error: 'Wrong email or password. Try again.' });
    return null;
  }
  attempts.delete(key);
  return person;
}

async function login(req, res, db, staffMfa, passwordSetup) {
  const body = await readJson(req, res);
  if (!body) return;
  if (db || staffMfa) {
    const email = String(body.email || '').trim().toLowerCase();
    if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)
      || typeof body.password !== 'string' || !body.password || body.password.length > 256) {
      return send(res, 400, { error: 'Enter your staff email address and password.' });
    }
    if (!db) return send(res, 503, { error: 'Staff access cannot be checked right now.' });
    const access = await db('Staff').where({ StaffEmail: email })
      .first('StaffEmail', 'StaffFirst', 'StaffLast', 'StaffMFA', 'Clearance', 'StaffPasswordHash');
    if (access?.StaffMFA) {
      if (staffMfa && mfaFieldRoles.includes(access.Clearance)
        && await staffMfa.beginPassword(req, res, 'field', email, body.password)) {
        return send(res, 200, { verifyCode: true });
      }
      return send(res, 401, { error: 'Email or password was not recognized, or the code could not be sent.' });
    }
    if (tooManyAttempts(email)) return send(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
    if (access && mfaFieldRoles.includes(access.Clearance) && verifyPassword(body.password, access.StaffPasswordHash)) {
      attempts.delete(email);
      if (requiresPasswordChange(access.StaffPasswordHash)) {
        if (passwordSetup?.start(res, 'field', access)) return send(res, 200, { setPassword: true });
        return send(res, 503, { error: 'Password setup is temporarily unavailable.' });
      }
      const person = { email, name: [access.StaffFirst, access.StaffLast].filter(Boolean).join(' '), role: access.Clearance };
      return send(res, 200, person, { 'Set-Cookie': issueSession(req, person, false) });
    }
    if (email !== pilotEmail || isWebsitePassword(access?.StaffPasswordHash)) {
      failedAttempt(email);
      return send(res, 401, { error: 'Wrong email or password. Try again.' });
    }
  }
  const person = verify(res, body.email, body.password);
  if (!person) return;
  const headers = {};
  if (pilotEmail) {
    if (person.email !== pilotEmail || auth.checkPassword('srca-demo-2026', person.passwordHash)) {
      return send(res, 403, { error: 'Use the configured field test account with its private password' });
    }
    if (!db) return send(res, 503, { error: 'Staff access cannot be checked right now' });
    const access = await db('Staff').where({ StaffEmail: person.email }).first('Clearance', 'StaffMFA');
    if (!access || access.Clearance === 'None') {
      return send(res, 403, { error: 'This staff account does not have access to the field app' });
    }
    if (access.StaffMFA) return send(res, 403, { error: 'Sign-in is temporarily unavailable for this account.' });
    headers['Set-Cookie'] = issueSession(req, person, false);
  }
  send(res, 200, { name: person.name, email: person.email, role: person.role }, headers);
}

async function changePassword(req, res) {
  const body = await readJson(req, res);
  if (!body) return;
  if (typeof body.next !== 'string' || body.next.length < 12) return send(res, 422, { error: 'The new password needs at least 12 characters.' });
  const person = verify(res, body.email, body.current);
  if (!person) return;
  auth.upsertStaff(STORAGE, { email: person.email, name: person.name, role: person.role, password: body.next });
  send(res, 200, { ok: true });
}

// One report, for the phone's "sent report" screen. Not for production: it
// has no login, so anyone with the id could read it.
async function getEntry(res, id) {
  if (!UUID.test(id)) return send(res, 400, { error: 'Bad id' });
  try {
    send(res, 200, JSON.parse(await fsp.readFile(path.join(STORAGE, 'entries', `${id}.json`), 'utf8')));
  } catch {
    send(res, 404, { error: 'Not found' });
  }
}

// A sent photo, so staff can see their sent reports' photos (online only:
// the phone deletes its copy once the photo is sent).
async function getPhoto(req, res, entryId, photoId) {
  if (!UUID.test(entryId) || !UUID.test(photoId)) return send(res, 400, { error: 'Bad id' });
  const dir = path.join(STORAGE, 'photos', entryId);
  let file;
  try {
    file = (await fsp.readdir(dir)).find((f) => f.startsWith(photoId + '.'));
  } catch { /* no photos for this entry */ }
  if (!file) return send(res, 404, { error: 'Not found' });
  const type = Object.keys(PHOTO_TYPES).find((t) => PHOTO_TYPES[t] === path.extname(file).slice(1));
  // Photos never change once sent, so the phone may keep them for a day.
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400' });
  fs.createReadStream(path.join(dir, file)).pipe(res);
}

async function serveStatic(req, res, pathname) {
  // Short, shareable addresses: /install is the "Get SR&C Field" page.
  const alias = { '/': 'index.html', '/install': 'install.html' }[pathname];
  const file = path.normalize(path.join(PUBLIC, alias || pathname));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 404, 'Not found');
  let stat;
  try {
    stat = await fsp.stat(file);
    if (!stat.isFile()) throw new Error('not a file');
  } catch {
    return send(res, 404, 'Not found');
  }
  // The service worker handles offline caching. Here every file is
  // revalidated with an ETag, so an unchanged file costs a tiny 304.
  const etag = `"${stat.size.toString(36)}-${Math.round(stat.mtimeMs).toString(36)}"`;
  const headers = { ETag: etag, 'Cache-Control': 'no-cache', 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  res.writeHead(200, { ...headers, 'Content-Length': stat.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

// Handles one request. Paths are relative to wherever the app is mounted:
// "/" on its own, or "/field/" inside the main site (see module.exports).
async function handler(req, res, db, staffMfa = null, passwordSetup) {
  const staffMfaEnabled = Boolean(staffMfa);
  // Inside the main site, "/field" must become "/field/" so the app's
  // relative links (app.css, api/…) resolve under /field/.
  if (req.originalUrl && req.url.split('?')[0] === '/' && !req.originalUrl.split('?')[0].endsWith('/')) {
    const [base, query] = req.originalUrl.split('?');
    res.writeHead(301, { Location: base + '/' + (query ? '?' + query : '') });
    return res.end();
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  try {
    const { pathname, searchParams } = new URL(req.url, 'http://localhost');
    const photo = pathname.match(/^\/api\/entries\/([^/]+)\/photos\/([^/]+)(?:\/(upload|complete))?$/);
    const one = pathname.match(/^\/api\/entries\/([^/]+)$/);
    const sessionRequired = Boolean(pilotEmail || db) || staffMfaEnabled;

    if (pathname === '/health') return send(res, 200, { status: 'ok' });
    if (pathname === '/api/sign-in-options' && req.method === 'GET') {
      return send(res, 200, { emailCode: staffMfaEnabled, password: !staffMfaEnabled || Boolean(pilotEmail), sessionRequired }, { 'Cache-Control': 'no-store' });
    }
    if (pathname === '/api/session' && req.method === 'GET') {
      const person = await authorizedFieldSession(req, res, db, staffMfaEnabled, searchParams.get('mfa') === 'required');
      if (person) return send(res, 200, person);
      return;
    }
    if (pathname === '/api/login' && req.method === 'POST') return await login(req, res, db, staffMfa, passwordSetup);
    if (pathname === '/api/logout' && req.method === 'POST') {
      sessions.delete(sessionToken(req));
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
    }
    if (pathname === '/api/password' && req.method === 'POST') {
      if (sessionRequired) return send(res, 403, { error: 'Ask the SR&C office to reset your password' });
      return await changePassword(req, res);
    }

    let staff;
    if (sessionRequired && (pathname === '/api/entries' || one || photo)) {
      staff = await authorizedFieldSession(req, res, db, staffMfaEnabled);
      if (!staff) return;

      if (one && req.method === 'GET') {
        if (!UUID.test(one[1])) return send(res, 400, { error: 'Bad id' });
        const report = await readReport(db, entryFile(one[1]), staff.email);
        if (!report) return send(res, 404, { error: 'Not found' });
        const { auroraEntryId, entryId, ...details } = report;
        return send(res, 200, details);
      }
      if (photo && (photo[3] ? req.method === 'POST' : req.method === 'PUT' || req.method === 'GET')) {
        return await handleAuroraPhoto(req, res, db, staff, photo[1], photo[2], photo[3]);
      }
    }
    if (pathname === '/api/entries' && req.method === 'POST') return await createEntry(req, res, staff ? db : null, staff);
    if (pathname === '/api/entries' && req.method === 'GET' && !req.originalUrl && !sessionRequired) return await listEntries(res);
    if (photo?.[3] === 'upload' && req.method === 'POST' && !sessionRequired) {
      return send(res, 200, { direct: false });
    }
    if (photo?.[3]) return send(res, 404, { error: 'Not found' });
    if (photo && req.method === 'PUT') return await savePhoto(req, res, photo[1], photo[2]);
    if (photo && req.method === 'GET') return await getPhoto(req, res, photo[1], photo[2]);
    if (one && req.method === 'GET') return await getEntry(res, one[1]);
    if (pathname.startsWith('/api/')) return send(res, 404, { error: 'Not found' });
    if (req.method === 'GET' || req.method === 'HEAD') return await serveStatic(req, res, decodeURIComponent(pathname));
    send(res, 405, 'Method not allowed');
  } catch (err) {
    console.error('Field request failed', err.code ?? err.name);
    if (!res.headersSent) send(res, 500, { error: 'Server error' });
  }
}

// A storage problem must never stop the main site from starting, so it is
// logged here and the field app's own requests then fail on their own.
try {
  fs.mkdirSync(path.join(STORAGE, 'entries'), { recursive: true });
  if (pilotEmail || process.env.STAFF_MFA_POOL_ID || process.env.DB_HOST) fs.mkdirSync(path.join(STORAGE, 'aurora-entries'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(STORAGE, 'photos'), { recursive: true });
  if (auth.seedDemoStaff(STORAGE, DEMO_PASSWORD)) {
    console.log(`SR&C Field: created demo accounts: ` + auth.loadStaff(STORAGE).map((s) => s.email).join(', '));
  }
} catch (err) {
  console.error(`SR&C Field: can't use storage folder ${STORAGE}. Set FIELD_STORAGE to a writable folder.`, err.message);
}

// Inside the main site: app.use('/field', require('./field-app/server').handler)
module.exports = { handler, signInFieldWithMfa, signInFieldWithPassword };

// On its own, for local testing: node field-app/server.js
if (require.main === module) {
  http.createServer(handler).listen(PORT, () => console.log(`SR&C field app on http://localhost:${PORT}`));
}
