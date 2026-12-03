/**
 * Application module for newsletterReportPhotos; its exports are called by the server or related workflow.
 */

const { GetObjectCommand, S3Client } = require('@aws-sdk/client-s3');
const sharp = require('sharp');
const s3 = new S3Client({ region: process.env.FIELD_PHOTO_REGION || 'us-east-2' });

const photoKeyPattern = /^report-([1-9]\d{0,9})-([1-9]\d{0,9})$/;
const variants = {
  thumb: { width: 320, height: 230 },
  hero: { width: 900, height: 647 },
  story: { width: 640, height: 560 },
};
const maxBytes = 8 * 1024 * 1024;
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const heroShade = Buffer.from(`<svg width="900" height="647" xmlns="http://www.w3.org/2000/svg">
  <linearGradient id="shade" x2="0" y2="1"><stop offset=".28" stop-color="#142c44" stop-opacity=".06"/>
  <stop offset="1" stop-color="#142c44" stop-opacity=".72"/></linearGradient>
  <rect width="900" height="647" fill="url(#shade)"/>
</svg>`);

function photoReference(key) {
  const match = typeof key === 'string' && photoKeyPattern.exec(key);
  if (!match) return null;
  const entryId = Number(match[1]);
  const photoId = Number(match[2]);
  return Math.max(entryId, photoId) <= 2147483647 ? { key, entryId, photoId } : null;
}

function privatePhotoPath(ref, variant) {
  return '/admin/documents/newsletters/report-photos/' + ref.key + '/' + variant;
}

function publicPhotoPath(documentId, ref, variant) {
  return '/newsletters/' + documentId + '/photos/' + ref.key + '/' + variant;
}

function approvedPhotos(db) {
  return db('EntryMetricPhoto as ep')
    .join('Entry as e', 'ep.EntryID', 'e.EntryID')
    .join('Photo as p', 'ep.PhotoID', 'p.PhotoID')
    .where('e.Status', 'Approved');
}

// Only photos attached to approved field reports are eligible for newsletter
// drafts. This check is shared by the picker and later render paths.
async function listReportPhotos(db, references = []) {
  if (!process.env.FIELD_PHOTO_BUCKET) return {};
  const fields = ['e.EntryID', 'e.ProjOrBus', 'e.Date', 'p.PhotoID'];
  const query = () => approvedPhotos(db).distinct(...fields);
  const recent = await query().orderBy('e.Date', 'desc').orderBy('e.EntryID', 'desc').orderBy('p.PhotoID').limit(80);
  const saved = references.length ? await query().whereIn(
    ['e.EntryID', 'p.PhotoID'], references.map((ref) => [ref.entryId, ref.photoId]),
  ) : [];
  return Object.fromEntries([...recent, ...saved].map((row) => {
    const key = 'report-' + row.EntryID + '-' + row.PhotoID;
    return [key, {
      alt: 'Field report photo · ' + row.ProjOrBus,
      reportTitle: row.ProjOrBus,
      reportId: row.EntryID,
      thumbPath: privatePhotoPath({ key }, 'thumb'),
    }];
  }));
}

async function areApprovedReportPhotos(db, references) {
  if (!references.length) return true;
  if (!process.env.FIELD_PHOTO_BUCKET) return false;
  const rows = await approvedPhotos(db).distinct('e.EntryID', 'p.PhotoID').whereIn(
    ['e.EntryID', 'p.PhotoID'], references.map((ref) => [ref.entryId, ref.photoId]),
  );
  return rows.length === references.length;
}

async function renderReportPhoto(db, ref, variant, client = s3) {
  const bucket = process.env.FIELD_PHOTO_BUCKET;
  if (!bucket || !ref || !Object.hasOwn(variants, variant)) return null;
  const row = await approvedPhotos(db)
    .where({ 'e.EntryID': ref.entryId, 'p.PhotoID': ref.photoId })
    .first('p.StorageKey');
  if (!row) return null;

  let response;
  try {
    response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: row.StorageKey }));
  } catch (error) {
    if (error.name === 'NoSuchKey' || error.$metadata?.httpStatusCode === 404) return null;
    throw error;
  }
  if (!imageTypes.has(response.ContentType) || !response.ContentLength || response.ContentLength > maxBytes) {
    response.Body?.destroy?.();
    return null;
  }
  const input = Buffer.from(await response.Body.transformToByteArray());
  if (input.length !== response.ContentLength) return null;
  let image = sharp(input, { limitInputPixels: 32_000_000 }).rotate().resize(variants[variant]);
  if (variant === 'hero') image = image.composite([{ input: heroShade }]);
  try {
    // Re-encoding strips the original metadata and emits only a newsletter-sized JPEG.
    return await image.jpeg({ quality: variant === 'thumb' ? 74 : 83, mozjpeg: true }).toBuffer();
  } catch (error) {
    if (error.message.includes('Input image')) return null;
    throw error;
  }
}

async function loadReportPhotoVariants(db, slots) {
  const images = new Map();
  const unique = new Map(slots.map((slot) => [slot.variant + '-' + slot.ref.key, slot]));
  for (const [id, { ref, variant }] of unique) {
    const bytes = await renderReportPhoto(db, ref, variant);
    if (bytes) images.set(id, bytes);
  }
  return images;
}

module.exports = {
  photoReference, privatePhotoPath, publicPhotoPath, listReportPhotos, areApprovedReportPhotos, renderReportPhoto, loadReportPhotoVariants,
};
