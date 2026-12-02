# SR&C Field (prototype)

An offline-first web app (PWA) for field staff to record project visits and
business checks on Android phones, with or without signal. It is kept
separate from the main site: it uses only Node's built-in modules and touches
none of the site's files.

## Where it runs

**On the website:** the main `server.js` mounts this app at **`/field`**
(`app.use('/field', require('./field-app/server').handler)`), and the deploy
workflow includes `field-app/`. So on the live site:

- the app is at `https://<your domain>/field/`
- the install link to send staff is `https://<your domain>/field/install`

Run the whole site locally with `npm start` and open
<http://localhost:3000/field/>.

**On its own** (quicker for working on just this app):

```bash
node field-app/server.js
```

Open <http://localhost:3200>. All URLs inside the app are relative, so it
works the same at `/` or `/field/`.

**Storage:** reports, photos and accounts are saved as files in
`field-app/storage/` (ignored by git), or in the folder named by
`FIELD_STORAGE`. On Elastic Beanstalk that folder is **wiped on every
deploy**, so live data is demo data until it moves to the database (reports,
staff) and S3 (photos). If the folder can't be used, the field app logs an
error and the rest of the site keeps working. `GET /api/entries` lists what
arrived, while developing.

**Before deploying:** set `FIELD_DEMO_PASSWORD` in the Elastic Beanstalk
environment properties, so the demo accounts on the public site don't use the
password written in this README.

## The screens

Home shows one status banner (waiting / all sent / needs fixing), a big
**New report** button and reports grouped by status. A report takes five short
steps, one question per screen:

1. **What did you do today?** Water or housing, school, or business. This one
   tap sets both the entry type and the pillar (`activities` in
   `options.json`).
2. **Where and when?** Today / Yesterday / Other day, and recent places.
3. **How many?** The numbers for that activity, with − and + buttons.
4. **Photos and note.**
5. **Does this look right?** A summary with Edit links, then **Save report**.

**Quick photo** on the home screen opens the camera straight away and keeps the
photo as an unfinished report, so staff can snap photos at several sites and
add the details later. After each photo it offers **Another photo here**; if
the last quick photo was under 30 minutes ago it first asks **Same site?** so
one site's photos stay in one report.

Reports waiting to send have **edit** (pencil) and **delete** (trash) icons
until the office has received their text. Edit turns the report back into a
draft and opens it on the review screen. Unfinished reports have the same
trash icon.

Sent reports move to **See all sent reports** and are kept on the phone for 30
days. Tapping one shows the whole report; its text works offline, and its
photos load from the server (`GET /api/entries/:id/photos/:photoId`) because
the phone deletes its copies once sent. On mobile data the photos load only
when asked.

Pop-ups close with the ✕, by tapping outside, or by swiping them down.

**Settings** (initials, top right) shows name, email and role, **Change
password** (online only) and **Log out**, which warns first if anything is
still unsent or unfinished.

Unfinished reports and their photos are stored on the phone, so they survive
the app or phone being closed. Each one has **Add details**, **+ Photo** and a
trash icon. The report's date is taken from when its first photo was taken.

## Accounts and logging in

The office creates accounts; staff log in with **email and password** only.
Their name and role come from the account. Logging in needs a connection
once; after that the app works offline until they log out.

Accounts are in `storage/staff.json` (not in git). Passwords are stored only as
salted scrypt hashes (`auth.js`). On first start the server creates the three
staff from the normalization sheet as demo accounts:

| Email | Role |
| --- | --- |
| jeff@employee.com | Field staff |
| steven@employee.com | Field staff |
| laura@employee.com | Coordinator |

Their password is `srca-demo-2026` (set another with `FIELD_DEMO_PASSWORD`
before the first start). **For demos only.** To add a person, or reset
someone's password:

```bash
node field-app/scripts/add-staff.js maria@srca.org "Maria Example" "Field staff"
```

It asks for the password without showing it. Staff change their own password
in **Settings → Change password** (needs a connection). Five wrong tries lock
that email for 15 minutes.

This stands in for the real SR&C login with MFA. When that is built:
- keep "log in online once, then stay signed in on the phone for weeks", so
  the app works in the field;
- the roles (Field staff, Coordinator, Office admin) are placeholders until
  SR&C confirms theirs;
- `/api/login` here only checks the password and returns the profile; it does
  not issue sessions. The real login must, and every other `/api/` route must
  then require one, with the read routes (`GET /api/entries…`) returning only
  that person's reports.

## Installing on Android

Share **`https://<where the app is hosted>/install`**. That page
(`install.html`, `install-page.js`) is kept plain: the app icon and name, one
**Install** button, and a collapsed **Need help installing?** section with
three steps for the phone and browser in use (Chrome menu steps, "open in
Chrome" for Samsung Internet and others, iPhone steps). If Chrome can't show
its install dialog, the Install button opens the help instead.

Inside the app, Chrome users who haven't installed it see an **Install the
app** card on the home screen; **✕** hides it for a week. `install.js` holds
the shared install logic.

Requirements Chrome checks (all met; verified with Chrome's own
installability check): served over **HTTPS**, `manifest.webmanifest` with
name, icons and `start_url`, and the service worker. Installing works only on
the real HTTPS address, not over plain http (localhost is the exception, for
testing).

## Logo and icons

`public/icons/field-lockup-*.svg` is the brand kit's horizontal logo with
"SR&C / Field" in place of "Solomon / Rise & Care", built by
`scripts/build-logo.py` (instructions inside). The app icons are the white
mark with an orange "FIELD" label on navy; `icon-maskable-512.png` keeps the
artwork inside the circle Android may crop it to.

## How offline works

1. **First visit (online):** `sw.js` saves the app's files on the phone.
2. **Later, offline:** the app opens from those saved files.
3. **Save a report:** it goes into IndexedDB on the phone (`outbox.js`).
   Photos are shrunk to about 1600px WebP first (`app.js`, `shrink`).
4. **Signal returns:** Chrome's Background Sync wakes `sw.js` to send the
   outbox, even if the app is closed. The page also sends when it opens or
   comes back online.
5. **No duplicates:** every report and photo gets an id on the phone. The
   server ignores ids it already has, so retries are safe.

Text is sent before photos, and photos go one at a time, so a weak signal
still gets the report itself through.

## Files

| File | What it does |
| --- | --- |
| `server.js` | Static files, `POST /api/entries`, `PUT /api/entries/:id/photos/:photoId` |
| `public/options.json` | Entry types, pillars, metrics per pillar, provinces |
| `public/index.html`, `app.css`, `app.js` | Screens and the form |
| `public/outbox.js` | Saving on the phone and sending (shared by page and service worker) |
| `public/sw.js` | Offline caching and background sending |

## Testing on a real phone

Service workers only run on `https://` or `localhost`. A phone on the same
Wi-Fi using `http://192.168.x.x:3200` will **not** work offline. Use one of:

- Chrome remote debugging: plug the phone in by USB, open
  `chrome://inspect` on the computer, and add a port forward for 3200 so the
  phone can open `localhost:3200`.
- An HTTPS tunnel, or deploy it behind HTTPS.

## Not done yet

- **No login.** Anyone who finds the API can post. Add staff sign-in before
  real use.
- Files on disk stand in for the database. The record fields match the
  `Entry`, `EntryMetric`, `Photo` and `Staff` tables from the normalization
  sheet.
- No admin review screen or newsletter builder yet.
- Reports, staff and photos are files on the server; move them to the
  database and S3 before real use (see "Where it runs").

## Aurora report pilot

Run the pilot through the main site's `/field/` mount. Set
`FIELD_AURORA_STAFF_EMAIL` to the lowercase email of an existing Aurora
`Staff` record. The same email needs a field-app account with a private
password, which the administrator can set using `scripts/add-staff.js`.
Use `DB_HOST`, `DB_PORT` (defaults to 5432), `DB_NAME`, `DB_USER`,
`DB_PASSWORD`, and `DB_CA_CERT` (trusted RDS CA PEM) for the Aurora connection.

Use one app instance and a persistent `FIELD_STORAGE` directory. The app
stores the phone UUID to Aurora ID mapping there to handle retries without
changing the schema. Start the app with `NODE_ENV=production` when testing
over HTTPS. Sessions expire after eight hours or on an app restart.

Log in with the configured test account, submit a demo report with a metric
and zero photos, then open it under Sent Reports to see its Aurora report ID.
The report endpoint reads the saved report and metric values back from Aurora.
Leaving `FIELD_AURORA_STAFF_EMAIL` unset keeps the existing file-backed mode.

Set `FIELD_PHOTO_BUCKET` to enable private S3 uploads in the pilot. Set
`FIELD_PHOTO_REGION` if the bucket is outside Ohio. A photo report needs at
least one counted metric. If the report has multiple metrics, the field app
asks which metric the attached photos support. The app's AWS role needs
`s3:PutObject` and `s3:GetObject` on the bucket's `field-reports/*` prefix.
