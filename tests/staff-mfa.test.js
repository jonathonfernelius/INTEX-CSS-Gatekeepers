const assert = require('node:assert/strict');
const { createHmac, scryptSync } = require('node:crypto');
const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { after, mock, test } = require('node:test');
const express = require('express');
const { CognitoIdentityProviderClient } = require('@aws-sdk/client-cognito-identity-provider');

const storage = mkdtempSync(join(tmpdir(), 'srca-mfa-'));
process.env.FIELD_STORAGE = storage;
delete process.env.FIELD_AURORA_STAFF_EMAIL;
after(() => rmSync(storage, { recursive: true, force: true }));

const { createStaffMfa } = require('../services/staffMfa');
const { createAdminRouter, signInAdminWithMfa } = require('../admin/router');
const field = require('../field-app/server');

test('Cognito requires email MFA and a matching, authorized staff account', async () => {
  const records = {
    'admin@example.test': { StaffEmail: 'admin@example.test', StaffFirst: 'Test', StaffLast: 'Admin', Clearance: 'Admin', StaffMFA: true },
    'employee@example.test': { StaffEmail: 'employee@example.test', StaffFirst: 'Test', StaffLast: 'Employee', Clearance: 'FieldStaff', StaffMFA: true },
    'unconfirmed@example.test': { StaffEmail: 'unconfirmed@example.test', Clearance: 'Admin', StaffMFA: true },
  };
  const salt = Buffer.from('aabbccddeeff', 'hex');
  const testPassword = 'sandbox-only-test-password';
  records['admin@example.test'].StaffPasswordHash = salt.toString('hex') + ':' + scryptSync(testPassword, salt, 64).toString('hex');
  let poolAllowsRegistration = false;
  const poolMfa = { MfaConfiguration: 'ON', EmailMfaConfiguration: { Subject: 'Sign-in code' } };
  let grants = 0;
  let codeAttempts = 0;
  const pool = {
    AdminCreateUserConfig: { AllowAdminCreateUserOnly: true },
    EmailConfiguration: { EmailSendingAccount: 'DEVELOPER' },
  };
  mock.method(CognitoIdentityProviderClient.prototype, 'send', async (command) => {
    switch (command.constructor.name) {
      case 'DescribeUserPoolCommand':
        return { UserPool: poolAllowsRegistration ? { AdminCreateUserConfig: { AllowAdminCreateUserOnly: false } } : pool };
      case 'GetUserPoolMfaConfigCommand':
        return poolMfa;
      case 'InitiateAuthCommand': {
        const { AuthFlow, AuthParameters } = command.input;
        assert.equal(AuthFlow, 'USER_PASSWORD_AUTH');
        assert.equal(AuthParameters.SECRET_HASH, createHmac('sha256', 'sandbox-test-secret')
          .update(AuthParameters.USERNAME + 'sandbox').digest('base64'));
        if (AuthParameters.PASSWORD !== testPassword) {
          throw Object.assign(new Error('invalid password'), { name: 'NotAuthorizedException' });
        }
        return { ChallengeName: 'EMAIL_OTP', Session: 'pending:' + AuthParameters.USERNAME };
      }
      case 'RespondToAuthChallengeCommand': {
        codeAttempts++;
        const { Session, ChallengeName, ChallengeResponses } = command.input;
        assert.equal(ChallengeName, 'EMAIL_OTP');
        assert.equal(Session, 'pending:' + ChallengeResponses.USERNAME);
        if (ChallengeResponses.EMAIL_OTP_CODE !== '624508') {
          throw Object.assign(new Error('invalid code'), { name: 'CodeMismatchException' });
        }
        return { AuthenticationResult: { AccessToken: 'test-access-token' } };
      }
      case 'AdminGetUserCommand': {
        const email = command.input.Username;
        return {
          Username: email, Enabled: true, UserStatus: 'CONFIRMED',
          UserMFASettingList: email.startsWith('unconfirmed') ? ['SOFTWARE_TOKEN_MFA'] : ['EMAIL_OTP'],
          UserAttributes: [{ Name: 'sub', Value: email }, { Name: 'email', Value: email }, { Name: 'email_verified', Value: 'true' }],
        };
      }
      default:
        throw new Error('Unexpected Cognito command');
    }
  });
  mock.module('openid-client', {
    exports: {
      discovery: async () => ({}), ClientSecretBasic: () => {}, enableNonRepudiationChecks: () => {},
      randomState: () => 'example-state', randomNonce: () => 'example-nonce',
      randomPKCECodeVerifier: () => 'example-verifier', calculatePKCECodeChallenge: async () => 'example-challenge',
      buildAuthorizationUrl: (config, params) => {
        assert.equal(params.prompt, 'login');
        assert.equal(params.code_challenge_method, 'S256');
        const url = new URL('https://staff.example.test/login');
        if (params.login_hint) url.searchParams.set('login_hint', params.login_hint);
        return url;
      },
      authorizationCodeGrant: async (config, url, checks) => {
        grants++;
        assert.equal(checks.expectedState, url.searchParams.get('state'));
        assert.equal(checks.expectedNonce, 'example-nonce');
        assert.equal(checks.pkceCodeVerifier, 'example-verifier');
        const email = url.searchParams.get('code') + '@example.test';
        return { claims: () => ({
          email, email_verified: true, sub: email, 'cognito:username': email, auth_time: Math.floor(Date.now() / 1000),
        }) };
      },
    },
  });

  function db(table) {
    assert.equal(table, 'Staff');
    let filter, allowedRoles;
    const query = {
      where(criteria) { filter = criteria; return query; },
      whereIn(column, values) { allowedRoles = values; return query; },
      select() { return query; },
      async first() {
        const staff = records[filter.StaffEmail];
        if (!staff || (allowedRoles && !allowedRoles.includes(staff.Clearance))
          || (filter.StaffMFA && !staff.StaffMFA)) return undefined;
        return staff;
      },
    };
    return query;
  }

  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', join(__dirname, '../views'));
  app.locals.asset = (file) => file;
  app.use(express.urlencoded({ extended: false }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const mfa = createStaffMfa({
    STAFF_MFA_POOL_ID: 'us-east-2_sandbox', STAFF_MFA_CLIENT_ID: 'sandbox',
    STAFF_MFA_CLIENT_SECRET: 'sandbox-test-secret', STAFF_MFA_ORIGIN: origin,
  });
  app.use('/staff-auth', mfa.router({
    admin: (req, res, email) => signInAdminWithMfa(db, req, res, email),
    field: (req, res, email) => field.signInFieldWithMfa(db, req, res, email),
  }));
  app.use('/admin', createAdminRouter(db, mfa));
  app.get('/admin/test-protected', (req, res) => res.sendStatus(204));
  app.use('/field', (req, res) => field.handler(req, res, db, mfa));

  const request = (url, cookie) => fetch(origin + url, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
  const sessionCookie = (result, name) => result.headers.getSetCookie().find((cookie) => cookie.startsWith(name + '='))?.split(';')[0];
  const start = async (portal) => {
    const result = await request('/staff-auth/start/' + portal);
    assert.equal(result.headers.get('location'), 'https://staff.example.test/login');
    return sessionCookie(result, 'staff_mfa_flow');
  };
  const callback = (employee, cookie) => request('/staff-auth/callback?state=example-state&code=' + employee, cookie);
  const passwordLogin = (password = testPassword) => fetch(origin + '/admin/login', {
    method: 'POST', headers: { Origin: origin }, body: new URLSearchParams({ email: 'admin@example.test', password }),
    redirect: 'manual',
  });
  const submitCode = (cookie, csrf, code) => fetch(origin + '/staff-auth/verify', {
    method: 'POST', headers: { Cookie: cookie, Origin: origin }, body: new URLSearchParams({ csrf, code }), redirect: 'manual',
  });
  const readCsrf = async (cookie) => (await (await request('/staff-auth/verify', cookie)).text())
    .match(/name="csrf" value="([a-f0-9]{64})"/)[1];

  try {
    const blockedPassword = await passwordLogin('wrong-password');
    assert.equal(blockedPassword.status, 401);
    assert.equal(sessionCookie(blockedPassword, 'admin_session'), undefined);
    const adminPage = await (await request('/admin/login')).text();
    assert.match(adminPage, /name="password"/);
    const adminStart = await passwordLogin();
    assert.equal(adminStart.status, 303);
    assert.equal(adminStart.headers.get('location'), '/staff-auth/verify');
    assert.equal(sessionCookie(adminStart, 'admin_session'), undefined);
    const adminPending = sessionCookie(adminStart, 'staff_mfa_pending');
    assert.ok(adminPending);
    const csrf = await readCsrf(adminPending);
    assert.equal((await submitCode(adminPending, '0'.repeat(64), '624508')).status, 403);
    assert.equal(codeAttempts, 0);
    assert.equal((await submitCode(adminPending, csrf, '000000')).status, 400);
    const completed = await submitCode(adminPending, csrf, '624508');
    assert.equal(completed.headers.get('location'), '/admin');
    assert.equal((await request('/admin/test-protected', sessionCookie(completed, 'admin_session'))).status, 204);
    assert.equal(sessionCookie(await submitCode(adminPending, csrf, '624508'), 'admin_session'), undefined);
    assert.deepEqual(await (await request('/field/api/sign-in-options')).json(), { emailCode: true, password: false, sessionRequired: true });
    const adminFlow = await start('admin');
    assert.equal((await callback('admin', adminFlow + 'broken')).headers.get('location'), '/admin/login?mfa=failed');
    assert.equal(grants, 0);
    assert.match(await mfa.enrollmentError('unconfirmed@example.test'), /Enable email MFA/);
    assert.equal((await callback('unconfirmed', adminFlow)).headers.get('location'), '/admin/login?mfa=failed');
    assert.equal((await callback('employee', adminFlow)).headers.get('location'), '/admin/login?mfa=failed');
    const admin = await callback('admin', adminFlow);
    assert.equal(admin.status, 200);
    assert.match(await admin.text(), /http-equiv="refresh" content="0;url=\/admin"/);
    const adminSession = sessionCookie(admin, 'admin_session');
    assert.ok(adminSession);
    assert.ok(admin.headers.getSetCookie().some((cookie) => cookie.startsWith('staff_mfa_flow=;')));
    assert.equal((await request('/admin/test-protected', adminSession)).status, 204);
    records['admin@example.test'].StaffMFA = false;
    assert.equal((await request('/admin/test-protected', adminSession)).headers.get('location'), '/admin/login');
    const legacySession = sessionCookie(await passwordLogin(), 'admin_session');
    assert.ok(legacySession);
    assert.equal((await request('/admin/test-protected', legacySession)).status, 204);
    records['admin@example.test'].StaffMFA = true;
    assert.equal((await request('/admin/test-protected', legacySession)).headers.get('location'), '/admin/login');

    const fieldStart = await fetch(origin + '/field/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ email: 'employee@example.test', password: testPassword }),
    });
    assert.deepEqual(await fieldStart.json(), { verifyCode: true });
    assert.equal(sessionCookie(fieldStart, 'field_session'), undefined);
    const fieldPending = sessionCookie(fieldStart, 'staff_mfa_pending');
    const employee = await submitCode(fieldPending, await readCsrf(fieldPending), '624508');
    assert.equal(employee.headers.get('location'), '/field/#mfa-complete');
    const fieldSession = sessionCookie(employee, 'field_session');
    assert.ok(fieldSession);
    assert.deepEqual(await (await request('/field/api/session?mfa=required', fieldSession)).json(),
      { name: 'Test Employee', email: 'employee@example.test', role: 'FieldStaff' });
    assert.equal((await request('/field/api/session')).status, 401);
    records['employee@example.test'].Clearance = 'None';
    assert.equal((await request('/field/api/session', fieldSession)).status, 401);

    poolMfa.SoftwareTokenMfaConfiguration = { Enabled: true };
    assert.equal((await request('/staff-auth/start/admin')).headers.get('location'), '/admin/login?mfa=failed');
    poolMfa.SoftwareTokenMfaConfiguration.Enabled = false;
    poolAllowsRegistration = true;
    assert.equal((await request('/staff-auth/start/admin')).headers.get('location'), '/admin/login?mfa=failed');
    assert.equal(createStaffMfa({}), null);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    mock.restoreAll();
  }
});
