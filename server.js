// Solomon Rise & Care public website.
//
// Pages are rendered with EJS so their main content arrives as HTML, which
// keeps the site usable on slow connections and without JavaScript.

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const express = require('express');
const compression = require('compression');
const knex = require('knex')({
    client: 'pg',
    connection: {
        host: process.env.DB_HOST,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
        port: process.env.DB_PORT || 5432,
        ssl: process.env.FIELD_AURORA_STAFF_EMAIL
            ? { ca: process.env.DB_CA_CERT, rejectUnauthorized: true }
            : { rejectUnauthorized: false }
    },
    pool: { min: 0, max: 3 },
});

const content = require('./data/site-content');
const publicPages = require('./data/public-pages');
const universityProjects = require('./data/university-projects');

const app = express();
const port = Number(process.env.PORT ?? 3000);
const publicDir = path.join(__dirname, 'public');
const assetVersions = new Map();
const inquiryTypes = ['donor', 'funder', 'university', 'business', 'volunteer', 'other'];

function assetVersion(filename) {
  const stat = fs.statSync(filename);
  const cached = assetVersions.get(filename);
  if (cached?.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.version;
  const version = createHash('sha256').update(fs.readFileSync(filename)).digest('hex').slice(0, 16);
  assetVersions.set(filename, { mtimeMs: stat.mtimeMs, size: stat.size, version });
  return version;
}

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(compression());
app.use(express.urlencoded({ extended: false, limit: '16kb' }));

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
  });
  next();
});

// The public CDN caches by path. A fingerprint in the pathname gives new
// releases distinct cache keys even when the CDN ignores query strings.
app.get('/assets/:version/*filename', (req, res, next) => {
  const { version, filename } = req.params;
  if (!/^[a-f0-9]{16}$/.test(version) || !filename.every((part) => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(part))) {
    return next();
  }

  const file = filename.join('/');
  try {
    if (version === assetVersion(path.join(publicDir, file))) {
      return res.sendFile(file, { root: publicDir, maxAge: '7d', immutable: true });
    }
  } catch {
    // A different or missing file must never be cached at this fingerprint.
  }
  return res.set('Cache-Control', 'no-store').sendStatus(404);
});

app.use(express.static(publicDir, { maxAge: '7d' }));
app.use('/vendor/maplibre', express.static(path.join(__dirname, 'node_modules', 'maplibre-gl', 'dist'), { maxAge: '7d' }));

// SR&C Field, the staff app for field reports (field-app/). Everything under
// /field is handled there, including its install page at /field/install.
const field = require('./field-app/server');
const fieldDb = ['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME'].every((key) => process.env[key]) ? knex : null;
app.use('/field', (req, res) => field.handler(req, res, fieldDb));

app.locals.asset = (file) => {
  try {
    return `/assets/${assetVersion(path.join(publicDir, file))}${file}`;
  } catch {
    return file;
  }
};

function requireLogin(req, res, next) {
    if (req.session.loggedIn) {
        next();
    } else {
        res.redirect('/login');
    }
}

app.get('/health', (req, res) => res.json({ status: 'ok' }));

app.get('/', (req, res) => res.render('pages/home', {
  ...content, ...publicPages, title: 'Home', isHome: true, currentPage: 'home',
}));

app.get('/about', (req, res) => res.render('pages/about', {
  ...content, ...publicPages, title: 'About us', isHome: false, currentPage: 'about',
}));

app.get('/solomon-islands', (req, res) => res.render('pages/solomon-islands', {
  ...content,
  ...publicPages,
  title: 'The Solomon Islands',
  isHome: false,
  currentPage: 'solomon-islands',
}));

app.get('/our-work', (req, res) => res.render('pages/work', {
  ...content, ...publicPages, title: 'Our work', isHome: false, currentPage: 'work',
}));

app.get('/get-involved', (req, res) => res.render('pages/get-involved', {
  ...content, ...publicPages, title: 'Get involved', isHome: false, currentPage: 'get-involved',
}));

// University projects board. The filter form submits here as a plain GET,
// so filtering works without JavaScript; public/js/university-projects.js
// filters in place when JavaScript is available.
app.get('/university-projects', (req, res) => {
  const pick = (value, allowed) => (Object.hasOwn(allowed, String(value || '')) ? String(value) : '');
  const filters = {
    pillar: pick(req.query.pillar, universityProjects.pillars),
    discipline: pick(req.query.discipline, universityProjects.disciplines),
    mode: pick(req.query.mode, universityProjects.modes),
  };
  const matches = (project) => (!filters.pillar || project.pillar === filters.pillar)
    && (!filters.discipline || project.disciplines.includes(filters.discipline))
    && (!filters.mode || project.mode === filters.mode);
  res.render('pages/university-projects', {
    ...content, ...publicPages, board: universityProjects,
    title: 'University projects', isHome: false, currentPage: 'get-involved',
    filters, shownSlugs: new Set(universityProjects.projects.filter(matches).map((p) => p.slug)),
  });
});

app.get('/inquiry', (req, res) => {
  const requestedType = String(req.query.type || '').toLowerCase();
  const selectedType = inquiryTypes.includes(requestedType) ? requestedType : '';
  res.render('pages/inquiry', {
    ...content, ...publicPages, title: 'Contact SR&C', isHome: false,
    currentPage: 'get-involved', selectedType, submitted: false, formError: '',
  });
});

// Demo only: validate that the form can be completed, then discard the
// request body. This route does not store or email visitor information.
app.post('/inquiry', (req, res) => {
  const requestedType = String(req.body.inquiryType || '').toLowerCase();
  const selectedType = inquiryTypes.includes(requestedType) ? requestedType : '';
  const contactConsent = req.body.contactConsent === 'yes';
  const requiredText = ['name', 'email', 'country', 'message'];
  const hasRequiredText = requiredText.every((field) => String(req.body[field] || '').trim());
  const email = String(req.body.email || '').trim();
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const hasSelection = (value) => Array.isArray(value) ? value.length > 0 : Boolean(value);

  if (!selectedType || !contactConsent || !hasRequiredText || !validEmail
      || !hasSelection(req.body.pillars) || !hasSelection(req.body.supportType)) {
    return res.status(400).render('pages/inquiry', {
      ...content, ...publicPages, title: 'Contact SR&C', isHome: false,
      currentPage: 'get-involved', selectedType, submitted: false,
      formError: 'Complete the required fields, select an area and type of support, and agree that SR&C may contact you.',
    });
  }

  return res.render('pages/inquiry', {
    ...content, ...publicPages, title: 'Contact SR&C', isHome: false,
    currentPage: 'get-involved', selectedType, submitted: true, formError: '',
  });
});

app.use((req, res) => res.status(404).render('pages/not-found', { isHome: false }));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).type('text').send('Something went wrong. Please try again.');
});

app.listen(port, '0.0.0.0', () => console.log(`SR&C site running on http://localhost:${port}`));
