'use strict';
/**
 * Founder bootstrap.
 *
 * Creates the first Super Admin (Founder) account through a secure setup
 * process. No production password is hardcoded: the password comes from
 * FOUNDER_PASSWORD, or a strong one is generated and printed exactly once.
 *
 *   FOUNDER_EMAIL=you@example.com npm run setup:founder
 */
const readline = require('node:readline');
const config = require('../src/config');
const db = require('../src/db');
const { migrate } = require('../src/db/migrate');
const security = require('../src/core/security');
const validate = require('../src/core/validate');

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (answer) => {
    rl.close();
    resolve(answer.trim());
  }));
}

async function main() {
  migrate({ silent: true });
  const force = process.argv.includes('--force');
  const existing = db.get("SELECT * FROM users WHERE is_platform = 1 AND platform_role = 'super_admin' LIMIT 1");
  if (existing && !force) {
    console.log(`Founder account already exists: ${existing.email}`);
    console.log('Use --force to reset the password, or change it from ZENO Control → Founder profile.');
    db.close();
    return;
  }

  let email = config.founder.email || (process.stdin.isTTY ? await ask('Founder email: ') : '');
  if (!validate.isEmail(email)) {
    console.error('A valid FOUNDER_EMAIL is required (env var or prompt).');
    process.exitCode = 1;
    db.close();
    return;
  }
  email = email.trim();

  let password = config.founder.password;
  let generated = false;
  if (!password) {
    password = security.generatePassword(22);
    generated = true;
  }
  const problems = security.passwordProblems(password, { email, name: config.founder.name, minLength: 12 });
  if (problems.length) {
    console.error(`Password rejected: ${problems[0].en}`);
    process.exitCode = 1;
    db.close();
    return;
  }

  const hash = await security.hashPassword(password);
  const now = new Date().toISOString();
  if (existing) {
    db.run('UPDATE users SET password_hash = ?, updated_at = ?, failed_login_count = 0, locked_until = NULL WHERE id = ?', [
      hash,
      now,
      existing.id
    ]);
    console.log(`Founder password reset for ${existing.email}`);
  } else {
    const id = security.randomId('usr');
    db.run(
      `INSERT INTO users (id, email, email_normalized, phone, full_name, password_hash, status, is_platform, platform_role, locale, title, email_verified_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', 1, 'super_admin', 'ar', 'Founder & Owner', ?, ?, ?)`,
      [
        id,
        email,
        email.toLowerCase(),
        validate.normalizeEgyptPhone(config.founder.phone) || null,
        config.founder.name,
        hash,
        now,
        now,
        now
      ]
    );
    console.log(`Founder account created: ${email}`);
  }

  if (generated) {
    console.log('');
    console.log('  ┌───────────────────────────────────────────────┐');
    console.log('  │  Founder password (shown once — store it now)  │');
    console.log('  └───────────────────────────────────────────────┘');
    console.log(`  ${password}`);
    console.log('');
  }
  console.log(`Sign in at ${config.publicBaseUrl}/control/login`);
  db.close();
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
