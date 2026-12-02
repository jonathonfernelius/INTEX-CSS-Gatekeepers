const crypto = require('node:crypto');
const express = require('express');
const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const photoBucket = process.env.FIELD_PHOTO_BUCKET;
const s3 = photoBucket ? new S3Client({ region: process.env.FIELD_PHOTO_REGION || 'us-east-2' }) : null;

const sessions = new Map();
const lockouts = new Map();
const sessionDuration = 8 * 60 * 60 * 1000;
const inquiryStatuses = ['New', 'Contacted', 'In conversation', 'Partner/Donor', 'Closed'];

function readToken(req) {
  return (req.headers.cookie || '').match(/(?:^|; *)admin_session=([a-f0-9]{64})(?:;|$)/)?.[1] || '';
}

function setCookie(res, token, age) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.set('Set-Cookie', 'admin_session=' + token + '; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=' + age + secure);
}

function verifyHash(password, stored) {
  const [saltHex, hashHex] = String(stored || '').split(':');
  if (!saltHex || !hashHex || !/^[a-f0-9]+$/i.test(saltHex + hashHex)) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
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

function inquiryQuery(db, filters) {
  const query = db('Inquiry as i')
    .join('User as u', 'i.UserEmail', 'u.UserEmail')
    .select(
      'i.InquiryID', 'i.InquiryType', 'i.Organization', 'i.Role', 'i.Country',
      'i.SupportType', 'i.GivingRange', 'i.Program', 'i.Message', 'i.SourcePage',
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

function csvCell(value) {
  const text = value == null ? '' : String(value);
  return '"' + text.replace(/"/g, '""') + '"';
}
function createAdminRouter(db) {
  const router = express.Router();

  router.get('/login', (req, res) => res.render('admin/login', { title: 'Admin sign in', error: '' }));

  router.post('/login', async (req, res, next) => {
    try {
      const email = String(req.body.email || '').trim().toLowerCase();
      const password = String(req.body.password || '');
      const cutoff = Date.now() - 15 * 60 * 1000;
      const tries = (lockouts.get(email) || []).filter((time) => time > cutoff);
      if (tries.length >= 5) {
        return res.status(429).render('admin/login', { title: 'Admin sign in', error: 'Too many attempts. Wait 15 minutes and try again.' });
      }
      const staff = await db('Staff').where({ StaffEmail: email, Clearance: 'Admin' })
        .select('StaffEmail', 'StaffFirst', 'StaffLast', 'StaffPasswordHash', 'StaffMFA').first();
      if (!staff || !verifyHash(password, staff.StaffPasswordHash)) {
        lockouts.set(email, [...tries, Date.now()]);
        return res.status(401).render('admin/login', { title: 'Admin sign in', error: 'Email or password was not recognized.' });
      }
      if (staff.StaffMFA) {
        return res.status(403).render('admin/login', { title: 'Admin sign in', error: 'This prototype cannot complete MFA yet. Use an account with MFA disabled only for local demonstration.' });
      }
      lockouts.delete(email);
      const old = readToken(req);
      if (old) sessions.delete(old);
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, { email, name: [staff.StaffFirst, staff.StaffLast].filter(Boolean).join(' '), expires: Date.now() + sessionDuration });
      setCookie(res, token, sessionDuration / 1000);
      return res.redirect('/admin');
        } catch (err) {
      console.error('Admin sign-in failed:', err);
      return res.status(503).render('admin/login', { title: 'Admin sign in', error: 'The sign-in service could not reach the staff database. Check the server log and try again.' });
    }
  });

  router.post('/logout', (req, res) => {
    sessions.delete(readToken(req));
    setCookie(res, '', 0);
    return res.redirect('/admin/login');
  });

  router.use(async (req, res, next) => {
    const token = readToken(req);
    const session = sessions.get(token);
    if (!session || session.expires <= Date.now()) {
      if (token) sessions.delete(token);
      return req.method === 'GET' ? res.redirect('/admin/login') : res.status(401).send('Please sign in again.');
    }
    try {
      const staff = await db('Staff').where({ StaffEmail: session.email, Clearance: 'Admin' })
        .select('StaffEmail', 'StaffFirst', 'StaffLast').first();
      if (!staff) {
        sessions.delete(token);
        setCookie(res, '', 0);
        return res.redirect('/admin/login');
      }
      req.admin = { email: staff.StaffEmail, name: [staff.StaffFirst, staff.StaffLast].filter(Boolean).join(' ') };
      res.locals.adminUser = req.admin;
      res.set('Cache-Control', 'no-store');
      return next();
    } catch (err) { return next(err); }
  });

  router.get('/', async (req, res, next) => {
    try {
      const [inq, pending, approved] = await Promise.all([
        db('Inquiry').count({ count: '*' }).first(),
        db('Entry').where('Status', 'Pending').count({ count: '*' }).first(),
        db('Entry').where('Status', 'Approved').count({ count: '*' }).first(),
      ]);
      return res.render('admin/dashboard', { title: 'Overview', counts: { inquiries: Number(inq.count), pending: Number(pending.count), approved: Number(approved.count) } });
    } catch (err) { return next(err); }
  });

  router.get('/inquiries', async (req, res, next) => {
    try {
      const filters = {
        status: String(req.query.status || ''),
        type: String(req.query.type || ''),
        owner: String(req.query.owner || ''),
        pillar: String(req.query.pillar || ''),
        search: String(req.query.q || '').trim().slice(0, 100),
      };
      const [inquiries, staff] = await Promise.all([
        inquiryQuery(db, filters),
        db('Staff').select('StaffEmail', 'StaffFirst', 'StaffLast').orderBy('StaffLast'),
      ]);
      return res.render('admin/inquiries', {
        title: 'Inquiry manager', inquiries, filters, staff,
        statuses: inquiryStatuses,
        types: ['donor', 'funder', 'university', 'business', 'volunteer', 'other'],
        pillars: ['education', 'water-shelter', 'jobs', 'humanitarian'],
      });
    } catch (err) { return next(err); }
  });

  router.get('/inquiries.csv', async (req, res, next) => {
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
      for (const item of rows) {
        const pillars = await db('InquiryPillar').where('InquiryID', item.InquiryID).pluck('Pillar');
        output.push([
          item.InquiryID,
          [item.UserFirst, item.UserLast].filter(Boolean).join(' '),
          item.UserEmail,
          item.InquiryType,
          item.Organization,
          item.Country,
          pillars.join('; '),
          item.SupportType,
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
  router.get('/inquiries/:id', async (req, res, next) => {
    try {
      const inquiry = await db('Inquiry as i').join('User as u', 'i.UserEmail', 'u.UserEmail')
        .select('i.*', 'u.UserFirst', 'u.UserLast', 'u.Phone', 'u.Newsletter')
        .where('i.InquiryID', req.params.id).first();
      if (!inquiry) return res.status(404).render('admin/not-found', { title: 'Inquiry not found' });
      const [pillars, supportTypes, staff] = await Promise.all([
        db('InquiryPillar').where('InquiryID', inquiry.InquiryID).pluck('Pillar'),
        db('InquirySupportType').where('InquiryID', inquiry.InquiryID).pluck('SupportType'),
        db('Staff').select('StaffEmail', 'StaffFirst', 'StaffLast').orderBy('StaffLast'),
      ]);
      return res.render('admin/inquiry-detail', { title: 'Inquiry details', inquiry, pillars, supportTypes, staff, statuses: inquiryStatuses, saved: req.query.saved === '1' });
    } catch (err) { return next(err); }
  });

  router.post('/inquiries/:id', async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const status = String(req.body.status || '');
      const responder = String(req.body.responder || '').trim().toLowerCase() || null;
      const internalNotes = String(req.body.internalNotes || '').trim();
      if (!Number.isInteger(id) || !inquiryStatuses.includes(status)) return res.status(400).send('Invalid inquiry update.');
      if (responder && !(await db('Staff').where('StaffEmail', responder).first('StaffEmail'))) return res.status(400).send('Select a staff member from the list.');
      const before = await db('Inquiry').where('InquiryID', id).first();
      if (!before) return res.status(404).render('admin/not-found', { title: 'Inquiry not found' });
      await db.transaction(async (trx) => {
        await trx('Inquiry').where('InquiryID', id).update({ Status: status, Responder: responder, InternalNotes: internalNotes || null });
        await addAudit(trx, req.admin.email, 'Inquiry', id, 'updated', { fromStatus: before.Status, toStatus: status, responder, internalNotesChanged: (before.InternalNotes || '') !== internalNotes });
      });
      return res.redirect('/admin/inquiries/' + id + '?saved=1');
    } catch (err) { return next(err); }
  });

  router.get('/entries', async (req, res, next) => {
    try {
      const status = String(req.query.status || '');
      const query = db('Entry as e').join('Staff as s', 'e.StaffEmail', 's.StaffEmail')
        .select('e.EntryID', 'e.StaffEmail', 'e.ProjOrBus', 'e.Pillar', 'e.EntryType', 'e.Date', 'e.City', 'e.Province', 'e.Note', 'e.Status', 'e.CreatedAt', 's.StaffFirst', 's.StaffLast')
        .orderBy('e.Date', 'desc');
      if (['Pending', 'Approved', 'Rejected'].includes(status)) query.where('e.Status', status);
      return res.render('admin/entries', { title: 'Record review', entries: await query, status, statuses: ['Pending', 'Approved', 'Rejected'] });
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
    try {
      const entry = await db('Entry as e').join('Staff as s', 'e.StaffEmail', 's.StaffEmail')
        .select('e.*', 's.StaffFirst', 's.StaffLast').where('e.EntryID', req.params.id).first();
      if (!entry) return res.status(404).render('admin/not-found', { title: 'Record not found' });
      const [metrics, photos] = await Promise.all([
        db('EntryMetric').where('EntryID', entry.EntryID).select('MetricType', 'MetricNum'),
        db('EntryMetricPhoto as ep').join('Photo as p', 'ep.PhotoID', 'p.PhotoID').where('ep.EntryID', entry.EntryID).select('p.PhotoID', 'p.Description'),
      ]);
      const photoItems = photos.map((photo) => ({ ...photo, url: '/admin/entries/' + entry.EntryID + '/photos/' + photo.PhotoID }));
      return res.render('admin/entry-detail', { title: 'Record review', entry, metrics, photos: photoItems, saved: req.query.saved === '1' });
    } catch (err) { return next(err); }
  });

  router.post('/entries/:id/status', async (req, res, next) => {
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
      return res.redirect('/admin/entries/' + id + '?saved=1');
    } catch (err) { return next(err); }
  });

  router.get('/content', (req, res) => res.render('admin/content', { title: 'Content publishing preview' }));

  router.use((err, req, res, next) => {
    console.error('Admin request failed:', err);
    if (res.headersSent) return next(err);
    return res.status(500).render('admin/error', { title: 'Admin error' });
  });

  return router;
}

module.exports = { createAdminRouter };






