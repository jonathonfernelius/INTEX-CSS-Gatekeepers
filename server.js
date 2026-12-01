// Solomon Rise & Care — web server.
//
// Decision: Express with server-rendered EJS. The page arrives as finished
// HTML, so it is readable on a slow 3G connection before any JavaScript runs;
// the animations in public/js/site.js are an enhancement on top. The team can
// add the database, login and admin site to this same app later.

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const compression = require('compression');

const content = require('./data/site-content');

const app = express();
const port = Number(process.env.PORT ?? 3000);

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.disable('x-powered-by');
// Behind the Elastic Beanstalk load balancer, trust its forwarded headers.
app.set('trust proxy', 1);

// gzip shrinks HTML, CSS and the SVG logos by roughly two thirds, which
// matters on costly mobile data in the Solomon Islands.
app.use(compression());

// Basic security headers. A stricter Content-Security-Policy can follow once
// third-party scripts (map, analytics) are decided.
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
  });
  next();
});

// Static files are cached for a week so repeat visits cost almost no data.
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '7d' }));
// The map library (MapLibre) is served from the installed package.
app.use('/vendor/maplibre', express.static(path.join(__dirname, 'node_modules', 'maplibre-gl', 'dist'), { maxAge: '7d' }));

// asset('/css/site.css') -> '/css/site.css?v=<last change time>'. The link
// changes whenever the file does, so browsers that cached an older copy for
// a week still fetch the new one straight away.
app.locals.asset = (file) => {
  try {
    const changed = fs.statSync(path.join(__dirname, 'public', file)).mtimeMs;
    return `${file}?v=${Math.round(changed).toString(36)}`;
  } catch {
    return file;
  }
};

app.get('/health', (req, res) => res.json({ status: 'ok' }));

app.get('/', (req, res) => res.render('pages/home', { ...content, isHome: true }));

app.get('/our-work', (req, res) => res.render('pages/work', { ...content, title: 'Our work', isHome: false }));

// Detail pages linked from the program overview.
app.get('/our-work/:slug', (req, res, next) => {
  const pillar = content.pillars.find((p) => p.slug === req.params.slug);
  if (!pillar) return next();
  res.render('pages/pillar', { ...content, pillar, title: pillar.name, isHome: false });
});

app.use((req, res) => res.status(404).render('pages/not-found', { isHome: false }));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).type('text').send('Something went wrong. Please try again.');
});

app.listen(port, '0.0.0.0', () => console.log(`SR&C site running on http://localhost:${port}`));
