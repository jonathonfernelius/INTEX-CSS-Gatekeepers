// Solomon Rise & Care public website.
//
// Pages are rendered with EJS so their main content arrives as HTML, which
// keeps the site usable on slow connections and without JavaScript.

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const express = require('express');
const compression = require('compression');

function getDatabaseSsl() {
  const mode = String(process.env.DB_SSL || '').trim().toLowerCase();
  if (mode === 'false') return false;
  if (mode && mode !== 'true') throw new Error('DB_SSL must be true or false.');
  const useSsl = mode === 'true' || Boolean(process.env.DB_CA_CERT) || process.env.NODE_ENV === 'production';
  if (!useSsl) return false;
  return {
    ...(process.env.DB_CA_CERT ? { ca: process.env.DB_CA_CERT } : {}),
    rejectUnauthorized: true,
  };
}
const knex = require('knex')({
    client: 'pg',
    connection: {
        host: process.env.DB_HOST,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
        port: process.env.DB_PORT || 5432,
        ssl: getDatabaseSsl()
    },
    pool: { min: 0, max: 3 },
});

const content = require('./data/site-content');
const publicPages = require('./data/public-pages');
const { createAdminRouter, signInAdminWithMfa, signInAdminWithPassword } = require('./admin/router');
const { createStaffMfa } = require('./services/staffMfa');
const { createPasswordSetup } = require('./services/staffPasswords');
const { createNewsletters } = require('./services/newsletters');
const {
  newsletterEditorialHtml, newsletterHeroHtml, newsletterLayout, newsletterStyles, reportPhotoSlots,
} = require('./services/newsletterLayout');
const { photoReference, publicPhotoPath, renderReportPhoto } = require('./services/newsletterReportPhotos');
const { createNewsletterDrafts } = require('./services/newsletterDraft');
const { createAdminOverview } = require('./services/adminOverview');
const { createOverviewCache } = require('./services/adminOverviewCache');
const { createInquiryEmails } = require('./services/inquiryEmail');
const { createNewsletterSignup, normalizeEmail } = require('./services/newsletterSignup');
const universityProjects = require('./data/university-projects');
const { getDocumentUrl, documentType } = require('./services/documentService');
const { getFieldImpact } = require('./services/fieldImpact');
const { getImpactPlaces, sampleImpactPlaces } = require('./services/impactMap');
const provinceMap = require('./data/province-map');
const { createNewsletterPdf } = require('./services/newsletterPdf');

const app = express();
const port = Number(process.env.PORT ?? 3000);
const publicDir = path.join(__dirname, 'public');
const assetVersions = new Map();
const inquiryTypes = ['donor', 'funder', 'university', 'business', 'volunteer', 'other'];
const givingRanges = [
  'Under $500 USD',
  '$500-$999 USD',
  '$1,000-$2,499 USD',
  '$2,500-$4,999 USD',
  '$5,000-$9,999 USD',
  '$10,000+ USD',
  'Not sure yet',
  'Prefer not to say',
];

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
app.use('/admin/documents', express.urlencoded({ extended: false, limit: '100kb' }));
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
const staffMfa = createStaffMfa();
const passwordSetup = createPasswordSetup(knex, {
  admin: (req, res, email) => signInAdminWithPassword(knex, req, res, email),
  field: (req, res, email) => field.signInFieldWithPassword(fieldDb, req, res, email),
});
app.use('/staff-password', passwordSetup.router);
if (staffMfa) {
  app.use('/staff-auth', staffMfa.router({
    admin: (req, res, email) => signInAdminWithMfa(knex, req, res, email),
    field: (req, res, email) => field.signInFieldWithMfa(fieldDb, req, res, email),
  }));
}
app.use('/field', (req, res) => field.handler(req, res, fieldDb, staffMfa, passwordSetup));

app.locals.asset = (file) => {
  try {
    return `/assets/${assetVersion(path.join(publicDir, file))}${file}`;
  } catch {
    return file;
  }
};

app.get('/health', (req, res) => res.json({ status: 'ok' }));

const newsletters = createNewsletters(knex);
const inquiryEmails = createInquiryEmails();
const newsletterSignup = createNewsletterSignup();
const reviewOverview = createAdminOverview();
const overviewCache = fieldDb ? createOverviewCache(knex, reviewOverview) : null;
app.use('/newsletters/unsubscribe', newsletters.unsubscribe);
app.use('/admin', createAdminRouter(
  knex, staffMfa, passwordSetup, newsletters, createNewsletterDrafts(),
  inquiryEmails?.notifyAssignment, reviewOverview, overviewCache,
));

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

app.get('/our-work', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  let fieldImpact = null;
  let impactPlaces = null;
  if (fieldDb) {
    const [totals, places] = await Promise.allSettled([getFieldImpact(fieldDb), getImpactPlaces(fieldDb)]);
    if (totals.status === 'fulfilled') fieldImpact = totals.value;
    else console.error('Public field results unavailable:', totals.reason.code || totals.reason.name);
    if (places.status === 'fulfilled') impactPlaces = places.value;
    else console.error('Impact map places unavailable:', places.reason.code || places.reason.name);
  } else if (process.env.IMPACT_MAP_SAMPLE === '1' && process.env.NODE_ENV !== 'production') {
    impactPlaces = sampleImpactPlaces();
    const sample = (art, label, n) => ({ art, label, detail: label, value: String(n), count: n });
    fieldImpact = { metrics: [sample('books', 'Books', 430), sample('uniforms', 'Uniforms', 127), sample('water', 'Water stations', 29)], staffHours: '64' };
  }
  return res.render('pages/work', {
    ...content, ...publicPages, title: 'Our work', isHome: false, currentPage: 'work',
    fieldImpact, impactPlaces, provinceMap,
  });
});

app.get('/get-involved', (req, res) => res.render('pages/get-involved', {
  ...content, ...publicPages, title: 'Get involved', isHome: false, currentPage: 'get-involved',
}));

app.get('/privacy', (req, res) => res.render('pages/privacy', {
  ...content,
  ...publicPages,
  title: 'Privacy Policy',
  isHome: false,
  currentPage: 'privacy',
}));


// Public newsletters and governance documents.
async function renderDocuments(req, res, category, title, description) {
  res.set('Cache-Control', 'no-store');

  try {
    const documents = await knex('Document')
      .select(
        'DocumentID',
        'Title',
        'Description',
        'PublishedAt',
        'OriginalFilename',
        knex.raw('"NewsletterEmailBody" IS NOT NULL AS "HasNewsletterContent"')
      )
      .where({
        Category: category,
        IsPublished: true
      })
      .orderBy('PublishedAt', 'desc');

    return res.render('pages/documents', {
      ...content,
      ...publicPages,
      title,
      description,
      isHome: false,
      currentPage: category,
      documents,
      category,
      documentError: ''
    });
  } catch (error) {
    console.error('Document retrieval failed:', error);

    return res.status(503).render('pages/documents', {
      ...content,
      ...publicPages,
      title,
      description,
      isHome: false,
      currentPage: category,
      documents: [],
      category,
      documentError: 'Documents are temporarily unavailable. Please try again later.'
    });
  }
}

// Newsletters: every published issue as a small "paper" preview. Web issues
// open in a reader on the page; PDF-only issues open the PDF.
const issueWords = (layout) => [...(layout.introduction || []), ...(layout.stories || []).flatMap((story) => [story.title, ...story.paragraphs])]
  .join(' ').split(/\s+/).filter(Boolean).length;
function issueCard(document) {
  const card = {
    id: document.DocumentID, title: document.Title, description: document.Description || '',
    publishedAt: document.PublishedAt, web: Boolean(document.NewsletterEmailBody),
    pdfOnly: !document.NewsletterEmailBody && /\.pdf$/i.test(document.OriginalFilename || ''),
    cover: '', excerpt: document.Description || '', stories: 0, minutes: 0,
  };
  if (!card.web) return card;
  const layout = newsletterLayout(document.NewsletterEmailBody,
    (ref, variant) => publicPhotoPath(document.DocumentID, ref, variant));
  const photo = layout.cover;
  if (photo) card.cover = photo.reference ? photo.reportPhotoPath(photo.reference, 'story') || '' : photo.path.replace(/\.jpg$/, '-story.jpg');
  const intro = (layout.introduction || layout.sections?.filter((item) => !item.heading).map((item) => item.text) || []).join(' ').replace(/\s+/g, ' ').trim();
  card.excerpt = intro.length > 190 ? intro.slice(0, 190).replace(/\s+\S*$/, '') + '…' : intro || card.excerpt;
  card.stories = (layout.stories || []).length;
  card.minutes = Math.max(1, Math.round(issueWords(layout.styled ? layout : { introduction: layout.sections.map((item) => item.text) }) / 200));
  return card;
}

const subscribeNotices = {
  sent: 'Check your inbox. We sent a link to confirm your subscription.',
  done: 'You’re subscribed. The next issue will come to your inbox.',
  invalid: 'Enter a valid email address.',
  busy: 'Too many sign-up attempts. Try again later.',
  unavailable: 'Sign-up isn’t available right now. Please try again later.',
};

app.get('/newsletters', async (req, res) => {
  const view = {
    ...content, ...publicPages, title: 'Newsletters', isHome: false, currentPage: 'newsletters', newsletterPage: true,
    description: 'Field notes from Solomon Rise & Care: what we built, who it reached, and what’s next.',
    issues: [], documentError: '', subscribe: Object.hasOwn(subscribeNotices, req.query.subscribe) ? req.query.subscribe : '',
    subscribeNotices,
  };
  try {
    const documents = await knex('Document')
      .select('DocumentID', 'Title', 'Description', 'PublishedAt', 'OriginalFilename', 'NewsletterEmailBody')
      .where({ Category: 'newsletters', IsPublished: true })
      .orderBy('PublishedAt', 'desc');
    view.issues = documents.map(issueCard);
    return res.render('pages/newsletters', view);
  } catch (error) {
    console.error('Newsletter list failed:', error.code || error.name);
    view.documentError = 'Newsletters are temporarily unavailable. Please try again later.';
    return res.status(503).render('pages/newsletters', view);
  }
});

// Subscribe without an inquiry: send a confirmation link first.
app.post('/newsletters/subscribe', async (req, res) => {
  const back = (state) => res.redirect(303, '/newsletters?subscribe=' + state + '#subscribe');
  if (String(req.body.website || '')) return back('sent'); // filled-in honeypot: a bot
  const email = normalizeEmail(req.body.email);
  if (!email) return back('invalid');
  const localPreview = !inquiryEmails && process.env.NODE_ENV !== 'production';
  if (!newsletterSignup || (!inquiryEmails && !localPreview)) return back('unavailable');
  if (!newsletterSignup.allow('ip:' + req.ip) || !newsletterSignup.allow('email:' + email)) return back('busy');
  const origin = inquiryEmails?.origin || req.protocol + '://' + req.get('host');
  const link = origin + '/newsletters/subscribe/confirm?token=' + encodeURIComponent(newsletterSignup.tokenFor(email));
  try {
    if (inquiryEmails) await inquiryEmails.confirmNewsletter(email, link);
    else console.log('Newsletter confirmation link (local only, no email sender configured):', link);
  } catch (error) {
    console.error('Newsletter confirmation email failed:', error.name);
    return back('unavailable');
  }
  return back('sent');
});

// The link shows a button rather than subscribing on open, so email
// scanners that follow links can't subscribe anyone.
app.get('/newsletters/subscribe/confirm', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const token = String(req.query.token || '');
  const email = newsletterSignup?.emailFromToken(token) || '';
  return res.status(email ? 200 : 400).render('pages/newsletter-confirm', {
    ...content, ...publicPages, title: 'Confirm your subscription', isHome: false, currentPage: 'newsletters', newsletterPage: true,
    email, token,
  });
});
app.post('/newsletters/subscribe/confirm', async (req, res) => {
  try {
    const email = newsletterSignup ? await newsletterSignup.confirm(knex, req.body.token) : '';
    if (!email) {
      return res.status(400).render('pages/newsletter-confirm', {
        ...content, ...publicPages, title: 'Confirm your subscription', isHome: false, currentPage: 'newsletters', newsletterPage: true,
        email: '', token: '',
      });
    }
    return res.redirect(303, '/newsletters?subscribe=done#subscribe');
  } catch (error) {
    console.error('Newsletter confirmation failed:', error.code || error.name);
    return res.redirect(303, '/newsletters?subscribe=unavailable#subscribe');
  }
});

app.get('/governance', (req, res) => {
  return renderDocuments(
    req,
    res,
    'governance',
    'Governance & Accountability',
    'Learn more about our commitment to transparency, responsible stewardship, and accountability.'
  );
});

// Open a published PDF using a temporary S3 URL.
app.get('/documents/:id/view', async (req, res) => {
  res.set('Cache-Control', 'no-store');

  const documentId = Number(req.params.id);

  if (!Number.isInteger(documentId) || documentId <= 0 || documentId > 2147483647) {
    return res.sendStatus(404);
  }

  try {
    const document = await knex('Document')
      .where({
        DocumentID: documentId,
        IsPublished: true
      })
      .first();

    if (!document) {
      return res.sendStatus(404);
    }
    if (document.Category === 'newsletters' && document.NewsletterEmailBody) {
      const layout = newsletterLayout(document.NewsletterEmailBody,
        (ref, variant) => publicPhotoPath(document.DocumentID, ref, variant));
      if (req.query.embed === '1') res.set('X-Frame-Options', 'SAMEORIGIN');
      return res.render(req.query.embed === '1' ? 'pages/newsletter-embed' : 'pages/newsletter-issue', {
        ...content, ...publicPages, title: document.Title, isHome: false, currentPage: 'newsletters', newsletterPage: true,
        documentId: document.DocumentID,
        sections: layout.sections,
        editorialHtml: layout.styled ? newsletterEditorialHtml(layout) : null,
        editorialHero: layout.styled ? newsletterStyles() + '<table role="presentation" width="100%" cellspacing="0" cellpadding="0">'
          + newsletterHeroHtml(layout, document.Title, '', false) + '</table>' : null,
      });
    }

    const url = await getDocumentUrl(
      document.Category,
      document.StorageKey,
      document.OriginalFilename
    );

    return res.redirect(url);
  } catch (error) {
    console.error('Document access failed:', error);
    return res.status(503).type('text').send(
      'This document is temporarily unavailable. Please try again later.'
    );
  }
});

app.get('/newsletters/:id/photos/:key/:variant', async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const id = Number(req.params.id);
  const ref = photoReference(req.params.key);
  const { variant } = req.params;
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647 || !ref || !['hero', 'story'].includes(variant)) {
    return res.sendStatus(404);
  }
  try {
    const issue = await knex('Document').where({ DocumentID: id, Category: 'newsletters', IsPublished: true })
      .first('NewsletterEmailBody');
    if (!issue || !reportPhotoSlots(newsletterLayout(issue.NewsletterEmailBody || ''))
      .some((slot) => slot.ref.key === ref.key && slot.variant === variant)) return res.sendStatus(404);
    const image = await renderReportPhoto(knex, ref, variant);
    return image ? res.type('jpeg').send(image) : res.sendStatus(404);
  } catch (error) {
    return next(error);
  }
});

app.get('/newsletters/:id/pdf', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647) return res.sendStatus(404);

  try {
    const issue = await knex('Document').where({ DocumentID: id, Category: 'newsletters', IsPublished: true }).first();
    if (!issue) return res.sendStatus(404);
    if (issue.NewsletterEmailBody) {
      const filename = issue.Title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
      const pdf = await createNewsletterPdf(issue, knex);
      return res.attachment((filename || 'srca-newsletter-' + id) + '.pdf').send(pdf);
    }
    if (documentType(issue.StorageKey) === 'pdf') {
      return res.redirect(await getDocumentUrl(issue.Category, issue.StorageKey, issue.OriginalFilename, true));
    }
    return res.sendStatus(404);
  } catch (error) {
    console.error('Newsletter PDF failed:', error.code || error.name);
    return res.status(503).type('text').send('The newsletter PDF is temporarily unavailable.');
  }
});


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
  res.set('Cache-Control', 'no-store');
  const requestedType = String(req.query.type || '').toLowerCase();
  const selectedType = inquiryTypes.includes(requestedType) ? requestedType : '';
  res.render('pages/inquiry', {
    ...content, ...publicPages, title: 'Contact SR&C', isHome: false,
    currentPage: 'get-involved', selectedType, submitted: req.query.received === '1', formError: '', givingRanges, selectedGivingRange: '',
  });
});

// Store the inquiry for the administrator to manage.
app.post('/inquiry', async (req, res) => {
  const selectedType = String(req.body.inquiryType || '').toLowerCase();
  const selectedGivingRange = String(req.body.givingRange || '').trim();
  const validPillars = ['education', 'water-shelter', 'jobs', 'humanitarian'];
  const validSupport = ['funding', 'student-project', 'mentoring', 'expertise', 'in-kind'];
  const list = (value) => (Array.isArray(value) ? value : value ? [value] : []).map((item) => String(item).trim());
  const pillars = list(req.body.pillars);
  const supportTypes = list(req.body.supportType);
  const userFirst = String(req.body.firstName || '').trim().replace(/\s+/g, ' ').slice(0, 100);
  const userLast = String(req.body.lastName || '').trim().replace(/\s+/g, ' ').slice(0, 100) || null;
  const required = Boolean(userFirst)
    && ['email', 'country', 'message'].every((field) => String(req.body[field] || '').trim());
  const email = String(req.body.email || '').trim().toLowerCase();
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const validChoices = pillars.length > 0 && pillars.every((item) => validPillars.includes(item))
    && supportTypes.length > 0 && supportTypes.every((item) => validSupport.includes(item));
  const givingRangeAllowed = ['donor', 'funder'].includes(selectedType);
  const validGivingRange = !selectedGivingRange || givingRanges.includes(selectedGivingRange);
  if (!inquiryTypes.includes(selectedType) || !required || !validEmail || !validChoices || !validGivingRange) {
    return res.status(400).render('pages/inquiry', {
      ...content, ...publicPages, title: 'Contact SR&C', isHome: false,
      currentPage: 'get-involved', selectedType, submitted: false,
      formError: 'Complete the required fields and select an area and type of support. Choose a listed giving range or leave it blank.',
      givingRanges, selectedGivingRange,
    });
  }

  if (req.body.contactConsent !== 'yes' || req.body.privacyAcknowledged !== 'yes') {
    return res.status(400).render('pages/inquiry', {
      ...content,
      ...publicPages,
      title: 'Contact SR&C',
      isHome: false,
      currentPage: 'get-involved',
      selectedType,
      submitted: false,
      formError: 'Please consent to being contacted and acknowledge the Privacy Policy.',
      givingRanges, selectedGivingRange,
    });
  }

  const phone = String(req.body.phone || '').trim().slice(0, 30) || null;
  const organization = String(req.body.organization || '').trim().slice(0, 200) || null;
  const role = String(req.body.role || '').trim().slice(0, 150) || null;
  const country = String(req.body.country || '').trim().slice(0, 100);
  const givingRange = givingRangeAllowed ? selectedGivingRange || null : null;
  const program = String(req.body.program || '').trim().slice(0, 150) || null;
  const message = String(req.body.message || '').trim();
  const sourcePage = String(req.body.sourcePage || '').trim().slice(0, 500) || null;
  const newsletter = req.body.newsletter === 'yes';

  let inquiryId;
  try {
    inquiryId = await knex.transaction(async (trx) => {
      const existing = await trx('User').where('UserEmail', email).first('Newsletter');
      if (existing) {
        await trx('User').where('UserEmail', email).update({
          UserFirst: userFirst, UserLast: userLast, Phone: phone,
          Newsletter: Boolean(existing.Newsletter || newsletter),
        });
      } else {
        await trx('User').insert({ UserEmail: email, UserFirst: userFirst, UserLast: userLast, Phone: phone, Newsletter: newsletter });
      }
      const inserted = await trx('Inquiry').insert({
        UserEmail: email,
        InquiryType: selectedType,
        Organization: organization,
        Role: role,
        Country: country,
        GivingRange: givingRange,
        Program: program,
        Message: message,
        SourcePage: sourcePage,
        PrivacyPolicyVersion: '2026-12-02',
      }).returning('InquiryID');
      const inquiryId = typeof inserted[0] === 'object' ? inserted[0].InquiryID : inserted[0];
      await trx('InquiryPillar').insert(pillars.map((pillar) => ({ InquiryID: inquiryId, Pillar: pillar })));
      await trx('InquirySupportType').insert(supportTypes.map((supportType) => ({ InquiryID: inquiryId, SupportType: supportType })));
      return inquiryId;
    });
  } catch (error) {
    console.error('Inquiry submission failed:', error);
    return res.status(503).render('pages/inquiry', {
      ...content, ...publicPages, title: 'Contact SR&C', isHome: false,
      currentPage: 'get-involved', selectedType, submitted: false,
      formError: 'The inquiry could not be saved right now. Please try again later or contact SR&C directly.',
      givingRanges, selectedGivingRange,
    });
  }

  if (inquiryEmails) {
    try {
      await inquiryEmails.acknowledge(email);
    } catch (error) {
      console.error('Inquiry acknowledgment failed:', inquiryId, error.name);
    }
  }
  return res.redirect(303, '/inquiry?received=1#inquiry-form');
});
app.use((req, res) => res.status(404).render('pages/not-found', { isHome: false }));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).type('text').send('Something went wrong. Please try again.');
});

app.listen(port, '0.0.0.0', () => {
  console.log(`SR&C site running on http://localhost:${port}`);
  newsletters.start();
});
