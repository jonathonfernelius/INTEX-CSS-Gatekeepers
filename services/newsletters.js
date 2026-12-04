/**
 * Application module for newsletters; its exports are called by the server or related workflow.
 */

const { Router } = require('express');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const multer = require('multer');
const { SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2');

const tokenPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const maxEmailBodyLength = 8000;
const batchSize = 5;
const batchDelayMs = 10_000;
const queueErrorDelayMs = 60_000;
const logo = readFileSync(join(__dirname, '../public/img/favicon-192.png'));
const masthead = readFileSync(join(__dirname, '../public/img/newsletters/masthead.png'));
const {
  editorial, escapeHtml, newsletterEditorialHtml, newsletterHeroHtml, newsletterLayout, newsletterSections, newsletterStyles, reportPhotoSlots,
} = require('./newsletterLayout');
const { publicPhotoPath, loadReportPhotoVariants } = require('./newsletterReportPhotos');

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
    || allowed.length > 2 || allowed.some((email) => !emailPattern.test(email))
    || (mode === 'test' && !allowed.length)) {
    throw new Error('Invalid newsletter settings. Test mode requires one or two explicit recipients.');
  }
  return { mode, origin: origin.origin, sender, allowed, localTest };
}

function newsletterEmail(settings, document, recipient, preview = false, browserPreview = false, inlinePhotos = new Map()) {
  const issueUrl = !preview && document.IsPublished
    ? settings.origin + (document.NewsletterEmailBody ? '/documents/' + document.DocumentID + '/view' : '/newsletters') : '';
  const optOut = settings.origin + '/newsletters/unsubscribe/' + (preview ? 'test/' : '') + recipient.NewsletterUnsubscribeToken;
  const title = String(document.Title).replace(/[\r\n]+/g, ' ').trim();
  const heading = (preview || settings.mode === 'test' ? '[TEST] ' : '') + title;
  const imagePath = (ref, variant) => {
    const id = variant + '-' + ref.key;
    if (browserPreview) {
      // The sandboxed preview frame does not carry the admin session cookie.
      const image = inlinePhotos.get(id);
      return image ? 'data:image/jpeg;base64,' + image.toString('base64') : '';
    }
    if (preview) return inlinePhotos.has(id) ? 'cid:' + id : '';
    return document.IsPublished ? publicPhotoPath(document.DocumentID, ref, variant) : '';
  };
  const layout = newsletterLayout(
    document.NewsletterEmailBody || document.Description || 'Read the latest Solomon Rise & Care newsletter on our website.',
    imagePath,
  );
  const { sections } = layout;
  const html = layout.styled ? newsletterEditorialHtml(layout, settings.origin) : sections.map((section) => {
    const tag = section.heading ? 'h2' : 'p';
    return `<${tag} style="margin:0 0 16px">${escapeHtml(section.text).replace(/\r?\n/g, '<br>')}</${tag}>`;
  }).join('');
  const { ink, navy, paper, cream, terracotta, mist, muted, display, serif } = editorial;
  const logoSource = browserPreview ? (layout.styled ? '/img/newsletters/masthead.png' : '/img/favicon-192.png') : 'cid:srca-newsletter-logo';
  const brand = layout.styled ? `
    <img src="${logoSource}" width="177" alt="Solomon Rise &amp; Care"
      style="display:block;margin:0 auto;width:177px;max-width:100%;height:auto;border:0">` : `
    <img src="${logoSource}" width="40" height="40" alt="" style="vertical-align:middle;margin-right:10px">
    <strong style="vertical-align:middle">Solomon Rise &amp; Care</strong>`;

  const hero = layout.styled ? newsletterHeroHtml(layout, heading, settings.origin) : '';
  const legacyTitle = layout.styled ? '' : `<h1 style="font-size:28px;line-height:1.2;margin:0 0 24px">${escapeHtml(heading)}</h1>`;
  const buttonStyle = `display:block;padding:13px 23px;background:${terracotta};color:${paper};font:600 14px/1.35 ${display};text-decoration:none`;
  const buttonLabel = 'Read the full issue&nbsp;&nbsp; &#8594;';
  const callToAction = layout.styled && (issueUrl || browserPreview) ? `
    <table role="presentation" align="center" cellspacing="0" cellpadding="0" style="margin:0 auto">
      <tr><td align="center" bgcolor="${terracotta}">${browserPreview
        ? `<span style="${buttonStyle}">${buttonLabel}</span>`
        : `<a href="${issueUrl}" style="${buttonStyle}">${buttonLabel}</a>`}</td></tr>
    </table>` : issueUrl && !layout.styled ? `<p><a href="${issueUrl}" style="color:#14304f">View newsletter on the website</a></p>` : '';
  const pattern = escapeHtml(settings.origin + '/img/newsletters/pattern-fade.png');
  const closing = layout.styled ? `
    <tr><td class="newsletter-inset" align="center" bgcolor="${cream}"
      style="padding:35px 28px 36px;background:${cream} url('${pattern}') right top / 151px auto no-repeat">
      <p style="margin:0 auto 19px;max-width:380px;color:${navy};font:italic 24px/1.35 ${serif}">Thank you for supporting Solomon Rise &amp; Care.</p>
      ${callToAction}
    </td></tr>` : '';
  return {
    FromEmailAddress: 'Solomon Rise & Care <' + settings.sender + '>',
    Destination: { ToAddresses: [recipient.UserEmail] },
    Content: { Simple: {
      Subject: { Data: heading, Charset: 'UTF-8' },
      Body: {
        Text: { Data: heading + '\n\n' + sections.map(({ text }) => text).join('\n\n')
          + (issueUrl ? '\n\nRead online: ' + issueUrl : '') + '\n\nUnsubscribe: ' + optOut, Charset: 'UTF-8' },
        Html: { Data: `${layout.styled ? newsletterStyles(settings.origin) : ''}
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed;background:${layout.styled ? mist : '#edf1f5'};font-family:Arial,sans-serif;color:${layout.styled ? ink : '#14304f'}">
        <tr><td align="center" style="padding:16px 8px">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed;max-width:${layout.styled ? 632 : 600}px;background:#fff">
            <tr><td align="${layout.styled ? 'center' : 'left'}" bgcolor="${layout.styled ? paper : '#14304f'}"
              style="${layout.styled ? 'padding:29px 24px 28px' : 'color:#fff;border-bottom:4px solid #c75b1e;padding:15px 24px'}">
              ${brand}
            </td></tr>
            ${hero}
            <tr><td class="newsletter-inset" style="padding:${layout.styled ? '32px 35px 8px' : '29px 26px 31px'};font-size:16px;line-height:1.6">
              ${legacyTitle}
              ${html}
              ${layout.styled ? '' : callToAction}
            </td></tr>
            ${closing}
            <tr><td align="${layout.styled ? 'center' : 'left'}" style="background:${layout.styled ? paper : '#f6f7f9'};padding:21px 24px;font-size:13px">
              ${browserPreview ? `<span style="color:${muted};text-decoration:underline">Unsubscribe</span>`
                : layout.styled
                  ? `<a href="${optOut}" style="color:${muted};text-decoration:underline">Unsubscribe</a>`
                  : `<a href="${optOut}" style="display:inline-block;padding:10px 14px;background:#14304f;color:#fff;text-decoration:none">Unsubscribe</a>`}
            </td></tr>
          </table>
        </td></tr></table>`, Charset: 'UTF-8' },
      },
      Headers: settings.localTest ? [] : [
        { Name: 'List-Unsubscribe', Value: '<' + optOut + '>' },
        { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
      ],
      Attachments: [
        { FileName: 'srca-logo.png', RawContent: layout.styled ? masthead : logo, ContentType: 'image/png',
          ContentDisposition: 'INLINE', ContentTransferEncoding: 'BASE64', ContentId: 'srca-newsletter-logo' },
        ...Array.from(inlinePhotos, ([id, bytes]) => ({
          FileName: id + '.jpg', RawContent: bytes, ContentType: 'image/jpeg',
          ContentDisposition: 'INLINE', ContentTransferEncoding: 'BASE64', ContentId: id,
        })),
      ],
    } },
  };
}

// Route factory: the main server mounts these routes for subscription and
// public issue delivery; admin/newsletterEditor.js handles editing and publish
// controls. Dependencies are injectable so delivery can be reviewed in tests.
function createNewsletters(db, env = process.env, dependencies = {}) {
  const settings = loadSettings(env);
  const ses = settings && !dependencies.sendEmail && new SESv2Client({ region: env.NEWSLETTER_REGION || 'us-east-2', maxAttempts: 1 });
  const sendEmail = dependencies.sendEmail || ((message) => ses.send(new SendEmailCommand(message)));
  let wakeDelivery;

  async function sendTest(document) {
    if (!settings?.allowed.length || !document.NewsletterEmailBody) return 0;
    await db('NewsletterTestRecipient').insert(settings.allowed.map((UserEmail) => ({ UserEmail })))
      .onConflict('UserEmail').ignore();
    const recipients = await db('NewsletterTestRecipient').where('Newsletter', true).whereIn('UserEmail', settings.allowed);
    if (!recipients.length) return 0;
    const inlinePhotos = await loadReportPhotoVariants(db, reportPhotoSlots(newsletterLayout(document.NewsletterEmailBody)));
    for (const recipient of recipients) await sendEmail(newsletterEmail(settings, document, recipient, true, false, inlinePhotos));
    return recipients.length;
  }

  async function queuePublication(trx, documentId, category, published) {
    if (!settings || category !== 'newsletters' || !published) return;
    const inserted = await trx('NewsletterIssue').insert({ DocumentID: documentId })
      .onConflict('DocumentID').ignore().returning('DocumentID');
    if (!inserted.length) return;
    const recipients = trx('User').select(trx.raw('?::integer', [documentId]), 'UserEmail').where('Newsletter', true);
    if (settings.mode === 'test') recipients.whereIn('UserEmail', settings.allowed);
    const { rowCount } = await trx.raw('INSERT INTO "NewsletterDelivery" ("DocumentID", "RecipientEmail") ?', [recipients]);
    if (rowCount > 0 && wakeDelivery) {
      // The worker must see the committed publication and its recipients.
      trx.executionPromise.then(wakeDelivery, () => {});
    }
  }

  function pendingDeliveries(connection) {
    const pending = connection('NewsletterDelivery').where('Status', 'pending');
    return settings.mode === 'test' ? pending.whereIn('RecipientEmail', settings.allowed) : pending;
  }

  async function runOnce() {
    if (!settings) return false;
    const job = await db.transaction(async (trx) => {
      const pending = pendingDeliveries(trx)
        .where('NextAttemptAt', '<=', trx.fn.now());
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
      if (document) {
        const recipient = await optedIn();
        if (recipient && await db('Document').where({ DocumentID: job.DocumentID, IsPublished: true }).first('DocumentID')) {
          const result = await sendEmail(newsletterEmail(settings, document, recipient));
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
    if (!settings || wakeDelivery) return;
    let busy = false;
    let requested = false;
    let pacing = false;
    let timer;

    function schedule(delay, paceBatch = false) {
      pacing = paceBatch;
      timer = setTimeout(() => {
        timer = undefined;
        pacing = false;
        void drain();
      }, delay);
      timer.unref();
    }

    async function drain() {
      busy = true;
      requested = false;
      let delay;
      let processed = 0;
      try {
        while (processed < batchSize && await runOnce()) processed++;
        if (processed === batchSize) {
          delay = batchDelayMs;
        } else {
          // Look once for a future retry. With no pending jobs, leave the
          // worker idle until the next committed publication.
          const next = await pendingDeliveries(db).orderBy('NextAttemptAt').first(
            db.raw('EXTRACT(EPOCH FROM ("NextAttemptAt" - now())) * 1000 AS "delayMs"'),
          );
          if (next) delay = Math.max(batchDelayMs, Math.min(2 ** 31 - 1, Math.ceil(Number(next.delayMs))));
        }
      } catch (error) {
        console.error('Newsletter delivery queue failed:', error.code || error.name);
        delay = queueErrorDelayMs;
      } finally {
        busy = false;
      }
      if (requested && processed < batchSize) delay = 0;
      if (delay !== undefined) schedule(delay, processed === batchSize);
    }

    wakeDelivery = () => {
      if (busy) {
        requested = true;
      } else if (!pacing) {
        clearTimeout(timer);
        void drain();
      }
    };
    wakeDelivery();
  }

  const unsubscribe = Router();
  const parseMultipart = multer({ limits: { fields: 1, parts: 2, fieldSize: 64 } }).none();
  unsubscribe.use((req, res, next) => {
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer');
    next();
  });
  const linkPaths = ['/:token', '/test/:token'];
  const testLink = (req) => req.path.startsWith('/test/');
  const formPath = (req) => '/newsletters/unsubscribe/' + (testLink(req) ? 'test/' : '') + req.params.token;
  unsubscribe.get(linkPaths, (req, res) => {
    if (!tokenPattern.test(req.params.token)) return res.sendStatus(404);
    return res.render('pages/newsletter-unsubscribe', { formPath: formPath(req), complete: false, testLink: testLink(req) });
  });
  unsubscribe.post(linkPaths, (req, res, next) => {
    if (!req.is('multipart/form-data')) return next();
    return parseMultipart(req, res, (error) => error ? res.sendStatus(400) : next());
  }, async (req, res, next) => {
    const { token } = req.params;
    if (!tokenPattern.test(token)) return res.sendStatus(404);
    if (req.body?.['List-Unsubscribe'] !== 'One-Click' && req.body?.confirm !== 'yes') return res.sendStatus(400);
    try {
      await db(testLink(req) ? 'NewsletterTestRecipient' : 'User')
        .where({ NewsletterUnsubscribeToken: token, Newsletter: true }).update({ Newsletter: false });
      if (req.body['List-Unsubscribe'] === 'One-Click') return res.sendStatus(200);
      return res.render('pages/newsletter-unsubscribe', { formPath: formPath(req), complete: true, testLink: testLink(req) });
    } catch (error) {
      return next(error);
    }
  });

  return { mode: settings?.mode || 'off', previewAvailable: Boolean(settings?.allowed.length), sendTest, queuePublication, runOnce, start, unsubscribe };
}

function newsletterBrowserPreview(document, inlinePhotos) {
  return newsletterEmail(
    { origin: '', sender: '', mode: 'live' }, document, { UserEmail: '', NewsletterUnsubscribeToken: '' }, false, true, inlinePhotos,
  ).Content.Simple.Body.Html.Data;
}

module.exports = { createNewsletters, maxEmailBodyLength, newsletterBrowserPreview, newsletterSections };
