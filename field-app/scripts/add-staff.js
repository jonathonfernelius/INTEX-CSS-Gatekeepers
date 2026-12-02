// Adds a staff account (or resets an existing one's password, name and role).
// For office admins, until the real SR&C login exists.
//
//   node field-app/scripts/add-staff.js <email> "<Full name>" "<Role>"
//
// It asks for the password without showing it on screen.

const path = require('node:path');
const readline = require('node:readline');
const { upsertStaff } = require('../auth');

const STORAGE = process.env.FIELD_STORAGE ?? path.join(__dirname, '..', 'storage');
const [email, name, role] = process.argv.slice(2);

if (!email || !name || !role || !email.includes('@')) {
  console.log('Usage: node field-app/scripts/add-staff.js <email> "<Full name>" "<Role>"');
  process.exit(1);
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); };
    rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

(async () => {
  const password = await askHidden('Password (12+ characters): ');
  if (password.length < 12) {
    console.log('That password is too short. Use at least 12 characters.');
    process.exit(1);
  }
  const again = await askHidden('Type it again: ');
  if (again !== password) {
    console.log('The passwords did not match. Nothing was saved.');
    process.exit(1);
  }
  const record = upsertStaff(STORAGE, { email, name, role, password });
  console.log(`Saved account for ${record.name} <${record.email}> (${record.role}).`);
})();
