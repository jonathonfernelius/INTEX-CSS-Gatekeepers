/**
 * Application module for router; its exports are called by the server or related workflow.
 */

const { reviewLimit } = require('../services/adminOverview');
const { currentOverviewRange, loadOverview, applyOverviewAi } = require('../services/adminOverviewCache');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const { maxEmailBodyLength, newsletterBrowserPreview } = require('../services/newsletters');
const { photos, newsletterLayout, newsletterSourceIds, reportPhotoReferences, reportPhotoSlots } = require('../services/newsletterLayout');
const { photoReference, listReportPhotos, areApprovedReportPhotos, renderReportPhoto, loadReportPhotoVariants } = require('../services/newsletterReportPhotos');
const { registerNewsletterEditor } = require('./newsletterEditor');
const { hashPassword, managedPassword, requiresPasswordChange, verifyPassword } = require('../services/staffPasswords');

const {
    uploadDocument,
    getDocumentUrl,
    deleteDocument,
    MAX_FILE_SIZE
} = require('../services/documentService');
const { S3Client, GetObjectCommand, DeleteObjectsCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const photoBucket = process.env.FIELD_PHOTO_BUCKET;
const s3 = photoBucket ? new S3Client({ region: process.env.FIELD_PHOTO_REGION || 'us-east-2' }) : null;

const sessions = new Map();
const lockouts = new Map();
const sessionDuration = 8 * 60 * 60 * 1000;
const inquiryStatuses = ['New', 'Contacted', 'In conversation', 'Partner/Donor', 'Closed', 'Do not contact'];
const adminRoles = ['Admin', 'Editor', 'Viewer'];
const inquiryReturnCookie = 'admin_inquiry_return';
const inquiryReturnOptions = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/admin' };
const entryStatuses = ['Pending', 'Approved', 'Rejected'];

function localCalendarDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Pacific/Guadalcanal', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const part = (type) => parts.find((item) => item.type === type)?.value;
  return new Date(Date.UTC(Number(part('year')), Number(part('month')) - 1, Number(part('day'))));
}

function businessDaysSince(value, now = new Date()) {
  const received = localCalendarDate(value);
  const today = localCalendarDate(now);
  if (!received || !today || received >= today) return 0;
  let count = 0;
  for (const day = new Date(received.getTime() + 86400000); day <= today; day.setUTCDate(day.getUTCDate() + 1)) {
    const weekday = day.getUTCDay();
    if (weekday !== 0 && weekday !== 6) count += 1;
  }
  return count;
}

function addInquiryAging(inquiry, now = new Date()) {
  const businessDays = inquiry.Status === 'New' ? businessDaysSince(inquiry.Date, now) : 0;
  return { ...inquiry, businessDays, overdue: inquiry.Status === 'New' && businessDays >= 5 };
}

function readToken(req) {
  return (req.headers.cookie || '').match(/(?:^|; *)admin_session=([a-f0-9]{64})(?:;|$)/)?.[1] || '';
}

function setCookie(res, token, age) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.append('Set-Cookie', 'admin_session=' + token + '; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=' + age + secure);
}

function issueSession(req, res, email, mfa) {
  sessions.delete(readToken(req));
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { email, mfa, expires: Date.now() + sessionDuration });
  setCookie(res, token, sessionDuration / 1000);
}

async function signInAdminWithMfa(db, req, res, email) {
  const staff = await db('Staff').where({ StaffEmail: email, StaffMFA: true })
    .whereIn('Clearance', adminRoles).first('StaffEmail');
  if (!staff) return false;
  lockouts.delete(email);
  issueSession(req, res, email, true);
  return true;
}

async function signInAdminWithPassword(db, req, res, email) {
  const staff = await db('Staff').where({ StaffEmail: email, StaffMFA: false })
    .whereIn('Clearance', adminRoles).first('StaffPasswordHash');
  if (!staff || requiresPasswordChange(staff.StaffPasswordHash)) return false;
  issueSession(req, res, email, false);
  return true;
}

function addAudit(trx, staffEmail, type, id, action, details) {
  return trx('AdminAuditLog').insert({
    StaffEmail: staffEmail,
    EntityType: type,
    EntityID: String(id),
    Action: action,
    Details: JSON.stringify(details || {}),
  });
}

function csrfFor(req) {
  return crypto.createHmac('sha256', readToken(req))
    .update('document-management')
    .digest('hex');
}

function verifyAdminCsrf(req, res, next) {
  const supplied = req.body?.csrf;
  if (
    typeof supplied !== 'string' ||
    !/^[a-f0-9]{64}$/.test(supplied) ||
    !crypto.timingSafeEqual(Buffer.from(supplied, 'hex'), Buffer.from(csrfFor(req), 'hex'))
  ) {
    return res.status(403).send('Invalid form token. Reload the page and try again.');
  }
  return next();
}

function inquiryQuery(db, filters) {
  const query = db('Inquiry as i')
    .join('User as u', 'i.UserEmail', 'u.UserEmail')
    .select(
      'i.InquiryID', 'i.InquiryType', 'i.Organization', 'i.Role', 'i.Country',
      'i.GivingRange', 'i.Program', 'i.Message', 'i.SourcePage',
      'i.Date', 'i.Status', 'i.Responder', 'u.UserEmail', 'u.UserFirst', 'u.UserLast',
    )
    .orderBy('i.Date', 'desc');
  if (inquiryStatuses.includes(filters.status)) query.where('i.Status', filters.status);
  if (filters.type) query.where('i.InquiryType', filters.type);
  if (filters.owner) query.where('i.Responder', filters.owner);
  if (filters.pillar) {
    query.whereIn('i.InquiryID', db('InquiryPillar').select('InquiryID').where('Pillar', filters.pillar));
  }
  if (filters.search) {
    const term = '%' + filters.search + '%';
    query.where(function () {
      this.whereILike('u.UserFirst', term)
        .orWhereILike('u.UserLast', term)
        .orWhereILike('u.UserEmail', term)
        .orWhereILike('i.Organization', term)
        .orWhereILike('i.Message', term);
    });
  }
  return query;
}

function validIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const parsed = new Date(value + 'T00:00:00.000Z');
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value ? '' : value;
}

function entryQuery(db, filters) {
  const query = db('Entry as e').join('Staff as s', 'e.StaffEmail', 's.StaffEmail')
    .select(
      'e.EntryID', 'e.StaffEmail', 'e.ProjOrBus', 'e.Pillar', 'e.EntryType',
      'e.Date', 'e.City', 'e.Province', 'e.Note', 'e.Status', 'e.CreatedAt',
      's.StaffFirst', 's.StaffLast',
    )
    .orderBy('e.Date', 'desc')
    .orderBy('e.EntryID', 'desc');

  if (entryStatuses.includes(filters.status)) query.where('e.Status', filters.status);
  if (filters.type) query.where('e.EntryType', filters.type);
  if (filters.pillar) query.where('e.Pillar', filters.pillar);
  if (filters.owner) query.where('e.StaffEmail', filters.owner);
  if (filters.province) query.where('e.Province', filters.province);
  if (filters.dateFrom) query.where('e.Date', '>=', filters.dateFrom);
  if (filters.dateTo) query.where('e.Date', '<=', filters.dateTo);
  if (filters.search) {
    const term = '%' + filters.search + '%';
    query.where(function () {
      this.whereILike('e.ProjOrBus', term)
        .orWhereILike('e.Note', term)
        .orWhereILike('e.City', term)
        .orWhereILike('e.Province', term)
        .orWhereILike('e.EntryType', term)
        .orWhereILike('e.Pillar', term)
        .orWhereILike('s.StaffFirst', term)
        .orWhereILike('s.StaffLast', term)
        .orWhereILike('s.StaffEmail', term);
    });
  }
  return query;
}

function csvCell(value) {
  const text = value == null ? '' : String(value);
  return '"' + text.replace(/"/g, '""') + '"';
}

const defaultClearances = ['Admin', 'Editor', 'Viewer', 'FieldStaff', 'None'];
const staffListColumns = ['StaffEmail', 'StaffFirst', 'StaffLast', 'Clearance', 'StaffMFA'];
function normalizeStaffInput(body) {
  return {
    StaffEmail: String(body.StaffEmail || '').trim().toLowerCase(),
    StaffFirst: String(body.StaffFirst || '').trim(),
    StaffLast: String(body.StaffLast || '').trim(),
    Clearance: String(body.Clearance || '').trim(),
    StaffMFA: body.StaffMFA === 'true',
    password: body.StaffMFA === 'true' ? '' : String(body.password || ''),
  };
}
function validateStaffInput(values, clearances, passwordRequired) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.StaffEmail) || values.StaffEmail.length > 254) return 'Enter a valid email address no longer than 254 characters.';
  if (!values.StaffFirst || values.StaffFirst.length > 100) return 'First name is required and must be 100 characters or fewer.';
  if (!values.StaffLast || values.StaffLast.length > 100) return 'Last name is required and must be 100 characters or fewer.';
  if (!values.Clearance || values.Clearance.length > 100 || !clearances.includes(values.Clearance)) return 'Choose a recognized staff clearance.';
  if (passwordRequired && values.password.length < 12) return 'Set a password with at least 12 characters.';
  if (values.password && values.password.length < 12) return 'A new password must be at least 12 characters.';
  if (values.password.length > 256) return 'Password must be 256 characters or fewer.';
  return '';
}
async function loadStaffPageData(db) {
  const staff = await db('Staff').select(staffListColumns).orderBy('StaffLast').orderBy('StaffFirst');
  return { staff, clearances: defaultClearances };
}
async function renderStaffPage(res, db, options = {}) {
  const data = await loadStaffPageData(db);
  return res.status(options.status || 200).render('admin/staff', {
    title: 'Staff accounts', active: 'staff', ...data,
    error: options.error || '', form: options.form || {}, notice: options.notice || '',
  });
}
async function renderStaffEditPage(res, db, email, options = {}) {
  const staff = await db('Staff').where({ StaffEmail: email }).select(staffListColumns).first();
  if (!staff) return res.status(404).render('admin/not-found', { title: 'Staff account not found' });
  return res.status(options.status || 200).render('admin/staff-form', {
    title: 'Edit staff account', active: 'staff', staff, staffRecordEmail: email,
    clearances: defaultClearances, error: options.error || '', notice: options.notice || '',
  });
}
function staffNotice(code) {
  return ({ created: 'Staff account created.', invited: 'Staff account saved. Cognito sign-in is ready.', updated: 'Staff account updated.', 'password-reset': 'Temporary Cognito password set. Share it with the employee through an approved private channel.', deleted: 'Staff account deleted.' })[code] || '';
}

// server.js supplies database and service dependencies here, keeping each route
// focused on request validation, authorization, and choosing the next screen.
function createAdminRouter(db, staffMfa, passwordSetup, newsletters, draftNewsletter, notifyInquiryAssignment, reviewOverview, overviewCache) {
  const router = express.Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.locals.staffMfaAvailable = Boolean(staffMfa);
    next();
  });

  async function sendInvitation(email) {
    try {
      await staffMfa.invite(email);
    } catch (err) {
      console.error('Staff MFA invitation failed:', err.name);
      throw Object.assign(new Error('The invitation could not be sent. No staff changes were saved. Please try again.'), { code: 'STAFF_INVITE' });
    }
  }

  function loginPage(res, { status = 200, error = '', email = '' } = {}) {
    return res.status(status).render('admin/login', { title: 'Admin sign in', error, email });
  }

  // Sign-in routes are public. Successful password or MFA checks create the
  // in-memory admin session used by the protected routes registered below.
  router.get('/login', (req, res) => loginPage(res, {
    error: req.query.mfa === 'failed' ? 'Sign-in could not be completed. Try again or contact the SR&C office.' : '',
  }));

  router.post('/login', async (req, res) => {
    try {
      const email = String(req.body.email || '').trim().toLowerCase();
      const password = String(req.body.password || '');
      if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        return loginPage(res, { status: 400, error: 'Enter a valid email address.' });
      }
      const staff = await db('Staff').where({ StaffEmail: email }).whereIn('Clearance', adminRoles)
        .select('StaffEmail', 'StaffPasswordHash', 'StaffMFA', 'Clearance').first();
      if (staff?.StaffMFA) {
        if (!staffMfa) return loginPage(res, { status: 503, email, error: 'Sign-in is temporarily unavailable for this account.' });
        if (await staffMfa.beginPassword(req, res, 'admin', email, password)) return res.redirect(303, '/staff-auth/verify');
        return loginPage(res, { status: 401, email, error: 'Email or password was not recognized, or the code could not be sent.' });
      }
      const cutoff = Date.now() - 15 * 60 * 1000;
      const tries = (lockouts.get(email) || []).filter((time) => time > cutoff);
      if (tries.length >= 5) {
        return loginPage(res, { status: 429, email, error: 'Too many attempts. Wait 15 minutes and try again.' });
      }
      if (!staff || !verifyPassword(password, staff.StaffPasswordHash)) {
        lockouts.set(email, [...tries, Date.now()]);
        return loginPage(res, { status: 401, email, error: 'Email or password was not recognized.' });
      }
      lockouts.delete(email);
      if (requiresPasswordChange(staff.StaffPasswordHash)) {
        if (passwordSetup?.start(res, 'admin', staff)) return res.redirect(303, '/staff-password/setup');
        return loginPage(res, { status: 503, email, error: 'Password setup is temporarily unavailable.' });
      }
      issueSession(req, res, email, false);
      return res.redirect('/admin');
    } catch (err) {
      console.error('Admin sign-in failed:', err.name);
      return loginPage(res, { status: 503, error: 'The sign-in service could not reach the staff database. Try again or contact the SR&C office.' });
    }
  });

  router.post('/logout', (req, res) => {
    sessions.delete(readToken(req));
    setCookie(res, '', 0);
    return res.redirect('/admin/login');
  });

  function redirectToLogin(req, res) {
    const id = /^\/inquiries\/([1-9]\d{0,9})\/?$/.exec(req.path)?.[1];
    if (req.method === 'GET' && id && Number(id) <= 2147483647) {
      res.cookie(inquiryReturnCookie, id, { ...inquiryReturnOptions, maxAge: 15 * 60 * 1000 });
    }
    return res.redirect('/admin/login');
  }

  // Every route after this middleware requires a live session. The staff row
  // is reloaded on each request so removed or downgraded accounts lose access.
  router.use(async (req, res, next) => {
    const token = readToken(req);
    const session = sessions.get(token);
    if (!session || session.expires <= Date.now()) {
      if (token) sessions.delete(token);
      return req.method === 'GET' ? redirectToLogin(req, res) : res.status(401).send('Please sign in again.');
    }
    try {
      const staff = await db('Staff').where({ StaffEmail: session.email }).whereIn('Clearance', adminRoles)
        .select('StaffEmail', 'StaffFirst', 'StaffLast', 'Clearance', 'StaffMFA', 'StaffPasswordHash').first();
      if (!staff || Boolean(staff.StaffMFA) !== session.mfa || (session.mfa && !staffMfa)
        || (!session.mfa && requiresPasswordChange(staff.StaffPasswordHash))) {
        sessions.delete(token);
        setCookie(res, '', 0);
        return redirectToLogin(req, res);
      }
      req.admin = { email: staff.StaffEmail, name: [staff.StaffFirst, staff.StaffLast].filter(Boolean).join(' '), role: staff.Clearance };
      res.locals.adminUser = req.admin;
      res.locals.canEdit = ['Admin', 'Editor'].includes(staff.Clearance);
      res.locals.isAdmin = staff.Clearance === 'Admin';
      res.locals.staffCsrf = csrfFor(req);
      return next();
    } catch (err) { return next(err); }
  });

  const requireRole = (...roles) => (req, res, next) => {
    if (roles.includes(req.admin.role)) return next();
    return res.status(403).send('You do not have permission to perform this action.');
  };

  // Overview: summarize queues and overdue inquiries for the admin landing page.
  router.get('/', async (req, res, next) => {
    const inquiryId = (req.headers.cookie || '').match(/(?:^|; *)admin_inquiry_return=([1-9]\d{0,9})(?=;|$)/)?.[1];
    if (inquiryId && Number(inquiryId) <= 2147483647) {
      res.clearCookie(inquiryReturnCookie, inquiryReturnOptions);
      return res.redirect('/admin/inquiries/' + inquiryId);
    }
    try {
      const monthStart = new Date();
      monthStart.setUTCDate(1);
      monthStart.setUTCHours(0, 0, 0, 0);
      const [inq, pending, approved, newInquiries, monthInquiries, staffCount, newInquiryRows] = await Promise.all([
        db('Inquiry').count({ count: '*' }).first(),
        db('Entry').where('Status', 'Pending').count({ count: '*' }).first(),
        db('Entry').where('Status', 'Approved').count({ count: '*' }).first(),
        db('Inquiry').where('Status', 'New').count({ count: '*' }).first(),
        db('Inquiry').where('Date', '>=', monthStart).count({ count: '*' }).first(),
        db('Staff').count({ count: '*' }).first(),
        db('Inquiry as i').join('User as u', 'i.UserEmail', 'u.UserEmail')
          .where('i.Status', 'New')
          .select('i.InquiryID', 'i.InquiryType', 'i.Organization', 'i.Date', 'i.Status', 'u.UserEmail', 'u.UserFirst', 'u.UserLast'),
      ]);
      const overdueInquiries = newInquiryRows.map((item) => addInquiryAging(item))
        .filter((item) => item.overdue).sort((a, b) => new Date(a.Date) - new Date(b.Date));
      return res.render('admin/dashboard', { title: 'Overview', counts: {
        inquiries: Number(inq.count), pending: Number(pending.count), approved: Number(approved.count),
        newInquiries: Number(newInquiries.count), monthInquiries: Number(monthInquiries.count), staff: Number(staffCount.count),
        overdueInquiries: overdueInquiries.length,
      }, overdueInquiries: overdueInquiries.slice(0, 5) });
    } catch (err) { return next(err); }
  });

  // Staff account maintenance is Admin-only because it changes access to the
  // entire admin and field-reporting system.
  router.get('/staff', requireRole('Admin'), async (req, res, next) => {
    try { return await renderStaffPage(res, db, { notice: staffNotice(String(req.query.notice || '')) }); }
    catch (err) { return next(err); }
  });
  router.post('/staff', requireRole('Admin'), verifyAdminCsrf, async (req, res, next) => {
    const values = normalizeStaffInput(req.body);
    try {
      const error = validateStaffInput(values, defaultClearances, !values.StaffMFA)
        || (values.StaffMFA && !staffMfa ? 'Cognito staff sign-in is unavailable.' : '');
      if (error) return await renderStaffPage(res, db, { error, form: values, status: 400 });
      await db.transaction(async (trx) => {
        await trx('Staff').insert({
          StaffEmail: values.StaffEmail, StaffFirst: values.StaffFirst, StaffLast: values.StaffLast,
          Clearance: values.Clearance, StaffPasswordHash: values.StaffMFA ? managedPassword : hashPassword(values.password, true),
          StaffMFA: values.StaffMFA,
        });
        if (values.StaffMFA) await sendInvitation(values.StaffEmail);
        await addAudit(trx, req.admin.email, 'Staff', values.StaffEmail, 'created', { clearance: values.Clearance, mfaEnabled: values.StaffMFA });
      });
      return res.redirect('/admin/staff?notice=' + (values.StaffMFA ? 'invited' : 'created'));
    } catch (err) {
      if (err.code === '23505') return await renderStaffPage(res, db, { error: 'A staff account already uses that email address.', form: normalizeStaffInput(req.body), status: 409 });
      if (err.code === 'STAFF_INVITE') return await renderStaffPage(res, db, { error: err.message, form: values, status: 502 });
      return next(err);
    }
  });
  router.get('/staff/:staffEmail/edit', requireRole('Admin'), async (req, res, next) => {
    try {
      const email = String(req.params.staffEmail || '').trim().toLowerCase();
      const staff = await db('Staff').where({ StaffEmail: email }).select(staffListColumns).first();
      if (!staff) return res.status(404).render('admin/not-found', { title: 'Staff account not found' });
      const data = await loadStaffPageData(db);
      return res.render('admin/staff-form', { title: 'Edit staff account', active: 'staff', staff, staffRecordEmail: email, clearances: data.clearances, error: '', notice: staffNotice(String(req.query.notice || '')) });
    } catch (err) { return next(err); }
  });
  router.post('/staff/:staffEmail', requireRole('Admin'), verifyAdminCsrf, async (req, res, next) => {
    const oldEmail = String(req.params.staffEmail || '').trim().toLowerCase();
    const values = normalizeStaffInput(req.body);
    try {
      const before = await db('Staff').where({ StaffEmail: oldEmail }).first();
      if (!before) return res.status(404).render('admin/not-found', { title: 'Staff account not found' });
      const data = await loadStaffPageData(db);
      const requestedMfa = req.body.StaffMFA === undefined ? Boolean(before.StaffMFA) : req.body.StaffMFA === 'true';
      values.StaffMFA = Boolean(before.StaffMFA);
      values.password = before.StaffMFA ? '' : String(req.body.password || '');
      const changedEmail = values.StaffEmail !== oldEmail;
      const failure = requestedMfa !== Boolean(before.StaffMFA)
        ? 'An account’s MFA choice cannot be changed after creation.'
        : validateStaffInput(values, data.clearances, false)
          || (before.StaffMFA && changedEmail ? 'Resolve the existing Cognito identity before changing an MFA-enabled staff email.' : '')
          || (before.StaffMFA && !staffMfa ? 'Cognito staff sign-in is unavailable.' : '');
      if (failure) return res.status(400).render('admin/staff-form', {
        title: 'Edit staff account', active: 'staff', staff: { ...values, StaffEmail: values.StaffEmail || oldEmail }, staffRecordEmail: oldEmail,
        clearances: data.clearances, error: failure, originalMfa: Boolean(before.StaffMFA),
      });
      if (before.Clearance === 'Admin' && values.Clearance !== 'Admin') {
        const admins = await db('Staff').where('Clearance', 'Admin').count({ count: '*' }).first();
        if (Number(admins.count) <= 1) return res.status(400).render('admin/staff-form', {
          title: 'Edit staff account', active: 'staff', staff: { ...values, StaffEmail: values.StaffEmail || oldEmail }, staffRecordEmail: oldEmail,
          clearances: data.clearances, error: 'You cannot remove Admin clearance from the last administrator.', originalMfa: Boolean(before.StaffMFA),
        });
      }
      const newHash = before.StaffMFA ? managedPassword : values.password ? hashPassword(values.password, true) : before.StaffPasswordHash;
      await db.transaction(async (trx) => {
        const current = await trx('Staff').where({ StaffEmail: oldEmail }).forUpdate().first();
        if (!current || ['StaffFirst', 'StaffLast', 'Clearance', 'StaffPasswordHash', 'StaffMFA'].some((key) => current[key] !== before[key])) {
          throw Object.assign(new Error('This staff account changed. Reopen it and try again.'), { code: 'STAFF_CONFLICT' });
        }
        const updated = {
          StaffEmail: values.StaffEmail, StaffFirst: values.StaffFirst, StaffLast: values.StaffLast,
          Clearance: values.Clearance, StaffPasswordHash: newHash, StaffMFA: Boolean(before.StaffMFA),
        };
        if (changedEmail) {
          await trx('Staff').insert(updated);
          await trx('Inquiry').where('Responder', oldEmail).update({ Responder: values.StaffEmail });
          await trx('Entry').where('StaffEmail', oldEmail).update({ StaffEmail: values.StaffEmail });
          await trx('AdminAuditLog').where('StaffEmail', oldEmail).update({ StaffEmail: values.StaffEmail });
          await trx('Staff').where('StaffEmail', oldEmail).del();
        } else {
          await trx('Staff').where('StaffEmail', oldEmail).update(updated);
        }
        const actorEmail = req.admin.email === oldEmail && changedEmail ? values.StaffEmail : req.admin.email;
        await addAudit(trx, actorEmail, 'Staff', values.StaffEmail, 'updated', {
          clearance: values.Clearance, emailChanged: changedEmail, passwordChanged: Boolean(values.password), mfaEnabled: Boolean(before.StaffMFA),
        });
      });
      if (changedEmail) for (const session of sessions.values()) {
        if (session.email === oldEmail) {
          session.email = values.StaffEmail;
        }
      }
      return res.redirect('/admin/staff?notice=updated');
    } catch (err) {
      if (err.code === 'STAFF_CONFLICT') {
        return await renderStaffEditPage(res, db, oldEmail, { error: err.message, status: 409 });
      }
      if (err.code === '23505') {
        const data = await loadStaffPageData(db);
        return res.status(409).render('admin/staff-form', {
          title: 'Edit staff account', active: 'staff',
          staff: { ...normalizeStaffInput(req.body), StaffEmail: String(req.body.StaffEmail || req.params.staffEmail).trim().toLowerCase() }, staffRecordEmail: String(req.params.staffEmail).trim().toLowerCase(),
          clearances: data.clearances, error: 'A staff account already uses that email address.',
        });
      }
      return next(err);
    }
  });
  router.post('/staff/:staffEmail/reset-password', requireRole('Admin'), verifyAdminCsrf, async (req, res, next) => {
    const email = String(req.params.staffEmail || '').trim().toLowerCase();
    const password = req.body?.temporaryPassword;
    const passwordConfirmation = req.body?.temporaryPasswordConfirmation;
    try {
      const staff = await db('Staff').where({ StaffEmail: email }).first('StaffEmail', 'StaffMFA');
      if (!staff) return res.status(404).render('admin/not-found', { title: 'Staff account not found' });
      if (!staff.StaffMFA || !staffMfa) return await renderStaffEditPage(res, db, email, {
        error: 'Cognito password reset is available only for MFA-enabled staff accounts.', status: 400,
      });
      if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
        return await renderStaffEditPage(res, db, email, {
          error: 'Enter a temporary password between 12 and 256 characters.', status: 400,
        });
      }
      if (password !== passwordConfirmation) return await renderStaffEditPage(res, db, email, {
        error: 'The temporary passwords do not match.', status: 400,
      });
      await db.transaction(async (trx) => {
        const current = await trx('Staff').where({ StaffEmail: email }).forUpdate().first('StaffEmail', 'StaffMFA');
        if (!current?.StaffMFA) throw Object.assign(new Error('This staff account changed. Reopen it and try again.'), { code: 'STAFF_CONFLICT' });
        try {
          await staffMfa.resetPassword(email, password);
        } catch (error) {
          console.error('Cognito staff password reset failed:', error.name);
          throw Object.assign(new Error('Cognito could not reset this password. No staff changes were saved.'), { code: 'STAFF_PASSWORD_RESET' });
        }
        await addAudit(trx, req.admin.email, 'Staff', email, 'Cognito password reset', { temporary: true });
      });
      return res.redirect('/admin/staff/' + encodeURIComponent(email) + '/edit?notice=password-reset');
    } catch (err) {
      if (err.code === 'STAFF_CONFLICT' || err.code === 'STAFF_PASSWORD_RESET') {
        return await renderStaffEditPage(res, db, email, { error: err.message, status: err.code === 'STAFF_CONFLICT' ? 409 : 502 });
      }
      return next(err);
    }
  });
  router.post('/staff/:staffEmail/delete', requireRole('Admin'), verifyAdminCsrf, async (req, res, next) => {
    try {
      const email = String(req.params.staffEmail || '').trim().toLowerCase();
      const target = await db('Staff').where({ StaffEmail: email }).first('StaffEmail', 'Clearance', 'StaffMFA');
      if (!target) return res.status(404).render('admin/not-found', { title: 'Staff account not found' });
      if (email === req.admin.email) return await renderStaffEditPage(res, db, email, { error: 'You cannot delete the account you are currently using.', status: 400 });
      if (target.Clearance === 'Admin') {
        const admins = await db('Staff').where('Clearance', 'Admin').count({ count: '*' }).first();
        if (Number(admins.count) <= 1) return await renderStaffEditPage(res, db, email, { error: 'You cannot delete the last administrator.', status: 400 });
      }
      await db.transaction(async (trx) => {
        await addAudit(trx, req.admin.email, 'Staff', email, 'deleted', {});
        await trx('Staff').where('StaffEmail', email).del();
        if (target.StaffMFA) {
          if (!staffMfa) throw Object.assign(new Error('Cognito staff sign-in is unavailable. The staff record was kept.'), { code: 'STAFF_COGNITO_DELETE' });
          try {
            await staffMfa.deleteAccount(email);
          } catch (error) {
            console.error('Cognito staff deletion failed:', error.name);
            throw Object.assign(new Error('Cognito could not delete this account. The staff record was kept.'), { code: 'STAFF_COGNITO_DELETE' });
          }
        }
      });
      return res.redirect('/admin/staff?notice=deleted');
    } catch (err) {
      if (err.code === 'STAFF_COGNITO_DELETE') return await renderStaffEditPage(res, db, String(req.params.staffEmail || '').trim().toLowerCase(), { error: err.message, status: 502 });
      if (err.code === '23503') return await renderStaffEditPage(res, db, String(req.params.staffEmail || '').trim().toLowerCase(), {
        error: 'This account is linked to field records or audit history and cannot be deleted. Choose None to disable access and preserve its history.', status: 409,
      });
      return next(err);
    }
  });

  // Inquiry workflow: filtered queue, export, AI overview, detail, assignment,
  // status and notes updates, and Admin-only permanent deletion.
  router.get('/inquiries', async (req, res, next) => {
    try {
      const filters = {
        status: String(req.query.status || ''),
        type: String(req.query.type || ''),
        owner: String(req.query.owner || ''),
        pillar: String(req.query.pillar || ''),
        search: String(req.query.q || '').trim().slice(0, 100),
      };
      const [inquiries, staff, savedOverview] = await Promise.all([
        inquiryQuery(db, filters),
        db('Staff').select('StaffEmail', 'StaffFirst', 'StaffLast').orderBy('StaffLast'),
        res.locals.canEdit && overviewCache ? overviewCache.read('inquiries') : null,
      ]);
      if (req.method === 'GET' && res.locals.canEdit) overviewCache?.refreshAfterResponse('inquiries', res);
      const agedInquiries = inquiries.map((item) => addInquiryAging(item));
      return res.render('admin/inquiries', {
        title: 'Inquiry manager', inquiries: agedInquiries, filters, staff, savedOverview,
        statuses: inquiryStatuses,
        types: ['donor', 'funder', 'university', 'business', 'volunteer', 'other'],
        pillars: ['education', 'water-shelter', 'jobs', 'humanitarian'],
        notice: ({
          updated: 'Inquiry updated.',
          'assignment-email-failed': 'Assignment saved, but the notification email could not be sent.',
          deleted: 'Inquiry permanently deleted. The shared contact profile was retained.',
        })[req.query.notice] || '',
        noticeIsError: req.query.notice === 'assignment-email-failed',
      });
    } catch (err) { return next(err); }
  });

  router.get('/inquiries.csv', requireRole('Admin'), async (req, res, next) => {
    try {
      const filters = {
        status: String(req.query.status || ''),
        type: String(req.query.type || ''),
        owner: String(req.query.owner || ''),
        pillar: String(req.query.pillar || ''),
        search: String(req.query.q || '').trim().slice(0, 100),
      };
      const rows = await inquiryQuery(db, filters);
      const headers = ['Inquiry ID', 'Name', 'Email', 'Type', 'Organization', 'Country', 'Pillars', 'Support types', 'Status', 'Owner', 'Received', 'Message'];
      const output = [headers.map(csvCell).join(',')];
      const inquiryIds = rows.map((item) => item.InquiryID);
      const [pillarRows, supportTypeRows] = inquiryIds.length
        ? await Promise.all([
          db('InquiryPillar').whereIn('InquiryID', inquiryIds).select('InquiryID', 'Pillar'),
          db('InquirySupportType').whereIn('InquiryID', inquiryIds).select('InquiryID', 'SupportType'),
        ])
        : [[], []];
      const pillarsByInquiry = new Map();
      for (const item of pillarRows) {
        const values = pillarsByInquiry.get(item.InquiryID) || [];
        values.push(item.Pillar);
        pillarsByInquiry.set(item.InquiryID, values);
      }
      const supportTypesByInquiry = new Map();
      for (const item of supportTypeRows) {
        const values = supportTypesByInquiry.get(item.InquiryID) || [];
        values.push(item.SupportType);
        supportTypesByInquiry.set(item.InquiryID, values);
      }
      for (const item of rows) {
        const pillars = pillarsByInquiry.get(item.InquiryID) || [];
        const supportTypes = supportTypesByInquiry.get(item.InquiryID) || [];
        output.push([
          item.InquiryID,
          [item.UserFirst, item.UserLast].filter(Boolean).join(' '),
          item.UserEmail,
          item.InquiryType,
          item.Organization,
          item.Country,
          pillars.join('; '),
          supportTypes.join('; '),
          item.Status,
          item.Responder,
          item.Date,
          item.Message,
        ].map(csvCell).join(','));
      }
      await db('AdminAuditLog').insert({
        StaffEmail: req.admin.email,
        EntityType: 'Inquiry',
        EntityID: 'filtered export',
        Action: 'exported CSV',
        Details: JSON.stringify({ filters, rows: rows.length }),
      });
      res.type('text/csv; charset=utf-8');
      res.attachment('srca-inquiries.csv');
      return res.send(output.join('\r\n'));
    } catch (err) { return next(err); }
  });
  function overview(type) {
    const isField = type === 'entries';
    const title = isField ? 'Field reports overview' : 'Inquiries overview';

    return async (req, res, next) => {
      const range = currentOverviewRange();
      const input = req.method === 'POST' ? req.body : req.query;
      const from = typeof input.from === 'string' ? validIsoDate(input.from) : range.from;
      const to = typeof input.to === 'string' ? validIsoDate(input.to) : range.to;
      const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
      const view = {
        title, active: type, groupLabel: isField ? 'Pillar' : 'Inquiry type', from, to,
        csrf: csrfFor(req), aiEnabled: Boolean(reviewOverview), reviewLimit,
        total: 0, groups: [], reviewed: 0, sentToAi: 0, duplicates: [], missing: [],
        flags: [], aiState: 'idle', error: '',
      };
      if (!from || !to || days < 1 || days > 90) {
        view.error = 'Choose a valid date range of up to 90 days.';
        return res.status(400).render('admin/overview-review', view);
      }

      try {
        if (req.method === 'GET' && from === range.from && to === range.to && overviewCache) {
          overviewCache.refreshAfterResponse(type, res);
          const saved = await overviewCache.read(type);
          if (saved) return res.render('admin/overview-review', { ...view, ...saved });
        }
        const { items, summary } = await loadOverview(db, type, from, to);
        Object.assign(view, summary);
        if (req.method === 'POST' && reviewOverview) {
          try {
            Object.assign(view, await applyOverviewAi(reviewOverview, type, items, summary));
          } catch (err) {
            console.warn('Admin overview AI review failed', err.name);
            view.aiState = 'unavailable';
          }
        }
        return res.render('admin/overview-review', view);
      } catch (err) { return next(err); }
    };
  }

  for (const type of ['entries', 'inquiries']) {
    const path = '/' + type + '/overview';
    const render = overview(type);
    router.get(path, requireRole('Admin', 'Editor'), render);
    router.get(path + '.json', requireRole('Admin', 'Editor'), async (req, res) => {
      const saved = overviewCache ? await overviewCache.read(type) : null;
      return res.json({ overview: saved });
    });
    router.post(path, requireRole('Admin', 'Editor'), verifyAdminCsrf, render);
  }

  router.get('/inquiries/:id', async (req, res, next) => {
    try {
      const inquiry = await db('Inquiry as i').join('User as u', 'i.UserEmail', 'u.UserEmail')
        .select('i.*', 'u.UserFirst', 'u.UserLast', 'u.Phone', 'u.Newsletter')
        .where('i.InquiryID', req.params.id).first();
      if (!inquiry) return res.status(404).render('admin/not-found', { title: 'Inquiry not found' });
      const [pillars, supportTypes, staff] = await Promise.all([
        db('InquiryPillar').where('InquiryID', inquiry.InquiryID).pluck('Pillar'),
        db('InquirySupportType').where('InquiryID', inquiry.InquiryID).pluck('SupportType'),
        ['Admin', 'Editor'].includes(req.admin.role)
          ? db('Staff').select('StaffEmail', 'StaffFirst', 'StaffLast', 'Clearance').orderBy('StaffLast')
          : Promise.resolve([]),
      ]);
      return res.render('admin/inquiry-detail', {
        title: 'Inquiry details', inquiry, pillars, supportTypes,
        staff: staff.map((person) => ({ ...person, canOpenInquiry: adminRoles.includes(person.Clearance) })),
        statuses: inquiryStatuses, saved: req.query.saved === '1', csrf: csrfFor(req),
      });
    } catch (err) { return next(err); }
  });

  router.post('/inquiries/:id', requireRole('Admin', 'Editor'), verifyAdminCsrf, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const status = String(req.body.status || '');
      const responder = String(req.body.responder || '').trim().toLowerCase() || null;
      const internalNotes = String(req.body.internalNotes || '').trim();
      if (!Number.isInteger(id) || id <= 0 || id > 2147483647 || !inquiryStatuses.includes(status)) {
        return res.status(400).send('Invalid inquiry update.');
      }
      const result = await db.transaction(async (trx) => {
        const before = await trx('Inquiry').where('InquiryID', id).forUpdate().first();
        if (!before) return { missing: true };
        const staff = responder ? await trx('Staff').where('StaffEmail', responder).first('Clearance') : null;
        if (responder && !staff) return { invalidResponder: true };
        await trx('Inquiry').where('InquiryID', id).update({ Status: status, Responder: responder, InternalNotes: internalNotes || null });
        await addAudit(trx, req.admin.email, 'Inquiry', id, 'updated', { fromStatus: before.Status, toStatus: status, responder, internalNotesChanged: (before.InternalNotes || '') !== internalNotes });
        return { shouldNotify: before.Responder !== responder && adminRoles.includes(staff?.Clearance) };
      });
      if (result.missing) return res.status(404).render('admin/not-found', { title: 'Inquiry not found' });
      if (result.invalidResponder) return res.status(400).send('Select a staff member from the list.');

      let notice = 'updated';
      if (result.shouldNotify && notifyInquiryAssignment) {
        try {
          await notifyInquiryAssignment(responder, id);
        } catch (error) {
          console.error('Inquiry assignment notification failed:', id, error.name);
          notice = 'assignment-email-failed';
        }
      }
      return res.redirect('/admin/inquiries?notice=' + notice);
    } catch (err) { return next(err); }
  });

  router.post('/inquiries/:id/delete', requireRole('Admin'), verifyAdminCsrf, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.sendStatus(404);

      const deleted = await db.transaction(async (trx) => {
        const inquiry = await trx('Inquiry').where('InquiryID', id).forUpdate().first('InquiryID', 'InquiryType');
        if (!inquiry) return false;
        await trx('Inquiry').where('InquiryID', id).del();
        await addAudit(trx, req.admin.email, 'Inquiry', id, 'deleted', { inquiryType: inquiry.InquiryType });
        return true;
      });

      if (!deleted) return res.status(404).render('admin/not-found', { title: 'Inquiry not found' });
      return res.redirect(303, '/admin/inquiries?notice=deleted');
    } catch (err) { return next(err); }
  });

  // Field-report workflow: filter submissions, inspect evidence, approve or
  // reject reports, and let Admins permanently remove a report and orphaned photos.
  router.get('/entries', async (req, res, next) => {
    try {
      const raw = {
        status: String(req.query.status || ''),
        type: String(req.query.type || '').trim().slice(0, 100),
        pillar: String(req.query.pillar || '').trim().slice(0, 150),
        owner: String(req.query.owner || '').trim().toLowerCase().slice(0, 254),
        province: String(req.query.province || '').trim().slice(0, 150),
        search: String(req.query.q || '').trim().slice(0, 100),
        dateFrom: validIsoDate(String(req.query.from || '')),
        dateTo: validIsoDate(String(req.query.to || '')),
      };
      const [entries, staffRows, typeRows, pillarRows, provinceRows, savedOverview] = await Promise.all([
        entryQuery(db, raw),
        db('Staff').select('StaffEmail', 'StaffFirst', 'StaffLast').orderBy('StaffLast').orderBy('StaffFirst'),
        db('Entry').distinct('EntryType').orderBy('EntryType'),
        db('Entry').distinct('Pillar').orderBy('Pillar'),
        db('Entry').distinct('Province').orderBy('Province'),
        res.locals.canEdit && overviewCache ? overviewCache.read('entries') : null,
      ]);
      const types = typeRows.map((row) => row.EntryType).filter(Boolean);
      const pillars = pillarRows.map((row) => row.Pillar).filter(Boolean);
      const provinces = provinceRows.map((row) => row.Province).filter(Boolean);
      if (raw.type && !types.includes(raw.type)) types.unshift(raw.type);
      if (raw.pillar && !pillars.includes(raw.pillar)) pillars.unshift(raw.pillar);
      if (raw.province && !provinces.includes(raw.province)) provinces.unshift(raw.province);
      const filters = {
        ...raw,
        status: entryStatuses.includes(raw.status) ? raw.status : '',
      };
      if (req.method === 'GET' && res.locals.canEdit) overviewCache?.refreshAfterResponse('entries', res);
      return res.render('admin/entries', {
        title: 'Record review', entries, filters, statuses: entryStatuses, types, pillars, provinces, staff: staffRows, savedOverview,
        notice: ({
          updated: 'Record status updated.',
          deleted: 'Field record and its linked data were permanently deleted.',
          cleanup: 'Field record deleted, but one or more stored photos could not be removed. Check the server log.',
        })[req.query.notice] || '',
      });
    } catch (err) { return next(err); }
  });

  router.get('/entries/:id/photos/:photoId', async (req, res, next) => {
    try {
      if (!s3) return res.status(503).send('Private photo storage is not configured.');
      const photo = await db('EntryMetricPhoto as ep')
        .join('Photo as p', 'ep.PhotoID', 'p.PhotoID')
        .where({ 'ep.EntryID': req.params.id, 'ep.PhotoID': req.params.photoId })
        .first('p.StorageKey');
      if (!photo) return res.status(404).send('Photo not found.');
      const url = await getSignedUrl(s3, new GetObjectCommand({
        Bucket: photoBucket,
        Key: photo.StorageKey,
      }), { expiresIn: 180 });
      return res.redirect(302, url);
    } catch (err) { return next(err); }
  });
  router.get('/entries/:id', async (req, res, next) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) {
      return res.status(404).render('admin/not-found', { title: 'Record not found' });
    }
    try {
      const entry = await db('Entry as e').join('Staff as s', 'e.StaffEmail', 's.StaffEmail')
        .select('e.*', 's.StaffFirst', 's.StaffLast').where('e.EntryID', id).first();
      if (!entry) return res.status(404).render('admin/not-found', { title: 'Record not found' });
      const [metrics, photos] = await Promise.all([
        db('EntryMetric').where('EntryID', entry.EntryID).select('MetricType', 'MetricNum'),
        db('EntryMetricPhoto as ep').join('Photo as p', 'ep.PhotoID', 'p.PhotoID').where('ep.EntryID', entry.EntryID).select('p.PhotoID', 'p.Description'),
      ]);
      const photoItems = photos.map((photo) => ({ ...photo, url: '/admin/entries/' + entry.EntryID + '/photos/' + photo.PhotoID }));
      return res.render('admin/entry-detail', {
        title: 'Record review', entry, metrics, photos: photoItems, csrf: csrfFor(req),
      });
    } catch (err) { return next(err); }
  });

  router.post('/entries/:id/status', requireRole('Admin', 'Editor'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const status = String(req.body.status || '');
      if (!Number.isInteger(id) || !['Pending', 'Approved', 'Rejected'].includes(status)) return res.status(400).send('Invalid record status.');
      const before = await db('Entry').where('EntryID', id).first();
      if (!before) return res.status(404).render('admin/not-found', { title: 'Record not found' });
      await db.transaction(async (trx) => {
        await trx('Entry').where('EntryID', id).update({ Status: status });
        await addAudit(trx, req.admin.email, 'Entry', id, 'status changed', { fromStatus: before.Status, toStatus: status });
      });
      return res.redirect('/admin/entries?notice=updated');
    } catch (err) { return next(err); }
  });

  router.post('/entries/:id/delete', requireRole('Admin'), verifyAdminCsrf, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.sendStatus(404);

      const deleted = await db.transaction(async (trx) => {
        const entry = await trx('Entry').where('EntryID', id).forUpdate().first('EntryID');
        if (!entry) return null;

        const photos = await trx('EntryMetricPhoto as ep')
          .join('Photo as p', 'ep.PhotoID', 'p.PhotoID')
          .where('ep.EntryID', id)
          .distinct('p.PhotoID', 'p.StorageKey');

        await trx('Entry').where('EntryID', id).del();

        const photoIds = photos.map((photo) => photo.PhotoID);
        const stillLinkedIds = photoIds.length
          ? new Set((await trx('EntryMetricPhoto').whereIn('PhotoID', photoIds).distinct('PhotoID').pluck('PhotoID')).map(Number))
          : new Set();
        const orphanedPhotos = photos.filter((photo) => !stillLinkedIds.has(Number(photo.PhotoID)));
        if (orphanedPhotos.length) {
          await trx('Photo').whereIn('PhotoID', orphanedPhotos.map((photo) => photo.PhotoID)).del();
        }

        await addAudit(trx, req.admin.email, 'Entry', id, 'deleted', { orphanedPhotos: orphanedPhotos.length });
        return { storageKeys: orphanedPhotos.map((photo) => photo.StorageKey) };
      });

      if (!deleted) return res.status(404).render('admin/not-found', { title: 'Record not found' });

      if (deleted.storageKeys.length) {
        try {
          if (!s3) throw new Error('Private photo storage is not configured.');
          const result = await s3.send(new DeleteObjectsCommand({
            Bucket: photoBucket,
            Delete: { Objects: deleted.storageKeys.map((Key) => ({ Key })), Quiet: true },
          }));
          if (result.Errors?.length) throw new Error(JSON.stringify(result.Errors));
        } catch (cleanupError) {
          console.error('Field photo cleanup after entry deletion failed:', deleted.storageKeys, cleanupError);
          return res.redirect(303, '/admin/entries?notice=cleanup');
        }
      }

      return res.redirect(303, '/admin/entries?notice=deleted');
    } catch (err) { return next(err); }
  });

    const documentCategories = ['newsletters', 'governance'];

  const documentUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_FILE_SIZE,
      files: 1,
      fields: 6,
      parts: 8,
      fieldSize: 32768
    }
  }).single('file');

  const documentWriter = requireRole('Admin', 'Editor');

  function documentId(req) {
    const value = Number(req.params.id);

    return Number.isInteger(value) &&
      value > 0 &&
      value <= 2147483647
      ? value
      : null;
  }

  const notices = {
    uploaded: 'Document uploaded successfully.',
    updated: 'Document updated.',
    deleted: 'Document deleted.',
    published: 'Document published.',
    'newsletter-test': 'Test email sent to the configured inboxes.',
    unpublished: 'Document unpublished.',
    cleanup: 'Document removed from the website, but storage cleanup failed. Contact an administrator.'
  };

  function photoReferences(body) {
    return reportPhotoReferences(newsletterLayout(body || ''));
  }

  async function newsletterPhotoCatalog(bodies) {
    const references = new Map(bodies.flatMap(photoReferences).map((ref) => [ref.key, ref]));
    return { ...photos, ...await listReportPhotos(db, [...references.values()]) };
  }

  async function validateNewsletterPhotos(connection, body) {
    if (!await areApprovedReportPhotos(connection, photoReferences(body))) {
      throw Object.assign(new Error('A selected photo is no longer available from an approved field report. Replace it or remove it.'), {
        code: 'NEWSLETTER_PHOTO_UNAVAILABLE',
      });
    }
  }

  async function renderDocumentLibrary(
    req,
    res,
    error = '',
    status = 200
  ) {
    const rows = await db('Document')
      .select('*')
      .orderBy('CreatedAt', 'desc');

    return res.status(status).render('admin/documents', {
      title: 'Document library',
      active: 'documents',
      newsletters: rows.filter(
        row => row.Category === 'newsletters'
      ),
      newsletterDeliveryMode: newsletters?.mode || 'off',
      newsletterPreviewAvailable: Boolean(newsletters?.previewAvailable),
      newsletterDraftAvailable: Boolean(draftNewsletter),
      governance: rows.filter(
        row => row.Category === 'governance'
      ),
      csrf: csrfFor(req),
      notice: Object.hasOwn(notices, req.query.notice)
        ? notices[req.query.notice]
        : '',
      error
    });
  }

  function uploadMiddleware(req, res, next) {
    documentUpload(req, res, (err) => {
      if (!err) return next();

      const message = err.code === 'LIMIT_FILE_SIZE'
        ? 'Files must be 10 MB or smaller.'
        : 'Choose one valid document and try again.';

      renderDocumentLibrary(req, res, message, 400)
        .catch(next);
    });
  }

  function documentValues(body, category) {
    const title = typeof body.title === 'string'
      ? body.title.trim()
      : '';

    const description = typeof body.description === 'string'
      ? body.description.trim()
      : '';

    if (
      !title ||
      title.length > 200 ||
      description.length > 4000
    ) {
      return null;
    }

    const values = {
      Title: title,
      Description: description || null
    };
    if (category === 'newsletters') {
      const emailBody = typeof body.emailContent === 'string' ? body.emailContent.replace(/\r\n/g, '\n').trim() : '';
      if (emailBody.length > maxEmailBodyLength) return null;
      values.NewsletterEmailBody = emailBody || null;
    }
    return values;
  }

  // Display the real document library.
  router.get('/documents', async (req, res, next) => {
    try {
      return await renderDocumentLibrary(req, res);
    } catch (err) {
      return next(err);
    }
  });

  async function previewNewsletterPage(document) {
    const slots = reportPhotoSlots(newsletterLayout(document.NewsletterEmailBody));
    const inlinePhotos = await loadReportPhotoVariants(db, slots).catch((error) => {
      console.error('Newsletter preview photo unavailable:', error.name);
      return new Map();
    });
    return '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
      + newsletterBrowserPreview(document, inlinePhotos);
  }

  // A private email newsletter that step 1 may regenerate (?replace=ID).
  async function replaceableDraft(value) {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0 || id > 2147483647) return null;
    return await db('Document').where({ DocumentID: id, Category: 'newsletters', IsPublished: false })
      .whereNotNull('NewsletterEmailBody').first('DocumentID', 'Title', 'NewsletterEmailBody') || null;
  }

  // Step 1 of the newsletter flow: choose reports, then generate. States:
  // empty (no approved reports), ready, failed (selections kept, Try again).
  async function renderNewsletterDraft(req, res, { error = '', status = 200, draft = null, failed = false, replacing = null, defaults = null } = {}) {
    const reports = await db('Entry').where('Status', 'Approved')
      .select('EntryID', 'Date', 'Pillar', 'Province', 'City', 'ProjOrBus', 'EntryType')
      .orderBy('Date', 'desc').orderBy('EntryID', 'desc');
    const { reportIds = [], publicContext = '', cover = req.method === 'GET' ? 'islands' : '' } = defaults || req.body || {};
    const coverBody = typeof cover === 'string' && photoReference(cover) ? '@design field-notes\n@photo ' + cover : '';
    return res.set('Cache-Control', 'no-store').status(status).render('admin/newsletter-draft', {
      title: 'New newsletter', csrf: csrfFor(req), reports, photos: await newsletterPhotoCatalog([draft?.emailContent, coverBody]), draft, error,
      previewHtml: draft ? await previewNewsletterPage({ Title: draft.title, NewsletterEmailBody: draft.emailContent }) : '',
      selected: [reportIds].flat().map(String),
      publicContext: typeof publicContext === 'string' ? publicContext.slice(0, 1500) : '',
      cover, failed, replacing,
    });
  }

  router.get('/documents/newsletters/report-photos/:key/:variant', documentWriter, async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      const image = await renderReportPhoto(db, photoReference(req.params.key), req.params.variant);
      return image ? res.type('jpeg').send(image) : res.sendStatus(404);
    } catch (error) {
      return next(error);
    }
  });

  const draftingStaff = new Set();
  router.get('/documents/newsletters/draft', documentWriter, async (req, res, next) => {
    if (!draftNewsletter) return res.sendStatus(404);
    try {
      // "Get a different draft" from the editor: start from that draft's reports and cover.
      const replacing = req.query.replace ? await replaceableDraft(req.query.replace) : null;
      if (!replacing) return await renderNewsletterDraft(req, res);
      const body = replacing.NewsletterEmailBody;
      return await renderNewsletterDraft(req, res, {
        replacing,
        defaults: {
          reportIds: newsletterSourceIds(body).map(String),
          cover: /^@photo ([a-z0-9-]+)$/m.exec(body.split(/^## /m)[0])?.[1] || '',
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/documents/newsletters/draft', documentWriter, verifyAdminCsrf, async (req, res, next) => {
    if (!draftNewsletter) return res.sendStatus(404);
    const { reportIds = [], publicContext = '', cover = '' } = req.body;
    const ids = [...new Set([reportIds].flat().map(Number))];
    const email = req.admin.email;
    try {
      const reportCover = photoReference(cover);
      if (!ids.length || ids.some((id) => !Number.isInteger(id) || id <= 0 || id > 2147483647)
        || typeof publicContext !== 'string' || publicContext.length > 1500
        || (cover !== '' && (typeof cover !== 'string' || (!Object.hasOwn(photos, cover) && !reportCover)))) {
        return await renderNewsletterDraft(req, res, {
          error: 'Select at least one report to write from.',
          status: 400,
        });
      }
      if (reportCover && !await areApprovedReportPhotos(db, [reportCover])) {
        return await renderNewsletterDraft(req, res, { error: 'Select a cover photo from an approved field report.', status: 400 });
      }
      if (draftingStaff.has(email)) return res.status(429).send('There is already a draft being generated.');
      draftingStaff.add(email);
      try {
        const reports = await db('Entry').where('Status', 'Approved').whereIn('EntryID', ids)
          .select('EntryID', 'Date', 'Pillar', 'Province', 'EntryType').orderBy('Date', 'desc').orderBy('EntryID', 'desc');
        if (reports.length !== ids.length) {
          return await renderNewsletterDraft(req, res, { error: 'Select reports that are still approved.', status: 400 });
        }
        const metrics = await db('EntryMetric').whereIn('EntryID', ids)
          .select('EntryID', 'MetricType', 'MetricNum').orderBy('MetricType');
        const sources = reports.map((report) => ({
          entryId: report.EntryID,
          date: new Date(report.Date).toISOString().slice(0, 10),
          topic: report.Pillar,
          province: report.Province,
          activity: report.EntryType,
          metrics: metrics.filter((metric) => metric.EntryID === report.EntryID).slice(0, 6)
            .map((metric) => ({ type: metric.MetricType, value: metric.MetricNum })),
        }));
        let draft;
        try {
          draft = await draftNewsletter({ reports: sources, context: publicContext.trim(), cover });
        } catch (error) {
          console.error('Newsletter drafting failed:', error.name);
          return await renderNewsletterDraft(req, res, {
            status: 502, failed: true, replacing: await replaceableDraft(req.body.replace),
            error: 'Claude didn’t finish the draft. This is usually temporary. Your reports and settings are still selected.',
          });
        }
        // Save it straight away as a private draft and open the editor.
        const draftId = await saveGeneratedDraft({
          draft, staffEmail: email, replaceId: (await replaceableDraft(req.body.replace))?.DocumentID, reportIds: ids,
        });
        return res.redirect(303, `/admin/documents/newsletters/${draftId}?generated=1`);
      } finally {
        draftingStaff.delete(email);
      }
    } catch (error) {
      return next(error);
    }
  });

  // Steps 2 and 3: the editor, autosave and publishing (admin/newsletterEditor.js).
  const saveGeneratedDraft = registerNewsletterEditor(router, {
    db, newsletters, draftAvailable: Boolean(draftNewsletter), documentWriter, verifyAdminCsrf, csrfFor, addAudit, documentId, previewNewsletterPage,
  });

  router.post('/documents/newsletters/preview', documentWriter, verifyAdminCsrf, async (req, res, next) => {
    try {
      const draft = documentValues(req.body, 'newsletters');
      if (!draft?.NewsletterEmailBody) return res.status(400).send('Enter a title and email content to preview.');
      return res.set('Cache-Control', 'no-store').type('html').send(await previewNewsletterPage(draft));
    } catch (error) {
      return next(error);
    }
  });

  // Upload a new document.
  router.post(
    '/documents/upload/:category',
    documentWriter,
    (req, res, next) => {
      if (!documentCategories.includes(req.params.category)) {
        return res.sendStatus(404);
      }

      return next();
    },
    uploadMiddleware,
    verifyAdminCsrf,
    async (req, res, next) => {
      const category = req.params.category;
      const values = documentValues(req.body, category);

      if (!values || (!req.file && !values.NewsletterEmailBody)) {
        try {
          return await renderDocumentLibrary(
            req, res,
            category === 'newsletters'
              ? 'Enter a title and add email content or choose a document.'
              : 'Enter a title and choose a document.',
            400
          );
        } catch (err) {
          return next(err);
        }
      }

      let key;

      try {
        const filename = req.file?.originalname.replace(/[\x00-\x1f\x7f/\\]/g, '_') || null;

        const published = req.body.publish === 'yes';

        await validateNewsletterPhotos(db, values.NewsletterEmailBody);
        key = req.file ? await uploadDocument(category, req.file) : null;

        await db.transaction(async (trx) => {
          const [row] = await trx('Document')
            .insert({
              ...values,
              StaffEmail: req.admin.email,
              Category: category,
              StorageKey: key,
              OriginalFilename: filename,
              IsPublished: published,
              PublishedAt: published
                ? trx.fn.now()
                : null
            })
            .returning('DocumentID');

          await newsletters?.queuePublication(trx, row.DocumentID, category, published);
          await addAudit(
            trx,
            req.admin.email,
            'Document',
            row.DocumentID,
            'uploaded',
            { category, published }
          );
        });

        return res.redirect(
          303,
          '/admin/documents?notice=uploaded'
        );

      } catch (err) {
        // Clean up the S3 object if the database insert failed.
        if (key) {
          try {
            const saved = await db('Document')
              .where({
                Category: category,
                StorageKey: key
              })
              .first('DocumentID');

            if (!saved) {
              await deleteDocument(category, key);
            }
          } catch (cleanupError) {
            console.error(
              'Document upload cleanup failed:',
              key,
              cleanupError
            );
          }
        }

        if (err.code === 'NEWSLETTER_PHOTO_UNAVAILABLE') return renderDocumentLibrary(req, res, err.message, 400).catch(next);
        console.error('Document upload failed:', err);

        try {
          return await renderDocumentLibrary(
            req,
            res,
            err.status === 400
              ? err.message
              : 'Upload could not be saved. Please try again.',
            err.status === 400 ? 400 : 503
          );
        } catch (renderError) {
          return next(renderError);
        }
      }
    }
  );

  // Download a document from the admin library.
  router.get(
    '/documents/:id/download',
    async (req, res, next) => {
      res.set('Cache-Control', 'no-store');

      try {
        const id = documentId(req);

        if (!id) return res.sendStatus(404);

        const row = await db('Document')
          .where('DocumentID', id)
          .first();

        if (!row?.StorageKey) return res.sendStatus(404);

        return res.redirect(await getDocumentUrl(
          row.Category,
          row.StorageKey,
          row.OriginalFilename,
          true
        ));
      } catch (err) {
        return next(err);
      }
    }
  );

  // Edit document details.
  router.post(
    '/documents/:id/edit',
    documentWriter,
    verifyAdminCsrf,
    async (req, res, next) => {
      try {
        const id = documentId(req);
        if (!id) return res.sendStatus(404);
        const row = await db('Document').where('DocumentID', id).first('Category', 'StorageKey');
        if (!row) return res.sendStatus(404);
        const values = documentValues(req.body, row.Category);

        if (!values || (!row.StorageKey && !values.NewsletterEmailBody)) {
          return await renderDocumentLibrary(
            req, res,
            'Enter a valid title and keep email content for a newsletter without a file.',
            400
          );
        }

        const changed = await db.transaction(async (trx) => {
          await validateNewsletterPhotos(trx, values.NewsletterEmailBody);
          const count = await trx('Document')
            .where('DocumentID', id)
            .update(values);

          if (count) {
            await addAudit(
              trx, req.admin.email,
              'Document', id, 'edited', {}
            );
          }

          return count;
        });

        if (!changed) return res.sendStatus(404);

        return res.redirect(
          303,
          '/admin/documents?notice=updated'
        );
      } catch (err) {
        if (err.code === 'NEWSLETTER_PHOTO_UNAVAILABLE') return renderDocumentLibrary(req, res, err.message, 400).catch(next);
        return next(err);
      }
    }
  );

  router.post('/documents/:id/test-email', documentWriter, verifyAdminCsrf, async (req, res, next) => {
    try {
      const id = documentId(req);
      if (!id) return res.sendStatus(404);
      const row = await db('Document').where({ DocumentID: id, Category: 'newsletters' }).first('DocumentID');
      if (!row) return res.sendStatus(404);
      if (!newsletters?.previewAvailable) return res.sendStatus(404);
      const draft = documentValues(req.body, 'newsletters');
      if (!draft?.NewsletterEmailBody) {
        return await renderDocumentLibrary(req, res, 'Enter a title and email content before sending a test.', 400);
      }
      await validateNewsletterPhotos(db, draft.NewsletterEmailBody);
      const sent = await newsletters.sendTest(draft);
      if (!sent) return await renderDocumentLibrary(req, res, 'All configured test inboxes have unsubscribed from test sends.', 400);
      return res.redirect(303, '/admin/documents?notice=newsletter-test');
    } catch (error) {
      if (error.code === 'NEWSLETTER_PHOTO_UNAVAILABLE') return renderDocumentLibrary(req, res, error.message, 400).catch(next);
      console.error('Newsletter test send failed:', error.name);
      try {
        return await renderDocumentLibrary(req, res, 'SES did not complete the test send. Check the test inboxes and try again if needed.', 502);
      } catch (renderError) {
        return next(renderError);
      }
    }
  });

  // Publish or unpublish a document.
  router.post(
    '/documents/:id/publication',
    documentWriter,
    verifyAdminCsrf,
    async (req, res, next) => {
      try {
        const id = documentId(req);

        if (!id) return res.sendStatus(404);

        if (!['yes', 'no'].includes(req.body.publish)) {
          return res.sendStatus(400);
        }

        const published = req.body.publish === 'yes';

        const changed = await db.transaction(async (trx) => {
          const row = await trx('Document')
            .where('DocumentID', id)
            .forUpdate()
            .first();

          if (!row) return false;

          if (row.IsPublished !== published) {
            if (published) await validateNewsletterPhotos(trx, row.NewsletterEmailBody);
            await trx('Document')
              .where('DocumentID', id)
              .update({
                IsPublished: published,
                PublishedAt: published
                  ? trx.fn.now()
                  : null
              });

            await newsletters?.queuePublication(trx, id, row.Category, published);
            await addAudit(
              trx,
              req.admin.email,
              'Document',
              id,
              published ? 'published' : 'unpublished',
              {}
            );
          }

          return true;
        });

        if (!changed) return res.sendStatus(404);

        return res.redirect(
          303,
          '/admin/documents?notice=' +
            (published ? 'published' : 'unpublished')
        );

      } catch (err) {
        if (err.code === 'NEWSLETTER_PHOTO_UNAVAILABLE') return renderDocumentLibrary(req, res, err.message, 400).catch(next);
        return next(err);
      }
    }
  );

  // Delete a document.
  router.post(
    '/documents/:id/delete',
    documentWriter,
    verifyAdminCsrf,
    async (req, res, next) => {
      try {
        const id = documentId(req);

        if (!id) return res.sendStatus(404);

        const row = await db.transaction(async (trx) => {
          const record = await trx('Document')
            .where('DocumentID', id)
            .forUpdate()
            .first();

          if (!record) return null;

          await trx('Document')
            .where('DocumentID', id)
            .del();

          await addAudit(
            trx,
            req.admin.email,
            'Document',
            id,
            'deleted',
            {
              category: record.Category,
              storageKey: record.StorageKey
            }
          );

          return record;
        });

        if (!row) return res.sendStatus(404);

        try {
          if (row.StorageKey) await deleteDocument(
            row.Category,
            row.StorageKey
          );
        } catch (err) {
          console.error(
            'Document storage cleanup failed:',
            row.StorageKey,
            err
          );

          return res.redirect(
            303,
            '/admin/documents?notice=cleanup'
          );
        }

        return res.redirect(
          303,
          '/admin/documents?notice=deleted'
        );

      } catch (err) {
        return next(err);
      }
    }
  );


  router.get('/content', requireRole('Admin', 'Editor'), (req, res) => res.render('admin/content', { title: 'Content publishing preview', active: 'content' }));

  router.use((err, req, res, next) => {
    console.error('Admin request failed:', err);
    if (res.headersSent) return next(err);
    return res.status(500).render('admin/error', { title: 'Admin error' });
  });

  return router;
}

module.exports = { createAdminRouter, signInAdminWithMfa, signInAdminWithPassword };






