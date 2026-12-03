const { createHmac, timingSafeEqual } = require('node:crypto');
const { Router } = require('express');
const {
  AdminGetUserCommand,
  CognitoIdentityProviderClient,
  DescribeUserPoolCommand,
  GetUserPoolMfaConfigCommand,
} = require('@aws-sdk/client-cognito-identity-provider');

const flowLifetime = 10 * 60;
const flowCookie = 'staff_mfa_flow';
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
    if (!pool?.AdminCreateUserConfig?.AllowAdminCreateUserOnly || pool.UsernameAttributes?.length || pool.AliasAttributes?.length
      || pool.Policies?.SignInPolicy?.AllowedFirstAuthFactors?.some((factor) => factor !== 'PASSWORD')
      || pool.EmailConfiguration?.EmailSendingAccount !== 'DEVELOPER'
      || mfa.MfaConfiguration !== 'ON' || !mfa.EmailMfaConfiguration
      || mfa.SmsMfaConfiguration || mfa.SoftwareTokenMfaConfiguration?.Enabled
      || mfa.WebAuthnConfiguration?.FactorConfiguration === 'MULTI_FACTOR_WITH_USER_VERIFICATION'
      || pool.DeviceConfiguration) {
      throw new Error('The staff pool must be invite-only, use usernames, and require email MFA through Amazon SES at sign-in.');
    }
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

  async function enrollmentError(email) {
    await checkPool();
    const account = await findAccount(email);
    if (!account?.subject || !['CONFIRMED', 'FORCE_CHANGE_PASSWORD'].includes(account.status)) {
      return 'Invite this employee in Cognito first. Use their exact staff email as the username and verify their work email before enabling MFA.';
    }
    if (!account.enrolled) return 'Enable email MFA for this employee in Cognito before requiring it here.';
    return '';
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

  return { router, enrollmentError, start };
}

module.exports = { createStaffMfa };
