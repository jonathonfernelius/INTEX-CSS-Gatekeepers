# Solomon Rise & Care — INTEX Fall 2026

Public website for Solomon Rise & Care Association (SRCA). It is an Express
app with server-rendered EJS pages, built mobile first and kept small for slow,
costly connections in the Solomon Islands. The health check is at `/health`.

## Project layout

| Path | What it holds |
| --- | --- |
| `server.js` | Routes and security headers |
| `data/site-content.js` | Home page content (results, pillars, story, photos). Will be replaced by database queries |
| `views/partials/` | Shared head, header, footer and responsive photo |
| `views/pages/` | The home page and the 404 page |
| `public/css/site.css` | All styles. Colours are CSS variables at the top |
| `public/js/site.js` | Animations and interactions (no libraries) |
| `public/img/` | Logos and favicons used by the site |
| `brand-kit/` | Full SRCA brand kit (guide, SVG and PNG logos). Not deployed |

## The site

The home page has these sections: hero, results, three pillar cards, "Our
model", who we are, and an "I'm a..." picker for getting involved. Each
pillar also has a placeholder page at `/our-work/<pillar>`. Text in
`[BRACKETS]` is a placeholder for facts SRCA still needs to provide. Don't
replace it with invented details.

- **Logo intro.** On the first visit in a browser session the hero logo draws
  itself as a sunrise over the dimmed photo, the person waves, and the logo
  glides into place. Any click, key or scroll skips it. The animated logo is
  generated from the brand file: run `python3 scripts/build-intro.py` if the
  logo changes. Timing is in the "Intro" section of `public/css/site.css`.
- **Header.** The animated logo lands in the header position, and the fixed header takes over when the visitor scrolls.
- **University projects.** `/university-projects` is a board of example
  student projects, with filters by area, discipline and remote or on site.
  Projects, partnership steps and FAQ live in `data/university-projects.js`.
  Every project is marked as an example until SRCA confirms it.
- **Donate.** A tab (right edge on desktop, bottom corner on phones) opens a
  panel. Its text, amounts and link are placeholders in `donate` in
  `data/site-content.js`; set `url` to SRCA's giving page once chosen.
- **Pillar illustrations.** Put the team's drawings in
  `public/img/illustrations/` as `education.svg`, `water-shelter.svg` and
  `jobs.svg`. The cards pick them up automatically; until then they show a
  marked placeholder.

All motion is plain JavaScript in `public/js/site.js`, is off for visitors
who set "reduce motion", and the page still shows all of its content without
JavaScript.

## Photos

Home page photos live in `public/img/photos/` and are listed in `homePhotos`
in `data/site-content.js`. Each one has 480px, 720px and full-size WebP
copies, so phones download only what they need. To add or swap a photo:

```bash
python scripts/add-photo.py path/to/photo.jpg srca-garden
```

Paste the line it prints into `homePhotos` and write real alt text.

- `srca-*` photos come from SRCA's own kickoff deck. SRCA still needs to
  confirm consent for everyone shown (a guardian's for children).
- `hero-market` is a third-party stand-in for development only. **Replace it
  before launch.**

## Colours and type

Colours are the "Sunrise" palette from `brand-kit/BRAND-GUIDE.md`, set as
CSS variables at the top of `public/css/site.css`. The guide's Sunrise
Orange (`#C75B1E`) is 4.25:1 on white, just below the 4.5:1 that WCAG AA
requires for body text, so small orange text uses `--sun-text` (`#AD4E17`).

Type is Newsreader for headings and Montserrat for text. Montserrat is served
locally from `public/fonts/` under the SIL Open Font License.

## Run locally

Use Node.js 24. Run `npm ci` and `npm start`, then open
<http://localhost:3000>. To use a different port, run `PORT=8080 npm start`.
You can also copy `.env.example` to `.env` and run `node --env-file=.env server.js`.

## Team workflow

Start from the latest `main` with `git switch main` and `git pull --ff-only`.
Create a feature branch with `git switch -c your-feature`, then push it and
open a pull request. If your branch conflicts with `main`, run `git fetch origin`
and `git merge origin/main` from the feature branch. Resolve the marked files,
stage them, and commit the merge before pushing again.

## Deployment

GitHub Actions validates pushes to `main`. The workflow also supports manual
runs from `main`. Deployment requires an approved Elastic Beanstalk environment
and a dedicated AWS role that trusts this repository's `main` branch through
GitHub OIDC. Then set these GitHub Actions repository variables.

| Variable | Value |
| --- | --- |
| `AWS_REGION` | Region containing the Elastic Beanstalk environment |
| `AWS_DEPLOY_ROLE_ARN` | Dedicated GitHub OIDC deployment role |
| `EB_APPLICATION` | Elastic Beanstalk application name |
| `EB_ENVIRONMENT` | Elastic Beanstalk environment name |
| `EB_ARTIFACT_BUCKET` | S3 bucket in the same region for application bundles |
| `EB_PUBLIC_URL` | Public HTTPS base URL used to verify the deployed revision |

Until these are set, the workflow runs validation only. Once deployed, open the
environment URL in Elastic Beanstalk and check its `/health` endpoint. If a
deployment fails, check the Actions run and the Elastic Beanstalk Events page.

## AWS environment

[Live placeholder](http://intex-dev.eba-xrzciqvj.us-east-2.elasticbeanstalk.com/) · [Health check](http://intex-dev.eba-xrzciqvj.us-east-2.elasticbeanstalk.com/health)

INTEX uses the `intex` application and the single-instance `intex-dev`
environment in Ohio (`us-east-2`), with Node.js 24 on Amazon Linux 2023. The
default VPC hosts one `t3.micro`, an 8 GB `gp3` root volume, and a public IPv4
address. S3 stores deployment bundles privately. GitHub Actions assumes the
`intex-github-deploy` role through OIDC from `main`. The application uses
`PORT`, which Elastic Beanstalk sets.

At published on-demand rates, the instance, volume, and public IPv4 total
about $0.39 per day or $2.73 per week before credits, plus S3 and any billable
traffic. These baseline charges continue while the environment is idle. The
account budget is an alert, and the recipient needs to verify their email.

Ohio was chosen to isolate the regional Elastic Beanstalk storage bucket
from the existing Virginia class resources. Review the GitHub deployment
role before hosting unrelated Beanstalk projects in Ohio in this AWS account.

## After presentations

1. In Elastic Beanstalk, select the Ohio region and terminate only
   `intex-dev`. Wait for termination, then check that its EC2 instance, root
   volume, and public IPv4 allocation are gone.
2. For permanent cleanup, remove the `intex` application and its versions.
   Empty and delete only the private S3 bucket named by `EB_ARTIFACT_BUCKET`.
   Leave any shared Elastic Beanstalk bucket alone.
3. Remove the INTEX Actions repository variables and the dedicated IAM roles
   `intex-github-deploy`, `intex-eb-service`, and `intex-eb-instance`.
   Remove the matching instance profile first. Keep the account-wide GitHub
   OIDC provider if another role uses it.
4. Leave CougarCalc resources alone. Check AWS Billing after charges refresh
   to verify that INTEX baseline usage has stopped.

## Next steps for infrastructure

The deploy workflow bundles `server.js`, `data/`, `public/` and `views/`. Add
any new runtime folder to the `git archive` line in
`.github/workflows/deploy.yml`. If PostgreSQL is
required, plan a private RDS deployment and limit database access to the
application security group. Store credentials in Secrets Manager and grant
the runtime role access to just that secret. Keep schema migrations,
dataset imports, authentication, and production configuration for the
requirements-driven implementation.

## Public pages

The public prototype has four main pages: `/`, `/about`, `/our-work`, and
`/get-involved`. Path-specific calls to action open `/inquiry?type=...` with
the selected inquiry type prefilled. The inquiry form stores valid submissions
for staff to review. It attempts an SES acknowledgment after saving the inquiry
and logs a delivery failure without affecting the saved inquiry. A success-page
refresh does not resubmit the form.

Production reuses the verified SES sender and region configured for newsletter
mail. Set `INQUIRY_EMAIL_FROM` or `INQUIRY_EMAIL_REGION` to override them.
The application role requires `ses:SendEmail` for that sender. Inquiry
acknowledgments are independent of the submitter's newsletter preference.
New inquiry assignments email the selected staff member if they can open the
Admin inquiry queue. The link returns them to the inquiry after sign-in.

Home-repair images supplied in `Background/` are resized to responsive WebP
copies by `scripts/add-photo.py`. Confirm publication permission for each
image before launch, as required by the project brief.

## Admin prototype

The administrator area is isolated under /admin and does not change the
field app under /field. It includes inquiry management, field-record review,
and a frontend-only preview of the content editor.

For a fresh database, schema.sql includes the inquiry workflow, privacy-policy
version, support-type, and admin-audit structures. Existing databases should
apply only the migrations they have not already received; do not rerun the
full schema on an initialized database. Set the normal DB_HOST, DB_PORT,
DB_NAME, DB_USER, and DB_PASSWORD environment values. Use DB_SSL=false for
local PostgreSQL without SSL, and
DB_SSL=true for Aurora/RDS. For Aurora/RDS, also set DB_CA_CERT to the trusted
RDS CA certificate so the connection verifies the server. The field-app pilot
setting does not control database SSL.

Then create the first administrator from an interactive terminal:

    node scripts/create-admin.js admin@example.org FirstName LastName

The password is entered without echo and stored as a salted scrypt hash in the
Staff table. Sign in at /admin/login. Administrators are identified by
Staff.Clearance = Admin.

Inquiry status, staff assignment, and internal notes are saved to PostgreSQL.
New website inquiries are stored with their selected pillars,
and normalized support-type rows. Entry review updates the existing
Entry.Status field. Administrative changes are recorded in AdminAuditLog.
Private field photos are shown through short-lived signed S3 links when
FIELD_PHOTO_BUCKET is configured.

The content screen is intentionally a frontend preview: it does not save or
publish changes. For the real publishing flow, keep EJS templates as the fixed
page structure and save editable text, image references, and result summaries
as structured content revisions in PostgreSQL. A staff member would edit a
draft, preview it through the existing page templates, then publish it. Public
routes would read only the current published revision; earlier revisions
would remain available for rollback and audit. Photo files would stay private
in S3, and the publishing flow would check the consent record before making a
photo public. Do not let the admin edit EJS or JavaScript source files.

Admin and field sessions are held in process memory and expire on restart.
The field-app upload flow also needs photo consent enforcement before staff
collect real beneficiary data.

### Staff email code sign-in

The optional Cognito integration uses the existing `StaffEmail`, `Clearance`,
and `StaffMFA` columns. Admins choose the sign-in method when creating an
account: MFA accounts use Cognito and local accounts use a salted password
hash. That choice cannot be changed from the edit screen. The app rechecks
the Aurora staff row when it grants a session and when staff use it. Existing
schema, migrations, staff keys, and field report storage need no changes. With
all Cognito settings absent, local-password accounts remain available.

1. Create a dedicated Cognito Essentials user pool for staff. Disable
   self-sign-up and use ordinary usernames with no email or phone aliases.
   Configure Amazon SES as the email provider using a verified organization
   sender. Keep passwords as the first factor and require email MFA. Disable
   remembered devices and other MFA factors. Use admin-only account recovery
   so password resets don't rely on the same inbox as MFA.
2. Create a confidential Cognito web app client with a client secret and
   Cognito as its only identity provider. Enable `ALLOW_USER_PASSWORD_AUTH`
   so the site's forms can verify the password and answer Cognito's email
   challenge. For hosted sign-in links, allow the authorization code flow
   with `openid` and `email`, and keep
   `<site-origin>/staff-auth/callback` as the exact callback URL.
3. Set `STAFF_MFA_POOL_ID`, `STAFF_MFA_CLIENT_ID`, and
   `STAFF_MFA_ORIGIN` (the HTTPS site origin without a trailing slash).
   Set `STAFF_MFA_CLIENT_SECRET` through the environment's secret store.
   Allow the application identity `cognito-idp:DescribeUserPool`,
   `cognito-idp:GetUserPoolMfaConfig`, `cognito-idp:AdminGetUser`,
   `cognito-idp:AdminCreateUser`, `cognito-idp:AdminSetUserMFAPreference`,
   `cognito-idp:AdminSetUserPassword`, and `cognito-idp:AdminDeleteUser` on
   that pool. Through CloudFront, forward the Origin header, query strings,
   and cookies and disable caching for `/staff-auth/*`, `/staff-password/*`,
   `/admin/*`, and `/field/api/*`.
4. Verify that the staff email belongs to the employee before saving the
   account. Choosing MFA creates a Cognito user and sends its temporary
   password through Cognito. The employee changes it on first sign-in and
   enters the email code. Local-password accounts receive a starter password
   privately and must choose a different password before opening either
   portal. The edit screen cannot change an account's sign-in method. For an
   MFA account, an admin can set a temporary Cognito password; the employee
   must change it at next sign-in. The admin must deliver that temporary
   password through an approved private channel because this reset action
   does not send email. Deleting an MFA staff record also deletes its Cognito
   user, if the staff record can be safely deleted without breaking history
   references. Complete account recovery in Cognito through the office.
5. Pilot with one test admin and one FieldStaff account. Keep a separately
   provisioned admin available during rollout. Verify the old password form
   cannot open an MFA-required account. Verify that SES delivers a code to
   each pilot inbox and that the site's code screen opens the correct portal.
   Confirm that a field draft stays
   on the device during a dropped connection or session expiry. Reconnect,
   sign in, and verify the report syncs.

Admin, Editor, and Viewer retain their current admin portal clearances.
FieldStaff and Admin can use the Cognito field sign-in with Aurora configured.
The existing field pilot can still use its password while its staff MFA
flag is off. Demo report APIs require an authorized staff session when the
integration is enabled. Offline draft storage stays on the device.
To brand the staff sign-in email, use the subject
**Your Solomon Rise & Care sign-in code** and paste
[`config/staff-mfa-email.html`](config/staff-mfa-email.html) into the staff user
pool's **Message templates → MFA message** settings. Cognito replaces the
`{####}` placeholder with the one-time code.

Run `npm run test:staff-mfa` to verify the flow locally with a simulated
Cognito provider and staff records.

### Emailing published newsletters

Apply `migrations/002_newsletter_delivery.sql` and
`migrations/003_newsletter_email_content.sql` first. The Beanstalk database
user needs access to create issue and delivery rows, update delivery status,
and read and update newsletter preferences on `User`. The Beanstalk instance
role needs `ses:SendEmail` scoped to the verified sender identity and must
already be able to read the newsletter files from S3.

Sending defaults to off. For a test, set `NEWSLETTER_MODE=test`,
`NEWSLETTER_ORIGIN` to the site's HTTPS origin, `NEWSLETTER_FROM` to a verified
sender address, and `NEWSLETTER_TEST_RECIPIENTS` to one or two comma-separated
test inboxes. `NEWSLETTER_REGION` defaults to `us-east-2`. Use test inboxes that
have explicitly opted in on the inquiry form. Confirm the newsletter use
case with AWS before setting `NEWSLETTER_MODE=live`.

Write the complete issue in the **Email content** field in Admin → Documents
→ Newsletters. Separate paragraphs with blank lines and start section headings
with `##`. The app renders the content as branded HTML and plain text. Staff
can save a draft without a file. The published web issue offers a PDF generated
from the same editor content. The email links to the website. Archived
PDF-only issues still use the uploaded file on the website.

Save a draft, reopen **Edit details**, and choose **Send test email** to send the
current editor content to the configured test inboxes. Test unsubscribe applies
to the preview list only. To test scheduled delivery, publish a test issue,
unsubscribe one inbox from that issue, and publish another. Saving a draft,
re-publishing the same issue, and publishing a governance document do not queue
newsletter mail.

Use `NewsletterDelivery` to review queued, sent, skipped, and failed messages.
A delivery left in `sending` by an interrupted process requires checking SES
activity before retrying, since SES may already have accepted the message.
With `NEWSLETTER_TEST_DATABASE_URL` pointing to a disposable local PostgreSQL
database, run `npm run test:newsletters` to test without sending real mail.
For an isolated inbox rehearsal, test mode also accepts an HTTP loopback
origin outside production. The email button opens that local site. SES
one-click headers are included only for HTTPS origins.

#### Claude-assisted newsletter drafts

Set `NEWSLETTER_BEDROCK_MODEL_ID` to a Claude model or inference profile that
the AWS account can invoke. The tested profile is
`us.anthropic.claude-haiku-4-5-20251001-v1:0` in `us-east-1`, the default
for `NEWSLETTER_BEDROCK_REGION`. The application role needs
`bedrock:InvokeModel` for that model or inference profile and its backing
models. The editor link is available only when a model ID is configured.

In Admin → Documents → Newsletters, choose **Draft from field reports**.
Editors select up to five approved reports, confirm that the structured
facts are cleared for publication, and can add public context and a cover
photo. Staff email, raw notes, report files and field photos are excluded from
the model request. The editor previews the email before saving a private
draft. Publication and email delivery use the existing workflow.

#### Remember a staff browser

Set `STAFF_MFA_TRUST_BROWSER=true` after deploying the application, and
configure the Cognito staff pool to use **User opt-in** device tracking with
a challenge required on new devices. Email MFA remains required by the pool.
Staff can opt in after a successful email code. For 30 days, their browser
can complete Cognito's device challenge after a correct password. Clearing
the browser's cookies or reaching the expiry returns to email verification.
Only deploy the pool's opt-in device configuration with an application
release that supports it.

#### Admin review overviews

Open **Field reports overview** under Field records or **Inquiries overview**
under Inquiries. Editors and admins can select dates, see counts for the whole
period, and run an AI review of the 40 most recent records in that period.
Field report checks also link matching reports and records missing metrics.
Both overviews link flags back to the original record for a staff decision.

AI uses the configured newsletter Bedrock model by default. Use
`REPORT_REVIEW_BEDROCK_MODEL_ID` and `REPORT_REVIEW_BEDROCK_REGION` to override
the model and region. Field requests contain activity types, pillars, and
metrics. Inquiry requests contain shortened messages with common contact
details masked. Running an overview performs no database writes or sends.

##### Automatic overview snapshots

Apply `migrations/004_admin_overview_snapshot.sql` and
`migrations/005_admin_overview_checked_at.sql` as the database owner and grant the app's connection role `SELECT`, `INSERT`, and `UPDATE` on
`public."AdminOverviewSnapshot"`. Opening a queue or its default overview
as an Admin or Editor renders the last saved result first, then checks the
past seven days in the background. Each queue has a shared 15-minute
cooldown. Unchanged inputs skip the model call, and the last good result
remains available if the model is unavailable. Counts cover the entire
window and issue review covers up to 40 records per queue. JSON reads and
custom date views do not trigger automatic refreshes.

The signed-in list templates receive `savedOverview`. Admins and editors can
also read `GET /admin/entries/overview.json` and
`GET /admin/inquiries/overview.json`. Each returns `{ overview: null }` until
a snapshot is ready, or a snapshot with `from`, `to`, `generatedAt`, `stale`,
`total`, `groups`, `reviewed`, `sentToAi`, `aiState`, `flags`,
`duplicates`, and `missing`. Flag IDs link to the corresponding detail
route. The default details page also reads the same saved snapshot.
