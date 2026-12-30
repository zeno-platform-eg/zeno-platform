'use strict';
/**
 * الإدارة المالية: the office's money accounts and what moves on them.
 *
 * A money account is a ledger asset account that says which kind it is — a cash
 * box or a bank account. Balances are never stored: they are the sum of the
 * journal lines on that account, so the screen and the trial balance cannot
 * disagree. Every movement, transfer and approved withdrawal writes one balanced
 * journal through the ledger, and a journal that does not balance is refused.
 */
const db = require('../db');
const security = require('../core/security');
const ledger = require('./ledger');

const KINDS = ['cash', 'bank'];
// The counter account a movement is booked against, by what the money is for.
const REASONS = {
  shipping_income: { code: '4100', ar: 'إيراد شحن', en: 'Shipping income', direction: 'in' },
  expense: { code: '5200', ar: 'مصاريف تشغيل', en: 'Operating expenses', direction: 'out' },
  capital: { code: '3000', ar: 'رأس المال', en: "Owner's equity", direction: 'both' }
};

function ensureMoneyAccounts(tenantId) {
  ledger.ensureAccounts(tenantId);
  const now = new Date().toISOString();
  // The chart's own cash and bank become money accounts the first time the
  // screen is opened, so an office that never adds one still has its drawer.
  db.run("UPDATE ledger_accounts SET money_kind = 'cash' WHERE tenant_id = ? AND code = '1100' AND money_kind IS NULL", [tenantId]);
  db.run("UPDATE ledger_accounts SET money_kind = 'bank' WHERE tenant_id = ? AND code = '1110' AND money_kind IS NULL", [tenantId]);
  return now;
}

function balanceOf(tenantId, accountId) {
  const row = db.get(
    `SELECT COALESCE(SUM(debit), 0) - COALESCE(SUM(credit), 0) AS net FROM ledger_lines WHERE tenant_id = ? AND account_id = ?`,
    [tenantId, accountId]
  );
  return Number(row ? row.net : 0);
}

function accounts(tenantId) {
  ensureMoneyAccounts(tenantId);
  return db
    .all("SELECT * FROM ledger_accounts WHERE tenant_id = ? AND money_kind IS NOT NULL ORDER BY money_kind, code", [tenantId])
    .map((row) => ({ ...row, balance: balanceOf(tenantId, row.id) }));
}

/** A second cash box or bank account: a ledger account with its own code. */
function addAccount({ tenantId, name, kind, actor = null, req = null }) {
  ensureMoneyAccounts(tenantId);
  const cleanName = String(name || '').trim();
  if (cleanName.length < 2) throw new Error('اكتب اسم الخزنة أو الحساب');
  const moneyKind = KINDS.includes(String(kind)) ? String(kind) : 'cash';
  const base = moneyKind === 'bank' ? 1120 : 1101;
  let code = base;
  while (db.get('SELECT 1 AS x FROM ledger_accounts WHERE tenant_id = ? AND code = ?', [tenantId, String(code)])) code += 1;
  const now = new Date().toISOString();
  const id = security.randomId('lac');
  db.run(
    `INSERT INTO ledger_accounts (id, tenant_id, code, name_ar, name_en, kind, is_system, money_kind, created_at)
     VALUES (?, ?, ?, ?, ?, 'asset', 0, ?, ?)`,
    [id, tenantId, String(code), cleanName, cleanName, moneyKind, now]
  );
  return { id, code: String(code), name: cleanName, kind: moneyKind };
}

function accountById(tenantId, accountId) {
  return db.get('SELECT * FROM ledger_accounts WHERE tenant_id = ? AND id = ? AND money_kind IS NOT NULL', [tenantId, accountId]);
}

/** Money in or out of one account, against the account that explains it. */
function move({ tenantId, accountId, direction, amount, reason, note = null, actor = null, req = null }) {
  ensureMoneyAccounts(tenantId);
  const account = accountById(tenantId, accountId);
  if (!account) throw new Error('الحساب مش موجود');
  const value = Math.round(Number(amount));
  if (!Number.isFinite(value) || value <= 0) throw new Error('اكتب مبلغ أكبر من صفر');
  const way = direction === 'out' ? 'out' : 'in';
  const rule = REASONS[String(reason)] || REASONS.shipping_income;
  if (rule.direction !== 'both' && rule.direction !== way) throw new Error('السبب ده مش مناسب للحركة دي');
  const lines =
    way === 'in'
      ? [{ code: account.code, debit: value }, { code: rule.code, credit: value }]
      : [{ code: rule.code, debit: value }, { code: account.code, credit: value }];
  const posted = ledger.post({
    tenantId,
    memo: note || (way === 'in' ? `${rule.ar} — ${account.name_ar}` : `${rule.ar} — ${account.name_ar}`),
    sourceType: 'money.movement',
    lines,
    actor,
    req
  });
  return { journal: posted, balance: balanceOf(tenantId, accountId) };
}

/** Between two of the office's own accounts: one journal, two lines, no income. */
function transfer({ tenantId, fromId, toId, amount, note = null, actor = null, req = null }) {
  ensureMoneyAccounts(tenantId);
  const from = accountById(tenantId, fromId);
  const to = accountById(tenantId, toId);
  if (!from || !to) throw new Error('اختار الحسابين');
  if (from.id === to.id) throw new Error('مينفعش تحوّل لنفس الحساب');
  const value = Math.round(Number(amount));
  if (!Number.isFinite(value) || value <= 0) throw new Error('اكتب مبلغ أكبر من صفر');
  const posted = ledger.post({
    tenantId,
    memo: note || `تحويل من ${from.name_ar} إلى ${to.name_ar}`,
    sourceType: 'money.transfer',
    lines: [{ code: to.code, debit: value }, { code: from.code, credit: value }],
    actor,
    req
  });
  return { journal: posted, from: balanceOf(tenantId, from.id), to: balanceOf(tenantId, to.id) };
}

/** «اطلب سحب»: a request, not a movement. The money leaves when it is approved. */
function requestWithdrawal({ tenantId, accountId, amount, reason = null, requestedBy = null }) {
  ensureMoneyAccounts(tenantId);
  const account = accountById(tenantId, accountId);
  if (!account) throw new Error('الحساب مش موجود');
  const value = Math.round(Number(amount));
  if (!Number.isFinite(value) || value <= 0) throw new Error('اكتب مبلغ أكبر من صفر');
  const now = new Date().toISOString();
  const id = security.randomId('mreq');
  db.run(
    `INSERT INTO money_requests (id, tenant_id, account_id, amount, reason, status, requested_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    [id, tenantId, accountId, value, String(reason || '').trim() || null, requestedBy, now, now]
  );
  return { id, amount: value };
}

function requests(tenantId, { status = 'pending' } = {}) {
  // Who asked and when: somebody is about to release cash on this card, so the
  // request has to say whose it is before it says how much.
  const rows = db.all(
    `SELECT r.*, a.name_ar AS account_name, a.code AS account_code,
            u.full_name AS requested_by_name, u.email AS requested_by_email
       FROM money_requests r
       LEFT JOIN ledger_accounts a ON a.id = r.account_id
       LEFT JOIN users u ON u.id = r.requested_by
      WHERE r.tenant_id = ?${status === 'all' ? '' : ' AND r.status = ?'}
      ORDER BY r.created_at DESC`,
    status === 'all' ? [tenantId] : [tenantId, status]
  );
  return rows;
}

/** Approve posts the money out; refuse writes nothing at all. */
function decide({ tenantId, requestId, decision, note = null, actor = null, req = null }) {
  const request = db.get('SELECT * FROM money_requests WHERE id = ? AND tenant_id = ?', [requestId, tenantId]);
  if (!request) throw new Error('الطلب مش موجود');
  if (request.status !== 'pending') throw new Error('الطلب ده اتقرر فيه خلاص');
  const now = new Date().toISOString();
  if (decision !== 'approve') {
    db.run("UPDATE money_requests SET status = 'refused', decided_by = ?, decided_at = ?, decision_note = ?, updated_at = ? WHERE id = ?", [
      actor && actor.id ? actor.id : null,
      now,
      String(note || '').trim() || null,
      now,
      requestId
    ]);
    return { status: 'refused' };
  }
  const account = accountById(tenantId, request.account_id);
  if (!account) throw new Error('الحساب مش موجود');
  if (balanceOf(tenantId, account.id) < Number(request.amount)) throw new Error('الرصيد في الحساب مش كفاية للسحب ده');
  const posted = ledger.post({
    tenantId,
    memo: `سحب معتمد — ${account.name_ar}`,
    sourceType: 'money.withdrawal',
    sourceId: requestId,
    lines: [{ code: '3000', debit: Number(request.amount) }, { code: account.code, credit: Number(request.amount) }],
    actor,
    req
  });
  db.run("UPDATE money_requests SET status = 'approved', decided_by = ?, decided_at = ?, decision_note = ?, journal_id = ?, updated_at = ? WHERE id = ?", [
    actor && actor.id ? actor.id : null,
    now,
    String(note || '').trim() || null,
    posted && posted.id ? posted.id : null,
    now,
    requestId
  ]);
  return { status: 'approved', journal: posted };
}

module.exports = { KINDS, REASONS, accounts, addAccount, move, transfer, requestWithdrawal, requests, decide, balanceOf };
