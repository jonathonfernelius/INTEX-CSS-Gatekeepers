/**
 * Application module for staff mfa.test; its exports are called by the server or related workflow.
 */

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
const { createAdminRouter, signInAdminWithMfa, signInAdminWithPassword } = require('../admin/router');
const { createPasswordSetup, managedPassword, requiresPasswordChange } = require('../services/staffPasswords');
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
  const newUsers = new Map();
  const delivered = [];
  let failInvitation = false;
  let rememberedDevice = false;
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
      case 'AdminCreateUserCommand': {
        const { Username, MessageAction, DesiredDeliveryMediums } = command.input;
        if (MessageAction === 'SUPPRESS') newUsers.set(Username, { status: 'FORCE_CHANGE_PASSWORD', enrolled: false });
        if (MessageAction === 'RESEND') {
          if (failInvitation) throw new Error('simulated delivery rejection');
          assert.deepEqual(DesiredDeliveryMediums, ['EMAIL']);
          assert.equal(newUsers.get(Username).enrolled, true);
          delivered.push(Username);
        }
        return {};
      }
      case 'AdminSetUserMFAPreferenceCommand':
        assert.deepEqual(command.input.EmailMfaSettings, { Enabled: true, PreferredMfa: true });
        newUsers.get(command.input.Username).enrolled = true;
        return {};
      case 'InitiateAuthCommand': {
        const { AuthFlow, AuthParameters } = command.input;
        assert.equal(AuthFlow, 'USER_PASSWORD_AUTH');
        assert.equal(AuthParameters.SECRET_HASH, createHmac('sha256', 'sandbox-test-secret')
          .update(AuthParameters.USERNAME + 'sandbox').digest('base64'));
        if (AuthParameters.PASSWORD !== testPassword) {
          throw Object.assign(new Error('invalid password'), { name: 'NotAuthorizedException' });
        }
        if (newUsers.get(AuthParameters.USERNAME)?.status === 'FORCE_CHANGE_PASSWORD') {
          return { ChallengeName: 'NEW_PASSWORD_REQUIRED', Session: 'temporary:' + AuthParameters.USERNAME };
        }
        if (rememberedDevice && AuthParameters.DEVICE_KEY === 'us-east-2_rehearsal-device') {
          return { ChallengeName: 'DEVICE_SRP_AUTH', Session: 'device-srp' };
        }
        return { ChallengeName: 'EMAIL_OTP', Session: 'pending:' + AuthParameters.USERNAME };
      }
      case 'RespondToAuthChallengeCommand': {
        const { Session, ChallengeName, ChallengeResponses } = command.input;
        if (ChallengeName === 'DEVICE_SRP_AUTH') {
          assert.equal(Session, 'device-srp');
          assert.match(ChallengeResponses.SRP_A, /^[a-f0-9]+$/);
          return {
            ChallengeName: 'DEVICE_PASSWORD_VERIFIER',
            ChallengeParameters: { SRP_B: '2', SALT: 'ab', SECRET_BLOCK: 'aG9tZQ==' },
          };
        }
        if (ChallengeName === 'DEVICE_PASSWORD_VERIFIER') {
          assert.equal(Session, undefined);
          assert.ok(ChallengeResponses.PASSWORD_CLAIM_SIGNATURE);
          return { AuthenticationResult: { AccessToken: 'trusted-access-token' } };
        }
        if (ChallengeName === 'NEW_PASSWORD_REQUIRED') {
          const email = ChallengeResponses.USERNAME;
          assert.equal(Session, 'temporary:' + email);
          newUsers.get(email).status = 'CONFIRMED';
          return { ChallengeName: 'EMAIL_OTP', Session: 'pending:' + email };
        }
        codeAttempts++;
        assert.equal(ChallengeName, 'EMAIL_OTP');
        assert.equal(Session, 'pending:' + ChallengeResponses.USERNAME);
        if (ChallengeResponses.EMAIL_OTP_CODE !== '624508') {
          throw Object.assign(new Error('invalid code'), { name: 'CodeMismatchException' });
        }
        const result = { AccessToken: 'test-access-token' };
        if (pool.DeviceConfiguration) {
          result.NewDeviceMetadata = { DeviceKey: 'us-east-2_rehearsal-device', DeviceGroupKey: 'device-group' };
        }
        return { AuthenticationResult: result };
      }
      case 'ConfirmDeviceCommand':
        assert.equal(command.input.AccessToken, 'test-access-token');
        assert.ok(command.input.DeviceSecretVerifierConfig.PasswordVerifier);
        return { UserConfirmationNecessary: true };
      case 'UpdateDeviceStatusCommand':
        assert.equal(command.input.DeviceRememberedStatus, 'remembered');
        rememberedDevice = true;
        return {};
      case 'AdminGetUserCommand': {
        const email = command.input.Username;
        const created = newUsers.get(email);
        if (!created && !['admin@example.test', 'employee@example.test', 'unconfirmed@example.test'].includes(email)) {
          throw Object.assign(new Error('not provisioned'), { name: 'UserNotFoundException' });
        }
        return {
          Username: email, Enabled: true, UserStatus: created?.status || 'CONFIRMED',
          UserMFASettingList: created ? (created.enrolled ? ['EMAIL_OTP'] : [])
            : email.startsWith('unconfirmed') ? ['SOFTWARE_TOKEN_MFA'] : ['EMAIL_OTP'],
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
    if (table === 'AdminAuditLog') return { async insert() {} };
    assert.equal(table, 'Staff');
    let filter = {}, allowedRoles;
    function matches(staff) {
      return staff && (!allowedRoles || allowedRoles.includes(staff.Clearance))
        && Object.entries(filter).every(([key, value]) => staff[key] === value);
    }
    const query = {
      where(criteria, value) { filter = typeof criteria === 'string' ? { [criteria]: value } : criteria; return query; },
      whereIn(column, values) { allowedRoles = values; return query; },
      select() { return query; },
      orderBy() { return query; },
      forUpdate() { return query; },
      then(resolve) { return Promise.resolve(Object.values(records).filter(matches)).then(resolve); },
      async first() {
        const staff = records[filter.StaffEmail];
        return matches(staff) ? { ...staff } : undefined;
      },
      async insert(staff) {
        if (records[staff.StaffEmail]) throw Object.assign(new Error('duplicate'), { code: '23505' });
        records[staff.StaffEmail] = { ...staff };
      },
      async update(values) {
        const staff = records[filter.StaffEmail];
        if (!matches(staff)) return 0;
        Object.assign(staff, values);
        return 1;
      },
    };
    return query;
  }
  db.transaction = async (operation) => {
    const original = structuredClone(records);
    try {
      await operation(db);
    } catch (error) {
      for (const email of Object.keys(records)) delete records[email];
      Object.assign(records, original);
      throw error;
    }
  };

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
    STAFF_MFA_CLIENT_SECRET: 'sandbox-test-secret', STAFF_MFA_ORIGIN: origin, STAFF_MFA_TRUST_BROWSER: 'true',
  });
  app.use('/staff-auth', mfa.router({
    admin: (req, res, email) => signInAdminWithMfa(db, req, res, email),
    field: (req, res, email) => field.signInFieldWithMfa(db, req, res, email),
  }));
  const passwordSetup = createPasswordSetup(db, {
    admin: (req, res, email) => signInAdminWithPassword(db, req, res, email),
    field: (req, res, email) => field.signInFieldWithPassword(db, req, res, email),
  });
  app.use('/staff-password', passwordSetup.router);
  app.use('/admin', createAdminRouter(db, mfa, passwordSetup));
  app.get('/admin/test-protected', (req, res) => res.sendStatus(204));
  app.use('/field', (req, res) => field.handler(req, res, db, mfa, passwordSetup));

  const request = (url, cookie) => fetch(origin + url, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
  const sessionCookie = (result, name) => result.headers.getSetCookie().find((cookie) => cookie.startsWith(name + '='))?.split(';')[0];
  const start = async (portal) => {
    const result = await request('/staff-auth/start/' + portal);
    assert.equal(result.headers.get('location'), 'https://staff.example.test/login');
    return sessionCookie(result, 'staff_mfa_flow');
  };
  const callback = (employee, cookie) => request('/staff-auth/callback?state=example-state&code=' + employee, cookie);
  const passwordLogin = (password = testPassword, cookie = '') => fetch(origin + '/admin/login', {
    method: 'POST', headers: { Origin: origin, Cookie: cookie }, body: new URLSearchParams({ email: 'admin@example.test', password }),
    redirect: 'manual',
  });
  const submitCode = (cookie, csrf, code) => fetch(origin + '/staff-auth/verify', {
    method: 'POST', headers: { Cookie: cookie, Origin: origin }, body: new URLSearchParams({ csrf, code }), redirect: 'manual',
  });
  const readCsrf = async (cookie, path = '/staff-auth/verify') => (await (await request(path, cookie)).text())
    .match(/name="csrf" value="([a-f0-9]{64})"/)[1];
  const postForm = (path, cookie, fields) => fetch(origin + path, {
    method: 'POST', headers: { Cookie: cookie, Origin: origin },
    body: new URLSearchParams(fields), redirect: 'manual',
  });
  const fieldLogin = (email, password) => fetch(origin + '/field/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ email, password }),
  });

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

    const staffManager = sessionCookie(await callback('admin', await start('admin')), 'admin_session');
    const staffCsrf = await readCsrf(staffManager, '/admin/staff');
    const fields = { csrf: staffCsrf, StaffEmail: 'new@example.test', StaffFirst: 'New', StaffLast: 'Employee', Clearance: 'FieldStaff' };
    const newMfa = { ...fields, StaffEmail: 'mfa@example.test', StaffMFA: 'true' };
    assert.equal((await postForm('/admin/staff', staffManager, { ...newMfa, csrf: '0'.repeat(64) })).status, 403);
    assert.equal(delivered.length, 0);
    assert.match((await postForm('/admin/staff', staffManager, newMfa)).headers.get('location'), /notice=invited/);
    assert.equal(records[newMfa.StaffEmail].StaffPasswordHash, managedPassword);
    assert.deepEqual(delivered, [newMfa.StaffEmail]);
    assert.equal((await postForm('/admin/staff', staffManager, newMfa)).status, 409);
    assert.deepEqual(delivered, [newMfa.StaffEmail]);

    const invitedLogin = await fieldLogin(newMfa.StaffEmail, testPassword);
    const inviteCookie = sessionCookie(invitedLogin, 'staff_mfa_pending');
    assert.match(await (await request('/staff-auth/verify', inviteCookie)).text(), /Set your password/);
    const invitePassword = await postForm('/staff-auth/verify', inviteCookie, {
      csrf: await readCsrf(inviteCookie), password: 'new-cognito-password',
    });
    assert.equal(invitePassword.headers.get('location'), '/staff-auth/verify');
    const codeCookie = sessionCookie(invitePassword, 'staff_mfa_pending');
    const inviteCode = await submitCode(codeCookie, await readCsrf(codeCookie), '624508');
    assert.equal(inviteCode.headers.get('location'), '/field/#mfa-complete');

    assert.equal((await postForm('/admin/staff', staffManager, { ...fields, password: testPassword })).status, 302);
    assert.equal(requiresPasswordChange(records[fields.StaffEmail].StaffPasswordHash), true);
    const firstLogin = await fieldLogin(fields.StaffEmail, testPassword);
    assert.deepEqual(await firstLogin.json(), { setPassword: true });
    assert.equal(sessionCookie(firstLogin, 'field_session'), undefined);
    const setupCookie = sessionCookie(firstLogin, 'staff_password_setup');
    const changedPassword = 'different-staff-password';
    const setup = await postForm('/staff-password/setup', setupCookie, {
      csrf: await readCsrf(setupCookie, '/staff-password/setup'), password: changedPassword,
    });
    assert.equal(setup.headers.get('location'), '/field/#password-complete');
    assert.equal((await request('/field/api/session', sessionCookie(setup, 'field_session'))).status, 200);
    assert.equal((await fieldLogin(fields.StaffEmail, testPassword)).status, 401);
    const migrate = '/admin/staff/' + encodeURIComponent(fields.StaffEmail);
    failInvitation = true;
    assert.equal((await postForm(migrate, staffManager, { ...fields, StaffMFA: 'true' })).status, 502);
    assert.equal(records[fields.StaffEmail].StaffMFA, false);
    assert.equal((await fieldLogin(fields.StaffEmail, changedPassword)).status, 200);
    failInvitation = false;
    assert.match((await postForm(migrate, staffManager, { ...fields, StaffMFA: 'true' })).headers.get('location'), /notice=invited/);
    assert.equal(records[fields.StaffEmail].StaffPasswordHash, managedPassword);
    assert.equal((await fieldLogin(fields.StaffEmail, changedPassword)).status, 401);
    assert.match((await postForm(migrate, staffManager, { ...fields, StaffMFA: 'true' })).headers.get('location'), /notice=updated/);
    assert.deepEqual(delivered, [newMfa.StaffEmail, fields.StaffEmail]);

    const newAdmin = { ...fields, StaffEmail: 'new-admin@example.test', Clearance: 'Admin', password: testPassword };
    assert.equal((await postForm('/admin/staff', staffManager, newAdmin)).status, 302);
    const firstAdmin = await postForm('/admin/login', '', { email: newAdmin.StaffEmail, password: testPassword });
    assert.equal(firstAdmin.headers.get('location'), '/staff-password/setup');
    assert.equal(sessionCookie(firstAdmin, 'admin_session'), undefined);
    const firstAdminCookie = sessionCookie(firstAdmin, 'staff_password_setup');
    const adminCsrf = await readCsrf(firstAdminCookie, '/staff-password/setup');
    assert.equal((await postForm('/staff-password/setup', firstAdminCookie, { csrf: adminCsrf, password: testPassword })).status, 400);
    const readyAdmin = await postForm('/staff-password/setup', firstAdminCookie, { csrf: adminCsrf, password: changedPassword });
    assert.equal(readyAdmin.headers.get('location'), '/admin');
    assert.equal((await request('/admin/test-protected', sessionCookie(readyAdmin, 'admin_session'))).status, 204);

    pool.DeviceConfiguration = { ChallengeRequiredOnNewDevice: true, DeviceOnlyRememberedOnUserPrompt: true };
    const untrusted = sessionCookie(await passwordLogin(), 'staff_mfa_pending');
    const enrollmentPage = await (await request('/staff-auth/verify', untrusted)).text();
    assert.match(enrollmentPage, /Trust this browser for 30 days/);
    const optedIn = await postForm('/staff-auth/verify', untrusted, {
      csrf: await readCsrf(untrusted), code: '624508', trustBrowser: 'yes',
    });
    const browser = sessionCookie(optedIn, 'staff_trusted_browser');
    assert.ok(browser);
    assert.match(optedIn.headers.getSetCookie().find((value) => value.startsWith(browser)), /Max-Age=2592000.*HttpOnly.*SameSite=Strict/);
    assert.equal((await passwordLogin('incorrect-password', browser)).status, 401);
    const trusted = await passwordLogin(testPassword, browser);
    assert.equal(sessionCookie(trusted, 'admin_session'), undefined);
    const finish = await request('/staff-auth/verify', sessionCookie(trusted, 'staff_mfa_pending'));
    assert.equal(finish.headers.get('location'), '/admin');
    assert.ok(sessionCookie(finish, 'admin_session'));
    assert.equal(sessionCookie(finish, 'staff_trusted_browser'), undefined);
    const tampered = browser.slice(0, -8) + 'aaaaaaaa';
    const failedTrust = sessionCookie(await passwordLogin(testPassword, tampered), 'staff_mfa_pending');
    assert.match(await (await request('/staff-auth/verify', failedTrust)).text(), /Enter your sign-in code/);
    const now = Date.now();
    const clock = mock.method(Date, 'now', () => now + 30 * 24 * 60 * 60 * 1000 + 10);
    try {
      const expired = sessionCookie(await passwordLogin(testPassword, browser), 'staff_mfa_pending');
      assert.match(await (await request('/staff-auth/verify', expired)).text(), /Enter your sign-in code/);
    } finally {
      clock.mock.restore();
    }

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
