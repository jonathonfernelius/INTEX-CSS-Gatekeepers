/**
 * Application module for newsletter signup.test; its exports are called by the server or related workflow.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createNewsletterSignup, normalizeEmail } = require('../services/newsletterSignup');

test('newsletter sign-up links are signed, expire and only carry a valid email', () => {
  let now = Date.parse('2026-12-01T00:00:00Z');
  const signup = createNewsletterSignup({ NEWSLETTER_SIGNUP_SECRET: 'x'.repeat(40) }, () => now);
  const token = signup.tokenFor('reader@example.org');
  assert.equal(signup.emailFromToken(token), 'reader@example.org');

  const [payload, signature] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ e: 'someone@example.org', x: now + 1e9 })).toString('base64url');
  assert.equal(signup.emailFromToken(forged + '.' + signature), '');
  assert.equal(signup.emailFromToken(payload + '.' + signature.slice(1) + 'A'), '');
  assert.equal(signup.emailFromToken(token + '.extra'), '');
  assert.equal(signup.emailFromToken(''), '');

  const other = createNewsletterSignup({ NEWSLETTER_SIGNUP_SECRET: 'y'.repeat(40) }, () => now);
  assert.equal(other.emailFromToken(token), '');

  now += 3 * 24 * 60 * 60 * 1000 + 1;
  assert.equal(signup.emailFromToken(token), '');
});

test('newsletter sign-up needs a real secret in production and limits repeat requests', () => {
  assert.equal(createNewsletterSignup({ NODE_ENV: 'production' }), null);
  assert.equal(createNewsletterSignup({ NODE_ENV: 'production', NEWSLETTER_SIGNUP_SECRET: 'short' }), null);
  assert.ok(createNewsletterSignup({ NODE_ENV: 'production', NEWSLETTER_SIGNUP_SECRET: 'z'.repeat(32) }));

  let now = 0;
  const signup = createNewsletterSignup({}, () => now);
  for (let i = 0; i < 5; i += 1) assert.equal(signup.allow('email:a@example.org'), true);
  assert.equal(signup.allow('email:a@example.org'), false);
  assert.equal(signup.allow('email:b@example.org'), true);
  now += 60 * 60 * 1000 + 1;
  assert.equal(signup.allow('email:a@example.org'), true);

  assert.equal(normalizeEmail('  Reader@Example.ORG '), 'reader@example.org');
  assert.equal(normalizeEmail('not an email'), '');
  assert.equal(normalizeEmail('a@b.c, x@y.z'), '');
});

test('confirming a sign-up turns newsletters on without touching other details', async () => {
  const signup = createNewsletterSignup({});
  const calls = [];
  const db = (table) => ({
    insert(row) { calls.push(['insert', table, row]); return this; },
    onConflict(column) { calls.push(['conflict', column]); return this; },
    merge(values) { calls.push(['merge', values]); return Promise.resolve(); },
  });
  assert.equal(await signup.confirm(db, signup.tokenFor('reader@example.org')), 'reader@example.org');
  assert.deepEqual(calls, [
    ['insert', 'User', { UserEmail: 'reader@example.org', Newsletter: true }],
    ['conflict', 'UserEmail'],
    ['merge', { Newsletter: true }],
  ]);
  assert.equal(await signup.confirm(db, 'bad.token'), '');
  assert.equal(calls.length, 3);
});
