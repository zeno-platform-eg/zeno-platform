'use strict';
/**
 * The coverage sheet.
 *
 * Every requirement the three product specs list becomes one row: product,
 * section, requirement, state, where it lives now, what is missing, and the
 * test that proves it. Rows come from the specs themselves, not from a summary,
 * so a requirement cannot disappear by being left out of someone's reading.
 *
 * A row is only "موجود ومختبر" when docs/coverage-overrides.json names a test
 * for it, and that test must exist in tests/run.js by name. Everything else is
 * reported as it is.
 *
 *   node scripts/coverage.js
 *   node scripts/coverage.js --rows   (dump the extracted rows, no mapping)
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SPECS = [
  { product: 'Ship', file: 'docs/spec-ship-ultimate.md' },
  { product: 'Store', file: 'docs/spec-store-ultimate.md' },
  { product: 'Seller', file: 'docs/spec-seller-ultimate.md' }
];

const testsSource = fs.readFileSync(path.join(ROOT, 'tests/run.js'), 'utf8');
const overridesPath = path.join(ROOT, 'docs/coverage-overrides.json');
const overrides = fs.existsSync(overridesPath) ? JSON.parse(fs.readFileSync(overridesPath, 'utf8')) : [];

function testExists(name) {
  return typeof name === 'string' && name.length > 3 && testsSource.includes(name);
}

/**
 * Sections that are instructions to the builder, not features of the product.
 * Their bullets never become rows: they describe how to work, not what the
 * software must do, and marking them "absent" would be noise on the sheet.
 */
const SKIP_SECTIONS = [
  /فريق تطوير/,            // the role list ("you are a team of ...")
  /شروط أساسية/,           // Ship: non-negotiable build rules
  /قواعد التنفيذ/,         // Store: build rules
  /تدقيق النظام الحالي/,   // Seller: audit instructions
  /مراحل التنفيذ/,         // implementation phases
  /سيناريو الاختبار/,      // acceptance walkthrough script
  /اختبر كذلك/,            // more test instructions
  /قدم تقرير/,             // report instructions
  /الهدف النهائي/          // closing statement
];

/** Bullets that are orders to the developer rather than product requirements. */
const INSTRUCTION = /^(افحص|راجع|صنّف|احتفظ|اختبر|نفّذ|قدم|لا\s|كل عملية يجب|حافظ على هوية|أنشئ تقرير|أنشئ بيانات|لا تعتبر|لا توقف)/;

const isHeading = (line) =>
  line.length <= 70 && !/[.؟!:]$/.test(line) && !/^[-*•]/.test(line) && !/^\d+[.)]\s/.test(line);

function sectionOf(line) {
  return line.replace(/[:：]\s*$/, '').trim();
}

function extract(spec) {
  const text = fs.readFileSync(path.join(ROOT, spec.file), 'utf8');
  const rows = [];
  const seen = new Set();
  let section = 'عام';
  let skippedSection = false;
  let sub = '';
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const bullet = /^[-•*]\s+/.test(line);
    const numbered = /^\d+[.)]\s+/.test(line);

    if (!bullet && !numbered) {
      if (isHeading(line)) {
        section = sectionOf(line);
        sub = '';
        skippedSection = SKIP_SECTIONS.some((re) => re.test(section));
      } else if (line.length <= 70 && /:$/.test(line)) {
        sub = sectionOf(line);
      }
      continue;
    }

    // A short numbered line with no closing period is a section heading in the
    // Store and Seller specs, not a requirement.
    if (numbered && line.length <= 70 && !/[.؟!]$/.test(line)) {
      section = sectionOf(line.replace(/^\d+[.)]\s+/, ''));
      sub = '';
      skippedSection = SKIP_SECTIONS.some((re) => re.test(section));
      continue;
    }

    if (skippedSection) continue;
    const requirement = line.replace(/^[-•*]\s+/, '').replace(/^\d+[.)]\s+/, '').trim();
    if (requirement.length < 4) continue;
    if (INSTRUCTION.test(requirement)) continue;
    if (requirement.split(/\s+/).length <= 3 && !/[\u0621-\u064A]{3,}/.test(requirement)) continue;
    const key = `${section}|${requirement}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ section, sub, requirement });
  }
  return rows;
}

function stateFor(product, row) {
  const hit = overrides.find(
    (entry) =>
      entry.product === product &&
      (!entry.section || row.section.includes(entry.section)) &&
      row.requirement.includes(entry.match) &&
      (!entry.not || !row.requirement.includes(entry.not))
  );
  if (!hit) return { state: 'غير موجود', where: '', missing: 'لم يُبنَ بعد', test: '' };
  const claimed = hit.state === 'موجود ومختبر';
  const proven = claimed && testExists(hit.test);
  return {
    state: claimed && !proven ? 'جزئي' : hit.state,
    where: hit.where || '',
    missing: claimed && !proven ? 'الاختبار المذكور غير موجود في tests/run.js' : hit.missing || '',
    test: proven ? hit.test : ''
  };
}

const rows = [];
for (const spec of SPECS) {
  for (const row of extract(spec)) {
    const info = stateFor(spec.product, row);
    rows.push({ product: spec.product, section: row.section, sub: row.sub, requirement: row.requirement, ...info });
  }
}

if (process.argv.includes('--rows')) {
  console.log(JSON.stringify(rows, null, 1));
  process.exit(0);
}

const escape = (value) => `"${String(value || '').replace(/"/g, '""')}"`;
const csv = ['product,section,requirement,state,where,missing,test']
  .concat(rows.map((row) => [row.product, row.section, row.requirement, row.state, row.where, row.missing, row.test].map(escape).join(',')))
  .join('\n');
fs.writeFileSync(path.join(ROOT, 'docs/coverage.csv'), csv + '\n');

const counts = {};
for (const row of rows) {
  counts[row.product] = counts[row.product] || { total: 0, present: 0, partial: 0, absent: 0 };
  const bucket = counts[row.product];
  bucket.total += 1;
  if (row.state === 'موجود ومختبر') bucket.present += 1;
  else if (row.state === 'جزئي') bucket.partial += 1;
  else bucket.absent += 1;
}

const md = [
  '# Coverage sheet — Ship, Store, Seller',
  '',
  'One row per requirement, taken from the three specs in `docs/`. Generated by `node scripts/coverage.js`.',
  'A row is only "موجود ومختبر" when `docs/coverage-overrides.json` names a test that exists in `tests/run.js`.',
  '',
  '| Product | Requirements | Present and tested | Partial | Absent |',
  '|---|---|---|---|---|',
  ...Object.entries(counts).map(([product, c]) => `| ${product} | ${c.total} | ${c.present} | ${c.partial} | ${c.absent} |`),
  '',
  `Total rows: ${rows.length}. The full sheet is \`docs/coverage.csv\`; this file is its summary.`,
  ''
].join('\n');
fs.writeFileSync(path.join(ROOT, 'docs/coverage.md'), md);

console.log(JSON.stringify({ rows: rows.length, counts }, null, 1));
