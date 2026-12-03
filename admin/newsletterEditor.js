// The newsletter editor: step 2 (review and edit, with autosave) and step 3
// (publish & email) of the newsletter flow. Step 1, choosing reports and
// generating a draft with Claude, stays in router.js and hands off here
// through saveGeneratedDraft().
//
// Routes (all under /admin, Admin or Editor only):
//   POST /documents/newsletters/new            start a blank private draft
//   GET  /documents/newsletters/:id            the editor
//   POST /documents/newsletters/:id/autosave   save a private draft (JSON)
//   POST /documents/newsletters/:id/save       save (also edits a published issue)
//   POST /documents/newsletters/:id/publish    save, publish, queue the email
//   POST /documents/newsletters/:id/unpublish  take the issue off the website
const { maxEmailBodyLength } = require('../services/newsletters');
const { newsletterLayout, newsletterSourceIds, photos, reportPhotoReferences } = require('../services/newsletterLayout');
const { areApprovedReportPhotos, listReportPhotos } = require('../services/newsletterReportPhotos');

const blankBody = '@design field-notes';

function editorValues(body) {
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const content = typeof body.emailContent === 'string' ? body.emailContent.replace(/\r\n/g, '\n').trim() : '';
  if (!title || title.length > 200 || content.length > maxEmailBodyLength) return null;
  return { Title: title, NewsletterEmailBody: content || blankBody };
}

const dateLabel = (value) => new Intl.DateTimeFormat('en-NZ', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
}).format(new Date(value));

function registerNewsletterEditor(router, {
  db, newsletters, draftAvailable, documentWriter, verifyAdminCsrf, csrfFor, addAudit, documentId, previewNewsletterPage,
}) {
  const mode = () => newsletters?.mode || 'off';

  const findDraftable = (id, query = db) => query('Document')
    .where({ DocumentID: id, Category: 'newsletters' }).whereNotNull('NewsletterEmailBody');

  async function photoProblem(body) {
    const refs = reportPhotoReferences(newsletterLayout(body));
    return await areApprovedReportPhotos(db, refs)
      ? '' : 'A field-report photo in this newsletter is no longer approved. Choose another photo.';
  }

  async function emailStatus(id) {
    const issue = await db('NewsletterIssue').where('DocumentID', id).first('QueuedAt');
    if (!issue) return null;
    const rows = await db('NewsletterDelivery').where('DocumentID', id)
      .select('Status').count({ count: '*' }).groupBy('Status');
    const counts = Object.fromEntries(rows.map((row) => [row.Status, Number(row.count)]));
    const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
    return {
      queuedAt: issue.QueuedAt,
      total,
      sent: counts.sent || 0,
      waiting: (counts.pending || 0) + (counts.sending || 0),
      failed: counts.failed || 0,
    };
  }

  async function renderEditor(req, res, document, { status = 200, error = '', notice = '' } = {}) {
    const body = document.NewsletterEmailBody || '';
    const sourceIds = newsletterSourceIds(body);
    const sourceRows = sourceIds.length ? await db('Entry').whereIn('EntryID', sourceIds)
      .select('EntryID', 'Date', 'ProjOrBus', 'EntryType', 'City', 'Province') : [];
    const sources = Object.fromEntries(sourceRows.map((row) => [row.EntryID, {
      project: row.ProjOrBus, type: row.EntryType, date: dateLabel(row.Date),
      place: [row.City, row.Province].filter(Boolean).join(', '),
    }]));
    const catalog = { ...photos, ...await listReportPhotos(db, reportPhotoReferences(newsletterLayout(body))) };
    const email = document.IsPublished ? await emailStatus(document.DocumentID) : null;
    const emailedBefore = !document.IsPublished
      && Boolean(await db('NewsletterIssue').where('DocumentID', document.DocumentID).first('DocumentID'));
    const subscribers = mode() === 'live' && !document.IsPublished && !emailedBefore
      ? Number((await db('User').where('Newsletter', true).count({ count: '*' }).first()).count) : null;

    return res.set('Cache-Control', 'no-store').status(status).render('admin/newsletter-editor', {
      title: 'Newsletter',
      active: 'documents',
      csrf: csrfFor(req),
      document,
      photos: catalog,
      sources,
      deliveryMode: mode(),
      email,
      emailedBefore,
      subscribers,
      draftAvailable,
      generated: req.query.generated === '1' && !document.IsPublished,
      reportCount: sourceIds.length,
      justPublished: req.query.published === '1' && document.IsPublished,
      notice: notice || ({ saved: 'Changes saved to the live issue.', unpublished: 'Taken off the website. It is a private draft again.' })[req.query.notice] || '',
      error,
      previewHtml: await previewNewsletterPage({ Title: document.Title, NewsletterEmailBody: body }),
    });
  }

  router.post('/documents/newsletters/new', documentWriter, verifyAdminCsrf, async (req, res, next) => {
    try {
      const id = await db.transaction(async (trx) => {
        const [row] = await trx('Document').insert({
          StaffEmail: req.admin.email, Category: 'newsletters', Title: 'Untitled newsletter',
          NewsletterEmailBody: blankBody, IsPublished: false,
        }).returning('DocumentID');
        await addAudit(trx, req.admin.email, 'Document', row.DocumentID, 'drafted', { from: 'blank' });
        return row.DocumentID;
      });
      return res.redirect(303, `/admin/documents/newsletters/${id}`);
    } catch (error) {
      return next(error);
    }
  });

  router.get('/documents/newsletters/:id', documentWriter, async (req, res, next) => {
    try {
      const id = documentId(req);
      const document = id && await findDraftable(id).first();
      if (!document) return res.status(404).render('admin/not-found', { title: 'Not found' });
      return await renderEditor(req, res, document);
    } catch (error) {
      return next(error);
    }
  });

  // Autosave keeps a private draft current while staff write. It never
  // touches a published issue; those change only through an explicit save.
  router.post('/documents/newsletters/:id/autosave', documentWriter, verifyAdminCsrf, async (req, res, next) => {
    try {
      const id = documentId(req);
      if (!id) return res.sendStatus(404);
      const values = editorValues(req.body);
      if (!values) return res.status(400).json({ error: 'Add a headline to keep saving.' });
      const problem = await photoProblem(values.NewsletterEmailBody);
      if (problem) return res.status(400).json({ error: problem });
      const changed = await findDraftable(id).where('IsPublished', false).update(values);
      if (!changed) {
        const exists = await findDraftable(id).first('IsPublished');
        return exists ? res.status(409).json({ error: 'This issue is published. Use Save changes.' }) : res.sendStatus(404);
      }
      return res.json({ savedAt: new Date().toISOString() });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/documents/newsletters/:id/save', documentWriter, verifyAdminCsrf, async (req, res, next) => {
    try {
      const id = documentId(req);
      const document = id && await findDraftable(id).first();
      if (!document) return res.sendStatus(404);
      const values = editorValues(req.body);
      if (!values) return await renderEditor(req, res, { ...document, Title: String(req.body.title || ''), NewsletterEmailBody: String(req.body.emailContent || document.NewsletterEmailBody) }, { status: 400, error: 'Add a headline (up to 200 characters) and keep the newsletter under 8,000 characters.' });
      const problem = await photoProblem(values.NewsletterEmailBody);
      if (problem) return await renderEditor(req, res, { ...document, ...values }, { status: 400, error: problem });
      await db.transaction(async (trx) => {
        await trx('Document').where('DocumentID', id).update(values);
        await addAudit(trx, req.admin.email, 'Document', id, 'edited', { published: document.IsPublished });
      });
      return res.redirect(303, `/admin/documents/newsletters/${id}` + (document.IsPublished ? '?notice=saved' : ''));
    } catch (error) {
      return next(error);
    }
  });

  router.post('/documents/newsletters/:id/publish', documentWriter, verifyAdminCsrf, async (req, res, next) => {
    try {
      const id = documentId(req);
      const document = id && await findDraftable(id).first();
      if (!document) return res.sendStatus(404);
      const values = editorValues(req.body);
      if (!values || values.NewsletterEmailBody === blankBody) {
        return await renderEditor(req, res, { ...document, ...(values || {}) }, { status: 400, error: 'Add a headline and write the newsletter before publishing.' });
      }
      const problem = await photoProblem(values.NewsletterEmailBody);
      if (problem) return await renderEditor(req, res, { ...document, ...values }, { status: 400, error: problem });
      await db.transaction(async (trx) => {
        const row = await findDraftable(id, trx).forUpdate().first();
        await trx('Document').where('DocumentID', id).update({
          ...values,
          ...(row.IsPublished ? {} : { IsPublished: true, PublishedAt: trx.fn.now() }),
        });
        if (!row.IsPublished) {
          await newsletters?.queuePublication(trx, id, 'newsletters', true);
          await addAudit(trx, req.admin.email, 'Document', id, 'published', { from: 'editor' });
        }
      });
      return res.redirect(303, `/admin/documents/newsletters/${id}?published=1`);
    } catch (error) {
      return next(error);
    }
  });

  router.post('/documents/newsletters/:id/unpublish', documentWriter, verifyAdminCsrf, async (req, res, next) => {
    try {
      const id = documentId(req);
      if (!id) return res.sendStatus(404);
      const changed = await db.transaction(async (trx) => {
        const count = await findDraftable(id, trx).where('IsPublished', true).update({ IsPublished: false, PublishedAt: null });
        if (count) await addAudit(trx, req.admin.email, 'Document', id, 'unpublished', { from: 'editor' });
        return count;
      });
      if (!changed && !await findDraftable(id).first('DocumentID')) return res.sendStatus(404);
      return res.redirect(303, `/admin/documents/newsletters/${id}?notice=unpublished`);
    } catch (error) {
      return next(error);
    }
  });

  // Step 1 hands a generated draft over here. With replaceId it rewrites that
  // private draft (staff confirmed this in the editor); otherwise it starts a
  // new one. Returns the draft's DocumentID.
  return async function saveGeneratedDraft({ draft, staffEmail, replaceId, reportIds }) {
    return db.transaction(async (trx) => {
      const values = { Title: draft.title, NewsletterEmailBody: draft.emailContent };
      if (replaceId) {
        const replaced = await findDraftable(replaceId, trx).where('IsPublished', false).update(values);
        if (replaced) {
          await addAudit(trx, staffEmail, 'Document', replaceId, 'redrafted', { reports: reportIds });
          return replaceId;
        }
      }
      const [row] = await trx('Document').insert({
        ...values, StaffEmail: staffEmail, Category: 'newsletters', IsPublished: false,
      }).returning('DocumentID');
      await addAudit(trx, staffEmail, 'Document', row.DocumentID, 'drafted', { reports: reportIds });
      return row.DocumentID;
    });
  };
}

module.exports = { registerNewsletterEditor, editorValues };
