/**
 * Application module for newsletterSignup; its exports are called by the server or related workflow.
 */

const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');

// Newsletter sign-up without an inquiry. Someone enters an email, we send a
// confirmation link, and newsletters only turn on once they confirm. The link
// carries a signed, expiring token, so no extra table is needed.

const emailPattern = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const tokenLife = 3 * 24 * 60 * 60 * 1000;
const perHour = 5;

const encode = (value) => Buffer.from(value).toString('base64url');
const decode = (value) => Buffer.from(value, 'base64url').toString('utf8');

function normalizeEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  return email.length <= 254 && emailPattern.test(email) ? email : '';
}

// The public form stores no subscription immediately: it signs a short-lived
// confirmation token, emails the link, and only changes subscription state
// after the recipient confirms it.
function createNewsletterSignup(env = process.env, now = () => Date.now()) {
  const configured = String(env.NEWSLETTER_SIGNUP_SECRET || '').trim();
  const production = env.NODE_ENV === 'production';
  // Production needs a stable secret so links survive a restart. Elsewhere a
  // per-process secret is fine.
  if (production && configured.length < 32) return null;
  const secret = configured || randomBytes(32).toString('hex');
  const sign = (payload) => createHmac('sha256', secret).update(payload).digest('base64url');

  function tokenFor(email) {
    const payload = encode(JSON.stringify({ e: email, x: now() + tokenLife }));
    return payload + '.' + sign(payload);
  }

  function emailFromToken(token) {
    const [payload, signature, extra] = String(token || '').split('.');
    if (!payload || !signature || extra !== undefined) return '';
    const expected = Buffer.from(sign(payload));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return '';
    try {
      const { e, x } = JSON.parse(decode(payload));
      return Number(x) > now() ? normalizeEmail(e) : '';
    } catch {
      return '';
    }
  }

  // A small per-address limit so the form can't be used to flood an inbox.
  const recent = new Map();
  function allow(key) {
    const cutoff = now() - 60 * 60 * 1000;
    const hits = (recent.get(key) || []).filter((time) => time > cutoff);
    if (hits.length >= perHour) return false;
    hits.push(now());
    recent.set(key, hits);
    if (recent.size > 5000) recent.delete(recent.keys().next().value);
    return true;
  }

  async function confirm(db, token) {
    const email = emailFromToken(token);
    if (!email) return '';
    await db('User').insert({ UserEmail: email, Newsletter: true })
      .onConflict('UserEmail').merge({ Newsletter: true });
    return email;
  }

  return { tokenFor, emailFromToken, allow, confirm };
}

module.exports = { createNewsletterSignup, normalizeEmail };
