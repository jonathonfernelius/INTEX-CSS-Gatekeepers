const { S3Client, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');

const bucket = process.env.FIELD_PHOTO_BUCKET;
const client = bucket ? new S3Client({ region: process.env.FIELD_PHOTO_REGION || 'us-east-2' }) : null;

function storageKey(report, photoId) {
  return `field-reports/${report.entryId}/${photoId.toLowerCase()}`;
}

function matchesImage(type, body) {
  if (type === 'image/png') return body.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  if (type === 'image/jpeg') return body.subarray(0, 3).toString('hex') === 'ffd8ff';
  return body.toString('ascii', 0, 4) === 'RIFF' && body.toString('ascii', 8, 12) === 'WEBP';
}

async function savePhoto(db, report, photoId, contentType, body) {
  const key = storageKey(report, photoId);
  try {
    await client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
      IfNoneMatch: '*',
    }));
  } catch (err) {
    // If a previous attempt uploaded the image, finish its database transaction.
    if (err.$metadata?.httpStatusCode !== 412) throw err;
  }

  return db.transaction(async (trx) => {
    await trx('Photo').insert({ StorageKey: key, Description: 'Field report evidence photo' })
      .onConflict('StorageKey').ignore();
    const photo = await trx('Photo').select('PhotoID').where('StorageKey', key).first();
    const inserted = await trx('EntryMetricPhoto').insert({
      EntryID: report.entryId,
      MetricType: report.photoMetric,
      PhotoID: photo.PhotoID,
    }).onConflict(['EntryID', 'MetricType', 'PhotoID']).ignore().returning('PhotoID');
    return inserted.length === 0;
  });
}

async function readPhoto(db, report, photoId) {
  const key = storageKey(report, photoId);
  const match = await db('EntryMetricPhoto')
    .join('Photo', 'Photo.PhotoID', 'EntryMetricPhoto.PhotoID')
    .where({
      'EntryMetricPhoto.EntryID': report.entryId,
      'EntryMetricPhoto.MetricType': report.photoMetric,
      'Photo.StorageKey': key,
    }).first('Photo.StorageKey');
  if (!match) return null;
  return client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
}

module.exports = { enabled: Boolean(client), matchesImage, savePhoto, readPhoto };
