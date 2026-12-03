/**
 * Application module for staffBrowser; its exports are called by the server or related workflow.
 */

const { createCipheriv, createDecipheriv, createHmac, randomBytes } = require('node:crypto');
const { promisify } = require('node:util');
const { ConfirmDeviceCommand, RespondToAuthChallengeCommand, UpdateDeviceStatusCommand } = require('@aws-sdk/client-cognito-identity-provider');
const AuthenticationHelper = require('amazon-cognito-identity-js/lib/AuthenticationHelper').default;
const BigInteger = require('amazon-cognito-identity-js/lib/BigInteger').default;
const DateHelper = require('amazon-cognito-identity-js/lib/DateHelper').default;

const trustLifetime = 30 * 24 * 60 * 60 * 1000;
const cookieName = 'staff_trusted_browser';

// A remembered-browser cookie is authenticated and encrypted so the browser
// can be recognized without exposing Cognito's device secret to the client.
function createBrowserCookie(secret, secure) {
  const key = createHmac('sha256', secret).update('staff-trusted-browser:v1').digest();
  const options = { httpOnly: true, secure, sameSite: 'strict', path: '/' };
  return {
    read(req, email) {
      const entry = (req.headers.cookie || '').match(/(?:^|; *)staff_trusted_browser=([a-zA-Z0-9_-]{40,1536})(?:;|$)/)?.[1];
      if (!entry) return null;
      try {
        const data = Buffer.from(entry, 'base64url');
        const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
        decipher.setAuthTag(data.subarray(12, 28));
        const browser = JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]));
        return browser.email === email && Date.now() < browser.expiresAt ? browser : null;
      } catch {
        return null;
      }
    },
    write(res, email, subject, device) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const payload = JSON.stringify({ email, subject, ...device, expiresAt: Date.now() + trustLifetime });
      const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
      res.cookie(cookieName, Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url'),
        { ...options, maxAge: trustLifetime });
    },
    clear(res) {
      res.clearCookie(cookieName, options);
    },
  };
}

async function rememberBrowser(cognito, authentication) {
  const { AccessToken, NewDeviceMetadata } = authentication;
  if (!AccessToken || !NewDeviceMetadata?.DeviceGroupKey || !NewDeviceMetadata?.DeviceKey) return null;
  const { DeviceGroupKey: group, DeviceKey: deviceKey } = NewDeviceMetadata;
  const helper = new AuthenticationHelper(group);
  await promisify(helper.generateHashDevice.bind(helper))(group, deviceKey);
  const parameters = { AccessToken, DeviceKey: deviceKey };
  await cognito.send(new ConfirmDeviceCommand({
    ...parameters, DeviceName: 'SR&C trusted browser',
    DeviceSecretVerifierConfig: {
      Salt: Buffer.from(helper.getSaltDevices(), 'hex').toString('base64'),
      PasswordVerifier: Buffer.from(helper.getVerifierDevices(), 'hex').toString('base64'),
    },
  }));
  await cognito.send(new UpdateDeviceStatusCommand({ ...parameters, DeviceRememberedStatus: 'remembered' }));
  return { deviceKey, group, devicePassword: helper.getRandomPassword() };
}

async function verifyBrowser(cognito, clientId, identity, initial, browser) {
  if (initial.ChallengeName !== 'DEVICE_SRP_AUTH' || !initial.Session) return null;
  const helper = new AuthenticationHelper(browser.group);
  const largeA = await promisify(helper.getLargeAValue.bind(helper))();
  const parameters = { ...identity, DEVICE_KEY: browser.deviceKey };
  const proof = await cognito.send(new RespondToAuthChallengeCommand({
    ClientId: clientId, Session: initial.Session, ChallengeName: 'DEVICE_SRP_AUTH',
    ChallengeResponses: { ...parameters, SRP_A: largeA.toString(16) },
  }));
  if (proof.ChallengeName !== 'DEVICE_PASSWORD_VERIFIER') return null;
  const server = proof.ChallengeParameters;
  const key = await promisify(helper.getPasswordAuthenticationKey.bind(helper))(
    browser.deviceKey, browser.devicePassword, new BigInteger(server.SRP_B, 16), new BigInteger(server.SALT, 16),
  );
  const timestamp = new DateHelper().getNowString();
  const signature = createHmac('sha256', key).update(browser.group).update(browser.deviceKey)
    .update(Buffer.from(server.SECRET_BLOCK, 'base64')).update(timestamp).digest('base64');
  // Cognito can omit Session from the verifier round. Pass it through if supplied.
  const verified = await cognito.send(new RespondToAuthChallengeCommand({
    ClientId: clientId, Session: proof.Session, ChallengeName: 'DEVICE_PASSWORD_VERIFIER',
    ChallengeResponses: {
      ...parameters, PASSWORD_CLAIM_SECRET_BLOCK: server.SECRET_BLOCK,
      TIMESTAMP: timestamp, PASSWORD_CLAIM_SIGNATURE: signature,
    },
  }));
  return verified.AuthenticationResult?.AccessToken ? verified.AuthenticationResult : null;
}

module.exports = { createBrowserCookie, rememberBrowser, verifyBrowser };
