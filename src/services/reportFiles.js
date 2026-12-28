'use strict';
/**
 * The report as a file.
 *
 * Three formats, all from the same numbers the screen shows: a real .xlsx
 * workbook with two sheets, a plain CSV, and a PDF rendered from the same
 * printable page the product already uses, so the Arabic comes out shaped and
 * right-to-left rather than as isolated letters.
 */
const path = require('node:path');
const ExcelJS = require('exceljs');

const HEAD = { ar: { product: 'المنتج', units: 'الكمية', revenue: 'الإيراد', profit: 'الربح', item: 'البيان', value: 'القيمة' },
               en: { product: 'Product', units: 'Units', revenue: 'Revenue', profit: 'Profit', item: 'Item', value: 'Value' } };

function salesRows(sales) {
  return [
    ['orders', sales.orders],
    ['sales', sales.revenue],
    ['goods', sales.goods],
    ['cost', sales.cost],
    ['profit', sales.profit],
    ['shipping', sales.shipping],
    ['discount', sales.discount],
    ['average', sales.average],
    ['cancelled', sales.cancelled]
  ];
}

async function workbook({ locale = 'ar', sales, stock, author = '' }) {
  const t = HEAD[locale === 'en' ? 'en' : 'ar'];
  const wb = new ExcelJS.Workbook();
  // The workbook belongs to the customer who downloaded it, so it is authored
  // by them and not by the platform.
  wb.creator = author || '';
  wb.created = new Date();

  const summary = wb.addWorksheet(locale === 'en' ? 'Summary' : 'الملخص');
  summary.columns = [{ header: t.item, key: 'item', width: 30 }, { header: t.value, key: 'value', width: 18 }];
  const label = (key) => ({
    orders: locale === 'en' ? 'Orders' : 'عدد الطلبات',
    sales: locale === 'en' ? 'Sales' : 'إجمالي المبيعات',
    goods: locale === 'en' ? 'Goods sold' : 'قيمة البضاعة المبيعة',
    cost: locale === 'en' ? 'Cost of goods sold' : 'تكلفة البضاعة المبيعة',
    profit: locale === 'en' ? 'Profit' : 'الربح',
    shipping: locale === 'en' ? 'Shipping collected' : 'الشحن المحصّل',
    discount: locale === 'en' ? 'Discounts' : 'الخصومات',
    average: locale === 'en' ? 'Average order' : 'متوسط الطلب',
    cancelled: locale === 'en' ? 'Cancelled orders' : 'طلبات ملغاة'
  }[key]);
  for (const [key, value] of salesRows(sales)) summary.addRow({ item: label(key), value });

  const products = wb.addWorksheet(locale === 'en' ? 'Products' : 'المنتجات');
  products.columns = [
    { header: t.product, key: 'name', width: 34 },
    { header: t.units, key: 'units', width: 12 },
    { header: t.revenue, key: 'revenue', width: 16 },
    { header: t.profit, key: 'profit', width: 16 }
  ];
  for (const row of sales.top) products.addRow(row);

  const stockSheet = wb.addWorksheet(locale === 'en' ? 'Stock' : 'المخزون');
  stockSheet.columns = [{ header: t.item, key: 'item', width: 30 }, { header: t.value, key: 'value', width: 18 }];
  stockSheet.addRow({ item: locale === 'en' ? 'Live products' : 'منتجات معروضة', value: stock.products });
  stockSheet.addRow({ item: locale === 'en' ? 'Units on the shelf' : 'وحدات في المخزن', value: stock.units });
  stockSheet.addRow({ item: locale === 'en' ? 'Stock value at cost' : 'قيمة المخزون بالتكلفة', value: stock.value });
  stockSheet.addRow({ item: locale === 'en' ? 'Movements in the period' : 'حركات مخزون في الفترة', value: stock.movements });
  for (const row of stock.low) stockSheet.addRow({ item: `${row.name} — ${locale === 'en' ? 'running out' : 'قرب يخلص'}`, value: row.stock });

  for (const sheet of wb.worksheets) {
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ rightToLeft: locale !== 'en' }];
  }
  return wb.xlsx.writeBuffer();
}

function csv({ locale = 'ar', sales, stock }) {
  const en = locale === 'en';
  const rows = [
    [en ? 'Report' : 'تقرير', en ? 'Value' : 'القيمة'],
    [en ? 'Orders' : 'عدد الطلبات', sales.orders],
    [en ? 'Sales' : 'إجمالي المبيعات', sales.revenue],
    [en ? 'Cost of goods sold' : 'تكلفة البضاعة المبيعة', sales.cost],
    [en ? 'Profit' : 'الربح', sales.profit],
    [en ? 'Shipping collected' : 'الشحن المحصّل', sales.shipping],
    [en ? 'Average order' : 'متوسط الطلب', sales.average],
    [],
    [en ? 'Product' : 'المنتج', en ? 'Units' : 'الكمية', en ? 'Revenue' : 'الإيراد', en ? 'Profit' : 'الربح'],
    ...sales.top.map((row) => [row.name, row.units, row.revenue, row.profit]),
    [],
    [en ? 'Stock' : 'المخزون', en ? 'Value' : 'القيمة'],
    [en ? 'Units on the shelf' : 'وحدات في المخزن', stock.units],
    [en ? 'Stock value at cost' : 'قيمة المخزون بالتكلفة', stock.value]
  ];
  return '\ufeff' + rows.map((row) => row.map((cell) => {
    const text = cell === undefined || cell === null ? '' : String(cell);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }).join(',')).join('\n');
}

/**
 * The PDF is the printable page, rendered by the same browser engine the
 * product prints with, because a PDF generator that does not shape Arabic
 * produces disconnected letters. It needs a Chrome on the machine; when there
 * is none the route falls back to the printable page's own print dialog.
 */
async function pdf({ locale, ctx, sales, stock, range }) {
  const { chromium } = require('playwright-core');
  const views = require('../views/storeAdmin');
  const dir = locale === 'en' ? 'ltr' : 'rtl';
  const html = `<!doctype html>
<html lang="${locale}" dir="${dir}">
<head><meta charset="utf-8"><title>${locale === 'en' ? 'Report' : 'تقرير'}</title>
<link rel="stylesheet" href="/assets/print.css">
<style>form, .form-actions, .btn, .print-actions { display: none !important; } .print-sheet { padding: 0; }</style></head>
<body class="print"><div class="print-sheet">${views.reportsPage(ctx, { sales, stock, range })}</div></body></html>`;
  const fs = require('node:fs');
  const candidates = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean);
  const executablePath = candidates.find((file) => { try { return fs.existsSync(file); } catch (_) { return false; } });
  if (!executablePath) {
    const err = new Error('no_chrome');
    err.code = 'no_chrome';
    throw err;
  }
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'networkidle' });
    return await page.pdf({ format: 'A4', printBackground: true, margin: { top: '14mm', bottom: '14mm', left: '10mm', right: '10mm' } });
  } finally {
    await browser.close();
  }
}

module.exports = { workbook, csv, pdf, path };
