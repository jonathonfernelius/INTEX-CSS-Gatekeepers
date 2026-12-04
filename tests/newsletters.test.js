/**
 * Application module for newsletters.test; its exports are called by the server or related workflow.
 */

const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { once } = require('node:events');
const { join } = require('node:path');
const test = require('node:test');
const express = require('express');
const knex = require('knex');
const { createNewsletters } = require('../services/newsletters');

const url = process.env.NEWSLETTER_TEST_DATABASE_URL;

test('an HTTP loopback sender is available only outside production in test mode', () => {
  const settings = {
    NEWSLETTER_MODE: 'test', NEWSLETTER_ORIGIN: 'http://127.0.0.1:3032',
    NEWSLETTER_FROM: 'newsletter@example.test', NEWSLETTER_TEST_RECIPIENTS: 'first@example.test',
  };
  assert.equal(createNewsletters(null, settings, { sendEmail() {} }).mode, 'test');
  assert.throws(() => createNewsletters(null, { ...settings, NODE_ENV: 'production' }), /Invalid newsletter settings/);
  assert.throws(() => createNewsletters(null, { ...settings, NEWSLETTER_MODE: 'live' }), /Invalid newsletter settings/);
});

test('the newsletter worker waits for a committed publication or a scheduled retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  let queueChecks = 0;
  let nextDelay = null;
  const query = (first) => ({
    where() { return this; },
    whereIn() { return this; },
    orderBy() { return this; },
    forUpdate() { return this; },
    skipLocked() { return this; },
    first,
  });
  const db = () => query(async () => {
    if (nextDelay === null) return undefined;
    const delayMs = nextDelay;
    nextDelay = null;
    return { delayMs };
  });
  db.raw = () => {};
  db.transaction = (work) => work(Object.assign(() => query(async () => {
    queueChecks++;
    return undefined;
  }), { fn: { now() {} } }));
  const newsletters = createNewsletters(db, {
    NEWSLETTER_MODE: 'test', NEWSLETTER_ORIGIN: 'https://newsletter.example.test',
    NEWSLETTER_FROM: 'newsletter@example.test', NEWSLETTER_TEST_RECIPIENTS: 'first@example.test',
  }, { sendEmail() { assert.fail('The simulated queue has no sendable job'); } });

  function publication() {
    const completion = Promise.withResolvers();
    const issue = { insert: () => issue, onConflict: () => issue, ignore: () => issue, async returning() { return [1]; } };
    const recipients = Object.assign(query(), { select: () => recipients });
    const trx = (table) => table === 'NewsletterIssue' ? issue : recipients;
    trx.raw = async () => ({ rowCount: 1 });
    trx.executionPromise = completion.promise;
    return { ...completion, enqueue: () => newsletters.queuePublication(trx, 1, 'newsletters', true) };
  }

  newsletters.start();
  await settle();
  assert.equal(queueChecks, 1);
  t.mock.timers.tick(600_000);
  await settle();
  assert.equal(queueChecks, 1, 'An empty queue schedules no periodic check');

  const rollback = publication();
  await rollback.enqueue();
  rollback.reject(new Error('publish rolled back'));
  await settle();
  assert.equal(queueChecks, 1);

  const committed = publication();
  await committed.enqueue();
  await settle();
  assert.equal(queueChecks, 1, 'The worker does not check before the commit');
  nextDelay = 30_000;
  committed.resolve();
  await settle();
  assert.equal(queueChecks, 2, 'A successful commit wakes the worker');

  t.mock.timers.tick(29_999);
  await settle();
  assert.equal(queueChecks, 2);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(queueChecks, 3, 'The worker checks when the retry is due');
  t.mock.timers.tick(600_000);
  await settle();
  assert.equal(queueChecks, 3);
});

test('publishing emails only opted-in test recipients and honors unsubscribe', { skip: !url }, async () => {
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname));
  const schema = 'newsletter_test_' + randomBytes(6).toString('hex');
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 1 } });
  const first = 'first@example.test';
  const second = 'second@example.test';
  const sent = [];
  const newsletters = createNewsletters(db, {
    NEWSLETTER_MODE: 'test', NEWSLETTER_ORIGIN: 'https://newsletter.example.test',
    NEWSLETTER_FROM: 'newsletter@example.test', NEWSLETTER_TEST_RECIPIENTS: first + ',' + second,
  }, {
    sendEmail: async (message) => {
      sent.push(message);
      return { MessageId: String(sent.length) };
    },
  });
  let server;
  try {
    await db.raw('CREATE SCHEMA ??', [schema]);
    await db.raw(`CREATE TABLE "User" ("UserEmail" VARCHAR(254) PRIMARY KEY, "Newsletter" BOOLEAN NOT NULL DEFAULT FALSE);
      CREATE TABLE "Document" ("DocumentID" INTEGER PRIMARY KEY, "Category" TEXT NOT NULL, "IsPublished" BOOL NOT NULL,
      "Title" TEXT NOT NULL, "Description" TEXT, "StorageKey" TEXT, "OriginalFilename" TEXT);
      CREATE TABLE "AdminAuditLog" ("EntityType" TEXT, "EntityID" TEXT, "Action" TEXT, "Details" JSONB);`);
    await db('Document').insert({ DocumentID: 99, Category: 'newsletters', IsPublished: false, Title: 'Archived issue',
      StorageKey: 'archived.pdf', OriginalFilename: 'archived.pdf' });
    await db('AdminAuditLog').insert({ EntityType: 'Document', EntityID: '99', Action: 'published' });
    await db.raw(readFileSync(join(__dirname, '../migrations/002_newsletter_delivery.sql'), 'utf8'));
    await db.raw(readFileSync(join(__dirname, '../migrations/003_newsletter_email_content.sql'), 'utf8'));
    await db('User').insert([first, second, 'outside@example.test'].map((UserEmail) => ({ UserEmail, Newsletter: true })));
    await db('Document').insert([1, 2, 3, 4].map((DocumentID) => ({
      DocumentID, Category: 'newsletters', IsPublished: true, Title: 'Field stories <2026>',
      Description: 'Our latest project updates.', StorageKey: 'newsletter.pdf', OriginalFilename: 'newsletter.pdf',
    })));
    const queue = (id, category = 'newsletters', published = true) =>
      db.transaction((trx) => newsletters.queuePublication(trx, id, category, published));
    await db('Document').where('DocumentID', 99).update({ IsPublished: true });
    await queue(99);
    await assert.rejects(db.transaction(async (trx) => {
      await newsletters.queuePublication(trx, 4, 'newsletters', true);
      throw new Error('publish reverted');
    }), /publish reverted/);
    await queue(1, 'newsletters', false);
    await queue(1, 'governance');
    assert.equal(await newsletters.runOnce(), false);
    await queue(1);
    await queue(1);
    while (await newsletters.runOnce()) {}
    assert.deepEqual(sent.map((message) => message.Destination.ToAddresses[0]).sort(), [first, second]);
    assert.match(sent[0].Content.Simple.Subject.Data, /^\[TEST\]/);
    assert.match(sent[0].Content.Simple.Body.Html.Data, /Field stories &lt;2026&gt;/);
    assert.equal(sent[0].Content.Simple.Attachments.length, 1);
    assert.equal(sent[0].Content.Simple.Attachments[0].ContentId, 'srca-newsletter-logo');
    assert.match(sent[0].Content.Simple.Body.Html.Data, /View newsletter on the website/);

    const app = express();
    app.set('view engine', 'ejs');
    app.set('views', join(__dirname, '../views'));
    app.locals.asset = (path) => path;
    app.use(express.urlencoded({ extended: false }));
    app.use('/newsletters/unsubscribe', newsletters.unsubscribe);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { NewsletterUnsubscribeToken } = await db('User').where('UserEmail', first).first();
    const endpoint = 'http://127.0.0.1:' + server.address().port + '/newsletters/unsubscribe/' + NewsletterUnsubscribeToken;
    const preview = await fetch(endpoint);
    assert.equal(preview.headers.get('cache-control'), 'no-store');
    assert.match(await preview.text(), /Unsubscribe from the newsletter/);
    assert.equal((await db('User').where('UserEmail', first).first()).Newsletter, true);
    await queue(2);
    const form = await fetch(endpoint, { method: 'POST', body: new URLSearchParams({ confirm: 'yes' }) });
    assert.match(await form.text(), /You’re unsubscribed/);
    while (await newsletters.runOnce()) {}
    assert.equal(sent.length, 3);
    assert.deepEqual(sent[2].Destination.ToAddresses, [second]);
    assert.equal((await db('NewsletterDelivery').where({ DocumentID: 2, RecipientEmail: first }).first()).Status, 'skipped');
    const secondToken = (await db('User').where('UserEmail', second).first()).NewsletterUnsubscribeToken;
    const payload = new FormData();
    payload.set('List-Unsubscribe', 'One-Click');
    assert.equal((await fetch(endpoint.replace(NewsletterUnsubscribeToken, secondToken), {
      method: 'POST', body: payload,
    })).status, 200);
    await queue(3);
    assert.equal(await newsletters.runOnce(), false);

    const previewIssue = { Title: 'Inside the email',
      NewsletterEmailBody: '@design field-notes\n\n@photo islands\n\n## From the field\nA story with <markup>.',
      IsPublished: false };
    assert.equal(await newsletters.sendTest(previewIssue), 2);
    const previewMessage = sent[3].Content.Simple;
    assert.match(previewMessage.Body.Html.Data, /<h2 [^>]*>From the field<\/h2>/);
    assert.match(previewMessage.Body.Html.Data, /background="https:\/\/newsletter\.example\.test\/img\/newsletters\/islands-hero\.jpg"/);
    assert.match(previewMessage.Body.Html.Data, /<v:rect/);
    assert.match(previewMessage.Body.Html.Data, /pattern-fade\.png/);
    assert.doesNotMatch(previewMessage.Body.Text.Data, /@design|@photo/);
    assert.match(previewMessage.Body.Html.Data, /A story with &lt;markup&gt;\./);
    assert.match(previewMessage.Body.Text.Data, /From the field\n\nA story/);
    assert.equal(previewMessage.Attachments.length, 1);
    assert.equal(previewMessage.Attachments[0].ContentId, 'srca-newsletter-logo');
    assert.doesNotMatch(previewMessage.Body.Html.Data, /View newsletter on the website|Download PDF/);
    assert.doesNotMatch(sent[0].Content.Simple.Body.Html.Data, /Download PDF/);
    const previewAddress = sent[3].Destination.ToAddresses[0];
    await db('User').where('UserEmail', previewAddress).update({ Newsletter: true });
    const previewToken = (await db('NewsletterTestRecipient').where('UserEmail', previewAddress).first()).NewsletterUnsubscribeToken;
    const testUnsubscribe = await fetch(endpoint.replace(NewsletterUnsubscribeToken, 'test/' + previewToken), {
      method: 'POST', body: new URLSearchParams({ confirm: 'yes' }),
    });
    assert.equal(testUnsubscribe.status, 200);
    assert.equal((await db('User').where('UserEmail', previewAddress).first()).Newsletter, true);
    assert.equal(await newsletters.sendTest(previewIssue), 1);
    assert.notEqual(sent.at(-1).Destination.ToAddresses[0], previewAddress);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await db.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await db.destroy();
  }
});

test('Claude drafts use an editable layout and only the supplied metrics for impact callouts', async () => {
  const { createNewsletterDrafts } = require('../services/newsletterDraft');
  const { newsletterLayout } = require('../services/newsletterLayout');
  const { newsletterBrowserPreview } = require('../services/newsletters');
  const { createNewsletterPdf } = require('../services/newsletterPdf');
  let request;
  const draft = await createNewsletterDrafts({ NEWSLETTER_BEDROCK_MODEL_ID: 'test-model' }, {
    async send(command) {
      request = command.input;
      return { output: { message: { content: [{ text: JSON.stringify({
        title: 'Notes from the field',
        introduction: 'A recent workshop in Central Province.',
        stories: [{ title: 'Practical skills', body: 'We shared <budgeting> techniques.', photo: 'learning' }],
      }) }] } } };
    },
  })({
    reports: [{
      province: 'Central Province',
      metrics: [{ type: 'Participants', value: '12.00' }],
    }],
    context: 'Sample public note.',
    cover: 'islands',
  });
  assert.equal(request.modelId, 'test-model');
  assert.match(request.messages[0].content[0].text, /Sample public note/);
  const layout = newsletterLayout(draft.emailContent);
  assert.equal(layout.cover.path, '/img/newsletters/islands.jpg');
  assert.deepEqual(layout.stats, [{ value: '12', label: 'Participants · Central Province' }]);
  assert.equal(layout.stories[0].photo.path, '/img/newsletters/learning.jpg');
  const doc = { Title: draft.title, NewsletterEmailBody: draft.emailContent };
  const preview = newsletterBrowserPreview(doc);
  assert.match(preview, /Notes from the field/);
  assert.equal((preview.match(/<h1\b/g) || []).length, 1);
  assert.match(preview, /newsletter-cell/);
  assert.match(preview, /&lt;budgeting&gt;/);
  assert.doesNotMatch(preview, /<budgeting>|@impact|\[TEST\]/);
  const pdf = await createNewsletterPdf(doc);
  assert.equal(pdf.toString('ascii', 0, 5), '%PDF-');
});
