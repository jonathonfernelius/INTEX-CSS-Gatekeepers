const { Router } = require('express');
const multer = require('multer');
const { SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2');
const { getDocumentAttachment } = require('./documentService');

const tokenPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

function loadSettings(env) {
  if (!env.NEWSLETTER_MODE || env.NEWSLETTER_MODE === 'off') return null;
  const mode = env.NEWSLETTER_MODE;
  const origin = new URL(env.NEWSLETTER_ORIGIN || '');
  const sender = env.NEWSLETTER_FROM?.trim();
  const allowed = [...new Set((env.NEWSLETTER_TEST_RECIPIENTS || '').toLowerCase().split(',').map((email) => email.trim()).filter(Boolean))];
  const localTest = mode === 'test' && env.NODE_ENV !== 'production' && origin.protocol === 'http:'
    && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (!['test', 'live'].includes(mode) || (origin.protocol !== 'https:' && !localTest)
    || origin.origin !== env.NEWSLETTER_ORIGIN || !sender || !emailPattern.test(sender)
    || (mode === 'test' && (!allowed.length || allowed.length > 2 || allowed.some((email) => !emailPattern.test(email))))) {
    throw new Error('Invalid newsletter settings. Test mode requires one or two explicit recipients.');
  }
  return { mode, origin: origin.origin, sender, allowed, localTest };
}

function newsletterEmail(settings, document, recipient, attachment) {
  const issueUrl = settings.origin + '/documents/' + document.DocumentID + '/view';
  const optOut = settings.origin + '/newsletters/unsubscribe/' + recipient.NewsletterUnsubscribeToken;
  const title = String(document.Title).replace(/[\r\n]+/g, ' ').trim();
  const heading = (settings.mode === 'test' ? '[TEST] ' : '') + title;
  const description = document.Description || 'The latest Solomon Rise & Care newsletter is attached.';
  return {
    FromEmailAddress: 'Solomon Rise & Care <' + settings.sender + '>',
    Destination: { ToAddresses: [recipient.UserEmail] },
    Content: { Simple: {
      Subject: { Data: heading, Charset: 'UTF-8' },
      Body: {
        Text: { Data: heading + '\n\n' + description + '\n\nRead online: ' + issueUrl + '\n\nUnsubscribe: ' + optOut, Charset: 'UTF-8' },
        Html: { Data: `<div style="font-family:Arial,sans-serif;max-width:580px;margin:auto;color:#14304f">
          <p>Solomon Rise &amp; Care</p><h1>${escapeHtml(heading)}</h1>
          <p>${escapeHtml(description).replace(/\r?\n/g, '<br>')}</p>
          <p><a href="${issueUrl}">Read the newsletter online</a></p>
          <p style="margin-top:28px"><a href="${optOut}" style="display:inline-block;padding:10px 14px;background:#14304f;color:white;text-decoration:none">Unsubscribe</a></p>
        </div>`, Charset: 'UTF-8' },
      },
      Headers: settings.localTest ? [] : [
        { Name: 'List-Unsubscribe', Value: '<' + optOut + '>' },
        { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
      ],
      Attachments: [attachment],
    } },
  };
}

function createNewsletters(db, env = process.env, dependencies = {}) {
  const settings = loadSettings(env);
  const ses = settings && !dependencies.sendEmail && new SESv2Client({ region: env.NEWSLETTER_REGION || 'us-east-2', maxAttempts: 1 });
  const sendEmail = dependencies.sendEmail || ((message) => ses.send(new SendEmailCommand(message)));
  const getAttachment = dependencies.getAttachment || getDocumentAttachment;

  async function queuePublication(trx, documentId, category, published) {
    if (!settings || category !== 'newsletters' || !published) return;
    const inserted = await trx('NewsletterIssue').insert({ DocumentID: documentId })
      .onConflict('DocumentID').ignore().returning('DocumentID');
    if (!inserted.length) return;
    const recipients = trx('User').select(trx.raw('?::integer', [documentId]), 'UserEmail').where('Newsletter', true);
    if (settings.mode === 'test') recipients.whereIn('UserEmail', settings.allowed);
    await trx.raw('INSERT INTO "NewsletterDelivery" ("DocumentID", "RecipientEmail") ?', [recipients]);
  }

  async function runOnce() {
    if (!settings) return false;
    const job = await db.transaction(async (trx) => {
      let pending = trx('NewsletterDelivery').where('Status', 'pending')
        .where('NextAttemptAt', '<=', trx.fn.now());
      if (settings.mode === 'test') pending = pending.whereIn('RecipientEmail', settings.allowed);
      const row = await pending.orderBy('NextAttemptAt').orderBy('DocumentID').forUpdate().skipLocked().first();
      if (!row) return null;
      await trx('NewsletterDelivery').where({ DocumentID: row.DocumentID, RecipientEmail: row.RecipientEmail })
        .update({ Status: 'sending', ClaimedAt: trx.fn.now(), Attempts: row.Attempts + 1 });
      return row;
    });
    if (!job) return false;

    const delivery = db('NewsletterDelivery').where({
      DocumentID: job.DocumentID, RecipientEmail: job.RecipientEmail, Status: 'sending',
    });
    let outcome;
    try {
      const document = await db('Document').where({ DocumentID: job.DocumentID, Category: 'newsletters', IsPublished: true }).first();
      const optedIn = () => db('User').where({ UserEmail: job.RecipientEmail, Newsletter: true }).first(
        'UserEmail', 'NewsletterUnsubscribeToken',
      );
      if (document && await optedIn()) {
        const attachment = await getAttachment('newsletters', document.StorageKey, document.OriginalFilename);
        const recipient = await optedIn();
        if (recipient && await db('Document').where({ DocumentID: job.DocumentID, IsPublished: true }).first('DocumentID')) {
          const result = await sendEmail(newsletterEmail(settings, document, recipient, attachment));
          outcome = { Status: 'sent', MessageID: result.MessageId, LastError: null };
        }
      }
      outcome ??= { Status: 'skipped', LastError: 'Newsletter unpublished or recipient opted out' };
    } catch (error) {
      const reason = error.name || 'Error';
      if (['TooManyRequestsException', 'ThrottlingException'].includes(reason) && job.Attempts < 4) {
        outcome = { Status: 'pending', NextAttemptAt: new Date(Date.now() + 30000 * 2 ** job.Attempts), LastError: reason };
      } else {
        outcome = { Status: 'failed', LastError: reason };
      }
    }
    await delivery.update(outcome);
    return true;
  }

  function start() {
    if (!settings) return;
    let busy = false;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        for (let count = 0; count < 5 && await runOnce(); count++) {}
      } catch (error) {
        console.error('Newsletter delivery queue failed:', error.code || error.name);
      } finally {
        busy = false;
      }
    }, 10000);
    timer.unref();
  }

  const unsubscribe = Router();
  const parseMultipart = multer({ limits: { fields: 1, parts: 2, fieldSize: 64 } }).none();
  unsubscribe.use((req, res, next) => {
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer');
    next();
  });
  unsubscribe.get('/:token', (req, res) => {
    if (!tokenPattern.test(req.params.token)) return res.sendStatus(404);
    return res.render('pages/newsletter-unsubscribe', { token: req.params.token, complete: false });
  });
  unsubscribe.post('/:token', (req, res, next) => {
    if (!req.is('multipart/form-data')) return next();
    return parseMultipart(req, res, (error) => error ? res.sendStatus(400) : next());
  }, async (req, res, next) => {
    const { token } = req.params;
    if (!tokenPattern.test(token)) return res.sendStatus(404);
    if (req.body?.['List-Unsubscribe'] !== 'One-Click' && req.body?.confirm !== 'yes') return res.sendStatus(400);
    try {
      await db('User').where({ NewsletterUnsubscribeToken: token, Newsletter: true }).update({ Newsletter: false });
      if (req.body['List-Unsubscribe'] === 'One-Click') return res.sendStatus(200);
      return res.render('pages/newsletter-unsubscribe', { token, complete: true });
    } catch (error) {
      return next(error);
    }
  });

  return { mode: settings?.mode || 'off', queuePublication, runOnce, start, unsubscribe };
}

module.exports = { createNewsletters };
