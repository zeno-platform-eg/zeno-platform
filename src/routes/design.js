'use strict';
/**
 * The design system's own surface: the token sheet as a stylesheet, and the page
 * that shows every component in both identities.
 *
 * Nothing here is on a user's path yet — Phase 1 builds the system, and the
 * pages move onto it in the next phase.
 */
const express = require('express');
const tokens = require('../design/tokens');
const ui = require('../design/ui');
const preview = require('../design/preview');
const tenants = require('../services/tenants');
const store = require('../services/store');
const api = require('../core/internalApi');
const { esc, attr } = require('../views/layout');
const { bi } = require('../core/i18n');

const router = express.Router();
const CACHE = tokens.css();

router.get('/design/tokens.css', (req, res) => {
  res.type('css').set('cache-control', 'public, max-age=300').send(CACHE);
});

function page(locale) {
  const swatch = (name) =>
    `<div class="z-stack"><span class="z-swatch" data-token="${attr(name)}"></span><code class="z-hint">--${esc(name)}</code></div>`;
  const colours = ['bg', 'surface', 'surface-2', 'brand', 'accent', 'violet', 'text', 'ok', 'warn', 'danger'].map((key) => swatch(`z-${key}`)).join('');
  const table = ui.table({
    columns: [
      { label: bi(locale, 'الطلب', 'Order') },
      { label: bi(locale, 'الحالة', 'Status') },
      { label: bi(locale, 'الإجمالي', 'Total'), align: 'end' }
    ],
    rows: [
      [esc('INV-000124'), ui.badge({ label: bi(locale, 'تم التسليم', 'Delivered'), tone: 'ok' }), esc('1,240 ج.م')],
      [esc('INV-000125'), ui.badge({ label: bi(locale, 'قيد التحضير', 'Preparing'), tone: 'warn' }), esc('680 ج.م')],
      [esc('INV-000126'), ui.badge({ label: bi(locale, 'ملغي', 'Cancelled'), tone: 'danger' }), esc('95 ج.م')]
    ]
  });
  return `<!doctype html>
<html lang="${attr(locale)}" dir="${locale === 'en' ? 'ltr' : 'rtl'}" data-z-theme="blue" data-z-mode="dark" data-z-perf="balanced">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(bi(locale, 'نظام التصميم — ZENO', 'Design system — ZENO'))}</title>
<link rel="stylesheet" href="/design/tokens.css">
<link rel="stylesheet" href="/assets/design/components.css">
<link rel="stylesheet" href="/assets/design/motion.css">
<script src="/assets/design/theme.js"></script>
<script defer src="/assets/design/perf.js"></script>
</head>
<body class="z-page z-sky">
<div class="z-wrap z-page-pad">
  <span class="z-eyebrow">ZENO COSMIC UNIVERSE</span>
  <h1 class="z-h1">${esc(bi(locale, 'نظام التصميم', 'The design system'))}</h1>
  <p class="z-lead">${esc(bi(locale, 'هوية واحدة، نسختان: الأزرق الكوني والزمردي، ليلي ونهاري، وثلاثة مستويات أداء. كل مكوّن هنا بيقرأ من نفس القيم الأساسية.', 'One system, two identities — cosmic blue and emerald — in dark and light, with three performance levels. Every component here reads the same tokens.'))}</p>

  <section class="z-card" data-z-reveal>
    <h2 class="z-h2">${esc(bi(locale, 'المظهر والتجربة', 'Appearance & experience'))}</h2>
    ${ui.appearanceSwitcher(locale)}
    <p class="z-hint">${esc(bi(locale, 'الاختيار بيتحفظ ويرجع تاني عند الدخول، وبيتبعت للحساب كمان عشان يفتح بيه على أي جهاز.', 'The choice is saved, comes back on the next visit, and is stored on the account so another device opens in it.'))}</p>
  </section>

  <section class="z-card" data-z-reveal>
    <h2 class="z-h2">${esc(bi(locale, 'الألوان', 'Colour'))}</h2>
    <div class="z-colour-grid">${colours}</div>
  </section>

  <section class="z-card" data-z-reveal>
    <h2 class="z-h2">${esc(bi(locale, 'الخطوط', 'Type'))}</h2>
    <h3 class="z-h1">${esc(bi(locale, 'عنوان أول', 'Heading one'))}</h3>
    <h3 class="z-h2">${esc(bi(locale, 'عنوان ثانٍ', 'Heading two'))}</h3>
    <p class="z-lead">${esc(bi(locale, 'نص تمهيدي بحجم أكبر.', 'A lead paragraph.'))}</p>
    <p>${esc(bi(locale, 'نص عادي للقراءة، بمقاس ١٦ بكسل وارتفاع سطر مريح.', 'Body text at 16 pixels with a comfortable line height.'))}</p>
    <p class="z-muted">${esc(bi(locale, 'نص ثانوي للأرقام والتفاصيل.', 'Muted text for numbers and detail.'))}</p>
  </section>

  <section class="z-card" data-z-reveal>
    <h2 class="z-h2">${esc(bi(locale, 'الأزرار', 'Buttons'))}</h2>
    <div class="z-row">
      ${ui.button({ label: bi(locale, 'أساسي', 'Primary') })}
      ${ui.button({ label: bi(locale, 'مميز', 'Accent'), kind: 'accent' })}
      ${ui.button({ label: bi(locale, 'محدد', 'Ghost'), kind: 'ghost' })}
      ${ui.button({ label: bi(locale, 'هادئ', 'Quiet'), kind: 'quiet' })}
      ${ui.button({ label: bi(locale, 'معطل', 'Disabled'), disabled: true })}
    </div>
  </section>

  <section class="z-card" data-z-reveal>
    <h2 class="z-h2">${esc(bi(locale, 'البطاقات والأرقام', 'Cards and figures'))}</h2>
    <div class="z-stats">
      ${ui.stat({ label: bi(locale, 'الطلبات', 'Orders'), value: '128' })}
      ${ui.stat({ label: bi(locale, 'الإيراد', 'Revenue'), value: '84,300 ج.م', tone: 'ok' })}
      ${ui.stat({ label: bi(locale, 'مستحق', 'Outstanding'), value: '6,200 ج.م', tone: 'warn' })}
      ${ui.stat({ label: bi(locale, 'متأخر', 'Overdue'), value: '480 ج.م', tone: 'danger' })}
    </div>
    <div class="z-row z-mt-4">
      ${ui.badge({ label: bi(locale, 'نشط', 'Active'), tone: 'ok' })}
      ${ui.badge({ label: bi(locale, 'بانتظار الدفع', 'Awaiting payment'), tone: 'warn' })}
      ${ui.badge({ label: bi(locale, 'موقوف', 'Suspended'), tone: 'danger' })}
      ${ui.badge({ label: bi(locale, 'علامة', 'Brand'), tone: 'brand' })}
      ${ui.tooltip({ label: '؟', tip: bi(locale, 'تلميح بيظهر بالماوس أو بالكيبورد.', 'A hint shown on hover and on keyboard focus.') })}
    </div>
  </section>

  <section class="z-card" data-z-reveal>
    <h2 class="z-h2">${esc(bi(locale, 'الجداول', 'Tables'))}</h2>
    ${table}
  </section>

  <section class="z-card" data-z-reveal>
    <h2 class="z-h2">${esc(bi(locale, 'النماذج', 'Forms'))}</h2>
    <div class="z-form-grid">
      ${ui.field({ name: 'name', label: bi(locale, 'الاسم', 'Name'), value: bi(locale, 'متجر النور', 'Al Nour store'), locale })}
      ${ui.field({ name: 'phone', label: bi(locale, 'الموبايل', 'Phone'), value: '01012345678', hint: bi(locale, 'بنستخدمه في التنبيهات بس.', 'Used for alerts only.'), locale })}
      ${ui.field({ name: 'amount', label: bi(locale, 'المبلغ', 'Amount'), value: '1200', error: bi(locale, 'المبلغ أكبر من الحد المسموح.', 'Above the allowed limit.'), locale })}
      ${ui.field({ name: 'note', label: bi(locale, 'ملاحظة', 'Note'), type: 'textarea', value: '', locale })}
    </div>
  </section>

  <section class="z-card" data-z-reveal>
    <h2 class="z-h2">${esc(bi(locale, 'الحالات', 'States'))}</h2>
    <div class="z-stack">
      ${ui.emptyState({ title: bi(locale, 'مفيش طلبات في الفترة دي', 'No orders in this period'), body: bi(locale, 'جرّب توسّع الفترة أو غيّر الفلتر.', 'Try a wider period or a different filter.'), action: ui.button({ label: bi(locale, 'كل الفترات', 'All time'), kind: 'ghost', href: '/design-system' }) })}
      ${ui.alert({ message: bi(locale, 'اتحفظت التغييرات.', 'Changes saved.'), tone: 'ok' })}
      ${ui.alert({ message: bi(locale, 'الرقم مش صحيح، راجعه.', 'That number is not valid.'), tone: 'danger' })}
      <div class="z-row"><span class="z-spinner"></span><span class="z-muted">${esc(bi(locale, 'بيحمّل…', 'Loading…'))}</span></div>
      <div class="z-skeleton"></div>
    </div>
  </section>

  <section class="z-card z-glow-border" data-z-reveal>
    <h2 class="z-h2">${esc(bi(locale, 'الحركة', 'Motion'))}</h2>
    <div class="z-stack">
      <p class="z-lead">${esc(bi(locale, 'الزر المهم بس هو اللي حواليه ضوء بيلف، جوّه حدوده بالظبط. مفيش مجسمات ولا حلقات ولا حاجة ثلاثية الأبعاد في المنصة.', 'Only the buttons that matter carry a travelling light, inside their own edge. There are no figures, no rings and nothing three-dimensional anywhere on the platform.'))}</p>
      <div class="z-row">
        ${ui.button({ label: bi(locale, 'زر بضوء بيلف', 'A button with the travelling light'), href: '/design-system' }).replace('z-btn-primary', 'z-btn-primary z-ring-glow')}
        ${ui.button({ label: bi(locale, 'زر عادي', 'A plain button'), kind: 'ghost', href: '/design-system' })}
      </div>
      <p class="z-muted">${esc(bi(locale, 'الضوء بيتوقف لوحده لمن يطلب حركة أقل أو على المستوى الخفيف.', 'The light stops itself for anyone who asked for less motion or on the light level.'))}</p>
    </div>
  </section>
</div>
</body>
</html>`;
}



/**
 * The about page, unchanged in copy and markup, wearing the new identity.
 * The live page keeps its own stylesheet until the owner approves this.
 */
router.get('/design/preview/about', async (req, res, next) => {
  try {
    const brand = await api.get(req, '/api/v1/public/brand');
    const viewsPublic = require('../views/public');
    let html = viewsPublic.aboutPage({ locale: req.locale, brand: brand.body.brand });
    const theme = req.query.theme === 'green' ? 'green' : 'blue';
    const mode = req.query.mode === 'light' ? 'light' : 'dark';
    html = html
      .replace('<html ', `<html data-z-theme="${theme}" data-z-mode="${mode}" data-z-perf="immersive" `)
      .replace('<body', '<body class="about-preview"');
    html = html.replace(
      '<link rel="stylesheet" href="/assets/styles.css">',
      '<link rel="stylesheet" href="/assets/styles.css">\n<link rel="stylesheet" href="/design/tokens.css">\n<link rel="stylesheet" href="/assets/design/components.css">\n<link rel="stylesheet" href="/assets/design/motion.css">\n<script src="/assets/design/theme.js"></script>\n<script defer src="/assets/design/perf.js"></script>'
    );
    // The page keeps its own layout sheet; the skin is loaded after it, so the
    // colours and surfaces are the only thing that changes.
    html = html.replace('<link rel="stylesheet" href="/assets/about.css">',
      '<link rel="stylesheet" href="/assets/about.css">\n<link rel="stylesheet" href="/assets/design/about-cosmic.css">');
    html = html.replace('<link rel="stylesheet" href="/assets/theme-dark.css">', '');
    html = html.replace('<link rel="stylesheet" href="/theme.css">', '');
    res.type('html').send(html);
  } catch (err) {
    next(err);
  }
});

router.get('/design/preview/home', async (req, res, next) => {
  try {
    const plans = await api.get(req, '/api/v1/plans');
    const locale = req.locale === 'en' ? 'en' : 'ar';
    // The glass number cards read the demo store's real figures, the same ones
    // its own dashboard shows. No number on this page is typed by hand.
    let demoStats = null;
    let demoName = '';
    try {
      const demo = tenants.getBySlug('tenant');
      if (demo) {
        demoStats = store.storeStats(demo.id);
        demoName = demo.name || '';
      }
    } catch (err) {
      demoStats = null;
    }
    // The owner is choosing between the grid of nine prices and three detailed
    // package cards, so both layouts ship and either one is one query away.
    const packages = req.query.packages === 'detail' ? 'detail' : 'grid';
    res.type('html').send(preview.doc({ locale, plans: plans.body.plans || [], packages, demoStats, demoName }));
  } catch (err) {
    next(err);
  }
});

router.get('/design-system', (req, res) => {
  res.type('html').send(page(req.locale === 'en' ? 'en' : 'ar'));
});

module.exports = router;
