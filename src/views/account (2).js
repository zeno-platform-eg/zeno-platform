'use strict';
/**
 * The customer's account home: everything one person holds, in one page.
 *
 * A checklist that says what is done and what is left, one card per system they
 * already run, the catalogue of systems they can add, the last invoices and
 * their own details. No charts and no activity feed: this page answers "what do
 * I have, what is it doing, and what is left to set up".
 *
 * The page shell and the navigation belong to views/app.js, so it is passed in
 * rather than imported: one place decides what a workspace page looks like.
 */
const L = require('./layout');
const { esc, attr, table, money, date, dateTime } = L;
const { bi } = require('../core/i18n');

const CHIPS = {
  trial: { tone: 'badge-warn', ar: 'تجربة', en: 'Trial' },
  active: { tone: 'badge-ok', ar: 'شغال', en: 'Running' },
  pending: { tone: 'badge-warn', ar: 'بانتظار الدفع', en: 'Awaiting payment' },
  awaiting_payment: { tone: 'badge-warn', ar: 'بانتظار الدفع', en: 'Awaiting payment' },
  expired: { tone: 'badge-danger', ar: 'منتهي', en: 'Ended' },
  suspended: { tone: 'badge-danger', ar: 'موقوف', en: 'Suspended' }
};

const CATALOGUE = [
  { system: 'store', ar: 'متجر', en: 'Store', descAr: 'متجر إلكتروني بهوية شركتك، منتجاتك وطلباتك', descEn: 'An online shop in your own identity, your products and orders' },
  { system: 'seller', ar: 'بيع', en: 'Seller', descAr: 'بيع ونقاط بيع ومخازن وفواتير وتقارير', descEn: 'Selling, POS, stock, invoices and reports' },
  { system: 'ship', ar: 'شحن', en: 'Ship', descAr: 'شحنات ومندوبين وتحصيل الدفع عند الاستلام', descEn: 'Shipments, couriers and cash on delivery' }
];

/**
 * The client's account with the platform, kept deliberately small.
 *
 * One calm page that answers two questions and nothing else: what did I buy
 * from them, and where is my system. No dashboard, no tabs, no tiles, no
 * settings — the system itself lives on its own link, not here.
 */
function clientAccount(page, ctx, { systems = [], tickets = [] } = {}) {
  const locale = ctx.locale;
  const chip = (row) => CHIPS[row.sub_status] || { tone: 'badge-muted', ar: 'من غير اشتراك', en: 'No subscription' };
  const startsAt = (row) => row.sub_started_at || row.created_at || null;
  const endsAt = (row) => row.trial_ends_at || row.current_period_end || null;
  const cards = systems.length
    ? systems
        .map((row) => {
          const state = chip(row);
          const saved = String(row.client_link || '').trim();
          return `<div class="panel">
      <div class="panel-head"><h2>${esc(row.name)}</h2><span class="badge ${state.tone}">${esc(bi(locale, state.ar, state.en))}</span></div>
      <div class="detail-grid">
        <div class="detail"><span>${esc(bi(locale, 'الباقة', 'Plan'))}</span><strong>${esc((locale === 'en' ? row.plan_name_en : row.plan_name_ar) || '—')}</strong></div>
        <div class="detail"><span>${esc(bi(locale, 'بدأ في', 'Started'))}</span><strong>${esc(date(startsAt(row), locale))}</strong></div>
        <div class="detail"><span>${esc(bi(locale, 'ينتهي في', 'Ends'))}</span><strong>${esc(endsAt(row) ? date(endsAt(row), locale) : bi(locale, 'مفتوح', 'Open'))}</strong></div>
      </div>
      ${saved
        ? `<div class="copy-row">
        <a class="btn btn-primary" href="${attr(saved)}">${esc(bi(locale, 'افتح نظامك', 'Open your system'))}</a>
        <form method="post" action="/app/account/link" class="inline-form">
          <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
          <input type="hidden" name="tenant_id" value="${attr(row.id)}">
          <input type="hidden" name="url" value="">
          <button class="btn btn-ghost btn-sm" type="submit">${esc(bi(locale, 'غيّر اللينك', 'Change the link'))}</button>
        </form>
      </div>`
        : `<form method="post" action="/app/account/link">
        <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
        <input type="hidden" name="tenant_id" value="${attr(row.id)}">
        <label class="field">
          <span class="field-label">${esc(bi(locale, 'لينك نظامك', 'Your system link'))}</span>
          <input type="url" name="url" placeholder="https://" dir="ltr" required>
          <span class="field-hint">${esc(bi(locale, 'الصق اللينك اللي وصلك واحفظه هنا عشان تلاقيه في أي وقت.', 'Paste the link you were given and save it here, so you always know where it is.'))}</span>
        </label>
        <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'احفظ اللينك', 'Save the link'))}</button></div>
      </form>`}
    </div>`;
        })
        .join('')
    : `<div class="panel"><div class="empty">${esc(bi(locale, 'مفيش نظام على حسابك لسه.', 'No system on your account yet.'))}</div></div>`;
  // The reverse direction of the owner's notices: the client writes, and the
  // same ticket thread carries the answer back. Nothing leaves the platform.
  const ticketRows = tickets.length
    ? `<ul class="notice-list">${tickets.map((t) => `<li class="notice-item">
        <span class="notice-mark" aria-hidden="true">✉</span>
        <div>
          <strong><a href="/app/support/${attr(t.id)}">${esc(t.subject)}</a></strong>
          <time>${esc(dateTime(t.updated_at, locale))} · ${esc(t.status === 'answered' ? bi(locale, 'اترد عليها', 'Answered') : bi(locale, 'مستنية الرد', 'Waiting for a reply'))}</time>
        </div>
      </li>`).join('')}</ul>`
    : `<p class="muted">${esc(bi(locale, 'مفيش رسائل لسه.', 'No messages yet.'))}</p>`;
  const messagePanel = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'عندك مشكلة؟ راسلنا', 'Something wrong? Message us'))}</h2></div>
    <p class="muted">${esc(bi(locale, 'اكتب اللي محتاجه وهيوصلنا هنا جوه المنصة، والرد بيجيلك على نفس الرسالة.', 'Write what you need and it reaches us here, inside the platform. The answer comes back on the same message.'))}</p>
    <form method="post" action="/app/support">
      <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
      <label class="field"><span class="field-label">${esc(bi(locale, 'الموضوع', 'Subject'))}</span><input type="text" name="subject" required></label>
      <label class="field"><span class="field-label">${esc(bi(locale, 'التفاصيل', 'Details'))}</span><textarea name="body" rows="3" required></textarea></label>
      <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'ابعت', 'Send'))}</button></div>
    </form>
    ${ticketRows}
  </div>`;
  const body = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'اللي عندك', 'What you hold'))}</h2></div>
    <p class="muted">${esc(bi(locale, 'نظامك بتفتحه من رابطه الخاص. اللينك بتاعك انت اللي بتحفظه هنا.', 'Your system opens from its own link, and the link is yours to keep here.'))}</p>
  </div>
  ${cards}
  ${messagePanel}`;
  return page(ctx, { title: bi(locale, 'حسابي', 'My account'), active: 'account', body });
}

function accountHome(page, ctx, { systems = [], invoices = [], plans = [] } = {}) {
  const locale = ctx.locale;
  const user = ctx.user || {};

  const chip = (row) => CHIPS[row.sub_status] || { tone: 'badge-muted', ar: 'من غير اشتراك', en: 'No subscription' };
  const endsAt = (row) => row.trial_ends_at || row.current_period_end || null;
  const daysLeft = (row) => {
    const end = endsAt(row);
    if (!end) return null;
    return Math.ceil((new Date(end).getTime() - Date.now()) / 86400000);
  };
  const active = systems.some((row) => row.sub_status === 'active' || row.sub_status === 'trial');

  const steps = [
    { done: true, ar: 'الحساب اتعمل', en: 'Account created' },
    { done: systems.length > 0, ar: 'نظام مطلوب', en: 'A system requested' },
    { done: systems.some((row) => Boolean(row.access_url)), ar: 'الرابط وقاعدة البيانات جاهزين', en: 'Address and database ready' },
    { done: active, ar: 'التفعيل', en: 'Activated' }
  ];
  const checklist = `<section class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'خطوات التجهيز', 'Set-up checklist'))}</h2>
      <span class="badge ${active ? 'badge-ok' : 'badge-warn'}">${esc(`${steps.filter((s) => s.done).length}/${steps.length}`)}</span></div>
    <ol class="checklist">
      ${steps
        .map(
          (step, index) => `<li class="${step.done ? 'is-done' : ''}">
        <span class="checklist-mark" aria-hidden="true">${step.done ? '✓' : String(index + 1)}</span>
        <span>${esc(bi(locale, step.ar, step.en))}</span>
      </li>`
        )
        .join('')}
    </ol>
  </section>`;

  const details = `<section class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'بياناتي', 'My details'))}</h2>
      <a class="btn btn-ghost btn-sm" href="/app/password">${esc(bi(locale, 'تغيير كلمة المرور', 'Change password'))}</a></div>
    <div class="detail-grid">
      <div class="detail"><span>${esc(bi(locale, 'الاسم', 'Name'))}</span><strong>${esc(user.fullName || '')}</strong></div>
      <div class="detail"><span>${esc(bi(locale, 'البريد', 'Email'))}</span><strong class="mono" dir="ltr">${esc(user.email || '')}</strong></div>
      <div class="detail"><span>${esc(bi(locale, 'عدد الأنظمة', 'Systems'))}</span><strong>${esc(String(systems.length))}</strong></div>
    </div>
  </section>`;

  const cards = systems.length
    ? systems
        .map((row) => {
          const state = chip(row);
          const left = daysLeft(row);
          const link = row.access_url || `/${row.slug}/app`;
          return `<article class="panel system-card">
        <div class="system-card-head">
          ${row.logo_url
            ? `<img class="system-logo" src="${attr(row.logo_url)}" alt="">`
            : `<span class="system-initial">${esc((row.display_name || row.name || 'Z').trim().charAt(0))}</span>`}
          <div class="system-card-title">
            <strong>${esc(row.name)}</strong>
            <span class="muted">${esc(locale === 'en' ? row.plan_name_en || '—' : row.plan_name_ar || '—')}</span>
          </div>
          <span class="badge ${state.tone}">${esc(bi(locale, state.ar, state.en))}</span>
        </div>
        <div class="system-card-link mono" dir="ltr">${esc(link)}</div>
        <div class="system-card-foot">
          <span class="muted">${left === null ? '' : esc(left <= 0 ? bi(locale, 'انتهى', 'Ended') : `${left} ${bi(locale, 'يوم باقي', 'days left')}`)}</span>
          <div class="row-actions">
            <a class="btn btn-secondary btn-sm" href="/${attr(row.slug)}/app">${esc(bi(locale, 'افتح', 'Open'))}</a>
            <button class="btn btn-ghost btn-sm" type="button" data-copy="${attr(link)}">${esc(bi(locale, 'انسخ الرابط', 'Copy link'))}</button>
          </div>
        </div>
      </article>`;
        })
        .join('')
    : `<section class="panel"><div class="empty">${esc(bi(locale, 'مفيش نظام على حسابك لسه. اطلب واحد من الكتالوج.', 'No system on your account yet. Request one from the catalogue.'))}</div></section>`;

  const catalogue = `<section class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الكتالوج', 'Catalogue'))}</h2>
      <a class="btn btn-ghost btn-sm" href="/pricing">${esc(bi(locale, 'كل الباقات والأسعار', 'All plans and prices'))}</a></div>
    <div class="catalogue-grid">
      ${CATALOGUE.map((item) => {
        const count = plans.filter((plan) => plan.system === item.system).length;
        return `<article class="catalogue-card">
        <strong>${esc(bi(locale, item.ar, item.en))}</strong>
        <span class="muted">${esc(bi(locale, item.descAr, item.descEn))}</span>
        <span class="badge badge-muted">${esc(`${count} ${bi(locale, 'باقة', 'plans')}`)}</span>
        <a class="btn btn-primary btn-sm" href="/register?system=${attr(item.system)}">${esc(bi(locale, 'اطلب', 'Request'))}</a>
      </article>`;
      }).join('')}
    </div>
  </section>`;

  const invoiceRows = invoices.map((invoice) => [
    `<span class="mono">${esc(invoice.number)}</span>`,
    esc(invoice.tenant_name || ''),
    esc(date(invoice.issued_at, locale)),
    esc(money(invoice.total, invoice.currency)),
    `<span class="badge ${invoice.status === 'paid' ? 'badge-ok' : invoice.status === 'open' ? 'badge-warn' : 'badge-muted'}">${esc(invoice.status)}</span>`
  ]);
  const invoicesPanel = `<section class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'آخر الفواتير', 'Last invoices'))}</h2></div>
    ${table({
      columns: [
        { label: bi(locale, 'الفاتورة', 'Invoice') },
        { label: bi(locale, 'النظام', 'System') },
        { label: bi(locale, 'التاريخ', 'Date') },
        { label: bi(locale, 'الإجمالي', 'Total'), align: 'end' },
        { label: bi(locale, 'الحالة', 'Status') }
      ],
      rows: invoiceRows,
      empty: bi(locale, 'مفيش فواتير لسه.', 'No invoices yet.')
    })}
  </section>`;

  const body = `<div class="account-grid">${checklist}${details}</div>
  <h2 class="section-title">${esc(bi(locale, 'أنظمتي', 'My systems'))}</h2>
  <div class="systems-grid">${cards}</div>
  ${catalogue}
  ${invoicesPanel}`;

  return page(ctx, { title: bi(locale, 'حسابي', 'My account'), active: 'account', body });
}

module.exports = { accountHome, clientAccount };
