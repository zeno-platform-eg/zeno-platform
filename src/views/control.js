'use strict';
const { actionLabel } = require('../core/auditLabels');
/** ZENO Control pages (platform administration, §3–§8). */
const L = require('./layout');
const { esc, attr, shell, table, field, badge, money, cycleLabel, date, dateTime, statCard, csrfInput, filterBar, ICONS } = L;
const { t, bi, systemLabel } = require('../core/i18n');
const { tenantPath, tenantLoginPath } = require('../core/tenant-paths');

function nav(locale, counts = {}) {
  return [
    { key: 'dashboard', href: '/control', label: t(locale, 'nav.dashboard'), icon: ICONS.grid },
    {
      key: 'registrations',
      href: '/control/registrations',
      label: `${t(locale, 'nav.registrations')}${counts.pending ? ` (${counts.pending})` : ''}`,
      icon: ICONS.inbox
    },
    { key: 'clients', href: '/control/clients', label: `${bi(locale, 'العملاء', 'Clients')}${counts.clients ? ` (${counts.clients})` : ''}`, icon: ICONS.users },
    { key: 'leads', href: '/control/leads', label: `${bi(locale, 'طلبات العملاء', 'Client requests')}${counts.leads ? ` (${counts.leads})` : ''}`, icon: ICONS.inbox },
    { key: 'tenants', href: '/control/tenants', label: bi(locale, 'المتاجر', 'Merchants'), icon: ICONS.building },
    { key: 'plans', href: '/control/plans', label: t(locale, 'nav.plans'), icon: ICONS.tag },
    { key: 'billing', href: '/control/billing', label: t(locale, 'nav.billing'), icon: ICONS.card },
    { key: 'money', href: '/control/money', label: bi(locale, 'الفلوس', 'Money'), icon: ICONS.card },
    { key: 'systems', href: '/control/systems', label: bi(locale, 'الأنظمة', 'Systems'), icon: ICONS.grid },
    { key: 'audit', href: '/control/audit', label: t(locale, 'nav.audit'), icon: ICONS.shield },
    { key: 'settings', href: '/control/settings', label: t(locale, 'nav.settings'), icon: ICONS.settings },
    { key: 'profile', href: '/control/profile', label: t(locale, 'nav.profile'), icon: ICONS.user }
  ];
}

function page(ctx, { title, active, body, subtitle = '', actions = '' }) {
  return shell({
    locale: ctx.locale,
    title,
    brand: ctx.brand,
    user: ctx.user,
    nav: nav(ctx.locale, ctx.counts),
    active,
    csrf: ctx.csrf,
    flash: ctx.flash,
    body,
    subtitle,
    actions,
    surface: 'control'
  });
}

/** The owner's support desk: open tickets and the thread he answers in. */
function supportList(ctx, { tickets = [], status = 'open' }) {
  const locale = ctx.locale;
  const rows = tickets.length
    ? `<div class="table-wrap"><table class="table"><thead><tr>
        <th>${esc(bi(locale, 'العميل', 'Tenant'))}</th><th>${esc(bi(locale, 'الموضوع', 'Subject'))}</th>
        <th>${esc(bi(locale, 'الرسائل', 'Messages'))}</th><th>${esc(bi(locale, 'آخر تحديث', 'Updated'))}</th><th></th>
      </tr></thead><tbody>${tickets.map((t) => `<tr>
        <td>${esc(t.tenant_name || '—')}</td>
        <td>${esc(t.subject)}</td>
        <td>${esc(String(t.messages))}</td>
        <td>${esc(dateTime(t.updated_at, locale))}</td>
        <td><a class="btn btn-secondary btn-sm" href="/control/support/${attr(t.id)}">${esc(bi(locale, 'افتح', 'Open'))}</a></td>
      </tr>`).join('')}</tbody></table></div>`
    : `<div class="empty">${esc(bi(locale, 'مفيش تذاكر في الحالة دي.', 'No tickets in this state.'))}</div>`;
  return page(ctx, {
    title: bi(locale, 'الدعم', 'Support'),
    active: 'support',
    subtitle: esc(bi(locale, 'تذاكر العملاء', 'Merchant tickets')),
    body: `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'التذاكر', 'Tickets'))}</h2>
      <span class="muted">${status === 'answered' ? esc(bi(locale, 'متردود عليها', 'Answered')) : esc(bi(locale, 'مفتوحة', 'Open'))}</span></div>${rows}</div>`
  });
}

function supportThread(ctx, { thread, tenant }) {
  const locale = ctx.locale;
  const { ticket, messages } = thread;
  const bubbles = messages.map((m) => `<div class="panel"><div class="panel-head"><h2>${esc(m.author === 'owner' ? bi(locale, 'أنت', 'You') : (m.author_name || bi(locale, 'التاجر', 'Merchant')))}</h2><span class="muted">${esc(dateTime(m.created_at, locale))}</span></div><p>${esc(m.body)}</p></div>`).join('');
  return page(ctx, {
    title: ticket.subject,
    active: 'support',
    subtitle: esc(tenant ? tenant.name : ''),
    body: `${bubbles}
    <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'رد', 'Reply'))}</h2></div>
      <form method="post" action="/control/support/${attr(ticket.id)}">
        <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
        <textarea class="input" name="body" rows="3" required></textarea>
        <button class="btn btn-primary" type="submit">${esc(bi(locale, 'ابعت الرد', 'Send the reply'))}</button>
      </form>
    </div>
    <p><a class="btn btn-secondary" href="/control/support">${esc(bi(locale, 'رجوع', 'Back'))}</a></p>`
  });
}

function dashboard(ctx, m) {
  const locale = ctx.locale;
  const stats = `<div class="stats">
    ${statCard({ label: t(locale, 'nav.registrations'), value: m.registrationsPending, hint: bi(locale, 'قيد المراجعة', 'awaiting review'), tone: m.registrationsPending ? 'warn' : '' })}
    ${statCard({ label: bi(locale, 'عملاء نشطين', 'Active tenants'), value: m.tenantsActive, hint: `${m.tenantsTotal} ${bi(locale, 'إجمالي', 'total')}` })}
    ${statCard({ label: bi(locale, 'اشتراكات مدفوعة', 'Paid subscriptions'), value: m.subscriptionsActive })}
    ${statCard({ label: bi(locale, 'تجارب نشطة', 'Active trials'), value: m.subscriptionsTrial, hint: `${m.trialsExpiringSoon} ${bi(locale, 'بتنتهي خلال ٧ أيام', 'ending within 7 days')}`, tone: m.trialsExpiringSoon ? 'warn' : '' })}
    ${statCard({ label: bi(locale, 'إيراد شهري متكرر', 'MRR'), value: money(m.mrr), hint: `${bi(locale, 'سنوي', 'annual')}: ${money(m.arr)}` })}
    ${statCard({ label: bi(locale, 'موقوف', 'Suspended'), value: m.tenantsSuspended, tone: m.tenantsSuspended ? 'danger' : '' })}
    ${statCard({ label: bi(locale, 'معدل تحويل التجربة', 'Trial conversion'), value: `${m.trialConversion}%` })}
    ${statCard({ label: bi(locale, 'مستخدمين', 'Users'), value: m.users, hint: `${m.platformUsers} ${bi(locale, 'فريق المنصة', 'platform staff')}` })}
  </div>`;

  // The platform's own trade, across every merchant on it.
  const store = m.store || {};
  const storeSection = `<section class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'أرقام المتاجر على المنصة', 'The stores on the platform'))}</h2></div>
    <div class="stats">
      ${statCard({ label: bi(locale, 'إجمالي الطلبات', 'Total orders'), value: Number(store.orders || 0), hint: `${Number(store.tenantsWithOrders || 0)} ${bi(locale, 'متجر عليه طلبات', 'stores with orders')}` })}
      ${statCard({ label: bi(locale, 'تم التسليم', 'Delivered'), value: Number(store.delivered || 0) })}
      ${statCard({ label: bi(locale, 'إجمالي المبيعات', 'Total sales'), value: money(Number(store.sales || 0)) })}
      ${statCard({ label: bi(locale, 'المنتجات', 'Products'), value: Number(store.products || 0) })}
    </div>
  </section>`;

  const recentRegs = table({
    columns: [
      { label: bi(locale, 'الشركة', 'Company') },
      { label: bi(locale, 'النظام', 'System') },
      { label: t(locale, 'label.status') },
      { label: t(locale, 'label.created') },
      { label: '', align: 'end' }
    ],
    rows: m.recentRegistrations.map((r) => [
      `<strong>${esc(r.company_name)}</strong><br><span class="muted mono">${esc(r.reference)}</span>`,
      esc(systemLabel(locale, r.requested_system)),
      badge(locale, r.status),
      esc(dateTime(r.created_at, locale)),
      `<a class="btn btn-secondary btn-sm" href="/control/registrations/${attr(r.id)}">${esc(t(locale, 'btn.view'))}</a>`
    ]),
    empty: t(locale, 'empty.registrations')
  });

  const planMix = m.planMix.length
    ? `<ul class="timeline">${m.planMix
        .map(
          (row) =>
            `<li><strong>${esc(systemLabel(locale, row.system))}</strong><time>${row.c} ${esc(bi(locale, 'اشتراك', 'subscription(s)'))}</time></li>`
        )
        .join('')}</ul>`
    : `<div class="empty">${esc(bi(locale, 'مفيش اشتراكات نشطة بعد.', 'No active subscriptions yet.'))}</div>`;

  const auditList = m.recentAudit.length
    ? `<ul class="timeline">${m.recentAudit
        .map(
          (a) =>
            `<li><strong>${esc(actionLabel(locale, a.action))}</strong><time>${esc(dateTime(a.ts, locale))} · ${esc(a.actor_label || bi(locale, 'زائر', 'visitor'))}</time></li>`
        )
        .join('')}</ul>`
    : `<div class="empty">${esc(t(locale, 'empty.audit'))}</div>`;

  const healthWord = (v) => {
    const key = String(v || '').toLowerCase();
    if (key === 'ok' || key === 'healthy' || key === 'up') return bi(locale, 'سليمة', 'healthy');
    if (key === 'configured') return bi(locale, 'مُهيأ', 'configured');
    if (key === 'not configured' || key === 'none') return bi(locale, 'غير مُهيأ', 'not configured');
    return bi(locale, 'تحتاج مراجعة', 'needs review');
  };
  // The module backfill runs on every boot and is never allowed to stop it, so
  // its last run is read here rather than looked for in a log.
  const backfill = m.systemHealth.moduleBackfill;
  const backfillLine = !backfill
    ? bi(locale, 'لسه ما اشتغلتش', 'not run yet')
    : backfill.ok
      ? bi(locale, `آخر تشغيل تمام: ${backfill.granted || 0} حساب`, `last run finished: ${backfill.granted || 0} tenant(s)`)
      : bi(
          locale,
          `آخر تشغيل فشل${(backfill.failed || []).length ? ` (${(backfill.failed || []).map((row) => row.tenant).join('، ')})` : ''}: ${backfill.error || ((backfill.failed || [])[0] || {}).error || 'شوف السجل'}`,
          `last run failed${(backfill.failed || []).length ? ` (${(backfill.failed || []).map((row) => row.tenant).join(', ')})` : ''}: ${backfill.error || ((backfill.failed || [])[0] || {}).error || 'see the log'}`
        );
  const health = `<div class="kv"><span>${esc(bi(locale, 'قاعدة البيانات', 'Database'))}</span><strong>${esc(healthWord(m.systemHealth.database))}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'الهجرات المطبقة', 'Migrations applied'))}</span><strong>${m.systemHealth.migrations}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'بريد المعاملات', 'Transactional email'))}</span><strong>${esc(healthWord(m.systemHealth.emailProvider === 'configured' ? 'configured' : 'none'))}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'النسخ الاحتياطي', 'Backups'))}</span><strong>${esc(healthWord(m.systemHealth.backups))}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'تعبئة الوحدات', 'Module backfill'))}</span><strong>${esc(backfillLine)}</strong></div>`;

  // The landing opens on the numbers he checks first, then one flat tab per
  // question, each answered across every tenant instead of tenant by tenant.
  const attention = m.attention || { expiring: [], unpaid: [], failedDatabases: [] };
  const tab = ['expiring', 'unpaid', 'failed'].includes(m.tab) ? m.tab : 'expiring';
  const tiles = `<div class="stats stats-5">
    ${statCard({ label: bi(locale, 'العملاء', 'Customers'), value: m.tenantsTotal, hint: `${m.tenantsActive} ${bi(locale, 'نشط', 'active')}` })}
    ${statCard({ label: bi(locale, 'اشتراكات نشطة', 'Active subscriptions'), value: m.subscriptionsActive })}
    ${statCard({ label: bi(locale, 'قربت تنتهي', 'Ending soon'), value: attention.expiring.length, hint: bi(locale, 'خلال ٧ أيام', 'within 7 days'), tone: attention.expiring.length ? 'warn' : '' })}
    ${statCard({ label: bi(locale, 'غير مدفوعة', 'Unpaid'), value: attention.unpaid.length, tone: attention.unpaid.length ? 'warn' : '' })}
    ${statCard({ label: bi(locale, 'قواعد بيانات فاشلة', 'Failed databases'), value: attention.failedDatabases.length, tone: attention.failedDatabases.length ? 'danger' : '' })}
  </div>`;

  const tabLink = (key, label, count) =>
    `<a class="${tab === key ? 'is-active' : ''}" href="/control?tab=${key}">${esc(label)}${count ? ` <span class="badge badge-muted">${esc(String(count))}</span>` : ''}</a>`;

  const expiringRows = attention.expiring.map((row) => [
    `<strong>${esc(row.name)}</strong><br><span class="muted mono">${esc(row.slug)}</span>`,
    esc(locale === 'en' ? row.name_en || '—' : row.name_ar || '—'),
    badge(locale, row.status),
    esc(date(row.trial_ends_at || row.current_period_end, locale)),
    row.owner_phone
      ? `<a class="mono" dir="ltr" href="https://wa.me/${attr(String(row.owner_phone).replace(/[^0-9]/g, ''))}" target="_blank" rel="noopener">${esc(row.owner_phone)}</a>`
      : esc('—'),
    `<a class="btn btn-secondary btn-sm" href="/control/tenants/${attr(row.id)}">${esc(t(locale, 'btn.view'))}</a>`
  ]);
  const unpaidRows = attention.unpaid.map((row) => [
    `<span class="mono">${esc(row.number)}</span>`,
    esc(row.tenant_name || ''),
    esc(date(row.issued_at, locale)),
    esc(money(row.total, row.currency)),
    `<span class="badge badge-warn">${esc(row.status)}</span>`,
    `<a class="btn btn-secondary btn-sm" href="/control/billing/${attr(row.tenant_id)}">${esc(t(locale, 'btn.view'))}</a>`
  ]);
  const failedRows = attention.failedDatabases.map((row) => [
    `<strong>${esc(row.name)}</strong><br><span class="muted mono">${esc(row.slug)}</span>`,
    `<span class="badge badge-danger">${esc(row.status)}</span>`,
    esc(row.last_checked_at ? dateTime(row.last_checked_at, locale) : '—'),
    `<a class="btn btn-secondary btn-sm" href="/control/tenants/${attr(row.id)}">${esc(t(locale, 'btn.view'))}</a>`
  ]);

  const tabBody = {
    expiring: table({
      columns: [
        { label: bi(locale, 'العميل', 'Customer') },
        { label: t(locale, 'label.plan') },
        { label: t(locale, 'label.status') },
        { label: bi(locale, 'ينتهي', 'Ends') },
        { label: bi(locale, 'واتساب', 'WhatsApp') },
        { label: '', align: 'end' }
      ],
      rows: expiringRows,
      empty: bi(locale, 'مفيش اشتراك قريب ينتهي.', 'Nothing is ending soon.')
    }),
    unpaid: table({
      columns: [
        { label: bi(locale, 'الفاتورة', 'Invoice') },
        { label: bi(locale, 'العميل', 'Customer') },
        { label: bi(locale, 'التاريخ', 'Date') },
        { label: bi(locale, 'الإجمالي', 'Total'), align: 'end' },
        { label: t(locale, 'label.status') },
        { label: '', align: 'end' }
      ],
      rows: unpaidRows,
      empty: bi(locale, 'مفيش فواتير غير مدفوعة.', 'No unpaid invoices.')
    }),
    failed: table({
      columns: [
        { label: bi(locale, 'العميل', 'Customer') },
        { label: t(locale, 'label.status') },
        { label: bi(locale, 'آخر تحقق', 'Last check') },
        { label: '', align: 'end' }
      ],
      rows: failedRows,
      empty: bi(locale, 'كل قواعد البيانات سليمة.', 'Every database checked out.')
    })
  }[tab];

  const tabsSection = `<section class="panel">
    <div class="tabs">
      ${tabLink('expiring', bi(locale, 'قربت تنتهي', 'Ending soon'), attention.expiring.length)}
      ${tabLink('unpaid', bi(locale, 'غير مدفوعة', 'Unpaid'), attention.unpaid.length)}
      ${tabLink('failed', bi(locale, 'قواعد بيانات فاشلة', 'Failed databases'), attention.failedDatabases.length)}
    </div>
    ${tabBody}
  </section>`;

  const body = `${tiles}${tabsSection}${stats}
  ${storeSection}
  <div class="two-col">
    <div>
      <div class="panel">
        <div class="panel-head">
          <h2>${esc(bi(locale, 'أحدث طلبات التسجيل', 'Latest registration requests'))}</h2>
          <a class="btn btn-secondary btn-sm" href="/control/registrations">${esc(bi(locale, 'الكل', 'All'))}</a>
        </div>
        ${recentRegs}
      </div>
      <div class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'أحدث النشاط', 'Recent activity'))}</h2><a class="btn btn-ghost btn-sm" href="/control/audit">${esc(t(locale, 'nav.audit'))}</a></div>
        ${auditList}
      </div>
    </div>
    <div>
      <div class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'توزيع الباقات', 'Subscription mix'))}</h2></div>
        ${planMix}
      </div>
      <div class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'صحة النظام', 'System health'))}</h2></div>
        ${health}
      </div>
      <div class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'ملخص', 'Snapshot'))}</h2></div>
        <div class="kv"><span>${esc(bi(locale, 'اشتراكات منتهية', 'Expired subscriptions'))}</span><strong>${m.subscriptionsExpired}</strong></div>
        <div class="kv"><span>${esc(bi(locale, 'تجارب منتهية', 'Expired trials'))}</span><strong>${m.subscriptionsExpired}</strong></div>
      </div>
    </div>
  </div>`;
  // What needs his hand today, each row with the WhatsApp message ready to send.
  const renewals = Array.isArray(m.renewals) ? m.renewals : [];
  const waText = (row) => {
    const left = row.trial_ends_at || row.current_period_end
      ? Math.ceil((new Date(row.trial_ends_at || row.current_period_end).getTime() - Date.now()) / 86400000)
      : null;
    const tail = row.status === 'expired' || row.status === 'suspended' || (left !== null && left <= 0)
      ? 'اشتراكك عندنا انتهى، وبياناتك كلها محفوظة. تحب نجدده ونفتح الحساب تاني؟'
      : `فاضل ${left} يوم على نهاية اشتراكك. تحب نجدده قبل ما يقف؟`;
    return `أهلاً ${row.owner_name || ''}، أنا من زينو بخصوص ${row.name}. ${tail}`;
  };
  const renewalSection = renewals.length
    ? `<section class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'اشتراكات محتاجة متابعة', 'Subscriptions to chase'))}</h2><span class="badge badge-warn">${esc(String(renewals.length))}</span></div>
        <div class="table-wrap"><table class="table">
          <thead><tr>
            <th>${esc(bi(locale, 'العميل', 'Tenant'))}</th>
            <th>${esc(bi(locale, 'المالك', 'Owner'))}</th>
            <th>${esc(bi(locale, 'ينتهي في', 'Ends'))}</th>
            <th>${esc(bi(locale, 'الحالة', 'State'))}</th>
            <th></th>
          </tr></thead>
          <tbody>${renewals.map((row) => {
            const end = row.trial_ends_at || row.current_period_end;
            const left = end ? Math.ceil((new Date(end).getTime() - Date.now()) / 86400000) : null;
            const phone = String(row.owner_phone || '').replace(/[^0-9]/g, '');
            const link = phone
              ? `<a class="btn btn-primary btn-sm" target="_blank" rel="noopener" href="https://wa.me/${attr(phone)}?text=${attr(encodeURIComponent(waText(row)))}">${esc(bi(locale, 'كلّمه على واتساب', 'Message on WhatsApp'))}</a>`
              : `<span class="muted">${esc(bi(locale, 'مفيش رقم', 'No number'))}</span>`;
            return `<tr>
              <td><a href="/control/tenants/${attr(row.id)}">${esc(row.name)}</a></td>
              <td>${esc(row.owner_name || '—')}</td>
              <td>${end ? esc(date(end, locale)) : '—'}</td>
              <td>${left === null ? esc('—') : left <= 0 ? `<span class="badge badge-danger">${esc(bi(locale, 'منتهي', 'Ended'))}</span>` : `<span class="badge ${left <= 3 ? 'badge-warn' : 'badge-muted'}">${esc(`${left} ${bi(locale, 'يوم', 'days')}`)}</span>`}</td>
              <td>${link}</td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>
      </section>`
    : '';
  const fullBody = `${renewalSection}${body}`;
  return page(ctx, { title: t(ctx.locale, 'nav.dashboard'), active: 'dashboard', body: fullBody, subtitle: esc(bi(ctx.locale, 'أرقام حقيقية من قاعدة البيانات', 'Real numbers from the database')) });
}

function registrations(ctx, { rows, total, page: current, pages, status, q, counts, filters = {}, saved = [] }) {
  const locale = ctx.locale;
  const tabs = [
    ['all', bi(locale, 'الكل', 'All')],
    ['pending', bi(locale, 'قيد المراجعة', 'Pending')],
    ['info_requested', bi(locale, 'محتاج معلومات', 'Info requested')],
    ['approved', bi(locale, 'تمت الموافقة', 'Approved')],
    ['rejected', bi(locale, 'مرفوض', 'Rejected')]
  ]
    .map(([key, label]) => `<a class="${status === key ? 'is-active' : ''}" href="/control/registrations?status=${key}${q ? `&q=${encodeURIComponent(q)}` : ''}">${esc(label)}</a>`)
    .join('');

  const list = table({
    columns: [
      { label: bi(locale, 'رقم الطلب', 'Reference') },
      { label: bi(locale, 'الشركة / مقدم الطلب', 'Company / applicant') },
      { label: bi(locale, 'النظام', 'System') },
      { label: bi(locale, 'المدينة', 'City') },
      { label: t(locale, 'label.created') },
      { label: t(locale, 'label.status') },
      { label: '', align: 'end' }
    ],
    rows: rows.map((r) => [
      `<span class="mono">${esc(r.reference)}</span>`,
      `<strong>${esc(r.company_name)}</strong>${r.review_note && String(r.review_note).startsWith('بيانات تجريبية') ? ` <span class="badge badge-warn">${esc(bi(locale, 'بيانات تجريبية', 'Demo data'))}</span>` : ''}<br><span class="muted">${esc(r.full_name)} · ${esc(r.email)}</span>`,
      esc(systemLabel(locale, r.requested_system)),
      esc(r.city),
      esc(date(r.created_at, locale)),
      badge(locale, r.status),
      `<a class="btn btn-secondary btn-sm" href="/control/registrations/${attr(r.id)}">${esc(bi(locale, 'مراجعة', 'Review'))}</a>`
    ]),
    empty: t(locale, 'empty.registrations')
  });

  const body = `<div class="panel">
    <div class="tabs">${tabs}</div>
    ${filterBar({
      locale,
      action: '/control/registrations',
      resource: 'registrations',
      csrf: ctx.csrf,
      filters: { status, q, from: filters.from, to: filters.to, system: filters.system },
      saved,
      fields: [
        { name: 'q', type: 'search', label: bi(locale, 'ابحث بالشركة أو البريد أو رقم الطلب', 'Search company, email or reference'), value: q },
        {
          name: 'system',
          type: 'select',
          label: bi(locale, 'النظام', 'System'),
          value: filters.system,
          options: [
            { value: '', label: bi(locale, 'كل الأنظمة', 'All systems') },
            ...['store', 'seller', 'ship', 'business', 'business_pro', 'enterprise'].map((k) => ({ value: k, label: systemLabel(locale, k) }))
          ]
        },
        { name: 'from', type: 'date', label: bi(locale, 'من', 'From'), value: filters.from },
        { name: 'to', type: 'date', label: bi(locale, 'إلى', 'To'), value: filters.to }
      ]
    })}
    <span class="muted">${total} ${esc(bi(locale, 'طلب', 'request(s)'))}</span>
    ${list}
    ${pager(locale, current, pages, (p) => `/control/registrations?status=${status}&q=${encodeURIComponent(q)}&page=${p}`)}
  </div>`;
  return page(ctx, { title: t(ctx.locale, 'nav.registrations'), active: 'registrations', body });
}

function pager(locale, current, pages, href) {
  if (pages <= 1) return '';
  const links = [];
  for (let p = 1; p <= pages; p += 1) {
    links.push(
      p === current
        ? `<span class="is-current">${p}</span>`
        : `<a href="${attr(href(p))}">${p}</a>`
    );
  }
  return `<div class="pager">${links.join('')}</div>`;
}

/**
 * The two tiers of a system, side by side, with what each one actually gives.
 *
 * A Founder approving a client is choosing between these two packages, and the
 * difference used to live only in the pricing table he could not see from the
 * approval screen. The numbers come from plan_features, so the card can never
 * promise an allowance the plan does not carry.
 */
const planCompareRows = require('./planCompare');

/**
 * The two tiers of a system, side by side, with what each one actually gives.
 *
 * A Founder approving a client is choosing between these two packages, and the
 * difference used to live only in the pricing table he could not see from the
 * approval screen. The rows come from plan_features and only the allowances the
 * two packages differ on are drawn, so a store comparison shows its ceilings and
 * a shipping comparison shows what Pro opens for shipping.
 */
function planCompare(ctx, { plans, system, locale }) {
  const tiers = planCompareRows.tiersFor(plans, system);
  if (tiers.length < 2) return '';
  const rows = planCompareRows.rowsFor(tiers[0], tiers[1], locale);
  if (!rows.length) return '';
  const body = rows
    .map((row) => `<tr><td><span>${esc(row.label)}</span></td><td><strong>${esc(row.first.text)}</strong></td><td><strong>${esc(row.second.text)}</strong></td></tr>`)
    .join('');
  const firstName = locale === 'en' ? tiers[0].name_en : tiers[0].name_ar;
  const secondName = locale === 'en' ? tiers[1].name_en : tiers[1].name_ar;
  // On a phone the two plan columns do not fit side by side without scrolling,
  // and a comparison nobody can see whole is not a comparison: the same numbers
  // are listed under each other, one line per thing counted.
  const compact = rows
    .map(
      (row) => `<li>
        <span class="plan-compare-label">${esc(row.label)}</span>
        <span class="plan-compare-pair"><em>${esc(firstName)}</em> ${esc(row.first.text)}</span>
        <span class="plan-compare-pair"><em>${esc(secondName)}</em> ${esc(row.second.text)}</span>
      </li>`
    )
    .join('');
  return `<div class="plan-compare" data-compare-system="${attr(system)}">
      <div class="plan-compare-head">${esc(bi(locale, 'الفرق بين الباقتين', 'What the two packages give'))}</div>
      <div class="table-wrap"><table class="table plan-compare-table">
        <thead><tr>
          <th>${esc(bi(locale, 'اللي بتاخده', 'What you get'))}</th>
          <th>${esc(firstName)}</th>
          <th>${esc(secondName)}</th>
        </tr></thead>
        <tbody>${body}</tbody>
      </table></div>
      <ul class="plan-compare-list">${compact}</ul>
    </div>`;
}

function registrationDetail(ctx, { request, plans, defaults, accessOptions = [], database = null, takenSlugs = [], reservedSlugs = [], prospectiveSlug = '' }) {
  const locale = ctx.locale;
  const reviewable = ['pending', 'info_requested'].includes(request.status);
  const planOptions = plans.map((p) => ({
    value: p.code,
    label: `${locale === 'en' ? p.name_en : p.name_ar} — ${money(p.price_monthly, p.currency)}/${bi(locale, 'شهر', 'mo')}`
  }));
  // The composite plans are one family, so the filter on the plan list is the
  // same rule the server applies when it validates the approval.
  const planFamily = planCompareRows.familyOf;
  const links = {};
  for (const option of accessOptions) links[option.key] = option;
  const logoUpload = `<div class="upload-field field" data-upload data-action="/control/registrations/${attr(request.id)}/logo">
    <span class="field-label">${esc(bi(locale, 'لوجو المتجر', 'Store logo'))}</span>
    <div class="upload-row">
      <img class="upload-preview upload-empty" data-upload-preview data-empty="1" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="">
      <div class="upload-actions">
        <input type="hidden" name="logo_url" value="" data-upload-value>
        <input type="hidden" value="${attr(ctx.csrf || '')}" data-upload-csrf>
        <label class="file-btn">
          <input type="file" class="file-native" accept="image/png,image/jpeg,image/webp" data-upload-input>
          <span class="file-btn-text">${esc(bi(locale, 'اختر صورة', 'Choose a picture'))}</span>
        </label>
        <span class="file-name" data-upload-name>${esc(bi(locale, 'مفيش ملف مختار', 'No file chosen'))}</span>
        <span class="upload-status" data-upload-status>${esc(bi(locale, 'PNG أو JPG أو WebP، لحد ٦ ميجا.', 'PNG, JPG or WebP, up to 6 MB.'))}</span>
      </div>
    </div>
  </div>`;

  const info = `<div class="detail-grid">
    <div class="detail"><span>${esc(bi(locale, 'الشركة', 'Company'))}</span><strong>${esc(request.company_name)}</strong></div>
    <div class="detail"><span>${esc(bi(locale, 'مقدم الطلب', 'Applicant'))}</span><strong>${esc(request.full_name)}</strong></div>
    <div class="detail"><span>${esc(t(locale, 'label.email'))}</span><strong>${esc(request.email)}</strong></div>
    <div class="detail"><span>${esc(t(locale, 'label.phone'))}</span><strong class="mono">${esc(request.phone)}</strong></div>
    <div class="detail"><span>${esc(t(locale, 'label.requested_system'))}</span><strong>${esc(systemLabel(locale, request.requested_system))}</strong></div>
    <div class="detail"><span>${esc(t(locale, 'label.business_activity'))}</span><strong>${esc(request.business_activity)}</strong></div>
    <div class="detail"><span>${esc(bi(locale, 'المدينة', 'City'))}</span><strong>${esc(request.city)} · ${esc(request.country)}</strong></div>
    <div class="detail"><span>${esc(t(locale, 'label.created'))}</span><strong>${esc(dateTime(request.created_at, locale))}</strong></div>
    <div class="detail"><span>${esc(t(locale, 'label.status'))}</span><strong>${badge(locale, request.status)}</strong></div>
  </div>
  ${request.business_description ? `<div class="detail u-3"><span>${esc(t(locale, 'label.business_description'))}</span><strong>${esc(request.business_description)}</strong></div>` : ''}
  ${request.review_note ? `<div class="alert alert-warn u-7">${esc(request.review_note)}</div>` : ''}`;

  // «قاعدة بيانات العميل»: the client gets his own Supabase project, and the
  // link is made here, before approval. The screen says which project in words,
  // or says plainly that there is none and why that stops the approval.
  const dbLink = database || { ready: false, project_ref: null, project_name: null, projects: [] };
  const databasePanel = `<div class="panel tenant-card" id="database">
    <div class="panel-head"><h3>${esc(bi(locale, 'قاعدة بيانات العميل', "The client's database"))}</h3>
      <span class="badge ${dbLink.ready ? 'badge-ok' : 'badge-muted'}">${esc(
        dbLink.ready ? bi(locale, 'مربوطة', 'Linked') : bi(locale, 'مش مربوطة', 'Not linked')
      )}</span></div>
    ${
      dbLink.ready
        ? `<p class="muted">${esc(
            bi(
              locale,
              `العميل ده هيتعمل على مشروعه هو على Supabase${dbLink.project_name ? `: ${dbLink.project_name}` : ''}، ومش على قاعدة المنصة.`,
              `This client will be created on his own Supabase project${dbLink.project_name ? `: ${dbLink.project_name}` : ''}, not on the platform database.`
            )
          )}</p>`
        : `<p class="muted">${esc(
            bi(
              locale,
              'مفيش عميل بيتسجل قبل ما يتحدد مشروعه على Supabase. اضغط «ربط Supabase»، وافق بحسابك مرة واحدة، واختار المشروع اللي عملته للعميل ده — وبعدها الموافقة بتفتح.',
              'No client is approved before his Supabase project is set. Press «Connect Supabase», approve once with your account, and pick the project you made for this client — approval opens after that.'
            )
          )}</p>
          <form method="post" action="/control/registrations/${attr(request.id)}/database/oauth/start" class="form-actions">
            ${csrfInput(ctx.csrf)}
            <button class="btn btn-primary" type="submit">${esc(bi(locale, 'ربط Supabase', 'Connect Supabase'))}</button>
          </form>`
    }
    ${
      !dbLink.ready && dbLink.projects && dbLink.projects.length
        ? `<form method="post" action="/control/registrations/${attr(request.id)}/database/project" class="form-grid">
            ${csrfInput(ctx.csrf)}
            <label class="field span-2"><span class="field-label">${esc(bi(locale, 'المشروع', 'Project'))}</span>
              <select class="input" name="ref">
                ${dbLink.projects.map((p) => `<option value="${attr(p.ref)}">${esc(`${p.name || p.ref} — ${p.ref}`)}</option>`).join('')}
              </select>
            </label>
            <div class="form-actions span-2"><button class="btn btn-secondary" type="submit">${esc(bi(locale, 'أكمل الربط', 'Finish the link'))}</button></div>
          </form>`
        : ''
    }
  </div>`;

  const approveForm = reviewable
    ? `${databasePanel}<form method="post" action="/control/registrations/${attr(request.id)}/approve" class="panel" data-approval-form data-links="${attr(JSON.stringify(links))}" data-slug-base="${attr(prospectiveSlug)}" data-taken="${attr(JSON.stringify(takenSlugs || []))}" data-reserved="${attr(JSON.stringify(reservedSlugs || []))}">
        ${csrfInput(ctx.csrf)}
        <div class="panel-head"><h2>${esc(bi(locale, 'الموافقة وإنشاء الحساب', 'Approve and create the tenant'))}</h2></div>
        <p class="muted">${esc(bi(locale, 'الموافقة بتنشئ العميل وحساب المالك والاشتراك والهوية في خطوة واحدة، والرابط اللي بيتسلم بيتحدد حسب النظام اللي تختاره.', 'Approval creates the tenant, the owner account, the subscription and the branding in one step, and the link the customer is handed follows the system you choose.'))}</p>
        <div class="form-grid">
          <label class="field"><span class="field-label">${esc(bi(locale, 'النظام المطلوب', 'The system being approved'))}</span>
            <select class="input" name="system" data-system-select>
              ${accessOptions.map((o) => `<option value="${attr(o.key)}"${o.key === defaults.system ? ' selected' : ''}>${esc(locale === 'en' ? o.labelEn : o.labelAr)}</option>`).join('')}
            </select>
            <span class="field-hint">${esc(bi(locale, 'الرابط بيتغير مع النظام، والباقة لازم تكون من نفس النظام.', 'The link follows this choice, and the plan has to belong to the same system.'))}</span>
          </label>
          ${field({ name: 'name', label: bi(locale, 'اسم المتجر', 'Store name'), value: request.company_name, required: true, hint: bi(locale, 'الاسم اللي هيظهر للعميل، ومنه بيتولد الرابط.', 'The name the customer sees; the address is built from it.'), locale })}
          <label class="field"><span class="field-label">${esc(bi(locale, 'الرابط', 'The address'))}</span>
            <input class="input" name="slug" dir="ltr" data-slug-input value="" autocomplete="off" spellcheck="false" placeholder="${attr(prospectiveSlug)}">
            <span class="field-hint">${esc(bi(locale, 'اكتبه بنفسك لو عايز: حروف إنجليزي صغيرة وأرقام وشرطة، مش مستخدم قبل كده، ومش اسم محجوز للنظام. سيّبه فاضي وأنا أطلّعه من اسم المتجر.', 'Type it yourself if you want: lowercase letters, numbers and dashes, not taken already, and not a name the platform reserves. Leave it empty and it is built from the store name.'))}</span>
            <span class="field-hint mono" dir="ltr" data-slug-address>${esc(links[defaults.system] ? links[defaults.system].path : '')}</span>
            <span class="field-error" data-slug-note hidden></span>
          </label>
          ${field({ name: 'owner_name', label: bi(locale, 'اسم صاحب الحساب', 'Owner name'), value: request.full_name, locale })}
          ${field({ name: 'owner_email', label: bi(locale, 'بريد الدخول', 'Sign-in email'), type: 'email', value: request.email, required: true, hint: bi(locale, 'ده اللي العميل بيدخل بيه.', 'This is what the customer signs in with.'), locale })}
          ${field({ name: 'password', label: bi(locale, 'كلمة المرور', 'Password'), value: '', hint: bi(locale, 'سيّبها فاضية وأنا أطلّع واحدة قوية وأعرضها لك مرة واحدة بعد الموافقة.', 'Leave it empty and I will generate a strong one and show it to you once after approval.'), locale })}
          <label class="field"><span class="field-label">${esc(t(locale, 'label.plan'))}</span>
            <select class="input" name="plan_code" data-plan-select>
              ${plans.map((p) => `<option value="${attr(p.code)}" data-system="${attr(planFamily(p.system))}"${p.code === defaults.planCode ? ' selected' : ''}>${esc(`${locale === 'en' ? p.name_en : p.name_ar} — ${money(p.price_monthly, p.currency)}/${bi(locale, 'شهر', 'mo')}`)}</option>`).join('')}
            </select>
          </label>
          <div class="span-2" data-plan-compare-host>
            ${Array.from(new Set(plans.map((p) => planFamily(p.system)))).map((family) => planCompare(ctx, { plans, system: family, locale })).join('')}
          </div>
          ${field({
            name: 'trial_mode',
            label: bi(locale, 'نوع الاشتراك', 'Subscription type'),
            type: 'select',
            value: defaults.trialMode,
            options: [
              { value: 'default', label: `${bi(locale, 'تجربة افتراضية', 'Default trial')} (${defaults.trialDefaultDays} ${bi(locale, 'يوم', 'days')})` },
              { value: 'custom', label: bi(locale, 'تجربة بمدة مخصصة', 'Trial, custom length') },
              { value: 'active', label: bi(locale, 'مدفوع — اشتراك شغال', 'Paid — running subscription') },
              { value: 'none', label: bi(locale, 'من غير تجربة ولا تفعيل', 'No trial, not activated') }
            ],
            locale
          })}
          ${field({ name: 'trial_days', label: bi(locale, 'أيام التجربة', 'Trial days'), type: 'number', value: '', hint: bi(locale, 'تُستخدم لو اخترت مدة مخصصة.', 'Used only for a custom trial.'), locale })}
          ${field({ name: 'months', label: bi(locale, 'مدة الاشتراك المدفوع (شهور)', 'Paid subscription length (months)'), type: 'number', value: '1', hint: bi(locale, 'تُستخدم لو اخترت «مدفوع».', 'Used only for a paid subscription.'), locale })}
          ${field({ name: 'amount', label: bi(locale, 'المبلغ المدفوع (ج.م)', 'Amount paid (EGP)'), type: 'number', value: '', hint: bi(locale, 'اتركه فاضي لو مش دافع، والنظام بياخد سعر الباقة.', 'Leave it empty when nothing was paid; the plan price is used.'), locale })}
          <div class="span-2">${field({ name: 'note', label: t(locale, 'label.note'), value: '', locale })}</div>
          <div class="span-2">${logoUpload}</div>
        </div>
        <div class="detail u-7"><span>${esc(bi(locale, 'الرابط اللي هيتسلم للعميل', 'The link the customer will be handed'))}</span><strong class="mono" dir="ltr" data-access-preview data-template="${attr((links[defaults.system] ? links[defaults.system].path : '').replace(prospectiveSlug, '{slug}'))}">${esc(links[defaults.system] ? links[defaults.system].path : '')}</strong><br><span class="muted" data-access-label>${esc(links[defaults.system] ? (locale === 'en' ? links[defaults.system].labelEn : links[defaults.system].labelAr) : '')}</span></div>
        <div class="form-actions">
          <button class="btn btn-primary" type="submit">${esc(t(locale, 'btn.approve'))}</button>
        </div>
      </form>
      <div class="two-col">
        <form method="post" action="/control/registrations/${attr(request.id)}/request-info" class="panel">
          ${csrfInput(ctx.csrf)}
          <div class="panel-head"><h2>${esc(bi(locale, 'طلب معلومات إضافية', 'Request more information'))}</h2></div>
          ${field({ name: 'note', label: t(locale, 'label.note'), type: 'textarea', required: true, locale })}
          <button class="btn btn-secondary" type="submit">${esc(t(locale, 'btn.request_info'))}</button>
        </form>
        <form method="post" action="/control/registrations/${attr(request.id)}/reject" class="panel">
          ${csrfInput(ctx.csrf)}
          <div class="panel-head"><h2>${esc(bi(locale, 'رفض الطلب', 'Reject the request'))}</h2></div>
          ${field({ name: 'note', label: t(locale, 'label.note'), type: 'textarea', required: true, locale })}
          <button class="btn btn-danger-soft" type="submit">${esc(t(locale, 'btn.reject'))}</button>
        </form>
      </div>`
    : `<div class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'نتيجة المراجعة', 'Review outcome'))}</h2></div>
        <div class="kv"><span>${esc(t(locale, 'label.status'))}</span><strong>${badge(locale, request.status)}</strong></div>
        <div class="kv"><span>${esc(bi(locale, 'تاريخ المراجعة', 'Reviewed at'))}</span><strong>${esc(dateTime(request.reviewed_at, locale))}</strong></div>
        ${request.tenant_id ? `<div class="form-actions"><a class="btn btn-primary" href="/control/tenants/${attr(request.tenant_id)}">${esc(bi(locale, 'فتح حساب العميل', 'Open the tenant'))}</a></div>` : ''}
      </div>`;

  const body = `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'بيانات الطلب', 'Request details'))}</h2><span class="mono muted">${esc(request.reference)}</span></div>${info}</div>
  ${approveForm}
  <a class="btn btn-ghost" href="/control/registrations">${esc(bi(locale, 'رجوع للطلبات', 'Back to requests'))}</a>`;
  return page(ctx, { title: `${bi(locale, 'طلب', 'Request')} ${request.reference}`, active: 'registrations', body });
}

function tenants(ctx, { rows, total, page: current, pages, status, q, filters = {}, saved = [], plans = [] }) {
  const locale = ctx.locale;
  const statusTabs = ['all', 'active', 'suspended', 'closed']
    .map((key) => `<a class="${status === key ? 'is-active' : ''}" href="/control/tenants?status=${key}">${esc(key === 'all' ? bi(locale, 'الكل', 'All') : t(locale, `status.${key}`))}</a>`)
    .join('');
  const list = table({
    columns: [
      { label: bi(locale, 'العميل', 'Tenant') },
      { label: bi(locale, 'المالك', 'Owner') },
      { label: t(locale, 'label.plan') },
      { label: t(locale, 'label.status') },
      { label: bi(locale, 'البداية', 'Start') },
      { label: bi(locale, 'ينتهي في', 'Ends') },
      { label: bi(locale, 'واتساب', 'WhatsApp') },
      { label: '', align: 'end' }
    ],
    rows: rows.map((r) => [
      `<strong>${esc(r.name)}</strong>${r.notes === 'demo' ? ` <span class="badge badge-warn">${esc(bi(locale, 'بيانات تجريبية', 'Demo data'))}</span>` : ''}<br><span class="muted mono">${esc(r.slug)}</span>`,
      `${esc(r.owner_name || '—')}<br><span class="muted">${esc(r.owner_email || '')}</span>`,
      `${esc(locale === 'en' ? r.plan_name_en || '—' : r.plan_name_ar || '—')}`,
      `${badge(locale, r.status)} ${r.sub_status ? badge(locale, r.sub_status) : ''}`,
      esc(r.sub_started_at ? date(r.sub_started_at, locale) : '—'),
      (() => {
        const end = r.trial_ends_at || r.current_period_end;
        if (!end) return esc('—');
        const left = Math.ceil((new Date(end).getTime() - Date.now()) / 86400000);
        const tone = left <= 0 ? 'badge-danger' : left <= 3 ? 'badge-warn' : 'badge-muted';
        const label = left <= 0
          ? bi(locale, 'منتهي', 'Ended')
          : `${left} ${bi(locale, 'يوم باقي', 'days left')}`;
        return `${esc(date(end, locale))}<br><span class="badge ${tone}">${esc(label)}</span>`;
      })(),
      r.owner_phone
        ? `<a class="mono" dir="ltr" href="https://wa.me/${attr(String(r.owner_phone).replace(/[^0-9]/g, ''))}?text=${attr(encodeURIComponent(`أهلاً ${r.owner_name || ''}، أنا من زينو بخصوص ${r.name}.`))}" target="_blank" rel="noopener">${esc(r.owner_phone)}</a>`
        : esc('—'),
      `<div class="row-actions">
       <a class="btn btn-secondary btn-sm" href="/control/tenants/${attr(r.id)}">${esc(t(locale, 'btn.view'))}</a>
       <form method="post" action="/control/tenants/${attr(r.id)}/extend" class="inline-form">
         <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
         <input class="input input-xs" name="days" inputmode="numeric" value="7" aria-label="${attr(bi(locale, 'أيام', 'Days'))}">
         <button class="btn btn-primary btn-sm" type="submit">${esc(bi(locale, 'مدّد', 'Extend'))}</button>
       </form>
       ${r.status === 'suspended'
         ? `<form method="post" action="/control/tenants/${attr(r.id)}/status" class="inline-form">
              <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
              <input type="hidden" name="status" value="active">
              <button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'افتح', 'Unlock'))}</button>
            </form>`
         : `<form method="post" action="/control/tenants/${attr(r.id)}/status" class="inline-form">
              <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
              <input type="hidden" name="status" value="suspended">
              <button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'اقفل', 'Lock'))}</button>
            </form>`}
       </div>`
    ]),
    empty: t(locale, 'empty.tenants')
  });
  // Two chips that say two different things: the account's own state, and what
  // the subscription is doing. An active account prints nothing on its own,
  // because "active" twice in a row tells the Founder nothing.
  const accountChip = (r) => {
    if (r.status === 'active') return '';
    const tone = r.status === 'suspended' ? 'badge-danger' : r.status === 'closed' ? 'badge-muted' : 'badge-warn';
    const label = { suspended: bi(locale, 'الحساب موقوف', 'Account suspended'), closed: bi(locale, 'الحساب مقفول', 'Account closed'), pending: bi(locale, 'الحساب قيد المراجعة', 'Account pending') }[r.status];
    return `<span class="badge ${tone}">${esc(label || statusLabel(locale, r.status))}</span>`;
  };
  const subscriptionChip = (r) => {
    const map = {
      trial: ['badge-warn', bi(locale, 'تجربة', 'Trial')],
      active: ['badge-ok', bi(locale, 'اشتراك مدفوع', 'Paid')],
      awaiting_payment: ['badge-warn', bi(locale, 'بانتظار الدفع', 'Awaiting payment')],
      pending: ['badge-warn', bi(locale, 'بانتظار التفعيل', 'Not activated')],
      expired: ['badge-danger', bi(locale, 'الاشتراك منتهي', 'Subscription ended')],
      suspended: ['badge-danger', bi(locale, 'الاشتراك موقوف', 'Subscription suspended')]
    }[r.sub_status];
    if (!map) return `<span class="badge badge-muted">${esc(bi(locale, 'بدون اشتراك', 'No subscription'))}</span>`;
    return `<span class="badge ${map[0]}">${esc(map[1])}</span>`;
  };

  // One card per customer: who they are, what they bought, the address they were
  // handed, and the actions he actually uses. The rare ones sit behind «المزيد»
  // so the common row stays readable.
  const tenantCards = rows.length
    ? `<div class="tenant-cards">${rows
        .map((r) => {
          const link = r.access_url || `/${r.slug}/app`;
          const wa = r.owner_phone
            ? `<a class="btn btn-ghost btn-sm" dir="ltr" href="https://wa.me/${attr(String(r.owner_phone).replace(/[^0-9]/g, ''))}" target="_blank" rel="noopener">${esc(bi(locale, 'واتساب', 'WhatsApp'))}</a>`
            : '';
          return `<article class="panel tenant-card">
        <div class="tenant-card-head">
          <div class="tenant-card-title">
            <strong>${esc(r.name)}</strong>${r.notes === 'demo' ? ` <span class="badge badge-warn">${esc(bi(locale, 'بيانات تجريبية', 'Demo data'))}</span>` : ''}
            <span class="muted mono" dir="ltr">${esc(r.slug)}</span>
          </div>
          <div class="tenant-card-chips">${accountChip(r)}${subscriptionChip(r)}</div>
        </div>
        <div class="tenant-card-meta">
          <span>${esc(locale === 'en' ? r.plan_name_en || '—' : r.plan_name_ar || '—')}</span>
          <span class="muted">${esc(r.owner_name || '—')}</span>
        </div>
        <div class="tenant-card-link mono" dir="ltr">${esc(link)}</div>
        <div class="tenant-card-actions">
          <a class="btn btn-secondary btn-sm" href="/control/tenants/${attr(r.id)}">${esc(t(locale, 'btn.view'))}</a>
          ${wa}
          <form method="post" action="/control/tenants/${attr(r.id)}/impersonate" class="inline-form">
            <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
            <button class="btn btn-ghost btn-sm" type="submit">${esc(bi(locale, 'دخول كالعميل', 'Sign in as the customer'))}</button>
          </form>
          <details class="row-more">
            <summary>${esc(bi(locale, 'المزيد', 'More'))}</summary>
            <form method="post" action="/control/tenants/${attr(r.id)}/status" class="inline-form">
              <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
              <input type="hidden" name="status" value="${r.status === 'suspended' ? 'active' : 'suspended'}">
              <button class="btn btn-secondary btn-sm" type="submit">${esc(r.status === 'suspended' ? bi(locale, 'إرجاع الحساب', 'Reactivate') : bi(locale, 'إيقاف الحساب', 'Deactivate'))}</button>
            </form>
            <form method="post" action="/control/tenants/${attr(r.id)}/extend" class="inline-form">
              <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
              <input class="input input-xs" name="days" inputmode="numeric" value="7" aria-label="${attr(bi(locale, 'أيام', 'Days'))}">
              <button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'مدّد', 'Extend'))}</button>
            </form>
            <button class="btn btn-ghost btn-sm" type="button" data-copy="${attr(link)}">${esc(bi(locale, 'انسخ الرابط', 'Copy link'))}</button>
          </details>
        </div>
      </article>`;
        })
        .join('')}</div>`
    : `<div class="empty">${esc(bi(locale, 'مفيش عملاء بالفلتر ده.', 'No tenants match this filter.'))}</div>`;

  const body = `<div class="panel">
    <div class="panel-head">
      <div class="tabs u-8">${statusTabs}</div>
      <a class="btn btn-primary btn-sm" href="/control/tenants/new">${esc(bi(locale, 'إنشاء عميل يدوياً', 'Create tenant manually'))}</a>
    </div>
    ${filterBar({
      locale,
      action: '/control/tenants',
      resource: 'tenants',
      csrf: ctx.csrf,
      filters: { status, q, plan: filters.plan, from: filters.from, to: filters.to },
      saved,
      fields: [
        { name: 'q', type: 'search', label: bi(locale, 'ابحث بالاسم أو البريد أو الـslug', 'Search name, email or slug'), value: q },
        {
          name: 'plan',
          type: 'select',
          label: t(locale, 'label.plan'),
          value: filters.plan,
          options: [
            { value: '', label: bi(locale, 'كل الباقات', 'All plans') },
            ...plans.map((p) => ({ value: p.code, label: locale === 'en' ? p.name_en : p.name_ar }))
          ]
        },
        { name: 'from', type: 'date', label: bi(locale, 'من', 'From'), value: filters.from },
        { name: 'to', type: 'date', label: bi(locale, 'إلى', 'To'), value: filters.to }
      ]
    })}
    <span class="muted">${total} ${esc(bi(locale, 'عميل', 'tenant(s)'))}</span>
    ${tenantCards}
    ${pager(locale, current, pages, (p) => `/control/tenants?status=${status}&q=${encodeURIComponent(q)}&page=${p}`)}
  </div>`;
  return page(ctx, { title: t(ctx.locale, 'nav.tenants'), active: 'tenants', body });
}


/** Arabic for the account and subscription states, never the database value. */
function statusLabel(locale, key) {
  return ({
    active: bi(locale, 'نشط', 'Active'),
    suspended: bi(locale, 'موقوف', 'Suspended'),
    closed: bi(locale, 'مغلق', 'Closed'),
    trial: bi(locale, 'تجربة', 'Trial'),
    expired: bi(locale, 'منتهي', 'Expired'),
    awaiting_payment: bi(locale, 'بانتظار الدفع', 'Awaiting payment'),
    pending: bi(locale, 'قيد المراجعة', 'Pending'),
    none: bi(locale, 'بدون', 'None')
  }[key] || bi(locale, 'غير معروف', 'Unknown'));
}

/** Arabic for a subscription event. The key itself never reaches the screen. */
function eventLabel(locale, key) {
  return ({
    'trial.started': bi(locale, 'بدء التجربة', 'Trial started'),
    'trial.converted': bi(locale, 'تحويل من التجربة إلى مدفوع', 'Trial converted'),
    'trial.expired': bi(locale, 'انتهاء التجربة', 'Trial expired'),
    'subscription.activated': bi(locale, 'تفعيل الاشتراك', 'Subscription activated'),
    'subscription.renewed': bi(locale, 'تجديد الاشتراك', 'Subscription renewed'),
    'subscription.suspended': bi(locale, 'إيقاف الاشتراك', 'Subscription suspended'),
    'subscription.expired': bi(locale, 'انتهاء الاشتراك', 'Subscription expired'),
    'subscription.cancelled': bi(locale, 'إلغاء الاشتراك', 'Subscription cancelled'),
    'plan.changed': bi(locale, 'تغيير الباقة', 'Plan changed'),
    'payment.confirmed': bi(locale, 'تأكيد دفعة', 'Payment confirmed'),
    'payment.rejected': bi(locale, 'رفض دفعة', 'Payment rejected')
  }[key] || bi(locale, 'تحديث على الاشتراك', 'Subscription update'));
}

function tenantDetail(ctx, { detail, setupLink, database = null, modules = [], access = null, notices = [], purge = null, planChoices = null }) {
  const locale = ctx.locale;
  const { tenant, owner, branding, subscription, events, members, notifications, audit, entitlements, registration } = detail;
  /**
   * What the badge says is what is actually true of the account: a tenant whose
   * payment is awaited, or whose trial was refused, is not "active" just because
   * the tenant row says so.
   */
  const subscriptionState = (() => {
    const status = subscription && subscription.status;
    if (!status) return { tone: 'badge-muted', ar: 'بدون اشتراك', en: 'No subscription' };
    if (status === 'awaiting_payment') return { tone: 'badge-warn', ar: 'بانتظار الدفع', en: 'Awaiting payment' };
    if (status === 'trial') return { tone: 'badge-muted', ar: 'تجربة', en: 'Trial' };
    if (status === 'active') return { tone: 'badge-ok', ar: 'نشط', en: 'Active' };
    if (status === 'expired') return { tone: 'badge-danger', ar: 'منتهي', en: 'Expired' };
    if (status === 'suspended') return { tone: 'badge-danger', ar: 'موقوف', en: 'Suspended' };
    return { tone: 'badge-muted', ar: status, en: status };
  })();
  const base = String(require('../config').publicBaseUrl || '').replace(/\/+$/, '');
  const identity = `<div class="detail-grid">
    <div class="detail"><span>${esc(bi(locale, 'الاسم', 'Name'))}</span><strong>${esc(tenant.name)}</strong></div>
    <div class="detail"><span>${esc(t(locale, 'label.status'))}</span><strong><span class="badge ${subscriptionState.tone}">${esc(locale === 'en' ? subscriptionState.en : subscriptionState.ar)}</span></strong><br><span class="muted">${esc(`${bi(locale, 'حالة الحساب', 'Account row')}: ${statusLabel(locale, tenant.status)}`)}</span></div>
    <div class="detail"><span>${esc(bi(locale, 'المالك', 'Owner'))}</span><strong>${esc(owner ? owner.full_name : '—')}<br><span class="muted">${esc(owner ? owner.email : '')}</span></strong></div>
    <div class="detail"><span>${esc(bi(locale, 'النشاط', 'Activity'))}</span><strong>${esc(tenant.business_activity || '—')}</strong></div>
    <div class="detail"><span>${esc(bi(locale, 'المدينة', 'City'))}</span><strong>${esc(tenant.city || '—')} · ${esc(tenant.country)}</strong></div>
    <div class="detail"><span>${esc(t(locale, 'label.created'))}</span><strong>${esc(dateTime(tenant.created_at, locale))}</strong></div>
    ${(() => {
      const end = subscription ? subscription.trial_ends_at || subscription.current_period_end : null;
      if (!end) return `<div class="detail"><span>${esc(bi(locale, 'ينتهي في', 'Ends'))}</span><strong>—</strong></div>`;
      const left = Math.ceil((new Date(end).getTime() - Date.now()) / 86400000);
      const tone = left <= 0 ? 'badge-danger' : left <= 3 ? 'badge-warn' : 'badge-muted';
      return `<div class="detail"><span>${esc(bi(locale, 'ينتهي في', 'Ends'))}</span><strong>${esc(date(end, locale))}<br><span class="badge ${tone}">${esc(left <= 0 ? bi(locale, 'منتهي', 'Ended') : `${left} ${bi(locale, 'يوم باقي', 'days left')}`)}</span></strong></div>`;
    })()}
    <div class="detail"><span>${esc(bi(locale, 'واتساب', 'WhatsApp'))}</span><strong>${owner && owner.phone ? `<a class="mono" dir="ltr" href="https://wa.me/${attr(String(owner.phone).replace(/[^0-9]/g, ''))}" target="_blank" rel="noopener">${esc(owner.phone)}</a>` : esc('—')}</strong></div>
    <div class="detail"><span>${esc(bi(locale, 'رقم الطلب', 'Request ref'))}</span><strong class="mono">${esc(registration ? registration.reference : '—')}</strong></div>
    <div class="detail"><span>${esc(bi(locale, 'رابط الدخول', 'Access URL'))}</span><strong class="mono" dir="ltr">${esc(tenantPath(tenant.slug))}</strong><br><span class="muted">${esc(bi(locale, 'ده عنوان العميل على المنصة. أي رابط قديم متخزن مش بيتعرض هنا.', 'This is the tenant address on the platform. A stored old URL is not shown here.'))}</span></div>
    <div class="detail"><span>${esc(bi(locale, 'صفحة دخول العميل', 'His sign-in page'))}</span>
      <div class="copy-row"><input class="input" readonly dir="ltr" value="${attr(base + tenantLoginPath(tenant.slug))}" id="tenant-login-url">
      <a class="btn btn-secondary btn-sm" href="${attr(tenantLoginPath(tenant.slug))}" target="_blank" rel="noopener">${esc(bi(locale, 'افتح', 'Open'))}</a></div>
      <span class="muted">${esc(bi(locale, 'ده اللينك اللي تبعته للعميل. صفحة دخول باسمه وشعاره، من غير أي علامة زينو.', 'This is the link you hand the client: his own name and logo, with no ZENO mark on it.'))}</span>
    </div>
    <div class="detail"><span>${esc(bi(locale, 'صفحة دخول الشحن', 'Shipping sign-in'))}</span>
      <div class="copy-row"><input class="input" readonly dir="ltr" value="${attr(base + tenantLoginPath(tenant.slug, 'ship'))}" id="tenant-ship-url">
      <a class="btn btn-secondary btn-sm" href="${attr(tenantLoginPath(tenant.slug, 'ship'))}" target="_blank" rel="noopener">${esc(bi(locale, 'افتح', 'Open'))}</a></div>
    </div>
  </div>`;

  // What the Founder told this customer, and whether he has seen it.
  const noticeRows = (notices || [])
    .map(
      (notice) => `<article class="notice-row">
      <div class="notice-body">${esc(notice.body)}</div>
      <div class="notice-meta">
        <span class="muted">${esc(dateTime(notice.created_at, locale))}</span>
        ${notice.read_at
          ? `<span class="badge badge-ok">${esc(`${bi(locale, 'اتقري', 'Read')} ${dateTime(notice.read_at, locale)}`)}</span>`
          : `<span class="badge badge-warn">${esc(bi(locale, 'لسه ما اتقريش', 'Not read yet'))}</span>`}
      </div>
    </article>`
    )
    .join('');
  const noticesPanel = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'إشعارات العميل', 'Notices to the customer'))}</h2>
      <span class="badge badge-muted">${esc(String((notices || []).length))}</span></div>
    <p class="muted">${esc(bi(locale, 'الإشعار بيظهر في صفحة إشعارات العميل، وأول ما يفتحها بنسجل إنه اتقري وامتى.', 'A notice appears on the customer notifications page; the first time he opens it, the receipt is recorded with its time.'))}</p>
    <form method="post" action="/control/tenants/${attr(tenant.id)}/notices">
      <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
      <label class="field"><span class="field-label">${esc(bi(locale, 'نص الإشعار', 'The notice'))}</span>
        <textarea class="input" name="body" rows="3" required maxlength="2000" placeholder="${attr(bi(locale, 'مثال: الاشتراك هينتهي يوم ٥ يناير، جدد عشان الخدمة متتوقفش.', 'e.g. The subscription ends on 5 January; renew so the service does not stop.'))}"></textarea></label>
      <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'ابعت الإشعار', 'Send the notice'))}</button></div>
    </form>
    ${noticeRows ? `<div class="notice-list">${noticeRows}</div>` : `<div class="empty">${esc(bi(locale, 'مفيش إشعارات اتبعتت للعميل ده.', 'No notices sent to this customer yet.'))}</div>`}
  </div>`;

  const lockUntil =
    tenant.payment_lock_until && new Date(tenant.payment_lock_until).getTime() > Date.now()
      ? tenant.payment_lock_until
      : null;
  const lockPanel = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'قفل الدفع', 'Payment lock'))}</h2>
      <span class="badge ${lockUntil ? 'badge-warn' : 'badge-muted'}">${esc(lockUntil ? `${bi(locale, 'مقفول لحد', 'Locked until')} ${date(lockUntil, locale)}` : bi(locale, 'مفتوح', 'Open'))}</span></div>
    <p class="muted">${esc(bi(locale, 'القفل بيقفل مساحة العمل لحد التاريخ اللي تحدده، والبيانات بتفضل زي ما هي، والقفل بيرفع لوحده في التاريخ ده.', 'The lock closes the workspace until the date you set. The data stays as it is and the lock lifts by itself on that date.'))}</p>
    <form method="post" action="/control/tenants/${attr(tenant.id)}/payment-lock" class="inline-form">
      <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
      <label>${esc(bi(locale, 'مقفول لحد', 'Locked until'))}<input class="input" type="date" name="until" value="${attr(lockUntil ? String(lockUntil).slice(0, 10) : '')}"></label>
      <button class="btn btn-primary" type="submit">${esc(bi(locale, 'احفظ القفل', 'Save the lock'))}</button>
    </form>
    ${lockUntil
      ? `<form method="post" action="/control/tenants/${attr(tenant.id)}/payment-lock" class="inline-form">
      <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
      <input type="hidden" name="until" value="">
      <button class="btn btn-secondary" type="submit">${esc(bi(locale, 'ارفع القفل', 'Lift the lock'))}</button>
    </form>`
      : ''}
  </div>`;

  const extendPanel = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'مدّد الاشتراك', 'Extend the subscription'))}</h2></div>
    <p class="muted">${esc(bi(locale, 'زوّد أي عدد أيام. الحساب بيفتح فورًا من غير أي بوابة دفع.', 'Add any number of days. The account opens immediately, with no payment provider involved.'))}</p>
    <form method="post" action="/control/tenants/${attr(tenant.id)}/extend" class="form-grid">
      <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
      ${field({ name: 'days', label: bi(locale, 'عدد الأيام', 'Days'), value: '7', locale })}
      ${field({
        name: 'note',
        label: bi(locale, 'ملاحظة', 'Note'),
        value: '',
        placeholder: bi(locale, 'مثال: دفع كاش، تم التأكيد على واتساب', 'e.g. paid cash, confirmed on WhatsApp'),
        locale
      })}
      <div class="form-actions span-2">
        <button class="btn btn-primary" type="submit">${esc(bi(locale, 'مدّد', 'Extend'))}</button>
      </div>
    </form>
  </div>`;

  // «غيّر الباقة»: the move between plans of the same family, from here, without
  // the database. Each option says what pressing it does — an upgrade lands now
  // and the price moves with it, a downgrade waits for the end of the period.
  const plansNow = planChoices || { current: null, choices: [] };
  const planPanel = plansNow.choices.length
    ? `<div class="panel" id="plan">
    <div class="panel-head"><h2>${esc(bi(locale, 'الباقة', 'Plan'))}</h2>
      <span class="muted">${esc(
        bi(
          locale,
          `الحالية: ${plansNow.current ? plansNow.current.nameAr : '—'}`,
          `Current: ${plansNow.current ? plansNow.current.nameEn : '—'}`
        )
      )}</span></div>
    <p class="muted">${esc(
      bi(
        locale,
        'الترقية بتتنفذ على طول والسعر بيتغير معاها. التخفيض بيستنى آخر الفترة اللي دافعها، واللي دفع مش بيضيع.',
        'An upgrade lands now and the price changes with it. A downgrade waits for the end of the period he paid for, so nothing he paid for is lost.'
      )
    )}</p>
    <form method="post" action="/control/tenants/${attr(detail.tenant.id)}/plan" class="form-grid">
      <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
      <label class="field span-2"><span class="field-label">${esc(bi(locale, 'الباقة الجديدة', 'The new plan'))}</span>
        <select class="input" name="plan_code">
          ${plansNow.choices
            .map(
              (plan) => `<option value="${attr(plan.code)}">${esc(
                `${locale === 'en' ? plan.nameEn : plan.nameAr} — ${money(plan.price, plan.currency)}/${bi(locale, 'شهر', 'mo')} — ${
                  plan.isUpgrade
                    ? bi(locale, 'يتغيّر دلوقتي', 'changes now')
                    : bi(locale, `يتغيّر آخر الفترة (${String(plan.effectiveAt || '').slice(0, 10)})`, `changes at the end of the period (${String(plan.effectiveAt || '').slice(0, 10)})`)
                }`
              )}</option>`
            )
            .join('')}
        </select>
      </label>
      <div class="form-actions span-2">
        <button class="btn btn-primary" type="submit">${esc(bi(locale, 'غيّر الباقة', 'Change the plan'))}</button>
      </div>
    </form>
  </div>`
    : '';

  // The term and the money, after approval. He changes a number here; he does
  // not re-approve the client to do it.
  const termPanel = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'المدة والمبلغ', 'Term and amount'))}</h2></div>
    <p class="muted">${esc(bi(locale, 'المدة من النهارده، والمبلغ اللي اتدفع فعلًا. الاتنين بيتسجلوا في تاريخ الاشتراك وفي سجل النشاط.', 'The length runs from today, and the amount is what was actually paid. Both are recorded in the subscription history and the audit log.'))}</p>
    <form method="post" action="/control/tenants/${attr(tenant.id)}/subscription" class="form-grid">
      <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
      ${field({ name: 'months', label: bi(locale, 'مدة الإيجار (شهور)', 'Rental length (months)'), type: 'number', value: '', placeholder: bi(locale, 'سيبه فاضي لو المدة مش بتتغير', 'Leave empty to keep the length'), locale })}
      ${field({ name: 'amount', label: bi(locale, 'المبلغ المدفوع (ج.م)', 'Amount paid (EGP)'), type: 'number', value: '', placeholder: bi(locale, 'سيبه فاضي لو مفيش مبلغ', 'Leave empty when no money moved'), locale })}
      ${field({ name: 'note', label: bi(locale, 'ملاحظة', 'Note'), value: '', placeholder: bi(locale, 'مثال: دفع كاش، تم التأكيد على واتساب', 'e.g. paid cash, confirmed on WhatsApp'), locale })}
      <div class="form-actions span-2">
        <button class="btn btn-primary" type="submit">${esc(bi(locale, 'احفظ المدة والمبلغ', 'Save the term and the amount'))}</button>
      </div>
    </form>
  </div>`;

  const dbRow = database || { provider: 'shared', status: 'none', schema_version: 0 };
  const attached = dbRow.status === 'attached';
  const stateMeta = {
    attached: { tone: 'badge-ok', ar: 'على مشروعه', en: 'On his own project' },
    provisioned: { tone: 'badge-warn', ar: 'المخطط جاهز، النقل لسه', en: 'Schema ready, rows not moved' },
    verified: { tone: 'badge-warn', ar: 'المشروع رد، لسه على قاعدة المنصة', en: 'Project answered, still on the platform database' },
    pending: { tone: 'badge-muted', ar: 'محفوظ، مش متحقق منه', en: 'Saved, not verified' },
    failed: { tone: 'badge-danger', ar: 'فيها مشكلة', en: 'Failed' },
    disabled: { tone: 'badge-muted', ar: 'موقوفة', en: 'Disabled' },
    none: { tone: 'badge-muted', ar: 'مش مربوطة', en: 'Not linked' }
  }[dbRow.status] || { tone: 'badge-muted', ar: String(dbRow.status), en: String(dbRow.status) };
  const test = dbRow.last_test;
  // Linked at all — attached now, or pointed at a project and not switched yet.
  const linked = Boolean(dbRow && (dbRow.project_url || (dbRow.status && dbRow.status !== 'none')) && dbRow.provider !== 'shared');
  const report = dbRow.copy_report;
  const dbUrl = `/control/tenants/${attr(tenant.id)}`;
  /**
   * The Founder's own tool, and the screen says so.
   *
   * The client never sees Supabase and never holds a key: the Founder signs up
   * with the client's email, creates the project, and pastes its address and
   * keys here once. One press verifies the project, creates the schema, copies
   * the rows, counts them and switches the tenant over.
   */
  const reportBlock = attached && report
    ? `<div class="alert alert-ok">
        <div>${esc(
          bi(
            locale,
            `اتنقل ${report.copied || 0} صف من ${report.total || 0}، في ${(report.tables || []).length} جدول.`,
            `${report.copied || 0} of ${report.total || 0} rows moved, across ${(report.tables || []).length} tables.`
          )
        )}</div>
        ${(report.mismatches || []).length
          ? `<div>${esc(bi(locale, 'فيه جداول عددها مش مطابق:', 'Tables whose count did not match:'))} ${esc(
              report.mismatches.map((m) => `${m.table} ${m.own}/${m.shared}`).join(' · ')
            )}</div>`
          : ''}
      </div>`
    : '';
  const testBlock = test
    ? `<div class="alert ${test.ok ? 'alert-ok' : 'alert-danger'}">
        ${(test.steps || []).map((step) => `<div>${esc(`${step.ok ? '✓' : '✕'} ${step.detail}`)}</div>`).join('')}
      </div>`
    : '';
  /**
   * The one-click path, beside the manual one.
   *
   * The manual form below is untouched: it is still the only path that works
   * before ZENO's OAuth app exists, and the one to reach for when a client
   * hands over a key directly. This block is the press: approve on Supabase,
   * pick the project, and the platform derives everything else itself.
   */
  const oauthProjects = Array.isArray(dbRow.oauth_projects) ? dbRow.oauth_projects : [];
  const oauthBlock = attached
    ? ''
    : `<div class="panel tenant-card" id="supabase-oauth">
    <div class="panel-head"><h3>${esc(bi(locale, 'ربط بضغطة من Supabase', 'One press, from Supabase'))}</h3>
      <span class="badge ${dbRow.oauth_connected ? 'badge-ok' : 'badge-muted'}">${esc(
        dbRow.oauth_connected ? bi(locale, 'مصرّح', 'Authorised') : bi(locale, 'مش مصرّح', 'Not authorised')
      )}</span></div>
    ${
      dbRow.oauth_configured
        ? `<p class="muted">${esc(
            bi(
              locale,
              'إنت بتوافق على Supabase مرة واحدة، وتختار المشروع اللي عملته للعميل ده. النظام بعدها بيقرا مفتاح المشروع، ويعمل دور خاص بيه جواه، وينقل البيانات — من غير ما تنسخ رابط ولا مفتاح ولا سلسلة اتصال.',
              'You approve once on Supabase and pick the project you made for this client. The platform then reads the project key, creates its own role inside it and moves the data — with no URL, key or connection string to copy.'
            )
          )}</p>
          <form method="post" action="${dbUrl}/database/oauth/start" class="form-actions">
            ${csrfInput(ctx.csrf)}
            <button class="btn btn-primary" type="submit">${esc(bi(locale, 'ربط Supabase', 'Connect Supabase'))}</button>
          </form>`
        : `<p class="muted">${esc(
            bi(
              locale,
              'تطبيق Supabase OAuth لسه مش متظبط. زوّد معرّفه وسره مرة واحدة في الإعدادات، وبعدها الزرار ده بيشتغل.',
              'The Supabase OAuth app is not set up yet. Add its id and secret once in settings, and this button starts working.'
            )
          )}</p>
          <p><a class="btn btn-secondary btn-sm" href="/control/settings#supabase-app">${esc(
            bi(locale, 'إعدادات تطبيق Supabase', 'The Supabase app settings')
          )}</a></p>`
    }
    ${
      oauthProjects.length
        ? `<form method="post" action="${dbUrl}/database/oauth/project" class="form-grid">
            ${csrfInput(ctx.csrf)}
            ${field({
              name: 'ref',
              label: bi(locale, 'المشروع اللي اخترته على Supabase', 'The project you picked on Supabase'),
              type: 'select',
              value: '',
              options: oauthProjects.map((project) => ({
                value: project.ref,
                label: `${project.name || project.ref} — ${project.ref}`
              })),
              hint: bi(locale, 'الربط بيكمل على المشروع ده وحده.', 'The connect finishes on this project only.'),
              locale
            })}
            <div class="form-actions span-2"><button class="btn btn-primary" type="submit">${esc(
              bi(locale, 'أكمل الربط وانقل البيانات', 'Finish the connect and move the data')
            )}</button></div>
          </form>`
        : ''
    }
    ${dbRow.supabase_ref ? `<div class="detail"><span>${esc(bi(locale, 'المشروع من Supabase', 'The Supabase project'))}</span><code class="mono" dir="ltr">${esc(dbRow.supabase_ref)}</code></div>` : ''}
  </div>`;

  const dbCard = `<div class="panel" id="database">
    <div class="panel-head"><h2>${esc(bi(locale, 'قاعدة بيانات العميل', "The tenant's database"))}</h2>
      <span class="badge ${stateMeta.tone}">${esc(locale === 'en' ? stateMeta.en : stateMeta.ar)}</span></div>
    <p class="muted">${esc(
      bi(
        locale,
        'أداتك إنت، مش شاشة العميل: هو مش بيفتح Supabase ولا بيمسك مفتاح. إنت بتعمل المشروع بإيميله، وبتلزق رابطه ومفاتيحه هنا مرة واحدة، والزرار بينقل بياناته عليه.',
        'This is your tool, not the client’s screen: he never opens Supabase and never holds a key. You create the project with his email, paste its address and keys here once, and the button moves his data onto it.'
      )
    )}</p>
    ${oauthBlock}
    <div class="detail"><span>${esc(bi(locale, 'المشروع', 'Project'))}</span>
      <code class="url-line mono" dir="ltr">${esc(dbRow.project_url || '—')}</code>
      ${dbRow.project_url ? `<button class="btn btn-secondary btn-sm" type="button" data-copy="${attr(dbRow.project_url)}">${esc(bi(locale, 'نسخ', 'Copy'))}</button>` : ''}
    </div>
    <div class="detail"><span>${esc(bi(locale, 'رابط دخول العميل', "The client's login link"))}</span>
      <code class="url-line mono" dir="ltr">${esc(tenant.access_url || `/${tenant.slug}/app`)}</code>
      <button class="btn btn-secondary btn-sm" type="button" data-copy="${attr(tenant.access_url || `/${tenant.slug}/app`)}">${esc(bi(locale, 'نسخ', 'Copy'))}</button>
    </div>
    <div class="detail-grid">
      <div class="detail"><span>${esc(bi(locale, 'العميل', 'Tenant'))}</span><strong>${esc(tenant.name)}<br><span class="muted mono" dir="ltr">${esc(tenant.slug)}</span></strong></div>
      <div class="detail"><span>${esc(bi(locale, 'مكان البيانات دلوقتي', 'Data lives in'))}</span><strong>${
        attached ? esc(bi(locale, 'مشروع Supabase بتاعه', 'His own Supabase project')) : esc(bi(locale, 'قاعدة المنصة', 'The platform database'))
      }</strong></div>
      <div class="detail"><span>${esc(bi(locale, 'المفتاح', 'Key'))}</span><strong class="mono">${
        dbRow.key_set ? esc(`••••${dbRow.key_last4 || ''}`) : esc(bi(locale, 'مش محفوظ', 'Not saved'))
      }</strong></div>
      <div class="detail"><span>${esc(bi(locale, 'اتنقل إمتى', 'Attached'))}</span><strong>${esc(dbRow.attached_at ? dateTime(dbRow.attached_at, locale) : '—')}</strong></div>
      <div class="detail"><span>${esc(bi(locale, 'آخر اختبار', 'Last test'))}</span><strong>${esc(
        test ? `${dateTime(test.at, locale)} · ${test.ok ? bi(locale, 'ناجح', 'passed') : bi(locale, 'فشل', 'failed')}` : '—'
      )}</strong></div>
      <div class="detail"><span>${esc(bi(locale, 'آخر تعديل', 'Last change'))}</span><strong>${esc(dbRow.updated_at ? dateTime(dbRow.updated_at, locale) : '—')}</strong></div>
    </div>
    ${dbRow.last_error ? `<div class="alert alert-danger">${esc(dbRow.last_error)}</div>` : ''}
    ${reportBlock}
    ${testBlock}
    ${linked ? `<div class="split-actions">
      <form method="post" action="${dbUrl}/database/detach" data-confirm="${attr(
        bi(
          locale,
          'الفصل بيرجّع العميل لقاعدة المنصة ويشيل الربط بمشروعه. لو المشروع فيه صفوف مش على المنصة، الفصل هيرفض ويقولك أنهي جداول — وبعدها تقدر تنقلها. نكمل؟',
          'Detaching returns him to the platform database and clears the link to his project. If the project holds rows the platform does not, it refuses and names the tables — then you can bring them back. Continue?'
        )
      )}">
        ${csrfInput(ctx.csrf)}
        <button class="btn btn-danger-soft" type="submit">${esc(bi(locale, 'افصل القاعدة', 'Detach the database'))}</button>
      </form>
      <form method="post" action="${dbUrl}/database/detach" data-confirm="${attr(
        bi(
          locale,
          'هينقل صفوف العميل من مشروعه لقاعدة المنصة الأول، ويتأكد إنها وصلت، وبعدها يفصل. نكمل؟',
          'This brings his rows back from his project first, checks they landed, and only then detaches. Continue?'
        )
      )}">
        ${csrfInput(ctx.csrf)}
        <input type="hidden" name="copy_back" value="true">
        <button class="btn btn-secondary" type="submit">${esc(bi(locale, 'انقل بياناته للمنصة وافصل', 'Bring his rows back, then detach'))}</button>
      </form>
    </div>
    <p class="muted">${esc(
      bi(
        locale,
        'الفصل مش بيمسح حاجة من مشروعه — بس بيشيل الربط ويرجّعه لقاعدة المنصة. المشروع نفسه بيتشال من حساب Supabase بتاعك.',
        'Detaching deletes nothing in his project — it clears the link and puts him back on the platform database. The project itself is removed from your Supabase account.'
      )
    )}</p>` : ''}
    ${
      attached
        ? `<p class="muted">${esc(
            bi(
              locale,
              'العميل شغال على مشروعه: كل قراءة وكتابة بتخصه بتروح هناك، ومفيش رجوع صامت لقاعدة المنصة. لو المشروع وقف، شاشته بتقول خطأ وما بترجعش لقاعدة المنصة.',
              'He runs on his own project: every read and write of his goes there, and nothing falls back to the platform database. If the project stops answering, his screens show an error rather than reading the shared tables.'
            )
          )}</p>`
        : `<form method="post" action="${dbUrl}/database/attach" class="form-grid"
                data-confirm="${attr(
                  bi(
                    locale,
                    'هنتأكد إن المشروع بيرد، ونعمل جداول ZENO جواه، وننقل صفوف العميل ونتأكد من العدد، وبعدها نحوله عليه. نكمل؟',
                    'This checks the project answers, creates the ZENO tables inside it, copies his rows and checks the counts, then switches him over. Continue?'
                  )
                )}">
            ${csrfInput(ctx.csrf)}
            ${field({
              name: 'provider',
              label: bi(locale, 'المزوّد', 'Provider'),
              type: 'select',
              value: dbRow.provider === 'firebase' ? 'firebase' : 'supabase',
              options: [
                { value: 'supabase', label: 'Supabase' },
                { value: 'firebase', label: 'Firebase' }
              ],
              locale
            })}
            ${field({ name: 'project_url', label: bi(locale, 'رابط المشروع', 'Project URL'), value: dbRow.project_url || '', hint: 'https://xxxx.supabase.co', locale })}
            ${field({ name: 'service_key', label: bi(locale, 'مفتاح الخدمة', 'Service key'), value: '', hint: bi(locale, 'يُخزَّن مشفرًا، وبيتعرض آخره بس', 'Stored encrypted; only its last characters are shown'), locale })}
            ${field({ name: 'connection_string', label: bi(locale, 'سلسلة اتصال Postgres', 'Postgres connection string'), value: '', hint: bi(locale, 'من صفحة المشروع: Database → Connection string', 'From the project page: Database → Connection string'), locale })}
            <div class="form-actions span-2">
              <button class="btn btn-primary" type="submit">${esc(bi(locale, 'اربط القاعدة وانقل بيانات العميل', "Attach and move the tenant's data"))}</button>
            </div>
          </form>
          <div class="split-actions">
            <form method="post" action="${dbUrl}/database/test" class="form-actions">
              ${csrfInput(ctx.csrf)}
              <button class="btn btn-secondary" type="submit">${esc(bi(locale, 'اختبار الاتصال', 'Test the connection'))}</button>
            </form>
          </div>`
    }
  </div>`;

  const subCard = subscription
    ? `<div class="kv"><span>${esc(t(locale, 'label.plan'))}</span><strong>${esc(locale === 'en' ? subscription.plan_name_en : subscription.plan_name_ar)}</strong></div>
       <div class="kv"><span>${esc(t(locale, 'label.status'))}</span><strong>${badge(locale, subscription.status)}</strong></div>
       <div class="kv"><span>${esc(bi(locale, 'السعر المسجل', 'Recorded price'))}</span><strong>${esc(money(subscription.price_amount, subscription.currency))}${cycleLabel(locale, subscription.billing_cycle) ? ` · ${esc(cycleLabel(locale, subscription.billing_cycle))}` : ''}</strong></div>
       <div class="kv"><span>${esc(bi(locale, 'تجربة تنتهي', 'Trial ends'))}</span><strong>${esc(subscription.trial_ends_at ? dateTime(subscription.trial_ends_at, locale) : '—')}</strong></div>
       <div class="kv"><span>${esc(bi(locale, 'أيام متبقية', 'Days left'))}</span><strong>${entitlements.daysLeft === null ? '—' : entitlements.daysLeft}</strong></div>
       ${subscription.status === 'trial'
         ? `<form method="post" action="/control/tenants/${attr(tenant.id)}/extend-trial" class="form-actions">
              ${csrfInput(ctx.csrf)}
              <input type="number" name="days" min="1" max="365" value="7" class="u-9">
              <button class="btn btn-secondary btn-sm" type="submit">${esc(t(locale, 'btn.extend'))}</button>
            </form>`
         : ''}`
    : `<div class="empty">${esc(bi(locale, 'مفيش اشتراك.', 'No subscription.'))}</div>`;

  const brandingCard = branding
    ? `<div class="swatch-row">
        <span class="swatch">${L.swatch(branding.color_primary)}${esc(branding.color_primary)}</span>
        <span class="swatch">${L.swatch(branding.color_secondary)}${esc(branding.color_secondary)}</span>
        <span class="swatch">${L.swatch(branding.color_accent)}${esc(branding.color_accent)}</span>
      </div>
      <div class="kv u-2"><span>${esc(t(locale, 'label.display_name'))}</span><strong>${esc(branding.display_name)}</strong></div>
      <div class="kv"><span>${esc(bi(locale, 'شعار', 'Logo'))}</span><strong class="mono">${esc(branding.logo_url || '—')}</strong></div>
      <div class="kv"><span>${esc(bi(locale, 'آخر تحديث', 'Updated'))}</span><strong>${esc(dateTime(branding.updated_at, locale))}</strong></div>`
    : `<div class="empty">${esc(bi(locale, 'مفيش هوية مسجلة.', 'No branding recorded.'))}</div>`;

  const membersTable = table({
    columns: [
      { label: bi(locale, 'المستخدم', 'User') },
      { label: t(locale, 'label.role') },
      { label: t(locale, 'label.status') },
      { label: bi(locale, 'آخر دخول', 'Last sign-in') }
    ],
    rows: members.map((m) => [
      `<strong>${esc(m.full_name)}</strong><br><span class="muted">${esc(m.email)}</span>`,
      esc(locale === 'en' ? m.role_name_en : m.role_name_ar),
      badge(locale, m.status === 'active' ? 'active' : 'suspended', statusLabel(locale, m.status === 'active' ? 'active' : 'suspended')),
      esc(m.last_login_at ? dateTime(m.last_login_at, locale) : '—')
    ]),
    empty: bi(locale, 'مفيش مستخدمين.', 'No users.')
  });

  const eventsList = events.length
    ? `<ul class="timeline">${events
        .map(
          (e) =>
            `<li><strong>${esc(eventLabel(locale, e.event))}</strong>${e.note ? `<br><span class="muted">${esc(e.note)}</span>` : ''}<time>${esc(dateTime(e.created_at, locale))}${e.from_status ? ` · ${esc(statusLabel(locale, e.from_status))} → ${esc(statusLabel(locale, e.to_status || 'none'))}` : ''}</time></li>`
        )
        .join('')}</ul>`
    : `<div class="empty">${esc(bi(locale, 'مفيش أحداث اشتراك.', 'No subscription events.'))}</div>`;

  // The OAuth connect and the registration-side database flow were removed from
  // the product. A row left over from either would describe something that no
  // longer exists, so the feed never shows them.
  const REMOVED_ACTIONS = /^(tenant\.db\.(oauth_|project_|link_|linked|disconnected)|signup\.db\.)/;
  const visibleAudit = audit.filter((a) => !REMOVED_ACTIONS.test(String(a.action || '')));
  const auditList = visibleAudit.length
    ? `<ul class="timeline">${visibleAudit
        .map((a) => `<li><strong>${esc(actionLabel(locale, a.action))}</strong><time>${esc(dateTime(a.ts, locale))} · ${esc(a.actor_label || '—')}</time></li>`)
        .join('')}</ul>`
    : `<div class="empty">${esc(t(locale, 'empty.audit'))}</div>`;

  const actions = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'إجراءات الحساب', 'Account actions'))}</h2></div>
    <div class="split-actions">
      ${tenant.status === 'active'
        ? `<form method="post" action="/control/tenants/${attr(tenant.id)}/status" class="inline-form">${csrfInput(ctx.csrf)}<input type="hidden" name="status" value="suspended"><button class="btn btn-danger-soft btn-sm" type="submit">${esc(t(locale, 'btn.suspend'))}</button></form>`
        : `<form method="post" action="/control/tenants/${attr(tenant.id)}/status" class="inline-form">${csrfInput(ctx.csrf)}<input type="hidden" name="status" value="active"><button class="btn btn-secondary btn-sm" type="submit">${esc(t(locale, 'btn.activate'))}</button></form>`}
      <form method="post" action="/control/tenants/${attr(tenant.id)}/setup-link" class="inline-form">${csrfInput(ctx.csrf)}<button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'رابط تفعيل جديد', 'New setup link'))}</button></form>
      ${tenant.status === 'closed'
        ? ''
        : `<form method="post" action="/control/tenants/${attr(tenant.id)}/status" class="inline-form" data-confirm="${attr(bi(locale, 'الإغلاق بيوقف دخول العميل وفريقه، والبيانات بتفضل زي ما هي. تقدر ترجّعه بعدين. نكمل؟', 'Closing stops the client and his staff from signing in; the data stays as it is and you can reopen it. Continue?'))}">${csrfInput(ctx.csrf)}<input type="hidden" name="status" value="closed"><button class="btn btn-danger-soft btn-sm" type="submit">${esc(bi(locale, 'إغلاق الحساب', 'Close the account'))}</button></form>`}
      <form method="post" action="/control/tenants/${attr(tenant.id)}/owner-password" class="form-grid">
        ${csrfInput(ctx.csrf)}
        ${field({ name: 'password', label: bi(locale, 'كلمة مرور للمالك', "A password for the owner"), value: '', hint: bi(locale, 'اتركها فاضية والنظام يولّد واحدة قوية. تظهر مرة واحدة هنا، وتتخزن مشفرة.', 'Leave it empty and a strong one is generated. It is shown once here and stored hashed.'), locale })}
        <div class="form-actions span-2">
          <button class="btn btn-primary" type="submit">${esc(bi(locale, 'عيّن كلمة المرور وسلّمها للمالك', 'Set the password and hand it over'))}</button>
        </div>
      </form>
      <p class="muted">${esc(bi(locale, 'أو ابعتله رابط إعداد لمرة واحدة، وده الطريق اللي إنت فيه مش عارف كلمة المرور.', 'Or send him a single-use setup link — the path where you never know the password.'))}</p>
      <form method="post" action="/control/tenants/${attr(tenant.id)}/reset-password" class="inline-form" data-confirm="${attr(bi(locale, 'ده هيقفل كل جلسات المالك ويلغي كلمة المرور الحالية. متأكد؟', 'This revokes the owner sessions and clears the current password. Continue?'))}">${csrfInput(ctx.csrf)}<button class="btn btn-danger-soft btn-sm" type="submit">${esc(bi(locale, 'إعادة تعيين كلمة مرور المالك', "Reset the owner's password"))}</button></form>
    </div>
    ${setupLink ? `<p class="muted u-3">${esc(bi(locale, 'رابط التفعيل الجديد (يُستخدم مرة واحدة، صالح ٧٢ ساعة):', 'New setup link (single use, valid 72 hours):'))}</p><div class="code-box">${esc(setupLink)}</div>` : ''}
    <p class="muted u-3">${esc(bi(locale, 'ملاحظة: المؤسس بيشوف بيانات الحساب والاشتراك فقط — مش بيانات أعمال العميل (مبيعات، مخزون، عملاء).', 'Note: the Founder sees account and subscription metadata only — not the tenant business data (sales, stock, customers).'))}</p>
  </div>`;

  // The one irreversible action on the page, kept apart from the everyday ones
  // and marked as such. It asks for the tenant's own address to be typed.
  const purgeBlockers = purge && Array.isArray(purge.blockers) ? purge.blockers : [];
  const purgePanel = purge
    ? `<div class="panel panel-danger">
    <div class="panel-head"><h2>${esc(bi(locale, 'حذف نهائي', 'Remove for good'))}</h2><span class="badge badge-warn">${esc(bi(locale, 'مش بيترجع', 'Irreversible'))}</span></div>
    <p class="muted">${esc(bi(locale, 'ده بيمسح الحساب وكل اللي عليه: المستخدمين، الاشتراك، الفواتير، المنتجات والأوردرات، والربط بقاعدة بياناته. سجل التدقيق بيفضل زي ما هو. للإغلاق العادي استخدم «إغلاق الحساب» فوق.', 'This removes the tenant and everything on it: users, subscription, invoices, products and orders, and the link to his database. The audit trail stays. For the ordinary case use «Close the account» above.'))}</p>
    ${purgeBlockers.length
      ? `<ul class="timeline">${purgeBlockers.map((b) => `<li>${esc(bi(locale, b.ar, b.en))}</li>`).join('')}</ul>`
      : `<p class="muted">${esc(bi(locale, 'مفيش حاجة شغالة على الحساب، فالحذف مسموح.', 'Nothing live is attached, so the removal is allowed.'))}</p>
         <form method="post" action="/control/tenants/${attr(tenant.id)}/purge" class="form-grid">
           ${csrfInput(ctx.csrf)}
           ${field({ name: 'confirm_slug', label: bi(locale, `اكتب عنوان الحساب للتأكيد: ${tenant.slug}`, `Type the tenant address to confirm: ${tenant.slug}`), value: '', hint: bi(locale, 'اكتب العنوان بالحروف اللاتينية زي ما هو.', 'Type the address exactly as it is.'), locale })}
           <div class="form-actions span-2">
             <button class="btn btn-danger" type="submit">${esc(bi(locale, 'امسح الحساب نهائيًا', 'Remove the tenant for good'))}</button>
           </div>
         </form>`}
  </div>`
    : '';

  const body = `${access ? `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الرابط اللي اتسلم للعميل', 'The link the customer was handed'))}</h2><span class="badge badge-ok">${esc(bi(locale, 'تم إنشاؤه الآن', 'Created just now'))}</span></div>
    <div class="detail-grid">
      <div class="detail"><span>${esc(bi(locale, 'النظام', 'System'))}</span><strong>${esc(locale === 'en' ? access.labelEn : access.labelAr)}</strong></div>
      <div class="detail"><span>${esc(bi(locale, 'الرابط', 'Link'))}</span><strong class="mono" dir="ltr">${esc(access.url)}</strong> <button class="btn btn-secondary btn-sm" type="button" data-copy="${attr(access.url)}">${esc(bi(locale, 'نسخ', 'Copy'))}</button></div>
      <div class="detail"><span>${esc(bi(locale, 'بريد الدخول', 'Sign-in email'))}</span><strong class="mono" dir="ltr">${esc(access.ownerEmail || '')}</strong></div>
      ${access.password
        ? `<div class="detail"><span>${esc(bi(locale, 'كلمة المرور', 'Password'))}</span><strong class="mono" dir="ltr">${esc(access.password)}</strong> <button class="btn btn-secondary btn-sm" type="button" data-copy="${attr(access.password)}">${esc(bi(locale, 'نسخ', 'Copy'))}</button><br><span class="muted">${esc(bi(locale, 'تظهر مرة واحدة هنا. انسخها وسلّمها للعميل.', 'Shown once, here. Copy it and hand it to the customer.'))}</span></div>`
        : ''}
    </div>
  </div>` : ''}<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'بيانات الحساب', 'Account metadata'))}</h2></div>${identity}</div>${noticesPanel}${lockPanel}${extendPanel}${planPanel}${termPanel}${dbCard}
  <div class="two-col">
    <div>
      <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'المستخدمون', 'Users'))}</h2></div>${membersTable}</div>
      <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'تاريخ الاشتراك', 'Subscription history'))}</h2></div>${eventsList}</div>
      <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'نشاط الحساب', 'Account activity'))}</h2></div>${auditList}</div>
    </div>
    <div>
      <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'الاشتراك', 'Subscription'))}</h2></div>${subCard}</div>
      ${(() => {
        const names = {
          store: bi(locale, 'المتجر', 'Store'),
          seller: bi(locale, 'لوحة التاجر', 'Merchant area'),
          ship: bi(locale, 'الشحن', 'Ship')
        };
        const held = {};
        for (const m of modules || []) held[m.module] = m.status;
        // Every system the merchant could have, with its real state: a system
        // with no row is stopped, and can be started from here.
        const rows = ['store', 'seller', 'ship'].map((key) => {
          const m = { module: key, status: held[key] || 'none' };
          const on = m.status === 'active';
          const state = on ? bi(locale, 'شغال', 'running') : bi(locale, 'متوقف', 'stopped');
          return `<form method="post" action="/control/tenants/${attr(tenant.id)}/modules/${attr(m.module)}" class="inline-form">${csrfInput(ctx.csrf)}<input type="hidden" name="status" value="${on ? 'suspended' : 'active'}"><button class="btn ${on ? 'btn-danger-soft' : 'btn-secondary'} btn-sm" type="submit">${esc(names[m.module] || m.module)} — ${esc(state)} · ${esc(on ? bi(locale, 'إيقاف', 'Stop') : bi(locale, 'تشغيل', 'Start'))}</button></form>`;
        }).join('');
        return `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'أنظمة التاجر', "The merchant's systems"))}</h2></div>
          ${rows ? `<div class="split-actions">${rows}</div>` : `<div class="empty">${esc(bi(locale, 'مفيش أنظمة مسجلة للتاجر ده.', 'No systems recorded for this merchant.'))}</div>`}
          <p class="muted">${esc(bi(locale, 'إيقاف نظام بيقفل شاشاته وواجهاته للتاجر ده بس، ومش بيأثر على أي تاجر تاني.', 'Stopping a system closes its screens for this merchant only; no other merchant is affected.'))}</p>
        </div>`;
      })()}
      <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'الهوية المستقلة', 'Independent branding'))}</h2></div>${brandingCard}</div>
      ${actions}
      ${purgePanel}
    </div>
  </div>
  <a class="btn btn-ghost" href="/control/tenants">${esc(bi(locale, 'رجوع للمتاجر', 'Back to merchants'))}</a>`;
  const planName = subscription && (locale === 'en' ? subscription.plan_name_en : subscription.plan_name_ar);
  return page(ctx, { title: tenant.name, active: 'tenants', body, subtitle: planName ? esc(planName) : '' });
}

function tenantNew(ctx, { plans, errors = {}, values = {} }) {
  const locale = ctx.locale;
  const err = (name) => (errors[name] ? errors[name][locale] || errors[name].ar : '');
  const planOptions = plans.map((p) => ({
    value: p.code,
    label: `${locale === 'en' ? p.name_en : p.name_ar} — ${money(p.price_monthly, p.currency)}/${bi(locale, 'شهر', 'mo')}`
  }));
  const body = `<form method="post" action="/control/tenants/new" class="panel">
    ${csrfInput(ctx.csrf)}
    <div class="panel-head"><h2>${esc(bi(locale, 'إنشاء عميل يدوياً', 'Create a tenant manually'))}</h2></div>
    <p class="muted">${esc(bi(locale, 'بيتنشئ حساب مالك برابط تفعيل — بدون كلمة مرور مبدئية.', 'Creates an owner account with a setup link — no initial password is set.'))}</p>
    <div class="form-grid">
      ${field({ name: 'company_name', label: t(locale, 'label.company_name'), value: values.company_name, error: err('company_name'), required: true, locale })}
      ${field({ name: 'full_name', label: t(locale, 'label.full_name'), value: values.full_name, error: err('full_name'), required: true, locale })}
      ${field({ name: 'email', label: t(locale, 'label.email'), type: 'email', value: values.email, error: err('email'), required: true, locale })}
      ${field({ name: 'phone', label: t(locale, 'label.phone'), type: 'tel', value: values.phone, error: err('phone'), required: true, locale })}
      ${field({ name: 'business_activity', label: t(locale, 'label.business_activity'), value: values.business_activity, locale })}
      ${field({ name: 'city', label: t(locale, 'label.city'), value: values.city, locale })}
      ${field({ name: 'plan_code', label: t(locale, 'label.plan'), type: 'select', value: values.plan_code, options: planOptions, locale })}
      ${field({
        name: 'trial_mode',
        label: t(locale, 'label.trial'),
        type: 'select',
        value: values.trial_mode || 'none',
        options: [
          { value: 'none', label: bi(locale, 'بدون تجربة', 'No trial') },
          { value: 'trial', label: bi(locale, 'تجربة مجانية', 'Free trial') }
        ],
        locale
      })}
      ${field({ name: 'trial_days', label: t(locale, 'label.trial_days'), type: 'number', value: values.trial_days || '', locale })}
    </div>
    <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'إنشاء الحساب', 'Create tenant'))}</button><a class="btn btn-ghost" href="/control/tenants">${esc(t(locale, 'btn.cancel'))}</a></div>
  </form>`;
  return page(ctx, { title: bi(locale, 'عميل جديد', 'New tenant'), active: 'tenants', body });
}

function plansPage(ctx, { plans, featureCatalog }) {
  const locale = ctx.locale;
  const rows = plans.map((p) => [
    `<strong>${esc(locale === 'en' ? p.name_en : p.name_ar)}</strong><br><span class="muted mono">${esc(p.code)}</span>`,
    esc(systemLabel(locale, p.system)),
    `<form method="post" action="/control/plans/${attr(p.id)}" class="split-actions u-10">
      ${csrfInput(ctx.csrf)}
      <input type="number" name="price_monthly" value="${p.price_monthly}" min="0" step="1" aria-label="monthly" class="u-9">
      <input type="number" name="price_annual" value="${p.price_annual}" min="0" step="1" aria-label="annual" class="u-6">
      <button class="btn btn-secondary btn-sm" type="submit">${esc(t(locale, 'btn.save'))}</button>
    </form>`,
    badge(locale, p.is_active ? 'active' : 'cancelled', p.is_active ? bi(locale, 'متاحة', 'Live') : bi(locale, 'مخفية', 'Hidden')),
    `<a class="btn btn-ghost btn-sm" href="/control/plans/${attr(p.code)}">${esc(bi(locale, 'الحدود', 'Limits'))}</a>`
  ]);
  const body = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الأسعار (جنيه مصري)', 'Prices (EGP)'))}</h2><span class="muted">${esc(bi(locale, 'أي تعديل بيتسجل في سجل النشاط، والاشتراكات القائمة بتحتفظ بسعرها المسجل.', 'Every change is audited, and existing subscriptions keep their recorded price.'))}</span></div>
    ${table({
      columns: [
        { label: t(locale, 'label.plan') },
        { label: bi(locale, 'النظام', 'System') },
        { label: `${bi(locale, 'شهري / سنوي', 'Monthly / annual')}` },
        { label: t(locale, 'label.status') },
        { label: '', align: 'end' }
      ],
      rows,
      empty: bi(locale, 'مفيش باقات.', 'No plans.')
    })}
  </div>`;
  return page(ctx, { title: t(locale, 'nav.plans'), active: 'plans', body });
}

function planDetail(ctx, { plan, features, catalog }) {
  const locale = ctx.locale;
  const rows = catalog.map((f) => {
    const current = features[f.key] || { enabled: false, limit: null };
    return [
      `<strong>${esc(locale === 'en' ? f.name_en : f.name_ar)}</strong><br><span class="muted mono">${esc(f.key)}</span>`,
      `<form method="post" action="/control/plans/${attr(plan.code)}/features" class="split-actions u-10">
        ${csrfInput(ctx.csrf)}
        <input type="hidden" name="feature_key" value="${attr(f.key)}">
        <label class="check u-8"><input type="checkbox" name="enabled" ${current.enabled ? 'checked' : ''}> ${esc(bi(locale, 'مُتاحة', 'Enabled'))}</label>
        ${f.unit === 'bool'
          ? ''
          : `<input type="${f.unit === 'text' ? 'text' : 'number'}" name="limit_value" value="${current.limit === null ? '' : attr(current.limit)}" placeholder="${attr(bi(locale, 'حد', 'limit'))}" class="u-11">`}
        <button class="btn btn-secondary btn-sm" type="submit">${esc(t(locale, 'btn.save'))}</button>
      </form>`
    ];
  });
  const body = `<div class="panel plan-limits">
    <div class="panel-head"><h2>${esc(locale === 'en' ? plan.name_en : plan.name_ar)}</h2><span class="muted mono">${esc(plan.code)}</span></div>
    <div class="kv"><span>${esc(bi(locale, 'شهري', 'Monthly'))}</span><strong>${esc(money(plan.price_monthly, plan.currency))}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'سنوي', 'Annual'))}</span><strong>${esc(money(plan.price_annual, plan.currency))}</strong></div>
    ${table({ columns: [{ label: bi(locale, 'الميزة', 'Feature') }, { label: bi(locale, 'القيمة', 'Value') }], rows, empty: '—' })}
  </div>
  <a class="btn btn-ghost" href="/control/plans">${esc(bi(locale, 'رجوع للباقات', 'Back to plans'))}</a>`;
  return page(ctx, { title: `${bi(locale, 'حدود الباقة', 'Plan limits')} · ${plan.code}`, active: 'plans', body });
}

/**
 * «الموافقة على Supabase» — the step between pressing the button and Supabase.
 *
 * The connect used to answer with a bare 302 to api.supabase.com. When that hop
 * is swallowed — a blocked window, a browser that will not follow a cross-site
 * redirect from a POST, a connection that dies between the two — the founder
 * landed back on the tenant page with nothing to press and no idea whether the
 * attempt had started. The attempt has started: the state is already stored. So
 * the step is now a page of its own: it says where he is going, opens Supabase
 * by itself, and carries the same URL as a button and as a copyable line, so a
 * blocked or refused hop still leaves him a way forward.
 */
function oauthGoPage(ctx, { url, tenantId = null, tenantName = '', back = null }) {
  const locale = ctx.locale;
  const backTo = back || `/control/tenants/${tenantId}#database`;
  const who = tenantName
    ? bi(locale, ` للعميل ${tenantName}`, ` for ${tenantName}`)
    : '';
  const lead = bi(
    locale,
    `هنفتح صفحة الموافقة على Supabase${who}. الصفحة بتفتح لوحدها كمان ٣ ثواني — لو مافتحتش، اضغط الزرار تحت، أو انسخ الرابط وافتحه في تاب جديد.`,
    `Opening the Supabase approval page${who}. It opens by itself in 3 seconds — if it does not, press the button below, or copy the link into a new tab.`
  );
  const body = `<meta http-equiv="refresh" content="3;url=${attr(url)}">
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الموافقة على Supabase', 'Approve on Supabase'))}</h2></div>
    <p class="muted">${esc(lead)}</p>
    <div class="form-actions">
      <a class="btn btn-primary" href="${attr(url)}" rel="noopener">${esc(bi(locale, 'افتح صفحة الموافقة على Supabase', 'Open the Supabase approval page'))}</a>
      <a class="btn btn-ghost" href="${attr(backTo)}">${esc(bi(locale, 'رجوع', 'Back'))}</a>
    </div>
    <div class="copy-row copy-url"><code class="copy-value mono" dir="ltr">${esc(url)}</code><button class="btn btn-secondary btn-sm" type="button" data-copy="${attr(url)}">${esc(bi(locale, 'نسخ', 'Copy'))}</button></div>
  </div>`;
  return page(ctx, {
    title: bi(locale, 'الموافقة على Supabase', 'Approve on Supabase'),
    active: 'tenants',
    body
  });
}

function settingsPage(ctx, { settings, errors = {}, supabaseApp = null, redirectUri = '' }) {
  const locale = ctx.locale;
  const val = (key, fallback = '') => (settings[key] === undefined || settings[key] === null ? fallback : settings[key]);
  const app = supabaseApp || {};
  const appPanel = `<form method="post" action="/control/settings/supabase-app" class="panel" id="supabase-app">
    ${csrfInput(ctx.csrf)}
    <div class="panel-head"><h2>${esc(bi(locale, 'تطبيق Supabase OAuth', 'The Supabase OAuth app'))}</h2>
      <span class="badge ${app.configured ? 'badge-ok' : 'badge-muted'}">${esc(
        app.configured ? bi(locale, 'متظبط', 'Set') : bi(locale, 'مش متظبط', 'Not set')
      )}</span></div>
    <p class="muted">${esc(
      bi(
        locale,
        'ده تطبيق ZENO نفسه على Supabase، وبيتعمل مرة واحدة من حسابك: Organization Settings ← OAuth Apps ← Publish OAuth app، والـ redirect URI بالظبط زي اللي تحت. بعد كده الزق المعرّف والسر هنا — السر بيتخزن مشفر ومش بيتعرض تاني.',
        'This is ZENO’s own app on Supabase, created once from your account: Organization Settings → OAuth Apps → Publish OAuth app, with the redirect URI exactly as below. Then paste the id and secret here — the secret is stored encrypted and never shown again.'
      )
    )}</p>
    ${redirectUri ? `<div class="detail"><span>${esc(bi(locale, 'عنوان الرجوع المسجّل على Supabase', 'The callback registered on Supabase'))}</span><code class="url-line mono" dir="ltr">${esc(redirectUri)}</code><button class="btn btn-secondary btn-sm" type="button" data-copy="${attr(redirectUri)}">${esc(bi(locale, 'نسخ', 'Copy'))}</button></div>` : ''}
    <div class="form-grid">
      ${field({ name: 'client_id', label: bi(locale, 'معرّف التطبيق (Client ID)', 'Client ID'), value: app.client_id || '', locale })}
      ${field({
        name: 'client_secret',
        label: bi(locale, 'سر التطبيق (Client Secret)', 'Client Secret'),
        type: 'password',
        value: '',
        hint: app.secret_set
          ? bi(locale, 'محفوظ مشفرًا — سيب الحقل فاضي لو مش عايز تغيّره', 'Saved encrypted — leave it empty to keep it')
          : bi(locale, 'يُخزَّن مشفرًا ومش بيتعرض تاني', 'Stored encrypted and never shown again'),
        locale
      })}
    </div>
    <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(t(locale, 'btn.save'))}</button></div>
  </form>`;
  const body = `<form method="post" action="/control/settings" class="panel">
    ${csrfInput(ctx.csrf)}
    <div class="panel-head"><h2>${esc(bi(locale, 'هوية المنصة', 'Platform identity'))}</h2><span class="muted">${esc(bi(locale, 'التغيير هنا لا يمس هوية أي عميل.', "Changes here never touch a customer's branding."))}</span></div>
    <div class="form-grid">
      ${field({ name: 'brand_name', label: bi(locale, 'اسم المنصة', 'Platform name'), value: val('brand.name'), locale })}
      ${field({ name: 'brand_name_ar', label: bi(locale, 'الاسم العربي', 'Arabic name'), value: val('brand.name_ar'), locale })}
      ${field({ name: 'brand_tagline', label: bi(locale, 'التاجلاين', 'Tagline'), value: val('brand.tagline'), locale })}
      ${field({ name: 'brand_logo_url', label: bi(locale, 'رابط الشعار', 'Logo URL'), value: val('brand.logo_url'), locale })}
      ${field({ name: 'brand_color_navy', label: bi(locale, 'كحلي', 'Navy'), type: 'color', value: val('brand.color_navy'), locale })}
      ${field({ name: 'brand_color_electric', label: bi(locale, 'أزرق كهربي', 'Electric blue'), type: 'color', value: val('brand.color_electric'), locale })}
      ${field({ name: 'brand_color_cyan', label: bi(locale, 'سماوي', 'Cyan'), type: 'color', value: val('brand.color_cyan'), locale })}
      ${field({ name: 'brand_support_email', label: bi(locale, 'بريد الدعم', 'Support email'), type: 'email', value: val('brand.support_email'), locale })}
    </div>
  </form>
  <form method="post" action="/control/settings" class="panel">
    ${csrfInput(ctx.csrf)}
    <div class="panel-head"><h2>${esc(bi(locale, 'التسجيل والتجربة', 'Registration and trials'))}</h2></div>
    <div class="form-grid">
      ${field({
        name: 'registration_auto_approve',
        label: bi(locale, 'الموافقة التلقائية على التسجيل', 'Automatic registration approval'),
        type: 'select',
        value: String(val('registration.auto_approve', false)),
        options: [
          { value: 'false', label: bi(locale, 'مقفولة (مراجعة يدوية)', 'Off (manual review)') },
          { value: 'true', label: bi(locale, 'مفتوحة', 'On') }
        ],
        hint: bi(locale, 'افتراضياً مقفولة — كل طلب يتراجع يدوياً.', 'Off by default — every request is reviewed manually.'),
        locale
      })}
      ${field({
        name: 'trial_enabled',
        label: bi(locale, 'التجربة المجانية متاحة', 'Free trials available'),
        type: 'select',
        value: String(val('trial.enabled', true)),
        options: [
          { value: 'true', label: bi(locale, 'متاحة', 'Available') },
          { value: 'false', label: bi(locale, 'غير متاحة', 'Not available') }
        ],
        hint: bi(locale, 'التجربة اختيارية دايماً — مش بتتفرض على حد.', 'Trials are always optional — never forced.'),
        locale
      })}
      ${field({
        name: 'trial_auto_activate',
        label: bi(locale, 'تفعيل التجربة تلقائياً عند التسجيل', 'Activate the trial automatically on registration'),
        type: 'select',
        value: String(val('trial.auto_activate', false)),
        options: [
          { value: 'true', label: bi(locale, 'نعم — الحساب يتفعل فوراً بتجربة', 'Yes — the account activates with a trial') },
          { value: 'false', label: bi(locale, 'لا — كل طلب يتراجع يدوياً', 'No — every request is reviewed manually') }
        ],
        hint: bi(locale, 'مقفول: كل طلب جديد يستنى موافقتك في طلبات التسجيل، ومفيش حساب بيتفتح لوحده.', 'Off: every new request waits in the review queue for your approval, and no account opens by itself.'),
        locale
      })}
      ${field({ name: 'trial_default_days', label: bi(locale, 'مدة التجربة الافتراضية (أيام)', 'Default trial length (days)'), type: 'number', value: val('trial.default_days'), locale })}
      ${field({ name: 'trial_reminder_days', label: bi(locale, 'تذكيرات قبل الانتهاء (أيام)', 'Reminder days before expiry'), type: 'number', value: val('trial_reminder_days', 3), hint: bi(locale, 'رقم واحد: عدد الأيام قبل الانتهاء اللي يتكتب فيها التذكير.', 'One number: how many days before the end the reminder is written.'), locale })}
      ${field({
        name: 'trial_expiry_behavior',
        label: bi(locale, 'سلوك انتهاء التجربة', 'Trial expiry behaviour'),
        type: 'select',
        value: val('trial.expiry_behavior', 'read_only'),
        options: [
          { value: 'read_only', label: bi(locale, 'قراءة فقط (البيانات تفضل)', 'Read only (data preserved)') },
          { value: 'suspend', label: bi(locale, 'إيقاف الحساب', 'Suspend the account') }
        ],
        locale
      })}
      ${field({ name: 'subscription_grace_days', label: bi(locale, 'فترة سماح (أيام)', 'Grace period (days)'), type: 'number', value: val('subscription.grace_days'), locale })}
    </div>
  </form>
  <form method="post" action="/control/settings" class="panel">
    ${csrfInput(ctx.csrf)}
    <div class="panel-head"><h2>${esc(bi(locale, 'الأمان', 'Security'))}</h2></div>
    <div class="form-grid">
      ${field({ name: 'security_session_hours', label: bi(locale, 'مدة الجلسة (ساعات)', 'Session lifetime (hours)'), type: 'number', value: val('security.session_hours'), locale })}
      ${field({ name: 'security_password_min_length', label: bi(locale, 'أقل طول لكلمة المرور', 'Minimum password length'), type: 'number', value: val('security.password_min_length'), locale })}
      ${field({ name: 'currency_primary', label: bi(locale, 'العملة الأساسية', 'Primary currency'), value: val('currency.primary'), locale })}
    </div>
    <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(t(locale, 'btn.save'))}</button></div>
  </form>
  ${appPanel}`;
  return page(ctx, { title: t(locale, 'nav.settings'), active: 'settings', body });
}

function auditPage(ctx, { rows, total, page: current, pages, action, tenantId, filters = {}, saved = [] }) {
  const locale = ctx.locale;
  const list = table({
    columns: [
      { label: bi(locale, 'الوقت', 'Time') },
      { label: bi(locale, 'الفاعل', 'Actor') },
      { label: bi(locale, 'الإجراء', 'Action') },
      { label: bi(locale, 'الكيان', 'Entity') },
      { label: bi(locale, 'النتيجة', 'Outcome') },
      { label: 'IP' }
    ],
    rows: rows.map((a) => [
      `<span class="nowrap">${esc(dateTime(a.ts, locale))}</span>`,
      `${esc(a.actor_label || '—')}<br><span class="muted">${esc(a.actor_scope || '')}</span>`,
      `${esc(actionLabel(locale, a.action))}<br><span class="muted mono">${esc(a.action)}</span>`,
      `${esc(a.entity_type || '—')}<br><span class="muted mono">${esc(a.entity_id || '')}</span>`,
      badge(locale, a.outcome === 'ok' ? 'active' : 'rejected', a.outcome),
      `<span class="mono muted">${esc(a.ip || '')}</span>`
    ]),
    empty: t(locale, 'empty.audit')
  });
  const body = `<div class="panel">
    ${filterBar({
      locale,
      action: '/control/audit',
      resource: 'audit',
      csrf: ctx.csrf,
      filters: { action, actor: filters.actor, from: filters.from, to: filters.to },
      saved,
      fields: [
        { name: 'action', type: 'search', label: bi(locale, 'الإجراء (مثال: registration)', 'Action (e.g. registration)'), value: action },
        { name: 'actor', type: 'search', label: bi(locale, 'الفاعل (بريد)', 'Actor (email)'), value: filters.actor },
        { name: 'from', type: 'date', label: bi(locale, 'من', 'From'), value: filters.from },
        { name: 'to', type: 'date', label: bi(locale, 'إلى', 'To'), value: filters.to }
      ]
    })}
    <span class="muted">${total} ${esc(bi(locale, 'سجل', 'entries'))}</span>
    ${list}
    ${pager(locale, current, pages, (p) => `/control/audit?action=${encodeURIComponent(action)}&page=${p}`)}
  </div>`;
  return page(ctx, { title: t(locale, 'nav.audit'), active: 'audit', body });
}

function profilePage(ctx, { founder, errors = {} }) {
  const locale = ctx.locale;
  const err = (name) => (errors[name] ? errors[name][locale] || errors[name].ar : '');
  const body = `<div class="two-col">
    <form method="post" action="/control/profile" class="panel">
      ${csrfInput(ctx.csrf)}
      <div class="panel-head"><h2>Founder Profile</h2></div>
      <div class="form-grid">
        ${field({ name: 'full_name', label: bi(locale, 'الاسم', 'Name'), value: founder.full_name, error: err('full_name'), required: true, locale })}
        ${field({ name: 'title', label: bi(locale, 'الصفة', 'Title'), value: founder.title || 'Founder & Programmer', locale })}
        ${field({ name: 'phone', label: bi(locale, 'التليفون', 'Phone'), value: founder.phone, locale })}
        ${field({ name: 'email', label: bi(locale, 'البريد', 'Email'), value: founder.email, locale, hint: bi(locale, 'تغيير البريد محتاج تأكيد منفصل.', 'Changing the email needs a separate confirmation.') })}
      </div>
      <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(t(locale, 'btn.save'))}</button></div>
    </form>
    <div>
      <div class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'زي ما بيظهر للعملاء', 'As customers see it'))}</h2></div>
        <div class="brand-strip">
          <strong>${esc(founder.full_name)}</strong><br>
          <span class="muted">${esc(founder.title || 'Founder & Programmer')} · ${esc(founder.phone || '')}</span>
        </div>
        <p class="muted">${esc(bi(locale, 'بيظهر على صفحة التسجيل العامة وملف المؤسس فقط. أدوات الإدارة مش ظاهرة لأي عميل.', 'Shown on the public registration page and the founder profile only. Admin controls are never exposed to customers.'))}</p>
      </div>
      <form method="post" action="/control/profile/password" class="panel">
        ${csrfInput(ctx.csrf)}
        <div class="panel-head"><h2>${esc(bi(locale, 'تغيير كلمة المرور', 'Change password'))}</h2></div>
        ${field({ name: 'current_password', label: bi(locale, 'كلمة المرور الحالية', 'Current password'), type: 'password', required: true, error: err('current_password'), locale })}
        ${field({ name: 'password', label: bi(locale, 'كلمة المرور الجديدة', 'New password'), type: 'password', required: true, error: err('password'), locale })}
        ${field({ name: 'password_confirm', label: t(locale, 'label.password_confirm'), type: 'password', required: true, error: err('password_confirm'), locale })}
        <button class="btn btn-secondary" type="submit">${esc(bi(locale, 'تحديث', 'Update'))}</button>
      </form>
    </div>
  </div>`;
  return page(ctx, { title: t(locale, 'nav.profile'), active: 'profile', body });
}


function moneyPage(ctx, m) {
  const locale = ctx.locale;
  const stats = `<div class="stats">
    ${statCard({ label: bi(locale, 'دخل هذا الشهر', 'Money in this month'), value: money(m.collected.month), hint: `${m.collected.monthCount} ${bi(locale, 'دفعة مؤكدة', 'confirmed payments')}` })}
    ${statCard({ label: bi(locale, 'متأخر', 'Overdue'), value: money(m.overdue.amount), hint: `${m.overdue.count} ${bi(locale, 'فاتورة', 'invoices')}`, tone: m.overdue.count ? 'danger' : '' })}
    ${statCard({ label: bi(locale, 'مستحق خلال ٧ أيام', 'Due within 7 days'), value: money(m.dueSoon.amount), hint: `${m.dueSoon.count} ${bi(locale, 'فاتورة', 'invoices')}`, tone: m.dueSoon.count ? 'warn' : '' })}
    ${statCard({ label: bi(locale, 'الإجمالي المحصّل', 'Collected in total'), value: money(m.collected.all), hint: `${bi(locale, 'هذا العام', 'this year')}: ${money(m.collected.year)}` })}
    ${statCard({ label: bi(locale, 'بانتظار التأكيد', 'Awaiting confirmation'), value: money(m.pending.amount), hint: `${m.pending.count} ${bi(locale, 'دفعة', 'payments')}`, tone: m.pending.count ? 'warn' : '' })}
    ${statCard({ label: bi(locale, 'إجمالي المفتوح', 'Open invoices'), value: money(m.open.amount), hint: `${m.open.count} ${bi(locale, 'فاتورة', 'invoices')}` })}
  </div>`;

  const dues = table({
    columns: [
      { label: bi(locale, 'التاجر', 'Merchant') },
      { label: bi(locale, 'الفاتورة', 'Invoice') },
      { label: bi(locale, 'تاريخ الاستحقاق', 'Due date') },
      { label: bi(locale, 'المتبقي', 'Balance'), align: 'end' }
    ],
    rows: (m.dues || []).map((d) => [
      `<strong>${esc(d.tenant_name)}</strong>${(locale === 'en' ? d.plan_name_en : d.plan_name_ar) ? `<br><span class="muted">${esc(locale === 'en' ? d.plan_name_en : d.plan_name_ar)}</span>` : ''}`,
      `<a href="/control/billing/${attr(d.id)}">${esc(d.number)}</a>`,
      esc(date(d.due_at, locale)),
      esc(money(d.balance))
    ]),
    empty: bi(locale, 'مفيش فواتير مفتوحة', 'No open invoices')
  });

  const body = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الفلوس', 'Money'))}</h2>
      <a class="btn btn-secondary btn-sm" href="/control/money.csv">${esc(bi(locale, 'تصدير CSV', 'Export CSV'))}</a>
    </div>
    ${stats}
  </div>
  <section class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'المستحق ومين عليه', 'Due, soonest first'))}</h2></div>
    ${dues}
  </section>`;
  return page(ctx, { title: bi(locale, 'الفلوس', 'Money'), active: 'money', body });
}


function systemsPage(ctx, { systems = [], modules = [], tenants = {} }) {
  const locale = ctx.locale;
  // The systems, in the merchant's own words. Never the internal key on screen.
  const label = (key) => ({
    store: bi(locale, 'المتجر', 'Store'),
    seller: bi(locale, 'لوحة التاجر', 'Merchant area'),
    ship: bi(locale, 'الشحن', 'Ship'),
    control: bi(locale, 'لوحة التحكم', 'Control')
  }[key] || key);
  const rows = systems.map((s) => [
    `<strong>${esc(label(s.key))}</strong>`,
    esc(String(s.active)),
    esc(String(s.suspended)),
    esc(String(s.tenants || 0))
  ]);
  const body = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الأنظمة على المنصة', 'The systems on the platform'))}</h2></div>
    ${table({
      columns: [
        { label: bi(locale, 'النظام', 'System') },
        { label: bi(locale, 'مشتركين نشطين', 'Active') },
        { label: bi(locale, 'موقوفين', 'Suspended') },
        { label: bi(locale, 'تجار عليه', 'Merchants') }
      ],
      rows,
      empty: bi(locale, 'مفيش أنظمة مسجلة', 'No systems recorded')
    })}
  </div>`;
  return page(ctx, { title: bi(locale, 'الأنظمة', 'Systems'), active: 'systems', body });
}

/**
 * Clients: everyone who registered a client account at the front door.
 *
 * A client here is a person, not a system: his name, his number, how to reach
 * him, and the link of a system he already has if he wrote one. Nothing is
 * created from this page; the owner reads it and decides.
 */
/**
 * One client's page. It answers five questions and stops: who is he, has he got
 * an account, what does he run, has he paid, and when does it end. The state is
 * the subscription's own word — شغال / تجريبي / موقوف / منتهي / ملغي — and the
 * end date is one date, read from one row.
 */
function clientDetail(ctx, { client, activity = [] } = {}) {
  const locale = ctx.locale;
  const clientsService = require('../services/clients');
  const SUB = {
    active: { tone: 'badge-ok', ar: 'شغال', en: 'Running' },
    trial: { tone: 'badge-warn', ar: 'تجريبي', en: 'Trial' },
    suspended: { tone: 'badge-warn', ar: 'موقوف', en: 'Suspended' },
    cancelled: { tone: 'badge-muted', ar: 'ملغي', en: 'Cancelled' },
    none: { tone: 'badge-muted', ar: 'منتهي', en: 'Ended' }
  };
  const state = clientsService.stateOf(client);
  const sub = SUB[String(client.sub_status || '')] || SUB.none;
  const endsAt = client.current_period_end || client.trial_ends_at || null;
  const plan = locale === 'en' ? client.plan_name_en : client.plan_name_ar;
  const dash = '—';

  const person = `<div class="panel">
    <div class="panel-head"><h2>${esc(client.name)}</h2>
      <span class="badge ${state === 'running' ? 'badge-ok' : state === 'account' ? 'badge-warn' : 'badge-muted'}">${esc(
        bi(locale, { registered: 'سجل بس', account: 'عنده حساب', running: 'نظامه شغال', ended: 'منتهي' }[state] || state,
          { registered: 'Registered only', account: 'Has an account', running: 'Running', ended: 'Ended' }[state] || state)
      )}</span></div>
    <div class="detail-grid">
      <div class="detail"><span>${esc(bi(locale, 'الموبايل', 'Mobile'))}</span><strong class="mono" dir="ltr">${esc(client.phone || dash)}</strong></div>
      <div class="detail"><span>${esc(bi(locale, 'البريد', 'Email'))}</span><strong class="mono" dir="ltr">${esc(client.email || dash)}</strong></div>
      <div class="detail"><span>${esc(bi(locale, 'إزاي نوصله', 'How to reach him'))}</span><strong>${esc(client.contact || dash)}</strong></div>
      <div class="detail"><span>${esc(bi(locale, 'سجل في', 'Registered'))}</span><strong>${esc(dateTime(client.created_at, locale))}</strong></div>
    </div>
  </div>`;

  const account = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'حسابه', 'His account'))}</h2></div>
    <div class="detail-grid">
      <div class="detail"><span>${esc(bi(locale, 'حساب مستخدم', 'User account'))}</span><strong>${client.user_id ? esc(client.user_name || client.user_email || '—') : esc(bi(locale, 'لسه مفيش', 'Not yet'))}</strong></div>
      <div class="detail"><span>${esc(bi(locale, 'النظام', 'System'))}</span><strong>${client.tenant_name ? esc(client.tenant_name) : esc(dash)}</strong></div>
      <div class="detail"><span>${esc(bi(locale, 'الباقة', 'Plan'))}</span><strong>${plan ? esc(plan) : esc(dash)}</strong></div>
      <div class="detail"><span>${esc(bi(locale, 'حالة الاشتراك', 'Subscription'))}</span><strong><span class="badge ${sub.tone}">${esc(bi(locale, sub.ar, sub.en))}</span></strong></div>
      <div class="detail"><span>${esc(bi(locale, 'دفع', 'Paid'))}</span><strong>${Number(client.paid_count || 0) > 0 ? esc(bi(locale, 'دفع', 'Paid')) : esc(bi(locale, 'مفيش دفع', 'Not paid'))}</strong></div>
      <div class="detail"><span>${esc(bi(locale, 'ينتهي في', 'Ends on'))}</span><strong>${endsAt ? esc(date(endsAt, locale)) : esc(dash)}</strong></div>
    </div>
    ${client.tenant_id
      ? `<div class="split-actions"><a class="btn btn-secondary btn-sm" href="/control/tenants/${attr(client.tenant_id)}">${esc(bi(locale, 'افتح حسابه في المتاجر', 'Open the tenant'))}</a></div>`
      : `<p class="muted">${esc(bi(locale, 'لسه مفيش نظام على حسابه. طلبه في «طلبات التسجيل».', 'No system on his account yet. His request is in the registration queue.'))}</p>`}
  </div>`;

  const activityList = activity.length
    ? `<ul class="timeline">${activity.map((a) => `<li><strong>${esc(actionLabel(locale, a.action))}</strong><time>${esc(dateTime(a.ts, locale))} · ${esc(a.actor_label || '—')}</time></li>`).join('')}</ul>`
    : `<div class="empty">${esc(bi(locale, 'مفيش نشاط لسه.', 'No activity yet.'))}</div>`;

  return page(ctx, {
    title: client.name,
    active: 'clients',
    subtitle: esc(bi(locale, 'كل حاجة عن حسابه عندنا. مفيش هنا حاجة عن شغل العميل نفسه.', "Everything about his account with us. Nothing here is about the client's own business.")),
    body: `<div class="two-col"><div>${person}${account}</div><div><div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'النشاط', 'Activity'))}</h2></div>${activityList}</div></div></div>`
  });
}

function clientsPage(ctx, { rows = [] } = {}) {
  const locale = ctx.locale;
  const clientsService = require('../services/clients');
  const STATE = {
    registered: { tone: 'badge-muted', ar: 'سجل بس', en: 'Registered only' },
    account: { tone: 'badge-warn', ar: 'عنده حساب', en: 'Has an account' },
    running: { tone: 'badge-ok', ar: 'نظامه شغال', en: 'Running' },
    ended: { tone: 'badge-muted', ar: 'منتهي', en: 'Ended' }
  };
  const dash = '—';
  const tableRows = rows.map((row) => {
    const state = STATE[clientsService.stateOf(row)] || STATE.registered;
    const tenantName = row.tenant_name || '';
    const plan = locale === 'en' ? row.plan_name_en : row.plan_name_ar;
    const endsAt = row.current_period_end || row.trial_ends_at || null;
    const action = row.tenant_id
      ? `<a class="btn btn-secondary btn-sm" href="/control/tenants/${attr(row.tenant_id)}">${esc(bi(locale, 'افتح حسابه', 'Open his account'))}</a>`
      : row.request_id
        ? `<a class="btn btn-secondary btn-sm" href="/control/registrations">${esc(bi(locale, 'افتح طلبه', 'Open his request'))}</a>`
        : `<span class="muted">${esc(dash)}</span>`;
    return [
      `<a href="/control/clients/${attr(row.id)}">${esc(row.name)}</a>`,
      `<span class="mono" dir="ltr">${esc(row.phone)}</span>`,
      row.email ? `<span class="mono" dir="ltr">${esc(row.email)}</span>` : esc(dash),
      `<span class="badge ${state.tone}">${esc(bi(locale, state.ar, state.en))}</span>`,
      row.user_id ? `<span class="badge badge-ok">${esc(bi(locale, 'فيه', 'Yes'))}</span>` : esc(dash),
      tenantName ? esc(tenantName) : esc(dash),
      plan ? esc(plan) : esc(dash),
      row.sub_status ? esc(statusLabel(locale, row.sub_status)) : esc(dash),
      Number(row.paid_count || 0) > 0 ? `<span class="badge badge-ok">${esc(bi(locale, 'دفع', 'Paid'))}</span>` : esc(dash),
      endsAt ? esc(date(endsAt, locale)) : esc(dash),
      action
    ];
  });

  const body = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'العملاء', 'Clients'))}</h2><span class="badge badge-muted">${esc(String(rows.length))}</span></div>
    <p class="muted">${esc(bi(locale, 'كل واحد سجّل من باب المنصة، وحالة حسابه جنبه: عنده حساب، ونظامه شغال ولا لأ، وباقة إيه، ودفع ولا لأ، وينتهي إمتى. مفيش هنا حاجة عن شغل العميل نفسه.', 'Everyone who registered at a platform door, with the state of the account beside him: has an account, is his system running, which plan, has he paid, and when it ends. Nothing here is about the client\'s own business.'))}</p>
    ${table({
      columns: [
        { label: bi(locale, 'الاسم', 'Name') },
        { label: bi(locale, 'الموبايل', 'Mobile') },
        { label: bi(locale, 'البريد', 'Email') },
        { label: bi(locale, 'الحالة', 'State') },
        { label: bi(locale, 'الحساب', 'Account') },
        { label: bi(locale, 'النظام', 'System') },
        { label: bi(locale, 'الباقة', 'Plan') },
        { label: bi(locale, 'الاشتراك', 'Subscription') },
        { label: bi(locale, 'دفع', 'Paid') },
        { label: bi(locale, 'ينتهي', 'Ends') },
        { label: '', align: 'end' }
      ],
      rows: tableRows,
      empty: bi(locale, 'مفيش عملاء لسه.', 'No clients yet.')
    })}
  </div>`;
  return page(ctx, { title: bi(locale, 'العملاء', 'Clients'), active: 'clients', body });
}

module.exports = {
  clientsPage,
  clientDetail,
  supportList,
  supportThread,
  systemsPage,
  moneyPage,
  nav,
  page,
  dashboard,
  registrations,
  registrationDetail,
  tenants,
  tenantDetail,
  tenantNew,
  plansPage,
  planDetail,
  oauthGoPage,
  settingsPage,
  auditPage,
  profilePage
};
