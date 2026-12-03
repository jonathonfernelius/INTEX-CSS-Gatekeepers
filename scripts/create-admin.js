/**
 * Application module for create admin; its exports are called by the server or related workflow.
 */

const crypto = require('node:crypto');
const knexFactory = require('knex');

function readSecret(label) {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    const output = process.stdout;
    if (!input.isTTY || typeof input.setRawMode !== 'function') {
      reject(new Error('Run this script in an interactive terminal so the password is not echoed.'));
      return;
    }

    let value = '';
    let finished = false;
    const finish = (error) => {
      if (finished) return;
      finished = true;
      input.setRawMode(false);
      input.pause();
      input.off('data', onData);
      output.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk) => {
      for (const character of chunk.toString('utf8')) {
        if (character === '\u0003') {
          finish(new Error('Cancelled.'));
          return;
        }
        if (character === '\r' || character === '\n') {
          finish();
          return;
        }
        if (character === '\u007f' || character === '\b') {
          value = value.slice(0, -1);
        } else if (character >= ' ') {
          value += character;
        }
      }
    };

    try {
      output.write(label);
      input.setRawMode(true);
      input.on('data', onData);
      input.resume();
    } catch (error) {
      reject(error);
    }
  });
}
async function main() {
  const [emailArg, firstArg, ...lastParts] = process.argv.slice(2);
  const email = String(emailArg || '').trim().toLowerCase();
  const first = String(firstArg || '').trim();
  const last = lastParts.join(' ').trim();
  if (!email.includes('@') || !first || !last) throw new Error('Usage: node scripts/create-admin.js admin@example.org FirstName LastName');
  if (!process.env.DB_HOST || !process.env.DB_NAME || !process.env.DB_USER || !process.env.DB_PASSWORD) {
    throw new Error('Set DB_HOST, DB_NAME, DB_USER, and DB_PASSWORD before running this script.');
  }
  const password = await readSecret('New admin password (12+ characters): ');
  console.log('Connecting to database ' + process.env.DB_NAME + '...');
  if (password.length < 12) throw new Error('Use a password with at least 12 characters.');
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  const passwordHash = salt.toString('hex') + ':' + hash.toString('hex');
  const db = knexFactory({
    client: 'pg',
    connection: {
      host: process.env.DB_HOST, user: process.env.DB_USER,
      password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
      port: process.env.DB_PORT || 5432,
      connectionTimeoutMillis: 10000,
      ssl: (() => {
        const mode = String(process.env.DB_SSL || '').trim().toLowerCase();
        if (mode === 'false') return false;
        if (mode && mode !== 'true') throw new Error('DB_SSL must be true or false.');
        const useSsl = mode === 'true' || Boolean(process.env.DB_CA_CERT) || process.env.NODE_ENV === 'production';
        return useSsl
          ? { ...(process.env.DB_CA_CERT ? { ca: process.env.DB_CA_CERT } : {}), rejectUnauthorized: true }
          : false;
      })(),
    },
    pool: { min: 0, max: 1 },
  });
  try {
    const existing = await db('Staff').where('StaffEmail', email).first('StaffEmail');
    console.log(existing ? 'Database connected; updating the existing staff row.' : 'Database connected; creating the staff row.');
    const record = { StaffFirst: first, StaffLast: last, Clearance: 'Admin', StaffPasswordHash: passwordHash, StaffMFA: false };
    if (existing) await db('Staff').where('StaffEmail', email).update(record);
    else await db('Staff').insert({ StaffEmail: email, ...record });

    const saved = await db('Staff').where('StaffEmail', email)
      .select('StaffEmail', 'Clearance', 'StaffPasswordHash').first();
    if (!saved || saved.Clearance !== 'Admin' || saved.StaffPasswordHash !== passwordHash) {
      throw new Error('The database did not return the administrator values that were just saved.');
    }
    console.log('Administrator account saved and verified for ' + email + ' in database ' + process.env.DB_NAME + '.');
  } finally {
    await db.destroy();
  }
}
main().catch((error) => { console.error(error.stack || error); process.exitCode = 1; });


