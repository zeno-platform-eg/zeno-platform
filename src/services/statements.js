'use strict';
/**
 * The three statements a merchant actually reads, built only from ledger lines.
 *
 * Nothing here keeps its own total: every figure is a sum over the posted
 * journals, so a statement can never drift away from the entries behind it.
 */
const db = require('../db');
const ledger = require('./ledger');

const balanceOf = (line) => line.balance;

function incomeStatement(tenantId, { from = '', to = '' } = {}) {
  const trial = ledger.trialBalance(tenantId, { from, to });
  const pick = (code) => trial.lines.find((line) => line.code === code) || { balance: 0 };
  const revenue = [
    { code: '4000', label_ar: 'المبيعات', label_en: 'Sales', amount: balanceOf(pick('4000')) },
    { code: '4100', label_ar: 'إيراد الشحن', label_en: 'Shipping income', amount: balanceOf(pick('4100')) }
  ];
  const expenses = [
    { code: '4200', label_ar: 'خصومات المبيعات', label_en: 'Sales discounts', amount: balanceOf(pick('4200')) },
    { code: '4300', label_ar: 'مرتجع المبيعات', label_en: 'Sales returns', amount: balanceOf(pick('4300')) },
    { code: '5000', label_ar: 'تكلفة البضاعة المبيعة', label_en: 'Cost of goods sold', amount: balanceOf(pick('5000')) },
    { code: '5100', label_ar: 'عمولة المناديب', label_en: 'Courier commission', amount: balanceOf(pick('5100')) },
    { code: '5200', label_ar: 'مصاريف تشغيل', label_en: 'Operating expenses', amount: balanceOf(pick('5200')) }
  ];
  const revenueTotal = revenue.reduce((sum, row) => sum + row.amount, 0);
  const cogs = balanceOf(pick('5000'));
  const goodsRevenue = balanceOf(pick('4000')) - balanceOf(pick('4200')) - balanceOf(pick('4300'));
  const expenseTotal = expenses.reduce((sum, row) => sum + row.amount, 0);
  return {
    revenue,
    expenses,
    revenueTotal,
    expenseTotal,
    goodsRevenue,
    grossProfit: goodsRevenue - cogs,
    netProfit: revenueTotal - expenseTotal,
    period: { from, to }
  };
}

function balanceSheet(tenantId, { asOf = '' } = {}) {
  const trial = ledger.trialBalance(tenantId, { to: asOf });
  const pick = (code) => trial.lines.find((line) => line.code === code) || { balance: 0 };
  const assets = ['1100', '1110', '1200', '1300'].map((code) => {
    const line = pick(code);
    return { code, label_ar: line.name_ar, label_en: line.name_en, amount: line.balance };
  });
  const liabilities = ['2100', '2200'].map((code) => {
    const line = pick(code);
    return { code, label_ar: line.name_ar, label_en: line.name_en, amount: line.balance };
  });
  const equity = ['3000', '3100'].map((code) => {
    const line = pick(code);
    return { code, label_ar: line.name_ar, label_en: line.name_en, amount: line.balance };
  });
  // Profit the owner has not drawn out yet belongs to the equity side.
  const income = incomeStatement(tenantId, { to: asOf });
  equity.push({ code: '3900', label_ar: 'نتيجة أعمال الفترة (غير مقفلة)', label_en: 'Period result (unclosed)', amount: income.netProfit });
  const assetTotal = assets.reduce((sum, row) => sum + row.amount, 0);
  const liabilityTotal = liabilities.reduce((sum, row) => sum + row.amount, 0);
  const equityTotal = equity.reduce((sum, row) => sum + row.amount, 0);
  return {
    assets,
    liabilities,
    equity,
    assetTotal,
    liabilityTotal,
    equityTotal,
    difference: assetTotal - (liabilityTotal + equityTotal),
    asOf
  };
}

/** Where the money actually moved: every journal that touched cash or the bank. */
function cashFlow(tenantId, { from = '', to = '' } = {}) {
  const params = [tenantId];
  let where = "WHERE j.tenant_id = ? AND a.code IN ('1100','1110')";
  if (from) { where += ' AND j.entry_date >= ?'; params.push(from); }
  if (to) { where += ' AND j.entry_date <= ?'; params.push(to); }
  const rows = db.all(
    `SELECT j.id, j.number, j.entry_date, j.memo, j.source_type, a.code AS cash_code,
            l.debit AS cash_in, l.credit AS cash_out
       FROM ledger_lines l
       JOIN ledger_journals j ON j.id = l.journal_id
       JOIN ledger_accounts a ON a.id = l.account_id
       ${where}
      ORDER BY j.entry_date DESC, j.number DESC
      LIMIT 200`,
    params
  );
  const movements = rows.map((row) => {
    const other = db.get(
      `SELECT a.code, a.name_ar, a.name_en, coalesce(sum(l.debit), 0) AS debit, coalesce(sum(l.credit), 0) AS credit
         FROM ledger_lines l JOIN ledger_accounts a ON a.id = l.account_id
        WHERE l.journal_id = ? AND a.code NOT IN ('1100','1110')
        GROUP BY a.id ORDER BY (coalesce(sum(l.debit), 0) + coalesce(sum(l.credit), 0)) DESC LIMIT 1`,
      [row.id]
    );
    return {
      number: row.number,
      date: row.entry_date,
      memo: row.memo,
      source_type: row.source_type,
      account_code: row.cash_code,
      account_ar: row.cash_code === '1100' ? 'الصندوق' : 'البنك',
      account_en: row.cash_code === '1100' ? 'Cash' : 'Bank',
      in: Number(row.cash_in),
      out: Number(row.cash_out),
      against_ar: other ? other.name_ar : null,
      against_en: other ? other.name_en : null
    };
  });
  const opening = from
    ? db.get(
        `SELECT coalesce(sum(l.debit) - sum(l.credit), 0) AS v FROM ledger_lines l
           JOIN ledger_journals j ON j.id = l.journal_id
           JOIN ledger_accounts a ON a.id = l.account_id
          WHERE l.tenant_id = ? AND a.code IN ('1100','1110') AND j.entry_date < ?`,
        [tenantId, from]
      ).v
    : 0;
  const inTotal = movements.reduce((sum, row) => sum + row.in, 0);
  const outTotal = movements.reduce((sum, row) => sum + row.out, 0);
  return {
    movements,
    opening: Number(opening),
    inTotal,
    outTotal,
    net: inTotal - outTotal,
    closing: Number(opening) + inTotal - outTotal,
    period: { from, to }
  };
}

/** The numbers at the top of the wallet screen. */
function summary(tenantId, range = {}) {
  const income = incomeStatement(tenantId, range);
  const sheet = balanceSheet(tenantId, { asOf: range.to || '' });
  const cash = sheet.assets.find((row) => row.code === '1100').amount;
  const bank = sheet.assets.find((row) => row.code === '1110').amount;
  const carriers = sheet.assets.find((row) => row.code === '1200').amount;
  const stock = sheet.assets.find((row) => row.code === '1300').amount;
  const tax = sheet.liabilities.find((row) => row.code === '2200').amount;
  return { cash, bank, carriers, stock, tax, income, sheet, journals: db.get('SELECT count(*) AS c FROM ledger_journals WHERE tenant_id = ?', [tenantId]).c };
}

module.exports = { incomeStatement, balanceSheet, cashFlow, summary };
