const { createHash } = require('node:crypto');
const { fieldReviewData, inquiryReviewData, reviewLimit } = require('./adminOverview');

const kinds = ['entries', 'inquiries'];
const minute = 60_000;
const day = 86_400_000;
const table = 'AdminOverviewSnapshot';

function currentOverviewRange(now = new Date()) {
  return { from: new Date(now.getTime() - 6 * day).toISOString().slice(0, 10), to: now.toISOString().slice(0, 10) };
}

async function loadOverview(db, type, from, to) {
  const field = type === 'entries';
  const group = field ? 'Pillar' : 'InquiryType';
  const end = new Date(Date.parse(to) + day).toISOString().slice(0, 10);
  const suffix = field ? '' : 'T00:00:00Z';
  const base = db(field ? 'Entry' : 'Inquiry')
    .where('Date', '>=', from + suffix).where('Date', '<', end + suffix);
  const columns = field
    ? ['EntryID', 'ProjOrBus', 'Pillar', 'EntryType', 'Date', 'City', 'Province']
    : ['InquiryID', 'InquiryType', 'Status', 'Message'];
  const [counts, records] = await Promise.all([
    base.clone().select(group).count({ count: '*' }).groupBy(group).orderBy(group),
    base.clone().select(columns).orderBy('Date', 'desc').orderBy(columns[0], 'desc').limit(reviewLimit),
  ]);
  const groups = counts.map((row) => ({ label: row[group], count: Number(row.count) }));
  const metrics = field && records.length
    ? await db('EntryMetric').whereIn('EntryID', records.map(({ EntryID }) => EntryID))
      .select('EntryID', 'MetricType', 'MetricNum').orderBy('MetricType')
    : [];
  const { items, duplicates, missing } = field
    ? fieldReviewData(records, metrics)
    : { items: inquiryReviewData(records), duplicates: [], missing: [] };
  return {
    items,
    summary: {
      from, to, groups, total: groups.reduce((sum, row) => sum + row.count, 0),
      reviewed: records.length, duplicates, missing, flags: [],
      sentToAi: 0, aiState: 'idle',
    },
  };
}

async function applyOverviewAi(review, type, items, summary) {
  if (!review) return summary;
  if (!items.length) return { ...summary, aiState: 'empty' };
  const flags = await review(type, items);
  return { ...summary, flags, sentToAi: items.length, aiState: 'complete' };
}

function createOverviewCache(db, review) {
  let refreshing = false;
  let lastWorkerError;

  async function read(type) {
    try {
      const row = await db(table).where({ Kind: type }).first('Snapshot', 'GeneratedAt', 'FailedAt');
      if (!row?.Snapshot) return null;
      return { ...row.Snapshot, generatedAt: row.GeneratedAt, stale: Boolean(row.FailedAt) };
    } catch (error) {
      // The admin queues remain available during database or migration failures.
      return null;
    }
  }

  async function refresh(type, now = new Date()) {
    const { from, to } = currentOverviewRange(now);
    await db.transaction(async (trx) => {
      const lock = await trx.raw('SELECT pg_try_advisory_xact_lock(?, ?) AS acquired', [71384, kinds.indexOf(type)]);
      if (!lock.rows[0].acquired) return;
      const current = await trx(table).where({ Kind: type }).first();
      if (current?.FailedAt && now.getTime() - new Date(current.FailedAt).getTime() < 5 * minute) return;

      const { items, summary } = await loadOverview(trx, type, from, to);
      const fingerprint = createHash('sha256').update(JSON.stringify([summary, items, Boolean(review)])).digest('hex');
      if (fingerprint === current?.Fingerprint && !current.FailedAt) return;
      let snapshot;
      try {
        snapshot = await applyOverviewAi(review, type, items, summary);
      } catch (error) {
        if (!current?.FailedAt) console.warn('Automatic admin overview model request failed:', type, error.name);
        await trx(table).insert({ Kind: type, FailedAt: now })
          .onConflict('Kind').merge(['FailedAt']);
        return;
      }
      await trx(table).insert({
        Kind: type, Fingerprint: fingerprint, Snapshot: JSON.stringify(snapshot),
        GeneratedAt: new Date(), FailedAt: null,
      }).onConflict('Kind').merge();
    });
  }

  async function tick() {
    if (refreshing) return;
    refreshing = true;
    try {
      for (const type of kinds) await refresh(type);
      lastWorkerError = undefined;
    } catch (error) {
      const code = error.code || error.name;
      if (lastWorkerError !== code) console.warn('Automatic admin overview refresh failed:', code);
      lastWorkerError = code;
    } finally {
      refreshing = false;
    }
  }

  function start() {
    void tick();
    return setInterval(() => void tick(), minute).unref();
  }

  return { read, refresh, start };
}

module.exports = { currentOverviewRange, loadOverview, applyOverviewAi, createOverviewCache };
