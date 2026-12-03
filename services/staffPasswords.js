/**
 * Application module for staffPasswords; its exports are called by the server or related workflow.
 */

const { randomBytes, scryptSync, timingSafeEqual } = require('node:crypto');
const { Router } = require('express');

const temporaryPrefix = 'temporary:';
const passwordPrefix = 'staff:';
const managedPassword = 'cognito-managed';
const cookieName = 'staff_password_setup';
const lifetime = 10 * 60 * 1000;

function hashPassword(password, temporary = false) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return (temporary ? temporaryPrefix : passwordPrefix) + salt.toString('hex') + ':' + hash.toString('hex');
}

function requiresPasswordChange(stored) {
  return typeof stored === 'string' && stored.startsWith(temporaryPrefix);
}

function verifyPassword(password, stored) {
  if (typeof password !== 'string' || !password || password.length > 256 || typeof stored !== 'string') return false;
  const encoded = stored.replace(/^(?:temporary|staff):/, '');
  const match = /^([a-f0-9]+):([a-f0-9]{128})$/i.exec(encoded);
  if (!match || match[1].length % 2) return false;
  const hash = scryptSync(password, Buffer.from(match[1], 'hex'), 64);
  return timingSafeEqual(hash, Buffer.from(match[2], 'hex'));
}

// Temporary credentials are accepted only through the setup flow; after the
// staff member chooses a password, the helper stores its hash and resumes sign-in.
function createPasswordSetup(db, signIn) {
  const pending = new Map();
  const options = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/staff-password' };
  const routes = {
    admin: { login: '/admin/login', home: '/admin' },
    field: { login: '/field/#profile', home: '/field/#password-complete' },
  };

  function start(res, portal, staff) {
    for (const [id, item] of pending) {
      if (item.expires <= Date.now()) pending.delete(id);
    }
    if (pending.size >= 1000 || !Object.hasOwn(routes, portal) || !requiresPasswordChange(staff.StaffPasswordHash)) return false;
    const id = randomBytes(32).toString('hex');
    pending.set(id, {
      portal, email: staff.StaffEmail, clearance: staff.Clearance, passwordHash: staff.StaffPasswordHash,
      csrf: randomBytes(32).toString('hex'), expires: Date.now() + lifetime,
    });
    res.cookie(cookieName, id, { ...options, maxAge: lifetime });
    return true;
  }

  function read(req) {
    const id = (req.headers.cookie || '').match(/(?:^|; *)staff_password_setup=([a-f0-9]{64})(?=;|$)/)?.[1];
    const item = pending.get(id);
    if (item && Date.now() < item.expires) return { id, item };
    pending.delete(id);
    return null;
  }

  function show(res, item, error = '', status = 200) {
    return res.status(status).render('staff-auth/verify', {
      flow: item, error, passwordStep: true, formAction: '/staff-password/setup', minimumPasswordLength: 12,
    });
  }

  const router = Router();
  router.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin' });
    next();
  });
  router.get('/setup', (req, res) => {
    const current = read(req);
    if (!current) return res.redirect('/admin/login');
    return show(res, current.item);
  });
  router.post('/setup', async (req, res, next) => {
    const current = read(req);
    if (!current) return res.redirect(303, '/admin/login');
    const { id, item } = current;
    const supplied = req.body?.csrf;
    const password = req.body?.password;
    if (typeof supplied !== 'string' || !/^[a-f0-9]{64}$/.test(supplied)
      || !timingSafeEqual(Buffer.from(supplied, 'hex'), Buffer.from(item.csrf, 'hex'))) {
      return show(res, item, 'This page expired. Reload it and try again.', 403);
    }
    if (typeof password !== 'string' || password.length < 12 || password.length > 256
      || verifyPassword(password, item.passwordHash)) {
      return show(res, item, 'Choose a different password from 12 to 256 characters long.', 400);
    }
    pending.delete(id);
    res.clearCookie(cookieName, options);
    try {
      const changed = await db('Staff').where({
        StaffEmail: item.email, StaffPasswordHash: item.passwordHash,
        Clearance: item.clearance, StaffMFA: false,
      }).update({ StaffPasswordHash: hashPassword(password) });
      if (changed === 1 && await signIn[item.portal](req, res, item.email)) {
        return res.redirect(303, routes[item.portal].home);
      }
      return res.redirect(303, routes[item.portal].login);
    } catch (error) {
      return next(error);
    }
  });
  return { router, start };
}

module.exports = {
  createPasswordSetup, hashPassword, managedPassword, requiresPasswordChange, verifyPassword,
  isWebsitePassword: (stored) => typeof stored === 'string' && /^(?:temporary|staff):/.test(stored),
};
