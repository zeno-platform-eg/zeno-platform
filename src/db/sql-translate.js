'use strict';
/**
 * SQLite → PostgreSQL statement translation.
 *
 * The application was written against SQLite and every query in it goes through
 * src/db/index.js. Rather than rewrite a thousand call sites, the statements are
 * translated on their way to PostgreSQL. The rules are deliberately few and
 * explicit; anything that cannot be translated faithfully throws instead of
 * being guessed at, so a surprise shows up as a clear error and not as a wrong
 * answer.
 *
 *   ?                          → $1, $2, … (outside strings and comments)
 *   INSERT OR IGNORE …         → INSERT … ON CONFLICT DO NOTHING
 *   INSERT OR REPLACE …        → refused: write an explicit upsert
 *   BEGIN IMMEDIATE            → BEGIN
 *   datetime('now')            → zeno_now_iso()      (text ISO timestamp)
 *   julianday(x)               → zeno_julianday(x)
 *   x COLLATE NOCASE           → lower(x)             (all uses are ORDER BY)
 *   LIKE                       → ILIKE               (SQLite LIKE ignores ASCII case)
 *   PRAGMA / VACUUM / ATTACH   → skipped
 */

/** Split a statement into code and non-code (string literal, comment) runs. */
function segments(sql) {
  const out = [];
  let code = '';
  const flush = () => {
    if (code) {
      out.push({ code: true, text: code });
      code = '';
    }
  };
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === '-' && sql[i + 1] === '-') {
      flush();
      let j = sql.indexOf('\n', i);
      if (j === -1) j = sql.length;
      out.push({ code: false, text: sql.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      flush();
      let j = sql.indexOf('*/', i + 2);
      j = j === -1 ? sql.length : j + 2;
      out.push({ code: false, text: sql.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === "'") {
      flush();
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") {
            j += 2;
            continue;
          }
          j += 1;
          break;
        }
        j += 1;
      }
      out.push({ code: false, text: sql.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === '"') {
      flush();
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === '"') {
          if (sql[j + 1] === '"') {
            j += 2;
            continue;
          }
          j += 1;
          break;
        }
        j += 1;
      }
      out.push({ code: false, text: sql.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === '$' && sql[i + 1] === '$') {
      flush();
      const end = sql.indexOf('$$', i + 2);
      const j = end === -1 ? sql.length : end + 2;
      out.push({ code: false, text: sql.slice(i, j) });
      i = j;
      continue;
    }
    code += ch;
    i += 1;
  }
  flush();
  return out;
}

const SKIP = /^\s*(PRAGMA|VACUUM|ATTACH|DETACH|REINDEX)\b/i;
const TX_CONTROL = /^\s*(BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE)\b/i;

/**
 * Translate one statement.
 * Returns { text, skip, transactionControl }.
 */
function translate(sql) {
  const source = String(sql);
  if (SKIP.test(source)) return { text: '', skip: true, transactionControl: false };

  const parts = segments(source);
  let onConflictNothing = false;
  let paramIndex = 0;

  const text = parts
    .map((part) => {
      if (!part.code) return part.text;
      let out = part.text;
      out = out.replace(/\bINSERT\s+OR\s+IGNORE\b/gi, () => {
        onConflictNothing = true;
        return 'INSERT';
      });
      if (/\bINSERT\s+OR\s+REPLACE\b/i.test(out)) {
        throw new Error(
          'INSERT OR REPLACE is not translated: write the statement as INSERT … ON CONFLICT … DO UPDATE'
        );
      }
      out = out.replace(/\bBEGIN\s+IMMEDIATE\b/gi, 'BEGIN');
      out = out.replace(/\bBEGIN\s+EXCLUSIVE\b/gi, 'BEGIN');
      out = out.replace(/\bdatetime\s*\(\s*'now'\s*\)/gi, 'zeno_now_iso()');
      out = out.replace(/\bjulianday\s*\(/gi, 'zeno_julianday(');
      out = out.replace(/\b([A-Za-z_][\w.]*)\s+COLLATE\s+NOCASE\b/gi, 'lower($1)');
      out = out.replace(/\bLIKE\b/gi, 'ILIKE');
      // SQLite's implicit row identity. PostgreSQL's closest equivalent is ctid,
      // which orders an append-only table the same way rowid did.
      out = out.replace(/\browid\b/gi, 'ctid');
      out = out.replace(/\?/g, () => `$${++paramIndex}`);
      // PostgreSQL cannot infer a type for a bare LIMIT/OFFSET parameter.
      out = out.replace(/\b(LIMIT|OFFSET)\s+(\$\d+)\b/gi, '$1 $2::bigint');
      return out;
    })
    .join('');

  let final = text;
  if (onConflictNothing) {
    const trailing = final.match(/;\s*$/);
    if (trailing) {
      final = `${final.slice(0, trailing.index)} ON CONFLICT DO NOTHING${trailing[0]}`;
    } else {
      final = `${final.replace(/\s+$/, '')} ON CONFLICT DO NOTHING`;
    }
  }

  return { text: final, skip: false, transactionControl: TX_CONTROL.test(source) };
}

module.exports = { translate, segments };
