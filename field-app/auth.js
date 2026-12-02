// Staff accounts for the prototype. Stand-in for the real SR&C login (with
// MFA) the team will build: the office creates accounts, staff log in with
// email and password.
//
// Accounts live in storage/staff.json (not in git). Passwords are never
// stored: only a random salt and a scrypt hash of password + salt.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

function checkPassword(password, stored) {
  const [saltHex, hashHex] = String(stored || '').split(':');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

function staffFile(storage) { return path.join(storage, 'staff.json'); }

function loadStaff(storage) {
  try { return JSON.parse(fs.readFileSync(staffFile(storage), 'utf8')); } catch { return []; }
}

function saveStaff(storage, staff) {
  fs.mkdirSync(storage, { recursive: true });
  const tmp = staffFile(storage) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(staff, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, staffFile(storage));
}

// Adds an account, or updates it if the email exists.
function upsertStaff(storage, { email, name, role, password }) {
  const staff = loadStaff(storage);
  const key = email.trim().toLowerCase();
  const existing = staff.find((s) => s.email === key);
  const record = { email: key, name: name.trim(), role: role.trim(), passwordHash: hashPassword(password) };
  if (existing) Object.assign(existing, record);
  else staff.push(record);
  saveStaff(storage, staff);
  return record;
}

// The staff from the normalization spreadsheet, so the demo has accounts.
const DEMO_STAFF = [
  { email: 'jeff@employee.com', name: 'Jeff Employee', role: 'Field staff' },
  { email: 'steven@employee.com', name: 'Steven Fieldworker', role: 'Field staff' },
  { email: 'laura@employee.com', name: 'Laura Workerperson', role: 'Coordinator' },
];

function seedDemoStaff(storage, password) {
  if (loadStaff(storage).length) return false;
  DEMO_STAFF.forEach((s) => upsertStaff(storage, { ...s, password }));
  return true;
}

module.exports = { hashPassword, checkPassword, loadStaff, saveStaff, upsertStaff, seedDemoStaff };
