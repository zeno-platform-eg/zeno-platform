'use strict';
/**
 * ZENO Component Library — the server side.
 *
 * Every function here emits the classes from components.css and nothing else: no
 * colours, no sizes, no one-off styles. A page built from these renders in both
 * identities and both modes without knowing which one is active.
 */
const { esc, attr } = require('../views/layout');
const { bi } = require('../core/i18n');

const cls = (parts) => parts.filter(Boolean).join(' ');

function button({ label, href = null, kind = 'primary', type = 'submit', name = null, value = null, disabled = false, attrs = '' }) {
  const className = cls(['z-btn', `z-btn-${kind}`]);
  if (href) return `<a class="${className}" href="${attr(href)}"${attrs}>${esc(label)}</a>`;
  const extra = [name ? ` name="${attr(name)}"` : '', value !== null ? ` value="${attr(value)}"` : '', disabled ? ' disabled' : ''].join('');
  return `<button class="${className}" type="${attr(type)}"${extra}${attrs}>${esc(label)}</button>`;
}

const card = ({ body, cut = false, glass = false, className = '' }) =>
  `<div class="${cls(['z-card', cut ? 'z-card-cut' : '', glass ? 'z-glass' : '', className])}">${body}</div>`;

const panel = ({ body }) => `<div class="z-panel">${body}</div>`;

const stat = ({ label, value, tone = '' }) =>
  `<div class="${cls(['z-stat', tone ? `z-stat-${tone}` : ''])}"><span class="z-stat-label">${esc(label)}</span><strong class="z-stat-value">${esc(value)}</strong></div>`;

const badge = ({ label, tone = '' }) => `<span class="${cls(['z-badge', tone ? `z-badge-${tone}` : ''])}">${esc(label)}</span>`;

function field({ label, name, type = 'text', value = '', hint = '', error = '', locale = 'ar' }) {
  const id = `f-${name}`;
  const control =
    type === 'textarea'
      ? `<textarea class="z-textarea" id="${attr(id)}" name="${attr(name)}" rows="3">${esc(value)}</textarea>`
      : type === 'select'
        ? `<select class="z-select" id="${attr(id)}" name="${attr(name)}">${(value || []).map((opt) => `<option>${esc(opt)}</option>`).join('')}</select>`
        : `<input class="z-input" id="${attr(id)}" name="${attr(name)}" type="${attr(type)}" value="${attr(value)}">`;
  return `<div class="z-field">
    <label class="z-label" for="${attr(id)}">${esc(label)}</label>
    ${control}
    ${hint ? `<span class="z-hint">${esc(hint)}</span>` : ''}
    ${error ? `<span class="z-error">${esc(error)}</span>` : ''}
  </div>`;
}

function table({ columns, rows, empty }) {
  if (!rows || !rows.length) return emptyState({ title: empty || '—' });
  return `<div class="z-table-wrap"><table class="z-table">
    <thead><tr>${columns.map((column) => `<th${column.align ? ` class="z-ta-${column.align}"` : ''}>${esc(column.label)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>`;
}

const emptyState = ({ title, body = '', action = '' }) =>
  `<div class="z-empty"><strong>${esc(title)}</strong>${body ? `<span class="z-muted">${esc(body)}</span>` : ''}${action}</div>`;

const alert = ({ message, tone = '' }) => `<div class="${cls(['z-alert', tone ? `z-alert-${tone}` : ''])}">${esc(message)}</div>`;

const tooltip = ({ label, tip }) =>
  `<span class="z-tip" tabindex="0"><span class="z-badge">${esc(label)}</span><span class="z-tip-body">${esc(tip)}</span></span>`;

/** Appearance & Experience: three switches, each a real control. */
function appearanceSwitcher(locale) {
  const group = (kind, values, labels) =>
    `<div class="z-switch" role="group" aria-label="${attr(kind)}">${values
      .map((value) => `<button type="button" data-z-set="${attr(kind)}" data-z-value="${attr(value)}" aria-pressed="false">${esc(labels[value] || value)}</button>`)
      .join('')}</div>`;
  return `<div class="z-stack">
    <div class="z-row"><span class="z-label">${esc(bi(locale, 'الهوية', 'Identity'))}</span>${group('theme', ['blue', 'green'], { blue: bi(locale, 'الأزرق الكوني', 'Cosmic blue'), green: bi(locale, 'الزمردي', 'Emerald') })}</div>
    <div class="z-row"><span class="z-label">${esc(bi(locale, 'الوضع', 'Mode'))}</span>${group('mode', ['dark', 'light'], { dark: bi(locale, 'ليلي', 'Dark'), light: bi(locale, 'نهاري', 'Light') })}</div>
    <div class="z-row"><span class="z-label">${esc(bi(locale, 'الأداء', 'Performance'))}</span>${group('performance', ['light', 'balanced', 'immersive'], { light: bi(locale, 'خفيف', 'Light'), balanced: bi(locale, 'متوازن', 'Balanced'), immersive: bi(locale, 'كامل', 'Immersive') })}</div>
  </div>`;
}

module.exports = { button, card, panel, stat, badge, field, table, emptyState, alert, tooltip, appearanceSwitcher };
