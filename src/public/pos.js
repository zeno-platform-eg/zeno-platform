'use strict';
/**
 * The cashier screen's behaviour.
 *
 * Rules this file keeps:
 * - The keyboard is the first input. The scan field has focus on load, a
 *   scanner's Enter adds the line and clears the field, F2 returns to it, F4
 *   jumps to the tendered amount and Enter there completes the sale.
 * - No price is computed here that the server did not send. A line's price comes
 *   from the product the server returned, and the sale is re-priced on the
 *   server inside the transaction that takes the stock.
 * - Nothing depends on hover: every control is a button with a 44px target.
 * - Every failure the server reports is shown in Arabic, on the screen, next to
 *   the control that caused it.
 */
(function () {
  const root = document.querySelector('[data-pos]');
  if (!root) return;

  const csrf = root.getAttribute('data-csrf') || '';
  const currency = root.getAttribute('data-currency') || 'ج.م';
  const fmt = (value) => `${Number(value || 0).toLocaleString('en-US')} ${currency}`;

  const el = {
    scanForm: root.querySelector('[data-scan-form]'),
    scan: root.querySelector('[data-scan]'),
    scanStatus: root.querySelector('[data-scan-status]'),
    results: root.querySelector('[data-results]'),
    cart: root.querySelector('[data-cart]'),
    cartEmpty: root.querySelector('[data-cart-empty]'),
    cartCount: root.querySelector('[data-cart-count]'),
    total: root.querySelector('[data-total]'),
    methods: root.querySelector('[data-methods]'),
    tendered: root.querySelector('[data-tendered]'),
    change: root.querySelector('[data-change]'),
    changeRow: root.querySelector('[data-change-row]'),
    phone: root.querySelector('[data-phone]'),
    complete: root.querySelector('[data-complete]'),
    hold: root.querySelector('[data-hold]'),
    error: root.querySelector('[data-error]'),
    receipt: root.querySelector('[data-receipt]'),
    receiptNumber: root.querySelector('[data-receipt-number]'),
    receiptLines: root.querySelector('[data-receipt-lines]'),
    receiptLink: root.querySelector('[data-receipt-link]'),
    newSale: root.querySelector('[data-new-sale]'),
    shiftStats: document.querySelector('.pos-shift-stats'),
    discountRow: root.querySelector('[data-discount-row]'),
    discountLabel: root.querySelector('[data-discount-label]'),
    discountAmount: root.querySelector('[data-discount-amount]'),
    discountValue: root.querySelector('[data-dvalue]'),
    discountKinds: root.querySelector('[data-discount-kind]')
  };

  const state = { lines: [], method: 'cash', busy: false, discountKind: 'percent', discountValue: 0 };

  function showError(message) {
    if (!el.error) return;
    el.error.textContent = message || '';
    el.error.hidden = !message;
  }

  function status(message) {
    if (el.scanStatus) el.scanStatus.textContent = message || '';
  }

  async function api(method, path, body) {
    const res = await fetch(`/api/v1${path}`, {
      method,
      headers: { accept: 'application/json', 'content-type': 'application/json', 'x-csrf-token': csrf },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    let json = null;
    try {
      json = await res.json();
    } catch (_) {
      json = null;
    }
    if (!res.ok) {
      const error = (json && json.error) || {};
      const message = document.documentElement.lang === 'en' ? error.message : error.message_ar || error.message;
      const failure = new Error(message || 'حصل خطأ');
      failure.status = res.status;
      failure.code = error.code;
      throw failure;
    }
    return json;
  }

  // ── Totals ───────────────────────────────────────────────────────────────
  function total() {
    return state.lines.reduce((sum, line) => sum + line.unit_price * line.quantity, 0);
  }

  /** The discount the screen is showing, from the ceiling the server sent. */
  function discountNow() {
    const subtotal = total();
    const raw = Math.round(Number(state.discountValue) || 0);
    if (raw <= 0 || subtotal <= 0) return 0;
    const amount = state.discountKind === 'percent' ? Math.round((subtotal * raw) / 100) : raw;
    return Math.max(0, Math.min(amount, subtotal));
  }

  function renderTotals() {
    const subtotal = total();
    const discount = discountNow();
    const value = subtotal - discount;
    if (el.total) el.total.textContent = fmt(value);
    if (el.cartCount) el.cartCount.textContent = String(state.lines.reduce((n, line) => n + line.quantity, 0));
    if (el.complete) el.complete.disabled = state.lines.length === 0 || state.busy;
    if (el.hold) el.hold.disabled = state.lines.length === 0 || state.busy;
    if (el.discountRow) el.discountRow.hidden = discount <= 0;
    if (el.discountAmount) el.discountAmount.textContent = `- ${fmt(discount)}`;
    if (el.discountLabel) {
      el.discountLabel.textContent = discount > 0
        ? (state.discountKind === 'percent' ? `(${Math.round(Number(state.discountValue) || 0)}%)` : '')
        : '';
    }
    if (el.tendered) el.tendered.setAttribute('placeholder', String(value));
    const tendered = Number(el.tendered && el.tendered.value);
    const change = Number.isFinite(tendered) && tendered > 0 ? tendered - value : 0;
    if (el.change) el.change.textContent = change >= 0 ? fmt(change) : `− ${fmt(Math.abs(change))}`;
    if (el.changeRow) el.changeRow.classList.toggle('is-short', change < 0);
    if (el.methods) {
      el.methods.querySelectorAll('[data-method]').forEach((button) => {
        const active = button.getAttribute('data-method') === state.method;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }
    const cashOnly = state.method === 'cash';
    if (el.tendered) el.tendered.closest('.pos-field').hidden = !cashOnly;
    if (el.changeRow) el.changeRow.hidden = !cashOnly;
  }

  // ── Cart ─────────────────────────────────────────────────────────────────
  function renderCart() {
    if (!el.cart) return;
    el.cart.innerHTML = '';
    if (state.lines.length === 0) {
      if (el.cartEmpty) el.cart.innerHTML = el.cartEmpty.outerHTML;
      renderTotals();
      return;
    }
    const list = document.createElement('ul');
    list.className = 'pos-lines';
    state.lines.forEach((line, index) => {
      const item = document.createElement('li');
      item.className = 'pos-line';
      item.setAttribute('data-line', String(index));
      item.innerHTML = `
        <div class="pos-line-main">
          <strong class="pos-line-name">${escapeHtml(line.name)}</strong>
          <span class="pos-line-price">${fmt(line.unit_price)}</span>
        </div>
        <div class="pos-line-qty">
          <button type="button" class="pos-step" data-step="-1" aria-label="أنقص">−</button>
          <span class="pos-qty" data-qty>${line.quantity}</span>
          <button type="button" class="pos-step" data-step="1" aria-label="زوّد">+</button>
        </div>
        <div class="pos-line-end">
          <strong class="pos-line-total">${fmt(line.unit_price * line.quantity)}</strong>
          <button type="button" class="pos-remove" data-remove aria-label="شيل المنتج">×</button>
        </div>`;
      list.appendChild(item);
    });
    el.cart.appendChild(list);
    renderTotals();
  }

  function escapeHtml(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function addLine(product, quantity) {
    const qty = Math.max(1, Math.round(Number(quantity) || 1));
    const existing = state.lines.find((line) => line.product_id === product.id);
    const next = (existing ? existing.quantity : 0) + qty;
    if (product.track_stock && Number(product.stock) < next) {
      showError(`المخزون مش كفاية: ${product.name} متبقي ${product.stock} بس`);
      return false;
    }
    if (existing) existing.quantity = next;
    else
      state.lines.push({
        product_id: product.id,
        name: product.name,
        unit_price: Number(product.price),
        quantity: qty,
        track_stock: !!product.track_stock,
        stock: Number(product.stock)
      });
    showError('');
    renderCart();
    return true;
  }

  function reset() {
    state.lines = [];
    state.method = 'cash';
    state.discountKind = 'percent';
    state.discountValue = 0;
    if (el.discountValue) el.discountValue.value = '';
    if (el.discountKinds) {
      el.discountKinds.querySelectorAll('[data-dkind]').forEach((button) => {
        const active = button.getAttribute('data-dkind') === 'percent';
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }
    if (el.phone) el.phone.value = '';
    if (el.tendered) el.tendered.value = '';
    renderCart();
    if (el.receipt) el.receipt.hidden = true;
    if (el.scan) el.scan.focus();
  }

  // ── Results grid ─────────────────────────────────────────────────────────
  function renderResults(products) {
    if (!el.results) return;
    if (!products.length) {
      el.results.innerHTML = '<p class="muted pos-empty-line">مفيش منتج بالاسم ده.</p>';
      return;
    }
    el.results.innerHTML = products
      .map(
        (product) => `<button class="pos-prod" type="button" data-add="${escapeHtml(product.id)}"
          data-name="${escapeHtml(product.name)}" data-price="${product.price}"
          data-stock="${product.stock}" data-track="${product.track_stock ? 1 : 0}"
          ${product.track_stock && product.stock <= 0 ? 'disabled' : ''}>
          ${product.image_url ? `<img class="pos-prod-img" src="${escapeHtml(product.image_url)}" alt="" loading="lazy">` : '<span class="pos-prod-img pos-prod-blank" aria-hidden="true"></span>'}
          <span class="pos-prod-name">${escapeHtml(product.name)}</span>
          <span class="pos-prod-price">${fmt(product.price)}</span>
          <span class="pos-prod-stock${product.track_stock && product.stock <= 0 ? ' is-out' : ''}">${product.track_stock ? (product.stock > 0 ? `متاح ${product.stock}` : 'خلص') : 'خدمة'}</span>
        </button>`
      )
      .join('');
  }

  let inputTimer = null;
  function searchNow(query) {
    api('GET', `/tenant/pos/products?q=${encodeURIComponent(query)}`)
      .then((data) => renderResults(data.products || []))
      .catch((err) => showError(err.message));
  }

  // ── Scan / add ───────────────────────────────────────────────────────────
  async function handleScan(rawCode) {
    const code = String(rawCode || '').trim();
    if (!code) return;
    try {
      const data = await api('POST', '/tenant/pos/scan', { code });
      const added = addLine(data.product, 1);
      if (added) {
        status(`أُضيف إلى الفاتورة: ${data.product.name}`);
        if (el.scan) {
          el.scan.value = '';
          el.scan.focus();
        }
        // Back to the quick grid: the next customer should see the catalogue,
        // not the barcode the last one scanned.
        searchNow('');
      }
    } catch (err) {
      if (err.code === 'barcode_not_found') {
        status('مفيش باركود بالكود ده — بدوّر بالاسم');
        searchNow(code);
        if (el.scan) el.scan.select();
      } else {
        showError(err.message);
      }
    }
  }

  if (el.scanForm) {
    el.scanForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = el.scan && el.scan.value;
      // Stop the search debounce that the scanner's keystrokes started, or it
      // lands after the line is added and replaces the grid with the barcode.
      clearTimeout(inputTimer);
      if (el.scan) el.scan.value = '';
      handleScan(value);
    });
  }

  if (el.scan) {
    el.scan.addEventListener('input', () => {
      const value = el.scan.value.trim();
      clearTimeout(inputTimer);
      if (value.length === 0) {
        searchNow('');
        return;
      }
      if (value.length < 2) return;
      inputTimer = setTimeout(() => searchNow(value), 220);
    });
  }

  // ── Clicks ───────────────────────────────────────────────────────────────
  document.addEventListener('click', (event) => {
    const addButton = event.target.closest('[data-add]');
    if (addButton && !addButton.disabled) {
      addLine(
        {
          id: addButton.getAttribute('data-add'),
          name: addButton.getAttribute('data-name'),
          price: Number(addButton.getAttribute('data-price')),
          stock: Number(addButton.getAttribute('data-stock')),
          track_stock: addButton.getAttribute('data-track') === '1'
        },
        1
      );
      if (el.scan) el.scan.focus();
      return;
    }

    const step = event.target.closest('[data-step]');
    if (step) {
      const row = step.closest('[data-line]');
      const index = Number(row.getAttribute('data-line'));
      const line = state.lines[index];
      if (!line) return;
      const delta = Number(step.getAttribute('data-step'));
      const next = line.quantity + delta;
      if (next <= 0) {
        state.lines.splice(index, 1);
      } else {
        if (line.track_stock && next > line.stock) {
          showError(`المخزون مش كفاية: ${line.name} متبقي ${line.stock} بس`);
          return;
        }
        line.quantity = next;
      }
      showError('');
      renderCart();
      return;
    }

    const remove = event.target.closest('[data-remove]');
    if (remove) {
      const row = remove.closest('[data-line]');
      state.lines.splice(Number(row.getAttribute('data-line')), 1);
      renderCart();
      return;
    }

    const method = event.target.closest('[data-method]');
    if (method) {
      state.method = method.getAttribute('data-method');
      renderTotals();
      if (state.method === 'cash' && el.tendered) el.tendered.focus();
      return;
    }

    if (event.target.closest('[data-new-sale]')) {
      reset();
      searchNow('');
      return;
    }

    const resume = event.target.closest('[data-resume]');
    if (resume) {
      resumeHold(resume.getAttribute('data-resume'));
      return;
    }

    const discard = event.target.closest('[data-discard]');
    if (discard) {
      api('POST', `/tenant/pos/holds/${discard.getAttribute('data-discard')}/discard`, {})
        .then((data) => renderHolds(data.holds || []))
        .catch((err) => showError(err.message));
    }
  });

  if (el.discountValue) {
    el.discountValue.addEventListener('input', () => {
      state.discountValue = Number(el.discountValue.value) || 0;
      renderTotals();
    });
  }

  if (el.discountKinds) {
    el.discountKinds.addEventListener('click', (event) => {
      const button = event.target.closest('[data-dkind]');
      if (!button) return;
      state.discountKind = button.getAttribute('data-dkind') === 'amount' ? 'amount' : 'percent';
      el.discountKinds.querySelectorAll('[data-dkind]').forEach((node) => {
        const active = node === button;
        node.classList.toggle('is-active', active);
        node.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      renderTotals();
    });
  }

  const clearDiscount = root.querySelector('[data-dclear]');
  if (clearDiscount) {
    clearDiscount.addEventListener('click', () => {
      state.discountValue = 0;
      if (el.discountValue) el.discountValue.value = '';
      renderTotals();
    });
  }

  if (el.tendered) {
    el.tendered.addEventListener('input', renderTotals);
    el.tendered.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        completeSale();
      }
    });
  }

  if (el.complete) el.complete.addEventListener('click', completeSale);
  if (el.hold) el.hold.addEventListener('click', holdSale);

  // ── Completing ───────────────────────────────────────────────────────────
  async function completeSale() {
    if (state.busy || state.lines.length === 0) return;
    if (state.method === 'cash') {
      const tendered = Number(el.tendered && el.tendered.value);
      if (!Number.isFinite(tendered) || tendered <= 0) {
        showError('اكتب المبلغ اللي العميل دفعه');
        if (el.tendered) el.tendered.focus();
        return;
      }
      if (tendered < total() - discountNow()) {
        showError(`المدفوع أقل من الإجمالي. ناقص ${total() - discountNow() - tendered} ج.م`);
        if (el.tendered) el.tendered.focus();
        return;
      }
    }
    state.busy = true;
    renderTotals();
    try {
      const data = await api('POST', '/tenant/pos/sales', {
        lines: state.lines.map((line) => ({ product_id: line.product_id, quantity: line.quantity })),
        phone: el.phone ? el.phone.value.trim() : '',
        method: state.method,
        tendered: state.method === 'cash' ? Number(el.tendered.value) : undefined,
        discount_kind: discountNow() > 0 ? state.discountKind : undefined,
        discount_value: discountNow() > 0 ? Math.round(Number(state.discountValue) || 0) : undefined
      });
      showError('');
      showReceipt(data.sale);
      updateShiftStats(data.totals);
      state.lines = [];
      renderCart();
    } catch (err) {
      showError(err.message);
    } finally {
      state.busy = false;
      renderTotals();
    }
  }

  function showReceipt(sale) {
    if (!el.receipt) return;
    const pos = sale.pos || {};
    el.receipt.hidden = false;
    el.receiptNumber.innerHTML = `فاتورة <strong dir="ltr">${escapeHtml(sale.number)}</strong> · ${fmt(sale.total)}`;
    el.receiptLines.innerHTML = `
      ${(sale.items || [])
        .map((item) => `<div class="pos-receipt-line"><span>${escapeHtml(item.name)} ×${item.quantity}</span><strong>${fmt(item.line_total)}</strong></div>`)
        .join('')}
      <div class="pos-receipt-line"><span>المدفوع</span><strong>${fmt(pos.tendered)}</strong></div>
      <div class="pos-receipt-line is-change"><span>الباقي</span><strong>${fmt(pos.change_due)}</strong></div>`;
    el.receiptLink.setAttribute('href', `/app/pos/receipt/${sale.id}`);
    if (el.receipt) el.receipt.scrollIntoView({ block: 'nearest' });
    status(`تم البيع: ${sale.number}`);
    if (el.tendered) el.tendered.value = '';
  }

  function updateShiftStats(totals) {
    if (!el.shiftStats || !totals) return;
    const values = [fmt(totals.sales_total), String(totals.sales_count), fmt(totals.expected_cash)];
    el.shiftStats.querySelectorAll('strong').forEach((node, index) => {
      if (values[index] !== undefined) node.textContent = values[index];
    });
  }

  // ── Parking ──────────────────────────────────────────────────────────────
  async function holdSale() {
    if (state.busy || state.lines.length === 0) return;
    state.busy = true;
    try {
      const data = await api('POST', '/tenant/pos/holds', {
        lines: state.lines.map((line) => ({ product_id: line.product_id, quantity: line.quantity })),
        phone: el.phone ? el.phone.value.trim() : '',
        label: ''
      });
      renderHolds(data.holds || []);
      status('الفاتورة اتعّلقت. تقدر تبدأ واحدة جديدة.');
      reset();
    } catch (err) {
      showError(err.message);
    } finally {
      state.busy = false;
      renderTotals();
    }
  }

  async function resumeHold(id) {
    try {
      const data = await api('POST', `/tenant/pos/holds/${id}/resume`, {});
      state.lines = (data.resumed.lines || []).map((line) => ({
        product_id: line.product_id,
        name: line.name,
        unit_price: Number(line.unit_price),
        quantity: Number(line.quantity),
        track_stock: !!line.track_stock,
        stock: Number(line.stock)
      }));
      if (el.phone) el.phone.value = data.resumed.phone || '';
      renderCart();
      renderHolds(data.holds || []);
      status('الفاتورة المعلّقة رجعت على الشاشة.');
      if (el.tendered) el.tendered.focus();
    } catch (err) {
      showError(err.message);
    }
  }

  function renderHolds(holds) {
    const wrap = document.querySelector('.pos-holds-wrap');
    if (!wrap) return;
    const summary = wrap.querySelector('summary');
    if (summary) summary.textContent = `فواتير معلّقة (${holds.length})`;
    let list = wrap.querySelector('[data-holds]');
    if (!holds.length) {
      if (list) list.remove();
      return;
    }
    if (!list) {
      list = document.createElement('ul');
      list.className = 'pos-holds';
      list.setAttribute('data-holds', '');
      wrap.appendChild(list);
    }
    list.innerHTML = holds
      .map(
        (hold) => `<li class="pos-hold" data-hold="${escapeHtml(hold.id)}">
          <div><strong>${escapeHtml(hold.label || 'فاتورة معلّقة')}</strong>
            <span class="muted">${fmt(hold.total)} · ${(hold.lines || []).length} منتج${hold.phone ? ` · ${escapeHtml(hold.phone)}` : ''}</span></div>
          <div class="pos-hold-actions">
            <button class="btn btn-secondary btn-sm" type="button" data-resume="${escapeHtml(hold.id)}">استكمال</button>
            <button class="btn btn-ghost btn-sm" type="button" data-discard="${escapeHtml(hold.id)}">حذف</button>
          </div>
        </li>`
      )
      .join('');
  }

  // ── Keyboard ─────────────────────────────────────────────────────────────
  document.addEventListener('keydown', (event) => {
    if (event.key === 'F2') {
      event.preventDefault();
      if (el.scan) {
        el.scan.focus();
        el.scan.select();
      }
      return;
    }
    if (event.key === 'F4') {
      event.preventDefault();
      if (el.tendered) {
        el.tendered.focus();
        el.tendered.select();
      }
      return;
    }
    if (event.key === 'Escape') {
      showError('');
      status('');
      if (el.scan) el.scan.focus();
    }
  });

  renderCart();
  if (el.scan) el.scan.focus();
})();
