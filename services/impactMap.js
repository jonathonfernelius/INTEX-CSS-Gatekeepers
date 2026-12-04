// Places for the impact map on Our work, built from approved field reports.
//
// A place is one town or village where SR&C ran projects or businesses.
// Reports only record the town name and province, so towns we know are
// placed by coordinates (TOWNS below); any other town sits on its province.
// Report notes are internal, so they are never shown here.

const shapes = require('../data/province-map');

// Must match the projection in data/province-map.js (made from the
// geoBoundaries outlines): longitude 155.35–168.95 E, latitude 5–12.45 S.
const LON0 = 155.35;
const LAT0 = -5.0;
const K = Math.cos((8.7 * Math.PI) / 180);
const SCALE = shapes.width / ((168.95 - LON0) * K);

function project([lon, lat]) {
  return { x: Math.round((lon - LON0) * K * SCALE * 10) / 10, y: Math.round((LAT0 - lat) * SCALE * 10) / 10 };
}

// Towns and villages field officers commonly report from (approximate).
const TOWNS = {
  honiara: [159.97, -9.43],
  'white river': [159.9, -9.43],
  tetere: [160.2, -9.42],
  visale: [159.62, -9.27],
  aola: [160.48, -9.52],
  auki: [160.7, -8.77],
  "malu'u": [160.95, -8.36],
  maluu: [160.95, -8.36],
  gizo: [156.84, -8.1],
  munda: [157.26, -8.33],
  noro: [157.2, -8.24],
  kia: [158.43, -7.55],
  buala: [159.59, -8.14],
  taro: [156.39, -6.7],
  'choiseul bay': [156.4, -6.71],
  tulagi: [160.15, -9.1],
  yandina: [159.22, -9.07],
  kirakira: [161.92, -10.45],
  tigoa: [160.07, -11.55],
  lata: [165.8, -10.73],
  vanikoro: [166.8, -11.65],
};

const provinceShapes = new Map(shapes.provinces.map((p) => [p.name, p]));

// Running totals for projects; a business reports its current state, so the
// latest report's numbers are shown instead of a sum.
const SNAPSHOT = new Set(['Employees', 'Work hours per week', 'Monthly revenue (SBD)']);
const HIDDEN = new Set(['Staff hours']);
const SHOWN_ORDER = [
  'Students served', 'Books provided', 'Uniforms provided',
  'Households reached', 'Stations checked',
  'Employees', 'Work hours per week', 'Monthly revenue (SBD)',
];

const number = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });
const day = new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function slug(text) {
  return String(text).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function townTitle(town) {
  return town.replace(/\s+/g, ' ').trim().replace(/(^|[\s-])\p{Ll}/gu, (c) => c.toUpperCase());
}

async function getImpactPlaces(db) {
  return buildPlaces(await readRows(db));
}

function readRows(db) {
  return db('Entry as e')
    .leftJoin('EntryMetric as m', 'm.EntryID', 'e.EntryID')
    .where('e.Status', 'Approved')
    .select(
      'e.EntryID as id', 'e.ProjOrBus as kind', 'e.Pillar as pillar',
      'e.City as city', 'e.Province as province',
      db.raw('to_char(e."Date", ?) as date', ['YYYY-MM-DD']),
      'm.MetricType as metric', 'm.MetricNum as value',
    )
    .orderBy([{ column: 'e.Date', order: 'asc' }, { column: 'e.EntryID', order: 'asc' }])
    .timeout(2500);
}

function buildPlaces(rows) {
  const places = new Map();
  for (const row of rows) {
    const province = provinceShapes.get(row.province);
    if (!province) continue;
    const town = townTitle(row.city || '') || row.province;
    const kind = row.kind === 'Business' ? 'business' : 'project';
    const key = `${kind}|${slug(town)}|${row.province}|${row.pillar}`;
    let place = places.get(key);
    if (!place) {
      place = { key, kind, town, province: row.province, pillar: row.pillar, reports: new Set(), latest: null, totals: new Map() };
      places.set(key, place);
    }
    place.reports.add(row.id);
    if (!place.latest || row.date >= place.latest) place.latest = row.date;
    if (row.metric && !HIDDEN.has(row.metric)) {
      const value = Number(row.value);
      // Rows arrive oldest first, so a snapshot ends on the latest report.
      place.totals.set(row.metric, SNAPSHOT.has(row.metric) ? value : (place.totals.get(row.metric) || 0) + value);
    }
  }

  const list = [...places.values()].map((place) => {
    const known = TOWNS[place.town.toLowerCase()];
    const shape = provinceShapes.get(place.province);
    const point = known ? project(known) : { x: shape.x, y: shape.y };
    const metrics = [...place.totals]
      .sort(([a], [b]) => SHOWN_ORDER.indexOf(a) - SHOWN_ORDER.indexOf(b))
      .slice(0, 3)
      .map(([label, value]) => ({ label, value: number.format(value) }));
    return {
      id: slug(`${place.kind}-${place.town}-${place.pillar}`),
      kind: place.kind,
      name: `${place.pillar === 'Clean water & safe homes' ? 'Water & homes' : place.pillar} ${place.kind}`,
      town: place.town,
      province: place.province,
      pillar: place.pillar,
      reports: place.reports.size,
      latest: place.latest ? day.format(new Date(`${place.latest}T00:00:00Z`)) : null,
      latestIso: place.latest,
      metrics,
      x: point.x,
      y: point.y,
      placed: Boolean(known),
    };
  });

  // Same id twice (one town in two provinces): keep ids unique.
  const seen = new Map();
  for (const place of list) {
    const n = (seen.get(place.id) || 0) + 1;
    seen.set(place.id, n);
    if (n > 1) place.id += `-${n}`;
  }

  // West to east, so stepping through the tour follows the islands.
  list.sort((a, b) => a.x - b.x || a.y - b.y);

  const reportsByProvince = {};
  for (const place of list) reportsByProvince[place.province] = (reportsByProvince[place.province] || 0) + place.reports;
  return { places: list, reportsByProvince };
}

// Local preview only (IMPACT_MAP_SAMPLE=1 with no database): made-up
// reports so the map has pins to show. Never used when a database is set.
function sampleImpactPlaces() {
  const rows = [];
  let id = 0;
  const add = (kind, pillar, city, province, date, metrics) => {
    id += 1;
    for (const [metric, value] of Object.entries(metrics)) rows.push({ id, kind, pillar, city, province, date, metric, value });
  };
  add('Project', 'Education', 'Honiara', 'Honiara', '2026-11-12', { 'Students served': 140, 'Books provided': 320, 'Uniforms provided': 85 });
  add('Project', 'Education', 'Honiara', 'Honiara', '2026-11-28', { 'Students served': 60, 'Books provided': 110 });
  add('Business', 'Job creation', 'Honiara', 'Honiara', '2026-12-01', { Employees: 6, 'Work hours per week': 180, 'Monthly revenue (SBD)': 14200 });
  add('Project', 'Clean water & safe homes', 'Visale', 'Guadalcanal', '2026-11-04', { 'Stations checked': 9, 'Households reached': 78 });
  add('Project', 'Clean water & safe homes', 'Auki', 'Malaita', '2026-10-21', { 'Stations checked': 14, 'Households reached': 120 });
  add('Project', 'Education', 'Kia', 'Isabel', '2026-10-30', { 'Students served': 42, 'Uniforms provided': 42 });
  add('Business', 'Job creation', 'Gizo', 'Western', '2026-11-18', { Employees: 3, 'Work hours per week': 96 });
  add('Project', 'Clean water & safe homes', 'Taro', 'Choiseul', '2026-09-15', { 'Stations checked': 6, 'Households reached': 54 });
  add('Project', 'Clean water & safe homes', 'Tigoa', 'Rennell and Bellona', '2026-10-02', { 'Households reached': 31 });
  add('Project', 'Clean water & safe homes', 'Vanikoro', 'Temotu', '2026-11-09', { 'Households reached': 22 });
  return buildPlaces(rows);
}

module.exports = { getImpactPlaces, sampleImpactPlaces };
