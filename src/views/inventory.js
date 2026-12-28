'use strict';
/**
 * The inventory screen: balances, the ledger, and the four actions that change
 * stock (receive/issue, transfer, count, reorder level).
 */
const { esc, attr, money } = require('./layout');
const { bi } = require('../core/i18n');
const { reasonLabel } = require('../services/inventory');

function stat(label, value, hint = '') {
  return `<div class="stat"><span class="stat-label">${esc(label)}</span><strong class="stat-value">${esc(String(value))}</strong>${hint ? `<span class="stat-hint">${esc(hint)}</span>` : ''}</div>`;
}

function warehouseOptions(locale, warehouses, selected) {
  return warehouses
    .map((w) => `<option value="${attr(w.id)}"${w.id === selected ? ' selected' : ''}>${esc(w.name)}</option>`)
    .join('');
}

function productOptions(locale, products) {
  return products
    .map((p) => `<option value="${attr(p.id)}">${esc(p.name)}${p.sku ? ` · ${esc(p.sku)}` : ''}</option>`)
    .join('');
}

function inventoryPage(ctx, data) {
  const locale = ctx.locale;
  const csrf = ctx.csrf;
  const { warehouses, warehouseId, levels, movements, low, products, canManage } = data;
  const totalQty = levels.reduce((sum, row) => sum + Number(row.qty || 0), 0);
  const stats = `<div class="stats stats-4">
    ${stat(bi(locale, 'مخازن', 'Warehouses'), warehouses.length)}
    ${stat(bi(locale, 'أصناف في المخزن', 'Items in stock'), levels.length)}
    ${stat(bi(locale, 'إجمالي القطع', 'Total units'), totalQty)}
    ${stat(bi(locale, 'تحت حد الطلب', 'At reorder level'), low.length)}
  </div>`;

  const warehouseCards = warehouses.length
    ? `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'المخازن', 'Warehouses'))}</h2>
        <span class="muted">${esc(bi(locale, 'كل مخزن برصيده المستقل', 'Each warehouse holds its own balance'))}</span></div>
        <div class="table-wrap"><table class="table">
          <thead><tr>
            <th>${esc(bi(locale, 'المخزن', 'Warehouse'))}</th>
            <th>${esc(bi(locale, 'الكود', 'Code'))}</th>
            <th>${esc(bi(locale, 'أصناف', 'Items'))}</th>
            <th>${esc(bi(locale, 'قطع', 'Units'))}</th>
            <th>${esc(bi(locale, 'الحالة', 'Status'))}</th>
          </tr></thead>
          <tbody>${warehouses
            .map((w) => {
              const rows = data.allLevels.filter((l) => l.warehouse_id === w.id);
              return `<tr>
                <td><a href="/app/inventory?warehouse=${attr(w.id)}">${esc(w.name)}</a></td>
                <td>${esc(w.code || '—')}</td>
                <td>${rows.length}</td>
                <td>${rows.reduce((s, r) => s + Number(r.qty || 0), 0)}</td>
                <td>${w.is_active ? esc(bi(locale, 'نشط', 'Active')) : esc(bi(locale, 'موقوف', 'Inactive'))}${w.is_default ? ` · ${esc(bi(locale, 'افتراضي', 'Default'))}` : ''}</td>
              </tr>`;
            })
            .join('')}</tbody>
        </table></div></div>`
    : '';

  const addWarehouse = canManage
    ? `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'مخزن جديد', 'New warehouse'))}</h2></div>
        <form method="post" action="/app/inventory/warehouses" class="form-grid">
          <input type="hidden" name="_csrf" value="${attr(csrf)}">
          <label class="field"><span class="field-label">${esc(bi(locale, 'الاسم', 'Name'))}</span><input type="text" name="name" required maxlength="80"></label>
          <label class="field"><span class="field-label">${esc(bi(locale, 'الكود', 'Code'))}</span><input type="text" name="code" maxlength="20"></label>
          <label class="field"><span class="field-label">${esc(bi(locale, 'العنوان', 'Address'))}</span><input type="text" name="address" maxlength="200"></label>
          <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'أضف المخزن', 'Add warehouse'))}</button></div>
        </form></div>`
    : '';

  const levelsTable = `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'الأرصدة', 'Balances'))}</h2>
      <span class="muted">${esc(bi(locale, 'الرصيد وحد إعادة الطلب لكل صنف في المخزن المختار', 'Balance and reorder level per item in the selected warehouse'))}</span></div>
    ${levels.length
      ? `<div class="table-wrap"><table class="table">
          <thead><tr>
            <th>${esc(bi(locale, 'الصنف', 'Item'))}</th>
            <th>${esc(bi(locale, 'الكود', 'SKU'))}</th>
            <th>${esc(bi(locale, 'الرصيد', 'On hand'))}</th>
            <th>${esc(bi(locale, 'حد إعادة الطلب', 'Reorder at'))}</th>
          </tr></thead>
          <tbody>${levels
            .map(
              (row) => `<tr>
                <td>${esc(row.product_name)}</td>
                <td>${esc(row.sku || '—')}</td>
                <td><strong>${row.qty}</strong></td>
                <td>${canManage
                  ? `<form method="post" action="/app/inventory/reorder" class="inline-form">
                       <input type="hidden" name="_csrf" value="${attr(csrf)}">
                       <input type="hidden" name="warehouse_id" value="${attr(row.warehouse_id)}">
                       <input type="hidden" name="product_id" value="${attr(row.product_id)}">
                       <input type="number" name="reorder_point" min="0" value="${attr(row.reorder_point)}" class="u-11">
                       <button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'حفظ', 'Save'))}</button>
                     </form>`
                  : esc(String(row.reorder_point))}</td>
              </tr>`
            )
            .join('')}</tbody>
        </table></div>`
      : `<div class="empty">${esc(bi(locale, 'مفيش أرصدة في المخزن ده لسه. سجّل حركة استلام أو رصيد افتتاحي.', 'No balances in this warehouse yet. Record a receipt or an opening balance.'))}</div>`}
  </div>`;

  const actions = canManage
    ? `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'حركة مخزون', 'Stock movement'))}</h2>
        <span class="muted">${esc(bi(locale, 'كل حركة بتتسجل بسببها ومين عملها', 'Every movement keeps its reason and its actor'))}</span></div>
        <form method="post" action="/app/inventory/move" class="form-grid">
          <input type="hidden" name="_csrf" value="${attr(csrf)}">
          <label class="field"><span class="field-label">${esc(bi(locale, 'المخزن', 'Warehouse'))}</span>
            <select name="warehouse_id" required>${warehouseOptions(locale, warehouses, warehouseId)}</select></label>
          <label class="field"><span class="field-label">${esc(bi(locale, 'الصنف', 'Item'))}</span>
            <select name="product_id" required>${productOptions(locale, products)}</select></label>
          <label class="field"><span class="field-label">${esc(bi(locale, 'الكمية (+ إضافة / − صرف)', 'Quantity (+ in / − out)'))}</span>
            <input type="number" name="delta" required placeholder="10"></label>
          <label class="field"><span class="field-label">${esc(bi(locale, 'السبب', 'Reason'))}</span>
            <select name="reason">${Object.entries(require('../services/inventory').REASONS)
              .filter(([key]) => !['transfer_in', 'transfer_out', 'sale', 'sale_return', 'count_adjust', 'opening'].includes(key))
              .map(([key, pair]) => `<option value="${attr(key)}">${esc(bi(locale, pair[0], pair[1]))}</option>`)
              .join('')}</select></label>
          <label class="field"><span class="field-label">${esc(bi(locale, 'ملاحظة', 'Note'))}</span><input type="text" name="note" maxlength="200"></label>
          <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'سجّل الحركة', 'Record movement'))}</button></div>
        </form>

        <div class="panel-head"><h2>${esc(bi(locale, 'تحويل بين مخزنين', 'Transfer between warehouses'))}</h2></div>
        <form method="post" action="/app/inventory/transfer" class="form-grid">
          <input type="hidden" name="_csrf" value="${attr(csrf)}">
          <label class="field"><span class="field-label">${esc(bi(locale, 'من مخزن', 'From'))}</span>
            <select name="from_warehouse_id" required>${warehouseOptions(locale, warehouses, warehouseId)}</select></label>
          <label class="field"><span class="field-label">${esc(bi(locale, 'إلى مخزن', 'To'))}</span>
            <select name="to_warehouse_id" required>${warehouseOptions(locale, warehouses, null)}</select></label>
          <label class="field"><span class="field-label">${esc(bi(locale, 'الصنف', 'Item'))}</span>
            <select name="product_id" required>${productOptions(locale, products)}</select></label>
          <label class="field"><span class="field-label">${esc(bi(locale, 'الكمية', 'Quantity'))}</span><input type="number" name="qty" min="1" required></label>
          <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'حوّل', 'Transfer'))}</button></div>
        </form>

        <div class="panel-head"><h2>${esc(bi(locale, 'جرد', 'Stock count'))}</h2></div>
        <form method="post" action="/app/inventory/count" class="form-grid">
          <input type="hidden" name="_csrf" value="${attr(csrf)}">
          <label class="field"><span class="field-label">${esc(bi(locale, 'المخزن', 'Warehouse'))}</span>
            <select name="warehouse_id" required>${warehouseOptions(locale, warehouses, warehouseId)}</select></label>
          <label class="field"><span class="field-label">${esc(bi(locale, 'الصنف', 'Item'))}</span>
            <select name="product_id" required>${productOptions(locale, products)}</select></label>
          <label class="field"><span class="field-label">${esc(bi(locale, 'الكمية المعدودة', 'Counted quantity'))}</span><input type="number" name="counted" min="0" required></label>
          <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'سجّل الجرد', 'Record count'))}</button></div>
        </form></div>`
    : '';

  const lowPanel = low.length
    ? `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'تحت حد إعادة الطلب', 'At reorder level'))}</h2></div>
        <div class="table-wrap"><table class="table">
          <thead><tr>
            <th>${esc(bi(locale, 'الصنف', 'Item'))}</th>
            <th>${esc(bi(locale, 'المخزن', 'Warehouse'))}</th>
            <th>${esc(bi(locale, 'المتاح', 'On hand'))}</th>
            <th>${esc(bi(locale, 'الحد', 'Reorder at'))}</th>
          </tr></thead>
          <tbody>${low.map((row) => `<tr><td>${esc(row.name)}</td><td>${esc(row.warehouse_name)}</td><td><strong>${row.qty}</strong></td><td>${row.reorder_point}</td></tr>`).join('')}</tbody>
        </table></div></div>`
    : '';

  const ledger = `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'سجل الحركات', 'Movement ledger'))}</h2>
      <span class="muted">${esc(bi(locale, 'آخر 60 حركة — السجل لا يُعدَّل', 'Last 60 movements — the ledger is append-only'))}</span></div>
    ${movements.length
      ? `<div class="table-wrap"><table class="table table-wide">
          <thead><tr>
            <th>${esc(bi(locale, 'التاريخ', 'When'))}</th>
            <th>${esc(bi(locale, 'الصنف', 'Item'))}</th>
            <th>${esc(bi(locale, 'المخزن', 'Warehouse'))}</th>
            <th>${esc(bi(locale, 'الحركة', 'Change'))}</th>
            <th>${esc(bi(locale, 'بعد', 'After'))}</th>
            <th>${esc(bi(locale, 'السبب', 'Reason'))}</th>
            <th>${esc(bi(locale, 'بواسطة', 'By'))}</th>
          </tr></thead>
          <tbody>${movements
            .map(
              (m) => `<tr>
                <td>${esc(String(m.created_at || '').slice(0, 16).replace('T', ' '))}</td>
                <td>${esc(m.product_name || '—')}</td>
                <td>${esc(m.warehouse_name || '—')}</td>
                <td><strong>${m.delta > 0 ? '+' : ''}${m.delta}</strong></td>
                <td>${m.qty_after}</td>
                <td>${esc(reasonLabel(m.reason))}</td>
                <td>${esc(m.actor_name || '—')}</td>
              </tr>`
            )
            .join('')}</tbody>
        </table></div>`
      : `<div class="empty">${esc(bi(locale, 'مفيش حركات مخزون لسه.', 'No stock movements yet.'))}</div>`}
  </div>`;

  return `${stats}${warehouseCards}${addWarehouse}${levelsTable}${actions}${lowPanel}${ledger}`;
}

module.exports = { inventoryPage };
