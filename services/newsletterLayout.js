/**
 * Application module for newsletterLayout; its exports are called by the server or related workflow.
 */

const { photoReference } = require('./newsletterReportPhotos');

const photos = Object.freeze({
  islands: { path: '/img/newsletters/islands.jpg', alt: 'A landscape in the Solomon Islands' },
  water: { path: '/img/newsletters/water.jpg', alt: 'A Solomon Rise & Care water programme photo' },
  learning: { path: '/img/newsletters/learning.jpg', alt: 'A Solomon Rise & Care education programme photo' },
  livelihoods: { path: '/img/newsletters/livelihoods.jpg', alt: 'A market in the Solomon Islands' },
});

const sourceLine = /^@source \d{1,10}[ \t]*(?:\n|$)/gm;

// The field report IDs a newsletter's stories were drafted from, in order.
function newsletterSourceIds(source = '') {
  return [...new Set([...String(source).matchAll(/^@source (\d{1,10})[ \t]*$/gm)].map((match) => Number(match[1])))]
    .filter((id) => id > 0 && id <= 2147483647);
}

function newsletterSections(source = '') {
  return source.trim().split(/\n\s*\n|(?=^## )/m).flatMap((part) => {
    const block = part.trim();
    if (!block) return [];
    if (!block.startsWith('## ')) return [{ text: block, heading: false }];
    const [title, ...lines] = block.slice(3).split('\n');
    const remainder = lines.join('\n').trim();
    return [{ text: title, heading: true }, ...(remainder ? [{ text: remainder, heading: false }] : [])];
  });
}

// Drafts can contain a small set of editor-only directives (cover, story
// photos, and impact stats). Convert those markers into structured data before
// any HTML renderer sees the content; source-report markers are stripped here.
function newsletterLayout(source = '', reportPhotoPath) {
  if (!source.startsWith('@design field-notes\n')) {
    return { styled: false, sections: newsletterSections(source) };
  }

  // "@source 302" lines link a story to the field report it came from. They
  // are for the editor only and never appear in the email, PDF or website.
  source = source.replace(sourceLine, '');
  const stats = [];
  const stories = [];
  const introduction = [];
  let cover;
  let story;
  for (const section of newsletterSections(source.slice('@design field-notes\n'.length))) {
    if (section.heading) {
      story = { title: section.text, paragraphs: [] };
      stories.push(story);
      continue;
    }
    const [first, ...rest] = section.text.split('\n');
    const photo = /^@photo ([a-z0-9-]+)$/.exec(first);
    const stat = /^@impact (.{1,30}) \| (.{1,120})$/.exec(first);
    const reference = photo && photoReference(photo[1]);
    const asset = photo && (Object.hasOwn(photos, photo[1]) ? photos[photo[1]] : reference && {
      reference, reportPhotoPath, alt: 'Photo from an SR&C field report',
    });
    if (asset) {
      if (story) story.photo = asset;
      else cover = asset;
    } else if (stat && !story && stats.length < 3) {
      stats.push({ value: stat[1], label: stat[2] });
    } else {
      (story?.paragraphs || introduction).push(section.text);
      continue;
    }
    if (rest.join('\n').trim()) (story?.paragraphs || introduction).push(rest.join('\n').trim());
  }

  const sections = [
    ...introduction.map((text) => ({ text, heading: false })),
    ...stats.map(({ value, label }) => ({ text: value + ' ' + label, heading: false })),
    ...stories.flatMap(({ title, paragraphs }) => [
      { text: title, heading: true },
      ...paragraphs.map((text) => ({ text, heading: false })),
    ]),
  ];
  return { styled: true, cover, stats, introduction, stories, sections };
}

function reportPhotoSlots(layout) {
  return [[layout.cover, 'hero'], ...(layout.stories || []).map(({ photo }) => [photo, 'story'])]
    .filter(([photo]) => photo?.reference).map(([photo, variant]) => ({ ref: photo.reference, variant }));
}

function reportPhotoReferences(layout) {
  return [...new Map(reportPhotoSlots(layout).map(({ ref }) => [ref.key, ref])).values()];
}

function photoUrl(photo, variant, origin) {
  if (!photo) return '';
  const route = photo.reference ? photo.reportPhotoPath?.(photo.reference, variant)
    : photo.path.replace(/\.jpg$/, '-' + variant + '.jpg');
  return !route ? '' : route.startsWith('cid:') ? route : origin + route;
}

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

const editorial = Object.freeze({
  ink: '#233547',
  navy: '#142C44',
  paper: '#FFFFFF',
  cream: '#FAF6EE',
  mist: '#F2F4F3',
  muted: '#566471',
  terracotta: '#933E28',
  serif: "Georgia, 'Times New Roman', serif",
  display: 'Montserrat, Arial, Helvetica, sans-serif',
  sans: 'Arial, Helvetica, sans-serif',
});

function newsletterStyles(origin = '') {
  return `<style>
    @font-face {
      font-family:Montserrat; font-style:normal; font-weight:400 900; font-display:swap;
      src:url('${escapeHtml(origin)}/fonts/montserrat-latin.woff2') format('woff2');
    }
    @supports (object-fit: cover) {
      .newsletter-photo-fill { position:relative; }
      .newsletter-photo-fill img { position:absolute; top:0; left:0; width:100%; height:100% !important; object-fit:cover; }
    }
    @media only screen and (max-width:540px) {
      .newsletter-cell { display:block !important; width:100% !important; box-sizing:border-box; }
      .newsletter-photo-fill { height:260px !important; }
      .newsletter-hero { height:310px !important; }
      .newsletter-headline { font-size:32px !important; }
      .newsletter-inset { padding-right:20px !important; padding-left:20px !important; }
      .newsletter-stat { padding:8px 5px 15px !important; }
      .newsletter-stat-figure { font-size:clamp(25px, 10vw, var(--figure-size)) !important; }
      .newsletter-story-copy { padding:24px 22px !important; }
    }
  </style>`;
}

function illustrationFor(label, index) {
  if (/water|shelter|sanitation/i.test(label)) return 'water';
  if (/learning|education|school|budget/i.test(label)) return 'learning';
  if (/business|jobs|livelihood|training/i.test(label)) return 'jobs';
  return ['learning', 'water', 'jobs'][index % 3];
}

function photoCredit(photo, alignment = 'left') {
  return `<div style="padding-top:7px;text-align:${alignment};font:11px/1.5 ${editorial.sans};color:${editorial.muted}">${photo.reference ? 'From an SR&amp;C field report' : 'From the SR&amp;C photo library'}</div>`;
}

function newsletterHeroHtml(layout, heading, origin = '', showKicker = true) {
  const { navy, paper, serif, display } = editorial;
  const photo = layout.cover;
  const image = escapeHtml(photoUrl(photo, 'hero', origin));
  const headlineSize = heading.length > 100 ? 34 : 42;
  const kicker = showKicker ? `<div style="margin:0 0 12px;color:${image ? '#F7D7A1' : editorial.terracotta};font:600 11px/1.4 ${display};letter-spacing:2px;text-transform:uppercase">Field notes</div>` : '';
  const headline = `${kicker}<h1 class="newsletter-headline" style="margin:0;max-width:495px;color:${image ? paper : navy};font:normal ${headlineSize}px/1.1 ${serif}">${escapeHtml(heading)}</h1>`;
  if (!image) {
    return `<tr><td class="newsletter-inset" style="padding:16px 35px 23px;background:${editorial.cream}">${headline}</td></tr>`;
  }
  return `<tr><td class="newsletter-hero" valign="bottom" background="${image}" bgcolor="${navy}" height="410"
    style="height:410px;background:${navy} url('${image}') center center / cover no-repeat">
      <!--[if gte mso 9]><v:rect xmlns:v="urn:schemas-microsoft-com:vml" fill="true" stroke="false" style="width:632px;height:410px">
      <v:fill type="frame" src="${image}" color="${navy}" /><v:textbox inset="0,0,0,0"><![endif]-->
      <table role="presentation" width="100%" height="100%" cellspacing="0" cellpadding="0">
        <tr><td class="newsletter-inset" valign="bottom" style="padding:31px 36px 38px">
          <span role="img" aria-label="${escapeHtml(photo.alt)}"></span>${headline}
        </td></tr>
      </table>
      <!--[if gte mso 9]></v:textbox></v:rect><![endif]-->
    </td></tr><tr><td class="newsletter-inset" style="padding:0 35px">${photoCredit(photo)}</td></tr>`;
}

function renderImpactStat({ value, label }, count, index, origin) {
  const { ink, navy, terracotta, muted, serif, sans } = editorial;
  const split = label.indexOf(' · ');
  const metric = split < 0 ? label : label.slice(0, split);
  const location = split < 0 ? '' : label.slice(split + 3);
  const scale = value.length > 8 ? 28 : value.length > 5 ? 38 : 61;
  const brush = escapeHtml(origin + '/img/newsletters/brush-' + illustrationFor(label, index) + '.png');
  return `<td class="newsletter-stat" align="center" valign="top" width="${Math.floor(100 / count)}%" style="padding:10px 13px 12px;overflow-wrap:anywhere">
    <img src="${brush}" width="52" height="45" alt="" role="presentation"
      style="display:block;margin:0 auto 5px;width:52px;height:45px;object-fit:contain;border:0">
    <strong class="newsletter-stat-figure" style="--figure-size:${scale}px;display:block;margin:0 0 8px;color:${index === 1 ? terracotta : navy};font:normal ${scale}px/.95 ${serif};letter-spacing:-1.7px">${escapeHtml(value)}</strong>
    <span style="display:block;color:${ink};font:bold 14px/1.35 ${sans}">${escapeHtml(metric)}</span>
    ${location ? `<span style="display:block;margin-top:4px;color:${muted};font:12px/1.35 ${sans}">${escapeHtml(location)}</span>` : ''}
  </td>`;
}

// Stories use email-safe tables because many email clients do not support
// modern layout CSS. The same markup is reused for web and PDF output.
function renderStory(story, index, origin) {
  const { cream, navy, ink, serif, sans } = editorial;
  const photoFirst = index % 2 === 0;
  const paragraphs = story.paragraphs.map((text) => `<p style="margin:0 0 12px">${escapeHtml(text).replace(/\r?\n/g, '<br>')}</p>`).join('');
  const photo = story.photo;
  const src = escapeHtml(photoUrl(photo, 'story', origin));
  const image = src ? `<td class="newsletter-cell newsletter-photo-fill" valign="middle" width="50%" height="246">
      <img src="${src}" alt="${escapeHtml(photo.alt)}" width="281" style="display:block;width:100%;max-width:100%;height:auto;border:0">
    </td>` : '';
  const copy = `<td class="newsletter-cell newsletter-story-copy" width="${image ? '50%' : '100%'}" valign="middle" bgcolor="${cream}"
    style="padding:26px 24px 14px;background:${cream};color:${ink};font:15px/1.6 ${sans}">
      <h2 style="margin:0 0 12px;color:${navy};font:normal 27px/1.13 ${serif}">${escapeHtml(story.title)}</h2>
      ${paragraphs}
    </td>`;
  return `<div style="margin:0 0 25px">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed">
      <tr>${photoFirst ? image + copy : copy + image}</tr>
    </table>
    ${image ? photoCredit(photo, photoFirst ? 'left' : 'right') : ''}
  </div>`;
}

function newsletterEditorialHtml(layout, origin = '') {
  const { ink, cream, navy, serif, display } = editorial;
  const intro = layout.introduction.map((text) => `<p style="margin:0 0 12px">${escapeHtml(text).replace(/\r?\n/g, '<br>')}</p>`).join('');
  const stats = layout.stats.map((stat, index) => renderImpactStat(stat, layout.stats.length, index, origin)).join('');
  return `${intro ? `<div class="newsletter-intro" style="margin:0 auto 34px;max-width:475px;text-align:center;color:${ink};font:21px/1.5 ${serif}">${intro}</div>` : ''}
    ${stats ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed;margin:0 0 34px;background:${cream}">
      <tr><td colspan="${layout.stats.length}" align="center" style="padding:19px 12px 6px">
        <h2 style="margin:0;color:${navy};font:600 16px/1.4 ${display}">Impact in numbers</h2>
      </td></tr><tr>${stats}</tr></table>` : ''}
    ${layout.stories.map((story, index) => renderStory(story, index, origin)).join('')}`;
}

module.exports = {
  editorial, escapeHtml, newsletterEditorialHtml, newsletterHeroHtml, newsletterLayout, newsletterSections, newsletterSourceIds, newsletterStyles, photos, reportPhotoReferences, reportPhotoSlots,
};
