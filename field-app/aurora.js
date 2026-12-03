/**
 * Application module for aurora; its exports are called by the server or related workflow.
 */

const fsp = require('node:fs/promises');
const { randomUUID } = require('node:crypto');

async function readRecord(file) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return null;
  }
}

async function saveReport(db, file, record) {
  return db.transaction(async (trx) => {
    // The phone can retry from the page and service worker at the same time.
    await trx.raw('select pg_advisory_xact_lock(hashtextextended(?, 0))', [record.id]);
    let saved = await readRecord(file);
    if (saved && (!saved.auroraEntryId || saved.staffEmail !== record.staffEmail)) {
      return { error: 'This report ID is already in use', status: 409 };
    }

    if (!saved) {
      const staff = await trx('Staff').where('StaffEmail', record.staffEmail).first('StaffEmail');
      if (!staff) return { error: 'This field account has no matching Aurora staff record', status: 422 };

      // Reserve the ID before inserting. A process failure or uncertain commit
      // can then be retried against the same ID using the persistent pilot volume.
      const { rows: [row] } = await trx.raw(
        'select nextval(pg_get_serial_sequence(?, ?))::integer as id',
        ['public."Entry"', 'EntryID'],
      );
      saved = { auroraEntryId: row.id };
    }

    const existing = await trx('Entry').where('EntryID', saved.auroraEntryId).first('EntryID', 'StaffEmail');
    if (existing && existing.StaffEmail !== record.staffEmail) {
      return { error: 'The reserved report ID is already in use', status: 409 };
    }
    if (!existing) {
      saved = { ...record, auroraEntryId: saved.auroraEntryId };
      const temporary = file + '.' + randomUUID() + '.tmp';
      try {
        await fsp.writeFile(temporary, JSON.stringify(saved), { mode: 0o600, flush: true });
        await fsp.rename(temporary, file);
      } finally {
        await fsp.rm(temporary, { force: true });
      }
      await trx('Entry').insert({
        EntryID: saved.auroraEntryId,
        StaffEmail: saved.staffEmail,
        ProjOrBus: saved.projOrBus,
        Pillar: saved.pillar,
        EntryType: saved.entryType,
        Date: saved.date,
        City: saved.city,
        Province: saved.province,
        Note: saved.note || null,
      });
      if (saved.metrics.length) {
        await trx('EntryMetric').insert(saved.metrics.map(({ type, value }) => ({
          EntryID: saved.auroraEntryId,
          MetricType: type,
          MetricNum: value,
        })));
      }
    }
    return { entryId: saved.auroraEntryId, duplicate: Boolean(existing) };
  });
}

async function readReport(db, file, email) {
  const saved = await readRecord(file);
  if (!saved?.auroraEntryId || saved.staffEmail !== email) return null;

  const entry = await db('Entry').where({ EntryID: saved.auroraEntryId, StaffEmail: email })
    .select('*', db.raw('to_char("Date", ?) as "ReportDate"', ['YYYY-MM-DD'])).first();
  if (!entry) return null;
  const metrics = await db('EntryMetric').where('EntryID', entry.EntryID).select('MetricType', 'MetricNum');
  return {
    ...saved,
    entryId: entry.EntryID,
    projOrBus: entry.ProjOrBus,
    pillar: entry.Pillar,
    entryType: entry.EntryType,
    date: entry.ReportDate,
    city: entry.City,
    province: entry.Province,
    note: entry.Note ?? '',
    status: entry.Status,
    metrics: metrics.map(({ MetricType, MetricNum }) => ({ type: MetricType, value: Number(MetricNum) })),
  };
}

module.exports = { saveReport, readReport };
