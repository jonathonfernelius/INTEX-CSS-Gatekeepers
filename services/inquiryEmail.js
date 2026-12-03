/**
 * Application module for inquiryEmail; its exports are called by the server or related workflow.
 */

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2');

const acknowledgment = {
  subject: 'We received your SR&C inquiry',
  title: 'Inquiry received',
  text: 'Thanks for reaching out to Solomon Rise & Care. Our team has received your inquiry and will review it. If we need more information, we’ll contact you at this email address.',
  html: 'Thanks for reaching out to Solomon Rise &amp; Care. Our team has received your inquiry and will review it. If we need more information, we’ll contact you at this email address.',
};
const emailPattern = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

function renderEmail({ title, html, link, button = 'Open inquiry' }) {
  return `<!doctype html>
  <html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title} · SR&amp;C</title>
    <style>
      @font-face {
        font-family:Montserrat; font-style:normal; font-weight:400 900; font-display:swap;
        src:url('https://solomonriseandcare.co/fonts/montserrat-latin.woff2') format('woff2');
      }
      @media only screen and (max-width: 480px) {
        .receipt-body { padding:26px 23px 35px !important; }
        .receipt-title { font-size:30px !important; }
      }
    </style>
  </head>
  <body style="margin:0;background:#f6f1e8;color:#233547;font-family:Arial,Helvetica,sans-serif">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f1e8">
      <tr><td align="center" style="padding:28px 13px">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff">
          <tr><td align="center" style="padding:30px 24px 25px">
            <img src="cid:srca-inquiry-logo" width="168" alt="Solomon Rise &amp; Care" style="display:block;width:168px;max-width:100%;height:auto;border:0">
          </td></tr>
          <tr><td class="receipt-body" style="padding:25px 42px 43px">
            <table role="presentation" cellspacing="0" cellpadding="0">
              <tr><td width="37" height="3" bgcolor="#B35C32" style="background:#B35C32;font-size:0;line-height:0">&nbsp;</td></tr>
            </table>
            <h1 class="receipt-title" style="margin:15px 0 14px;color:#142c44;letter-spacing:-1px;font:700 37px/1.12 Montserrat,Arial,Helvetica,sans-serif">${title}</h1>
            <p style="margin:0;color:#33485b;font:18px/1.6 Georgia,'Times New Roman',serif">${html}</p>
            ${link ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:21px">
              <tr><td bgcolor="#142c44"><a href="${link}" style="display:block;padding:12px 20px;color:#fff;font:bold 15px/1.35 Arial,sans-serif;text-decoration:none">${button}</a></td></tr>
            </table>` : ''}
          </td></tr>
          <tr><td height="7" bgcolor="#142c44" style="background:#142c44;font-size:0;line-height:0">&nbsp;</td></tr>
        </table>
      </td></tr>
    </table>
  </body>
  </html>`;
}

function createInquiryEmails(env = process.env) {
  const productionMail = env.NODE_ENV === 'production' || env.NEWSLETTER_MODE === 'live';
  const sender = (env.INQUIRY_EMAIL_FROM ?? (productionMail ? env.NEWSLETTER_FROM : ''))?.trim();
  if (!sender) return null;
  if (!emailPattern.test(sender)) throw new Error('The inquiry email sender must be a valid email address.');

  const configuredOrigin = new URL(env.NEWSLETTER_ORIGIN || 'https://solomonriseandcare.co');
  const origin = configuredOrigin.protocol === 'https:' ? configuredOrigin.origin : 'https://solomonriseandcare.co';
  const logo = readFileSync(join(__dirname, '../public/img/newsletters/masthead.png'));
  const ses = new SESv2Client({ region: env.INQUIRY_EMAIL_REGION || env.NEWSLETTER_REGION || 'us-east-2', maxAttempts: 1 });
  const send = (email, message) => ses.send(new SendEmailCommand({
    FromEmailAddress: 'Solomon Rise & Care <' + sender + '>',
    Destination: { ToAddresses: [email] },
    Content: { Simple: {
      Subject: { Data: message.subject, Charset: 'UTF-8' },
      Body: {
        Text: { Data: message.text, Charset: 'UTF-8' },
        Html: { Data: renderEmail(message), Charset: 'UTF-8' },
      },
      Attachments: [{
        FileName: 'solomon-rise-and-care.png',
        ContentType: 'image/png',
        RawContent: logo,
        ContentDisposition: 'INLINE',
        ContentTransferEncoding: 'BASE64',
        ContentId: 'srca-inquiry-logo',
      }],
    } },
  }), { abortSignal: AbortSignal.timeout(5000) });

  return {
    acknowledge: (email) => send(email, acknowledgment),
    confirmNewsletter(email, link) {
      const copy = 'Confirm your email to get Solomon Rise & Care newsletters. If you didn’t ask for this, ignore this email and nothing will change.';
      return send(email, {
        subject: 'Confirm your SR&C newsletter subscription',
        title: 'Confirm your subscription',
        text: copy + '\n\nConfirm: ' + link,
        html: 'Confirm your email to get Solomon Rise &amp; Care newsletters. If you didn’t ask for this, ignore this email and nothing will change.',
        link, button: 'Confirm subscription',
      });
    },
    origin,
    notifyAssignment(email, id) {
      const link = origin + '/admin/inquiries/' + id;
      const copy = 'An inquiry has been assigned to you. Sign in to the SR&C staff portal to review it.';
      return send(email, {
        subject: 'SR&C inquiry #' + id + ' assigned to you',
        title: 'Inquiry assigned to you',
        text: copy + '\n\nOpen inquiry: ' + link,
        html: copy, link,
      });
    },
  };
}

module.exports = { createInquiryEmails };
