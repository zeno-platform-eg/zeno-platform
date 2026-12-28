'use strict';
/**
 * The merchant's own books, in double entry.
 *
 * Every movement that touches money writes one journal: two or more lines whose
 * debits and credits are equal, and a journal that does not balance cannot be
 * sealed (the database refuses it, not just this file).
 *
 * The chart is small and fixed on purpose: cash, bank, the customer's dues, the
 * carrier's dues, stock, cost of goods sold, sales, discounts, returns, shipping
 * income, and the owner's equity. Everything the platform reports is read from
 * these lines, never from a separate total that could disagree with them.
 */
const db = require('../db');
const security = require('../core/security');

const ACCOUNTS = [
  ['1100', 'الصندوق', 'Cash', 'asset'],
  ['1110', 'البنك', 'Bank', 'asset'],
  ['1200', 'مستحق من شركات الشحن', 'Due from carriers', 'asset'],
  ['1300', 'المخزون', 'Inventory', 'asset'],
  ['2100', 'مستحق للموردين', 'Due to suppliers', 'liability'],
  ['2200', 'ضريبة مستحقة', 'Tax payable', 'liability'],
  ['3000', 'رأس المال', 'Owner equity', 'equity'],
  ['3100', 'أرباح محتجزة', 'Retained earnings', 'equity'],
  ['4000', 'المبيعات', 'Sales', 'revenue'],
  ['4100', 'إيراد الشحن', 'Shipping income', 'revenue'],
  ['4200', 'خصومات المبيعات', 'Sales discounts', 'expense'],
  ['4300', 'مرتجع المبيعات', 'Sales returns', 'expense'],
  ['5000', 'تكلفة البضاعة المبيعة', 'Cost of goods sold', 'expense'],
  ['5100', 'عمولة المناديب', 'Courier commission', 'expense'],
  ['5200', 'مصاريف تشغيل', 'Operating expenses', 'expense']
];

const byCode = (tenantId, code) => db.get('SELECT * FROM ledger_accounts WHERE tenant_id = ? AND code = ?', [tenantId, code]);

/** The chart exists once per merchant and is created the first time it is needed. */
function ensureAccounts(tenantId) {
  const now = new Date().toISOString();
  for (const [code, nameAr, nameEn, kind] of ACCOUNTS) {
    db.run(
      `INSERT OR IGNORE INTO ledger_accounts (id, tenant_id, code, name_ar, name_en, kind, is_system, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
      [`lac_${tenantId}_${code}`, tenantId, code, nameAr, nameEn, kind, now]
    );
  }
  return ACCOUNTS.length;
}

function nextNumber(tenantId) {
  const row = db.get('SELECT count(*) AS c FROM ledger_journals WHERE tenant_id = ?', [tenantId]);
  return `JV-${String(Number(row.c) + 1).padStart(6, '0')}`;
}

/**
 * Write one journal and seal it. The caller gives lines as
 * `{ code, debit, credit }`; the sum must be zero or nothing is written.
 */
function post({ tenantId, date = null, memo = '', sourceType = null, sourceId = null, lines, actor = null, req = null }) {
  ensureAccounts(tenantId);
  const clean = (lines || []).filter((line) => Number(line.debit || 0) || Number(line.credit || 0));
  if (clean.length < 2) throw new Error('journal needs at least two lines');
  const debits = clean.reduce((sum, line) => sum + Math.round(Number(line.debit || 0)), 0);
  const credits = clean.reduce((sum, line) => sum + Math.round(Number(line.credit || 0)), 0);
  if (debits !== credits) {
    throw new Error(`القيد مش متوازن: مدين ${debits} ودائن ${credits}`);
  }
  const now = new Date().toISOString();
  const id = security.randomId('jrn');
  const entryDate = String(date || now).slice(0, 10);
  db.tx(() => {
    db.run(
      'INSERT INTO ledger_journals (id, tenant_id, number, entry_date, memo, source_type, source_id, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      [id, tenantId, nextNumber(tenantId), entryDate, memo || null, sourceType, sourceId, actor ? actor.id : null, now]
    );
    for (const line of clean) {
      const account = byCode(tenantId, line.code);
      if (!account) throw new Error(`حساب مش موجود: ${line.code}`);
      db.run(
        'INSERT INTO ledger_lines (id, tenant_id, journal_id, account_id, debit, credit, memo, created_at) VALUES (?,?,?,?,?,?,?,?)',
        [security.randomId('lln'), tenantId, id, account.id, Math.round(Number(line.debit || 0)), Math.round(Number(line.credit || 0)), line.memo || null, now]
      );
    }
    db.run('UPDATE ledger_journals SET sealed = 1 WHERE id = ?', [id]);
  });
  if (req) {
    require('../core/audit').log(req, { action: 'ledger.posted', entityType: 'journal', entityId: id, tenantId, meta: { sourceType, sourceId, debits } });
  }
  return db.get('SELECT * FROM ledger_journals WHERE id = ?', [id]);
}

/** Every account with its balance, and the proof that the books balance. */
function trialBalance(tenantId, { from = '', to = '' } = {}) {
  ensureAccounts(tenantId);
  const params = [tenantId];
  let where = 'WHERE a.tenant_id = ?';
  if (from) { where += ' AND j.entry_date >= ?'; params.push(from); }
  if (to) { where += ' AND j.entry_date <= ?'; params.push(to); }
  const rows = db.all(
    `SELECT a.code, a.name_ar, a.name_en, a.kind,
            coalesce(sum(l.debit), 0) AS debit,
            coalesce(sum(l.credit), 0) AS credit
       FROM ledger_accounts a
       LEFT JOIN ledger_lines l ON l.account_id = a.id
       LEFT JOIN ledger_journals j ON j.id = l.journal_id
       ${where}
      GROUP BY a.id
      ORDER BY a.code`,
    params
  );
  const lines = rows.map((row) => {
    const debit = Number(row.debit);
    const credit = Number(row.credit);
    // Debit-positive for assets and expenses, credit-positive for the rest.
    const sign = row.kind === 'asset' || row.kind === 'expense' ? 1 : -1;
    return { code: row.code, name_ar: row.name_ar, name_en: row.name_en, kind: row.kind, debit, credit, balance: sign * (debit - credit) };
  });
  const totalDebit = lines.reduce((sum, line) => sum + line.debit, 0);
  const totalCredit = lines.reduce((sum, line) => sum + line.credit, 0);
  return { lines, totalDebit, totalCredit, balanced: totalDebit === totalCredit };
}

/** The sale at the counter: cash or bank in, sales out, and the cost of what left the shelf. */
function postSale({ tenantId, order, actor = null, req = null }) {
  if (!order) return null;
  const total = Math.round(Number(order.total) || 0);
  const subtotal = Math.round(Number(order.subtotal) || 0);
  const discount = Math.round(Number(order.discount) || 0);
  const shipping = Math.round(Number(order.shipping_fee) || 0);
  const method = order.pos && order.pos.method ? order.pos.method : 'cash';
  const cost = db.get(
    'SELECT coalesce(sum(coalesce(i.unit_cost, p.cost, 0) * i.quantity), 0) AS c FROM order_items i LEFT JOIN products p ON p.id = i.product_id WHERE i.order_id = ?',
    [order.id]
  ).c;
  const money = method === 'cash' ? '1100' : '1110';
  const lines = [
    { code: money, debit: total, memo: 'التحصيل' },
    { code: '4000', credit: subtotal, memo: 'مبيعات' }
  ];
  if (discount) lines.push({ code: '4200', debit: discount, memo: 'خصم' });
  if (shipping) lines.push({ code: '4100', credit: shipping, memo: 'شحن' });
  const goodsCost = Math.round(Number(cost) || 0);
  if (goodsCost) {
    lines.push({ code: '5000', debit: goodsCost, memo: 'تكلفة المبيع' });
    lines.push({ code: '1300', credit: goodsCost, memo: 'خروج من المخزون' });
  }
  return post({ tenantId, date: order.created_at, memo: `فاتورة ${order.number}`, sourceType: 'pos_sale', sourceId: order.id, lines, actor, req });
}

/** A return: the money goes back and the goods come back to the shelf. */
function postReturn({ tenantId, order, document, actor = null, req = null }) {
  if (!order || !document) return null;
  const amount = Math.round(Number(document.total) || 0);
  if (!amount) return null;
  const cost = Math.round(Number(document.cost_total) || 0);
  const method = document.method === 'cash' ? '1100' : '1110';
  const lines = [
    { code: '4300', debit: amount, memo: 'مرتجع' },
    { code: method, credit: amount, memo: 'رد المبلغ' }
  ];
  if (cost) {
    lines.push({ code: '1300', debit: cost, memo: 'رجوع للمخزون' });
    lines.push({ code: '5000', credit: cost, memo: 'عكس تكلفة المبيع' });
  }
  return post({ tenantId, date: document.created_at, memo: `مرتجع ${document.number}`, sourceType: 'sales_return', sourceId: document.id, lines, actor, req });
}

module.exports = { ACCOUNTS, ensureAccounts, post, trialBalance, postSale, postReturn };
