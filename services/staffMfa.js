/**
 * Application module for staffMfa; its exports are called by the server or related workflow.
 */

const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const { Router } = require('express');
const { createBrowserCookie, rememberBrowser, verifyBrowser } = require('./staffBrowser');
const {
  AdminGetUserCommand,
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminSetUserPasswordCommand,
  AdminSetUserMFAPreferenceCommand,
  CognitoIdentityProviderClient,
  DescribeUserPoolCommand,
  GetUserPoolMfaConfigCommand,
  InitiateAuthCommand,
  RespondToAuthChallengeCommand,
} = require('@aws-sdk/client-cognito-identity-provider');

const flowLifetime = 10 * 60;
const flowCookie = 'staff_mfa_flow';
const pendingCookie = 'staff_mfa_pending';
const challengeLifetime = 3 * 60 * 1000;
const codeFields = { EMAIL_OTP: 'EMAIL_OTP_CODE', EMAIL_MFA: 'EMAIL_MFA_CODE' };
const routes = {
  admin: { error: '/admin/login?mfa=failed', success: '/admin' },
  field: { error: '/field/#mfa-error', success: '/field/#mfa-complete' },
};

function isStaffEmail(email) {
  return typeof email === 'string' && email.length <= 254 && email === email.toLowerCase() && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);
}

function flowSignature(secret, encoded) {
  return createHmac('sha256', secret).update('staff-mfa-flow:').update(encoded).digest();
}

function readFlow(req, secret) {
  const match = (req.headers.cookie || '').match(/(?:^|; *)staff_mfa_flow=([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_-]{43})(?=;|$)/);
  if (!match || match[1].length > 2048) return null;
  const signature = Buffer.from(match[2], 'base64url');
  if (!timingSafeEqual(signature, flowSignature(secret, match[1]))) return null;
  const flow = JSON.parse(Buffer.from(match[1], 'base64url').toString('utf8'));
  if (!Object.hasOwn(routes, flow.portal) || Date.now() >= flow.expiresAt) return null;
  return flow;
}

// Wrap Cognito's challenge flow behind the interface used by both admin and
// field sign-in. The router receives null when MFA is not configured.
function createStaffMfa(env = process.env) {
  const { STAFF_MFA_POOL_ID: poolId, STAFF_MFA_CLIENT_ID: clientId,
    STAFF_MFA_CLIENT_SECRET: clientSecret, STAFF_MFA_ORIGIN: origin } = env;
  if (![poolId, clientId, clientSecret, origin].some(Boolean)) return null;
  const region = /^([a-z]{2}(?:-[a-z0-9]+)+-\d)_[A-Za-z0-9]+$/.exec(poolId || '')?.[1];
  if (!region || !clientId || !clientSecret || !origin) throw new Error('Staff MFA requires a Cognito pool, client ID, client secret, and origin.');
  const site = new URL(origin);
  const secure = site.protocol === 'https:';
  const localTest = site.protocol === 'http:' && env.NODE_ENV !== 'production' && /^(localhost|127\.0\.0\.1)$/.test(site.hostname);
  if (site.origin !== origin || (!secure && !localTest)) {
    throw new Error('STAFF_MFA_ORIGIN must be an HTTPS origin without a trailing slash.');
  }
  const redirectUri = origin + '/staff-auth/callback';
  const cookieOptions = { httpOnly: true, secure, sameSite: 'lax', path: '/staff-auth' };
  const cognito = new CognitoIdentityProviderClient({ region });
  const trustEnabled = env.STAFF_MFA_TRUST_BROWSER === 'true';
  const trustedCookie = createBrowserCookie(clientSecret, secure);
  const pending = new Map();
  const pendingOptions = { ...cookieOptions, sameSite: 'strict' };
  let discovery;

  function getClient() {
    if (!discovery) {
      discovery = import('openid-client').then(async (oidc) => {
        const issuer = new URL(`https://cognito-idp.${region}.amazonaws.com/${poolId}`);
        const config = await oidc.discovery(issuer, clientId, clientSecret, oidc.ClientSecretBasic(clientSecret));
        oidc.enableNonRepudiationChecks(config);
        return { oidc, config };
      }).catch((error) => {
        discovery = null;
        throw error;
      });
    }
    return discovery;
  }

  async function checkPool() {
    const [{ UserPool: pool }, mfa] = await Promise.all([
      cognito.send(new DescribeUserPoolCommand({ UserPoolId: poolId })),
      cognito.send(new GetUserPoolMfaConfigCommand({ UserPoolId: poolId })),
    ]);
    const device = pool?.DeviceConfiguration;
    const userOptIn = device?.DeviceOnlyRememberedOnUserPrompt === true && device?.ChallengeRequiredOnNewDevice === true;
    if (!pool?.AdminCreateUserConfig?.AllowAdminCreateUserOnly || pool.UsernameAttributes?.length || pool.AliasAttributes?.length
      || pool.Policies?.SignInPolicy?.AllowedFirstAuthFactors?.some((factor) => factor !== 'PASSWORD')
      || pool.EmailConfiguration?.EmailSendingAccount !== 'DEVELOPER'
      || mfa.MfaConfiguration !== 'ON' || !mfa.EmailMfaConfiguration
      || mfa.SmsMfaConfiguration || mfa.SoftwareTokenMfaConfiguration?.Enabled
      || mfa.WebAuthnConfiguration?.FactorConfiguration === 'MULTI_FACTOR_WITH_USER_VERIFICATION'
      || (device && !userOptIn)) {
      throw new Error('The staff pool must require email MFA and allow only opt-in device tracking.');
    }
    return trustEnabled && userOptIn;
  }

  async function findAccount(email) {
    try {
      const user = await cognito.send(new AdminGetUserCommand({ UserPoolId: poolId, Username: email }));
      const attributes = Object.fromEntries((user.UserAttributes || []).map(({ Name, Value }) => [Name, Value]));
      if (user.Username !== email || !user.Enabled || attributes.email !== email || attributes.email_verified !== 'true') return null;
      return { subject: attributes.sub, enrolled: user.UserMFASettingList?.includes('EMAIL_OTP') === true, status: user.UserStatus };
    } catch (error) {
      if (error.name === 'UserNotFoundException') return null;
      throw error;
    }
  }

  async function invite(email) {
    await checkPool();
    if (!isStaffEmail(email)) throw new Error('Invalid staff email.');
    const user = { UserPoolId: poolId, Username: email };
    let account = await findAccount(email);
    if (account?.status === 'CONFIRMED' && account.enrolled) return;
    if (!account) {
      await cognito.send(new AdminCreateUserCommand({
        ...user, MessageAction: 'SUPPRESS',
        UserAttributes: [{ Name: 'email', Value: email }, { Name: 'email_verified', Value: 'true' }],
      }));
      account = await findAccount(email);
    }
    if (!account || account.status !== 'FORCE_CHANGE_PASSWORD') {
      throw new Error('Cognito account needs an administrator to review it before sending an invitation.');
    }
    await cognito.send(new AdminSetUserMFAPreferenceCommand({
      ...user, EmailMfaSettings: { Enabled: true, PreferredMfa: true },
    }));
    await cognito.send(new AdminCreateUserCommand({
      ...user, MessageAction: 'RESEND', DesiredDeliveryMediums: ['EMAIL'],
    }));
  }

  async function resetPassword(email, password) {
    await checkPool();
    if (!isStaffEmail(email) || typeof password !== 'string' || password.length < 12 || password.length > 256) {
      throw new Error('Invalid Cognito password reset request.');
    }
    const account = await findAccount(email);
    if (!account || !account.enrolled || !['CONFIRMED', 'FORCE_CHANGE_PASSWORD', 'RESET_REQUIRED'].includes(account.status)) {
      throw new Error('Cognito account is not ready for an administrator password reset.');
    }
    await cognito.send(new AdminSetUserPasswordCommand({
      UserPoolId: poolId, Username: email, Password: password, Permanent: false,
    }));
  }

  async function deleteAccount(email) {
    if (!isStaffEmail(email)) throw new Error('Invalid Cognito account deletion request.');
    try {
      await cognito.send(new AdminDeleteUserCommand({ UserPoolId: poolId, Username: email }));
    } catch (error) {
      if (error.name !== 'UserNotFoundException') throw error;
    }
  }

  function challengeParameters(email) {
    return {
      USERNAME: email,
      SECRET_HASH: createHmac('sha256', clientSecret).update(email + clientId).digest('base64'),
    };
  }

  function requestPassword(email, password, deviceKey) {
    return cognito.send(new InitiateAuthCommand({
      ClientId: clientId,
      AuthFlow: 'USER_PASSWORD_AUTH',
      AuthParameters: { ...challengeParameters(email), PASSWORD: password, ...(deviceKey ? { DEVICE_KEY: deviceKey } : {}) },
    }));
  }

  function readPending(req) {
    const token = (req.headers.cookie || '').match(/(?:^|; *)staff_mfa_pending=([a-f0-9]{64})(?=;|$)/)?.[1];
    const flow = pending.get(token);
    if (!flow) return null;
    if (flow.expiresAt <= Date.now()) {
      pending.delete(token);
      return null;
    }
    return { token, flow };
  }

  function trackChallenge(req, res, portal, email, result, canRemember = false, subject = null) {
    const stage = result.ChallengeName;
    if (stage === 'TRUSTED_BROWSER' ? !subject
      : !result.Session || (stage !== 'NEW_PASSWORD_REQUIRED' && !Object.hasOwn(codeFields, stage))) return false;
    const previous = readPending(req);
    if (previous) pending.delete(previous.token);
    for (const [id, flow] of pending) {
      if (flow.expiresAt <= Date.now()) pending.delete(id);
    }
    if (pending.size >= 1000) return false;
    const token = randomBytes(32).toString('hex');
    pending.set(token, {
      portal, email, stage, session: result.Session, canRemember, subject,
      csrf: randomBytes(32).toString('hex'), expiresAt: Date.now() + challengeLifetime, attempts: 0,
    });
    res.cookie(pendingCookie, token, { ...pendingOptions, maxAge: challengeLifetime });
    return true;
  }

  async function beginPassword(req, res, portal, email, password) {
    if (req.headers.origin !== origin || !Object.hasOwn(routes, portal) || !isStaffEmail(email)
      || typeof password !== 'string' || !password.length || password.length > 256) return false;
    const canRemember = await checkPool();
    const browser = canRemember ? trustedCookie.read(req, email) : null;
    try {
      if (browser) {
        let initial;
        try {
          initial = await requestPassword(email, password, browser.deviceKey);
        } catch (error) {
          if (!['ResourceNotFoundException', 'InvalidParameterException'].includes(error.name)) throw error;
        }
        if (initial?.ChallengeName === 'NEW_PASSWORD_REQUIRED') {
          trustedCookie.clear(res);
          return trackChallenge(req, res, portal, email, initial, canRemember);
        }
        if (initial?.ChallengeName === 'DEVICE_SRP_AUTH') {
          let authenticated;
          try {
            authenticated = await verifyBrowser(cognito, clientId, challengeParameters(email), initial, browser);
          } catch (error) {
            if (!['NotAuthorizedException', 'ResourceNotFoundException', 'InvalidParameterException'].includes(error.name)) throw error;
          }
          if (authenticated) return trackChallenge(req, res, portal, email, { ChallengeName: 'TRUSTED_BROWSER' }, false, browser.subject);
        }
        trustedCookie.clear(res);
      }
      return trackChallenge(req, res, portal, email, await requestPassword(email, password), canRemember);
    } catch (error) {
      if (['NotAuthorizedException', 'UserNotFoundException', 'PasswordResetRequiredException',
        'TooManyRequestsException', 'LimitExceededException'].includes(error.name)) return false;
      throw error;
    }
  }

  async function start(req, res, portal, email) {
    if (!Object.hasOwn(routes, portal)) return res.sendStatus(404);
    if (email !== undefined && !isStaffEmail(email)) return res.redirect(303, routes[portal].error);
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    try {
      const [{ oidc, config }] = await Promise.all([getClient(), checkPool()]);
      const started = Date.now();
      const flow = {
        portal, email, state: oidc.randomState(), nonce: oidc.randomNonce(),
        verifier: oidc.randomPKCECodeVerifier(), started, expiresAt: started + flowLifetime * 1000,
      };
      const url = oidc.buildAuthorizationUrl(config, {
        redirect_uri: redirectUri, scope: 'openid email', state: flow.state, nonce: flow.nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(flow.verifier), code_challenge_method: 'S256',
        prompt: 'login',
        ...(email ? { login_hint: email } : { identity_provider: 'COGNITO' }),
      });
      const encoded = Buffer.from(JSON.stringify(flow)).toString('base64url');
      res.cookie(flowCookie, encoded + '.' + flowSignature(clientSecret, encoded).toString('base64url'),
        { ...cookieOptions, maxAge: flowLifetime * 1000 });
      return res.redirect(req.method === 'POST' ? 303 : 302, url.href);
    } catch (error) {
      console.error('Staff MFA start failed:', error.name);
      return res.redirect(routes[portal].error);
    }
  }

  function router(signIn) {
    const app = Router();
    app.use((req, res, next) => {
      res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      next();
    });
    app.get('/start/:portal', (req, res) => start(req, res, req.params.portal));
    app.post('/start/:portal', (req, res) => start(req, res, req.params.portal,
      String(req.body?.email || '').trim().toLowerCase()));

    function showChallenge(res, flow, error = '', status = 200) {
      return res.set('Referrer-Policy', 'same-origin').status(status).render('staff-auth/verify', {
        flow, error, passwordStep: flow.stage === 'NEW_PASSWORD_REQUIRED', formAction: '/staff-auth/verify',
        minimumPasswordLength: 8, canRemember: flow.canRemember,
      });
    }

    app.get('/verify', async (req, res) => {
      const current = readPending(req);
      if (!current) return res.redirect('/admin/login?mfa=failed');
      const { token, flow } = current;
      if (flow.stage !== 'TRUSTED_BROWSER') return showChallenge(res, flow);
      pending.delete(token);
      res.clearCookie(pendingCookie, pendingOptions);
      try {
        const account = await findAccount(flow.email);
        if (account?.subject === flow.subject && account.enrolled && account.status === 'CONFIRMED'
          && await signIn[flow.portal](req, res, flow.email)) return res.redirect(303, routes[flow.portal].success);
      } catch (error) {
        console.error('Trusted browser sign-in failed:', error.name);
      }
      trustedCookie.clear(res);
      return res.redirect(303, routes[flow.portal].error);
    });

    app.post('/verify', async (req, res) => {
      const current = readPending(req);
      if (!current) return res.redirect(303, '/admin/login?mfa=failed');
      const { token, flow } = current;
      if (flow.stage === 'TRUSTED_BROWSER') return res.redirect(303, '/staff-auth/verify');
      const submitted = req.body?.csrf;
      if (req.headers.origin !== origin || typeof submitted !== 'string' || !/^[a-f0-9]{64}$/.test(submitted)
        || !timingSafeEqual(Buffer.from(submitted, 'hex'), Buffer.from(flow.csrf, 'hex'))) {
        return showChallenge(res, flow, 'This page expired. Reload it and try again.', 403);
      }
      const passwordStep = flow.stage === 'NEW_PASSWORD_REQUIRED';
      const value = passwordStep ? req.body.password : String(req.body.code || '').trim();
      if (passwordStep ? typeof value !== 'string' || value.length < 8 || value.length > 256 : !/^\d{6}$/.test(value)) {
        return showChallenge(res, flow, passwordStep ? 'Enter a new password of at least eight characters.' : 'Enter the six-digit code.', 400);
      }
      pending.delete(token);
      flow.attempts++;
      try {
        const result = await cognito.send(new RespondToAuthChallengeCommand({
          ClientId: clientId, Session: flow.session, ChallengeName: flow.stage,
          ChallengeResponses: {
            ...challengeParameters(flow.email),
            [passwordStep ? 'NEW_PASSWORD' : codeFields[flow.stage]]: value,
          },
        }));
        if (passwordStep) {
          const next = result.AuthenticationResult ? await requestPassword(flow.email, value) : result;
          if (Object.hasOwn(codeFields, next.ChallengeName) && trackChallenge(req, res, flow.portal, flow.email, next, flow.canRemember)) {
            return res.redirect(303, '/staff-auth/verify');
          }
        } else if (result.AuthenticationResult?.AccessToken) {
          const account = await findAccount(flow.email);
          if (account?.enrolled && account.status === 'CONFIRMED' && await signIn[flow.portal](req, res, flow.email)) {
            if (flow.canRemember && account.subject && req.body?.trustBrowser === 'yes') {
              try {
                const browser = await rememberBrowser(cognito, result.AuthenticationResult);
                if (browser) trustedCookie.write(res, flow.email, account.subject, browser);
              } catch (error) {
                console.error('Could not remember staff browser:', error.name);
              }
            }
            res.clearCookie(pendingCookie, pendingOptions);
            return res.redirect(303, routes[flow.portal].success);
          }
        }
      } catch (error) {
        const retry = ['CodeMismatchException', 'InvalidPasswordException', 'PasswordHistoryPolicyViolationException'];
        if (retry.includes(error.name) && flow.expiresAt > Date.now() && flow.attempts < 5) {
          pending.set(token, flow);
          return showChallenge(res, flow, passwordStep ? 'Choose a different password with upper and lowercase letters, a number, and a symbol.'
            : 'That code did not match. Try the latest code from your email.', 400);
        }
        console.error('Staff email code verification failed:', error.name);
      }
      res.clearCookie(pendingCookie, pendingOptions);
      return res.redirect(303, routes[flow.portal].error);
    });

    app.get('/callback', async (req, res) => {
      res.clearCookie(flowCookie, cookieOptions);
      let flow;
      try {
        flow = readFlow(req, clientSecret);
        if (!flow) return res.redirect(routes.admin.error);
        const [{ oidc, config }] = await Promise.all([getClient(), checkPool()]);
        const callback = new URL(redirectUri);
        callback.search = new URL(req.originalUrl, origin).search;
        const verified = await oidc.authorizationCodeGrant(config, callback, {
          pkceCodeVerifier: flow.verifier, expectedState: flow.state, expectedNonce: flow.nonce,
          idTokenExpected: true, maxAge: flowLifetime,
        });
        const claims = verified.claims();
        const email = claims?.['cognito:username'];
        if (!isStaffEmail(email) || (flow.email && flow.email !== email)
          || claims.email !== email || claims.email_verified !== true || claims.identities
          || typeof claims.auth_time !== 'number' || claims.auth_time < Math.floor(flow.started / 1000) - 5) {
          return res.redirect(routes[flow.portal].error);
        }
        const account = await findAccount(email);
        if (!account?.enrolled || account.subject !== claims.sub || account.status !== 'CONFIRMED') {
          return res.redirect(routes[flow.portal].error);
        }
        const accepted = await signIn[flow.portal](req, res, email);
        if (!accepted) return res.redirect(routes[flow.portal].error);

        // End the cross-site redirect chain before opening the portal so the
        // browser sends the new SameSite=Strict portal session cookie.
        const destination = routes[flow.portal].success;
        return res.set('Content-Security-Policy', "default-src 'none'; base-uri 'none'; frame-ancestors 'none'")
          .type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <meta http-equiv="refresh" content="0;url=${destination}"><title>Sign-in complete</title>
          </head><body><a href="${destination}">Continue to Solomon Rise &amp; Care</a></body></html>`);
      } catch (error) {
        console.error('Staff MFA callback failed:', error.name);
        return res.redirect(routes[flow?.portal || 'admin'].error);
      }
    });
    return app;
  }

  return { router, invite, resetPassword, deleteAccount, beginPassword };
}

module.exports = { createStaffMfa };
