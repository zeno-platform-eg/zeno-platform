'use strict';

/** The founder's name, with his title, from one place. English on every page. */
const FOUNDER_NAME = require('../config').brand.founderName || 'Programmer Mohamed Fathy';
/** Public pages: landing, pricing, registration, account setup, sign-in, errors. */
const { esc, attr, publicPage, logo, lockup, lockupStack, field, money, badge, founderLine, tenantIcon, hexOr } = require('./layout');
const { t, bi, systemLabel } = require('../core/i18n');

function head({ locale, brand }) {
  const otherLocale = locale === 'en' ? 'ar' : 'en';
  return `<header class="site-head">
  <div class="wrap">
    <a class="head-brand" href="/?lang=${locale}">${lockup({ size: 40, compact: true })}</a>
        <nav class="head-nav">
      <a href="/pricing?lang=${locale}">${esc(bi(locale, 'السيستمات', 'Systems'))}</a>
      <a href="/about?lang=${locale}">${esc(bi(locale, 'من نحن', 'About'))}</a>
      <a class="btn btn-primary btn-sm head-cta" href="/register?lang=${locale}"><span class="lbl-long">${esc(bi(locale, 'سجل طلب سيستمك الآن', 'Request your system now'))}</span><span class="lbl-short">${esc(bi(locale, 'اطلب سيستمك', 'Request a system'))}</span></a>
      <a class="btn btn-ghost btn-sm head-client" href="/client/register?lang=${locale}">${esc(bi(locale, 'تسجيل عميل', 'Register as a client'))}</a>
      <a class="head-login" href="/app/login?lang=${locale}"><span class="lbl-long">${esc(bi(locale, 'دخول العميل', 'Client sign-in'))}</span><span class="lbl-short">${esc(bi(locale, 'دخول', 'Sign in'))}</span></a>
    </nav>
  </div>
</header>`;
}

function landing({ locale, brand, plans }) {
  const composite = plans.filter((p) => ['business', 'business_pro', 'enterprise'].includes(p.system));
  const systems = [
    {
      key: 'store',
      title: bi(locale, 'ZENO Store', 'ZENO Store'),
      desc: bi(locale, 'متجر إلكتروني مستقل بهوية شركتك، منتجاتك وطلباتك وعملاؤك.', 'An independent online store with your own identity, products, orders and customers.')
    },
    {
      key: 'seller',
      title: bi(locale, 'ZENO Seller', 'ZENO Seller'),
      desc: bi(locale, 'بيع ونقاط بيع ومخازن وفواتير وتقارير — نظام إدارة شركة كامل.', 'Sales, POS, inventory, invoices and reports — a full business system.')
    },
    {
      key: 'ship',
      title: bi(locale, 'ZENO Ship', 'ZENO Ship'),
      desc: bi(locale, 'إدارة شحنات ومندوبين وتحصيل الدفع عند الاستلام والتسويات.', 'Shipments, delivery agents, cash-on-delivery and settlements.')
    }
  ];
  const body = `${head({ locale, brand })}
<section class="hero">
  <div class="wrap">
    <div>
      <div class="hero-lockup">${lockupStack({ size: 92, tone: 'hero' })}</div>
      <h1><span class="hero-line">${esc(bi(locale, 'نمنح لأعمالك', 'We give your business'))}</span> <span class="hero-line grad">${esc(bi(locale, 'قوة', 'power'))}</span></h1>
      <p class="lead">${esc(
        bi(
          locale,
          'اطلب سيستمك بلوجو شركتك، وقاعدة بياناتك لوحدك، وإحنا معاك لحد ما يشتغل.',
          'Order your system with your own logo, on a database of your own, and we stay with you until it runs.'
        )
      )}</p>
      <div class="hero-cta">
        <a class="btn btn-primary" href="/register?lang=${locale}">${esc(bi(locale, 'سجل طلب سيستمك الآن', 'Request your system now'))}</a>
        <a class="btn btn-secondary" href="/client/register?lang=${locale}">${esc(bi(locale, 'تسجيل عميل', 'Register as a client'))}</a>
      </div>
      <p class="hero-note">${esc(founderLine(locale))}</p>
    </div>
    <div class="hero-card">
      <h3>${esc(bi(locale, 'الأنظمة المتاحة', 'Available systems'))}</h3>
      ${systems
        .map(
          (s) => `<div class="sys-row">
            <span class="sys-dot">${esc(bi(locale, { store: 'متجر', seller: 'بيع', ship: 'شحن' }[s.key], { store: 'ST', seller: 'SL', ship: 'SH' }[s.key]))}</span>
            <div><strong>${esc(s.title)}</strong><span>${esc(s.desc.split('،')[0].split(',')[0])}</span></div>
          </div>`
        )
        .join('')}
      <div class="sys-row">
        <span class="sys-dot">${esc(bi(locale, 'باقات', 'PK'))}</span>
        <div><strong>${esc(bi(locale, 'باقات مجمّعة', 'Combined packages'))}</strong><span>${esc(bi(locale, 'أكثر من نظام متوصل ببعض', 'Multiple systems connected together'))}</span></div>
      </div>
    </div>
  </div>
</section>

<section class="section">
  <div class="wrap">
    <div class="section-head">
      <h2>${esc(bi(locale, 'كل نظام شغال لوحده أو متوصل بغيره', 'Each system works alone, or connected'))}</h2>
      <p>${esc(bi(locale, 'تبدأ بنظام واحد، وتضيف التاني وقت ما تحتاجه. البيانات بتفضل بتاعتك.', 'Start with one system and add another when you need it. Your data stays yours.'))}</p>
    </div>
    <div class="grid-3">
      ${systems
        .map(
          (s) => `<article class="card card-feature">
            <span class="plan-tag">${esc(s.title)}</span>
            <p>${esc(s.desc)}</p>
          </article>`
        )
        .join('')}
    </div>
  </div>
</section>

<section class="section section-alt">
  <div class="wrap">
    <div class="section-head">
      <h2>${esc(bi(locale, 'باقات جاهزة بأسعار واضحة', 'Ready packages, clear prices'))}</h2>
      <p>${esc(bi(locale, 'كل الأسعار بالجنيه المصري، شهري أو سنوي. تفاصيل كل باقة قابلة للتعديل من الإدارة.', 'All prices in EGP, monthly or annual. Package details are configurable by the platform.'))}</p>
    </div>
    <div class="grid-3">
      ${composite
        .map(
          (p, i) => `<article class="card pkg-card ${i === 1 ? 'card-accent' : ''}">
            <span class="plan-tag">${esc(p.name_ar)}</span>
            <div class="price"><span class="price-num">${esc(money(p.price_monthly, p.currency))}</span> <small>${esc(bi(locale, '/ شهر', '/ month'))}</small></div>
            ${annualLine({ locale, plan: p })}
            <ul>
              ${p.features
                .filter((f) => f.enabled && ['users', 'products', 'branches', 'warehouses', 'monthly_shipments'].includes(f.feature_key))
                .slice(0, 4)
                .map((f) => `<li>${esc(featureLine(locale, f))}</li>`)
                .join('')}
            </ul>
            <div class="form-actions"><a class="btn btn-secondary btn-sm" href="/pricing?lang=${locale}">${esc(bi(locale, 'التفاصيل', 'Details'))}</a></div>
          </article>`
        )
        .join('')}
    </div>
  </div>
</section>

<section class="section">
  <div class="wrap">
    <div class="section-head">
      <h2>${esc(bi(locale, 'إزاي بتبدأ', 'How it starts'))}</h2>
    </div>
    <div class="grid-3">
      <article class="card"><h3>١. ${esc(bi(locale, 'اطلب حساب', 'Request access'))}</h3><p>${esc(bi(locale, 'املأ بيانات شركتك واختار النظام اللي محتاجه.', 'Fill in your company details and pick the system you need.'))}</p></article>
      <article class="card"><h3>٢. ${esc(bi(locale, 'مراجعة وموافقة', 'Review and approval'))}</h3><p>${esc(bi(locale, 'فريق ZENO بيراجع الطلب ويحدد الباقة والتجربة لو متاحة.', 'The ZENO team reviews the request and sets the package and trial if available.'))}</p></article>
      <article class="card"><h3>٣. ${esc(bi(locale, 'حسابك بهويتك', 'Your own branded account'))}</h3><p>${esc(bi(locale, 'تستلم رابط تفعيل، وتظبط شعارك وألوانك وتبدأ شغل.', 'You receive a setup link, set your logo and colours, and start working.'))}</p></article>
    </div>
  </div>
</section>`;
  return publicPage({ locale, title: bi(locale, 'أنظمة جاهزة لتشغيل أعمالك', 'Ready systems for your business'), brand, body, bodyClass: 'page-landing' });
}

function featureLine(locale, feature) {
  const name = locale === 'en' ? feature.name_en : feature.name_ar;
  const value = feature.limit_value;
  if (feature.unit === 'bool') return name;
  return `${name}: ${value}`;
}


const SYSTEM_NAME = { store: 'ZENO Store', seller: 'ZENO Seller', ship: 'ZENO Ship' };

/**
 * The annual option on a card: the year's price, then the offer it carries.
 * It is one row that wraps on a phone rather than a second price block, so the
 * card keeps its shape at every width.
 */
function annualLine({ locale, plan }) {
  const offer = annualOffer(plan);
  const sum = `<span class="price-annual-sum">${esc(money(plan.price_annual, plan.currency))}</span>`;
  const per = `<small>${esc(bi(locale, 'سنوياً', 'a year'))}</small>`;
  if (!offer) return `<p class="price-annual">${sum} ${per}</p>`;
  const freeLabel =
    offer.freeMonths === 2
      ? bi(locale, 'شهرين مجاناً', 'Two months free')
      : bi(locale, `${offer.freeMonths} شهور مجاناً`, `${offer.freeMonths} months free`);
  return `<p class="price-annual">${sum} ${per}
    <span class="price-offer">${esc(`${freeLabel} · ${bi(locale, 'توفير', 'save')} `)}${esc(money(offer.saving, plan.currency))}</span>
  </p>`;
}

/**
 * What a bundle saves against buying its systems separately.
 *
 * When the bundle is not actually cheaper than its own parts, printing
 * «توفير ٠ ج.م» reads as a bug on the page. It says what the bundle is instead,
 * and the Founder sees the real numbers in the report rather than a zero.
 */
function bundleSavingLine({ locale, plan, byCode }) {
  const saving = bundleSaving(plan, byCode);
  if (saving > 0) {
    return `<p class="pkg-save">${bi(
      locale,
      `توفير ${money(saving, plan.currency)} شهرياً عن الشراء المنفصل`,
      `Saves ${money(saving, plan.currency)} a month over buying separately`
    )}</p>`;
  }
  return `<p class="pkg-save pkg-save-neutral">${esc(
    bi(locale, 'الأنظمة دي مع بعض في حساب واحد وفاتورة واحدة', 'These systems together, in one account and one invoice')
  )}</p>`;
}

/**
 * The systems a bundle is built from, in the order the appendix names them.
 * The product names are Latin, so they are isolated LTR inside an RTL sentence;
 * without that, "ZENO Store + ZENO Seller" renders with the plus signs and the
 * Arabic label interleaved.
 */
function bundleSystems(locale, plan, byCode) {
  const parts = (plan.includes || []).map((code) => byCode[code]).filter(Boolean);
  const systems = [...new Set(parts.map((p) => SYSTEM_NAME[p.system]).filter(Boolean))];
  const professional = parts.length > 0 && parts.every((p) => String(p.tier || '').toLowerCase() === 'professional');
  const names = `<span class="pkg-names" dir="ltr">${esc(systems.join(' + '))}</span>`;
  const suffix = professional
    ? ` <span class="pkg-edition">${esc(bi(locale, '(النسخة الاحترافية)', '(professional editions)'))}</span>`
    : '';
  return `${names}${suffix}`;
}

/** What the bundle saves against buying its systems separately, monthly. */
function bundleSaving(plan, byCode) {
  const parts = (plan.includes || []).map((code) => byCode[code]).filter(Boolean);
  const separate = parts.reduce((sum, p) => sum + Number(p.price_monthly || 0), 0);
  return Math.max(0, separate - Number(plan.price_monthly || 0));
}

/**
 * The annual offer, stated from the numbers instead of assumed.
 *
 * Every plan is priced so a year costs ten months, which means the annual option
 * hands back two months. Rather than trust that, the saving is the difference
 * between twelve monthly payments and the annual price, so a plan priced
 * differently would say a different thing and never a wrong one.
 */
function annualOffer(plan) {
  const monthly = Number(plan.price_monthly || 0);
  const annual = Number(plan.price_annual || 0);
  if (!monthly || !annual || annual >= monthly * 12) return null;
  const saving = monthly * 12 - annual;
  const freeMonths = Math.round((saving / monthly) * 10) / 10;
  return { saving, freeMonths, months: 10 };
}

/**
 * A bundle card: what you get in systems first, price, saving, and the full
 * feature list behind "عرض المزيد". It is a native <details>, so it opens with
 * no JavaScript and cannot break the layout; each card is aligned to the top of
 * its row, so opening one never moves its neighbours.
 */
function packageCard({ locale, plan, byCode }) {
  const features = (plan.features || []).filter((f) => f.enabled);
  return `<article class="card pkg-card">
    <span class="plan-tag">${esc(locale === 'en' ? plan.name_en : plan.name_ar)}</span>
    <div class="price"><span class="price-num">${esc(money(plan.price_monthly, plan.currency))}</span> <small>${esc(bi(locale, '/ شهر', '/ month'))}</small></div>
    ${annualLine({ locale, plan })}
    <p class="pkg-systems"><span class="pkg-label">${esc(bi(locale, 'تشمل:', 'Includes:'))}</span> ${bundleSystems(locale, plan, byCode)}</p>
    ${bundleSavingLine({ locale, plan, byCode })}
    <details class="pkg-more">
      <summary><span class="lbl-more">${esc(bi(locale, 'عرض المزيد', 'Show more'))}</span><span class="lbl-less">${esc(bi(locale, 'عرض أقل', 'Show less'))}</span></summary>
      <ul>${features.map((f) => `<li>${esc(featureLine(locale, f))}</li>`).join('')}</ul>
    </details>
    <div class="form-actions"><a class="btn btn-primary btn-sm" href="/register?lang=${locale}&system=${attr(plan.system)}">${esc(bi(locale, 'اطلب', 'Request'))}</a></div>
  </article>`;
}

function pricing({ locale, brand, plans }) {
  // plan_includes stores plan ids; look up by both id and code so either works.
  const byCode = Object.fromEntries(plans.flatMap((p) => [[p.id, p], [p.code, p]]));
  const groups = [
    { system: 'store', label: bi(locale, 'ZENO Store — المتجر الإلكتروني', 'ZENO Store — e-commerce') },
    { system: 'seller', label: bi(locale, 'ZENO Seller — البيع والمخازن', 'ZENO Seller — sales & inventory') },
    { system: 'ship', label: bi(locale, 'ZENO Ship — الشحن', 'ZENO Ship — shipping') },
    { system: 'business', label: bi(locale, 'الباقات المجمّعة', 'Combined packages') }
  ];
  const body = `${head({ locale, brand })}
<section class="section u-12">
  <div class="wrap">
    <div class="section-head">
      <h2>${esc(bi(locale, 'الباقات والأسعار', 'Plans and pricing'))}</h2>
      <p>${esc(bi(locale, 'كل الأسعار بالجنيه المصري. التجربة المجانية اختيارية وبيحددها فريق ZENO لكل عميل.', 'All prices in EGP. Free trials are optional and decided by the ZENO team per customer.'))}</p>
    </div>
    ${groups
      .map((group) => {
        const list = plans.filter((p) =>
          group.system === 'business'
            ? ['business', 'business_pro', 'enterprise'].includes(p.system)
            : p.system === group.system
        );
        return `<div class="panel">
          <div class="panel-head"><h2>${esc(group.label)}</h2></div>
          <div class="grid-${Math.min(3, list.length)}">
            ${list
              .map((p) =>
                group.system === 'business'
                  ? packageCard({ locale, plan: p, byCode })
                  : `<article class="card">
                  <span class="plan-tag">${esc(locale === 'en' ? p.name_en : p.name_ar)}</span>
                  <div class="price"><span class="price-num">${esc(money(p.price_monthly, p.currency))}</span> <small>${esc(bi(locale, '/ شهر', '/ month'))}</small></div>
                  ${annualLine({ locale, plan: p })}
                  <ul>${p.features
                    .filter((f) => f.enabled)
                    .map((f) => `<li>${esc(featureLine(locale, f))}</li>`)
                    .join('')}</ul>
                  <div class="form-actions"><a class="btn btn-primary btn-sm" href="/register?lang=${locale}&system=${attr(p.system)}">${esc(bi(locale, 'اطلب', 'Request'))}</a></div>
                </article>`
              )
              .join('')}
          </div>
        </div>`;
      })
      .join('')}
  </div>
</section>`;
  return publicPage({ locale, title: bi(locale, 'الباقات والأسعار', 'Plans and pricing'), brand, body });
}

/**
 * «من نحن» — the company page.
 *
 * Six sections in the order he set: the opening, the founder, what ZENO does,
 * the vision and the mission, why ZENO, and how to reach us. Nothing invented:
 * no founding story, no numbers, no certifications. The founder's photograph is
 * his own, cropped to head and shoulders and otherwise untouched.
 */
const ABOUT_SYSTEMS = [
  ['store', 'أنظمة إدارة المتاجر الإلكترونية', 'E-commerce store systems'],
  ['seller', 'أنظمة التجار والبائعين', 'Merchant and seller systems'],
  ['boxes', 'إدارة المنتجات والمخزون والطلبات', 'Products, stock and orders'],
  ['truck', 'أنظمة الشحن والتوصيل', 'Shipping and delivery systems'],
  ['users', 'إدارة العملاء والمبيعات', 'Customers and sales'],
  ['team', 'إدارة العمليات والموظفين', 'Operations and staff'],
  ['chart', 'التقارير والتحليلات', 'Reports and analytics'],
  ['spark', 'الحلول الذكية والأتمتة', 'Smart solutions and automation'],
  ['layers', 'باقات وخدمات تناسب أحجام الأنشطة المختلفة', 'Packages that fit every size of business']
];

const ABOUT_WHY = [
  ['منصة متكاملة بدلاً من تعدد الأنظمة', 'One platform instead of many systems'],
  ['حلول مرنة لمختلف الأنشطة', 'Flexible solutions for different activities'],
  ['إدارة مركزية للأعمال', 'Central management of the business'],
  ['تجربة استخدام سهلة ومنظمة', 'An easy, orderly experience'],
  ['قابلية التطوير والتوسع', 'Room to grow'],
  ['باقات متعددة حسب احتياجات العميل', 'Packages for each customer\'s needs'],
  ['متابعة وتحليلات تساعد في اتخاذ القرارات', 'Tracking and analysis that help decisions']
];

function aboutIcon(name) {
  const paths = {
    store: '<path d="M4 9h16l-1 11H5z"/><path d="M8 9V7a4 4 0 0 1 8 0v2"/>',
    seller: '<path d="M3 6h18v5H3z"/><path d="M5 11v8h14v-8"/>',
    boxes: '<path d="M3 8l9-4 9 4-9 4z"/><path d="M3 8v8l9 4 9-4V8"/><path d="M12 12v8"/>',
    truck: '<path d="M3 7h11v9H3z"/><path d="M14 10h4l3 3v3h-7z"/><circle cx="7" cy="18" r="1.6"/><circle cx="17" cy="18" r="1.6"/>',
    users: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 6a3 3 0 0 1 0 6"/><path d="M18 20c0-2.4-1-4.3-2.5-5.4"/>',
    team: '<circle cx="12" cy="7" r="3"/><path d="M5 20c0-3.9 3.1-7 7-7s7 3.1 7 7"/>',
    chart: '<path d="M4 20V6"/><path d="M4 20h16"/><path d="M8 20v-6"/><path d="M13 20v-9"/><path d="M18 20V8"/>',
    spark: '<path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"/>',
    layers: '<path d="M12 4l8 4-8 4-8-4z"/><path d="M4 12l8 4 8-4"/><path d="M4 16l8 4 8-4"/>'
  };
  return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.layers}</svg>`;
}

function aboutPage({ locale, brand }) {
  const en = locale === 'en';
  const body = `${head({ locale, brand })}

<section class="section about-hero">
  <div class="wrap about-hero-inner">
    <p class="about-kicker">${esc(bi(locale, 'من نحن', 'About us'))}</p>
    <h1 class="about-title">
      <span>${esc(bi(locale, 'مهما كان نشاطك…', 'Whatever your business…'))}</span>
      <span class="about-title-accent">ZENO</span>
      <span>${esc(bi(locale, 'هي منصتك لإدارة وتطوير أعمالك.', 'is your platform to run and grow your business.'))}</span>
    </h1>
    <p class="about-lead">${esc(bi(locale, 'كل ما يحتاجه عملك، في منصة واحدة.', 'Everything your business needs, in one platform.'))}</p>
    <p class="about-body">${esc(bi(locale,
      'من التجارة الإلكترونية وإدارة المتاجر والتجار، إلى الشحن والعمليات والإدارة الذكية. نجمع لك الأدوات والحلول التي تحتاجها في مكان واحد، لتدير أعمالك بكفاءة أكبر وتتوسع بثقة.',
      'From e-commerce and running stores and merchants, to shipping, operations and smart management. We bring the tools and the solutions you need into one place, so you run your business with more control and grow with confidence.'))}</p>
    <div class="about-signature">
      <span class="about-tagline" dir="ltr">POWERING YOUR BUSINESS.</span>
      <span class="about-signature-ar">${esc(bi(locale, 'نمنح أعمالك القوة.', 'We give your business its power.'))}</span>
    </div>
    <div class="about-hero-actions">
      <a class="btn btn-primary" href="/pricing?lang=${locale}">${esc(bi(locale, 'استكشاف الأنظمة والباقات', 'Explore systems and packages'))}</a>
      <a class="btn btn-secondary" href="/register?lang=${locale}">${esc(bi(locale, 'طلب الاشتراك', 'Request access'))}</a>
    </div>
  </div>
</section>

<section class="section about-founder">
  <div class="wrap about-founder-inner">
    <div class="founder-frame">
      <img src="/brand/founder.png" alt="${attr(`${FOUNDER_NAME} — founder of ZENO`)}" width="720" height="960" loading="lazy" decoding="async">
    </div>
    <div class="founder-copy">
      <h2 class="about-h2">Platform Leadership</h2>
      <p class="founder-name" dir="ltr">Programmer Mohamed Fathy</p>
      <p class="founder-role" dir="ltr">Founder &amp; Programmer – ZENO</p>
      <p class="about-body">${esc(bi(locale,
        `يقود ${FOUNDER_NAME} رؤية المنصة وتطويرها: تحديد ما يحتاجه السوق فعلاً، وبناء نظام واحد يربط المتجر والبيع والشحن في تجربة واحدة. توجه المنصة يقوم على أدوات عملية يستخدمها صاحب العمل كل يوم، وبيانات تعود إليه هو.`,
        'Programmer Mohamed Fathy leads the platform\'s vision and its development: deciding what the market actually needs, and building one system that connects the store, the selling and the shipping into a single experience. The direction is practical tools a business owner uses every day, and data that belongs to him.'))}</p>
      <a class="founder-call" href="tel:+201215397276"><span aria-hidden="true">☎</span> 01215397276</a>
    </div>
  </div>
</section>

<section class="section about-offer">
  <div class="wrap">
    <h2 class="about-h2">${esc(bi(locale, 'ماذا تقدم ZENO؟', 'What ZENO offers'))}</h2>
    <div class="offer-grid">
      ${ABOUT_SYSTEMS.map(([icon, ar, eng]) => `<article class="offer-card">
        <span class="offer-icon">${aboutIcon(icon)}</span>
        <h3>${esc(bi(locale, ar, eng))}</h3>
      </article>`).join('')}
    </div>
  </div>
</section>

<section class="section about-vision">
  <div class="wrap vision-grid">
    <article class="vision-card">
      <h2 class="about-h2">${esc(bi(locale, 'رؤيتنا', 'Our vision'))}</h2>
      <p class="about-body">${esc(bi(locale,
        'أن تكون ZENO وجهة تقنية متكاملة تساعد مختلف الأنشطة التجارية على إدارة أعمالها وتطويرها من خلال منظومة رقمية واحدة.',
        'For ZENO to be a single technical destination that helps businesses of every kind run and improve their work through one digital system.'))}</p>
    </article>
    <article class="vision-card">
      <h2 class="about-h2">${esc(bi(locale, 'رسالتنا', 'Our mission'))}</h2>
      <p class="about-body">${esc(bi(locale,
        'تبسيط إدارة الأعمال، وربط العمليات والخدمات في تجربة موحدة، وتوفير أدوات تساعد أصحاب المشاريع والتجار على النمو والتوسع.',
        'To make running a business simpler: join operations and services into one experience, and give owners and merchants the tools that help them grow.'))}</p>
    </article>
  </div>
</section>

<section class="section about-why">
  <div class="wrap">
    <h2 class="about-h2">${esc(bi(locale, 'لماذا ZENO؟', 'Why ZENO?'))}</h2>
    <ul class="why-list">
      ${ABOUT_WHY.map(([ar, eng]) => `<li><span class="why-dot" aria-hidden="true"></span>${esc(bi(locale, ar, eng))}</li>`).join('')}
    </ul>
  </div>
</section>

<section class="section about-contact">
  <div class="wrap contact-inner">
    <div>
      <h2 class="about-h2">${esc(bi(locale, 'تواصل معنا', 'Contact us'))}</h2>
      <p class="about-body">${esc(bi(locale, 'الدعم والتواصل الرسمي على الرقم ده، ومنه تطلب اشتراك أو تستكشف الأنظمة.', 'Official support and contact is this number, and from here you can request access or explore the systems.'))}</p>
      <a class="contact-phone" href="tel:+201215397276"><span aria-hidden="true">☎</span> 01215397276</a>
    </div>
    <div class="contact-actions">
      <a class="btn btn-primary" href="tel:+201215397276">${esc(bi(locale, 'تواصل مع فريق ZENO', 'Talk to the ZENO team'))}</a>
      <a class="btn btn-secondary" href="/pricing?lang=${locale}">${esc(bi(locale, 'استكشاف الأنظمة والباقات', 'Explore systems and packages'))}</a>
      <a class="btn btn-ghost" href="/register?lang=${locale}">${esc(bi(locale, 'طلب الاشتراك', 'Request access'))}</a>
    </div>
  </div>
</section>`;
  return publicPage({
    locale,
    title: bi(locale, 'من نحن — زينو', 'About ZENO'),
    brand,
    body,
    bodyClass: 'page-about',
    description: bi(locale, 'زينو: منصة واحدة لإدارة المتاجر والتجار والشحن والعمليات.', 'ZENO: one platform for stores, merchants, shipping and operations.'),
    extraCss: ['/assets/about.css']
  });
}

function registerPage({ locale, brand, errors = {}, values = {}, notice = '', csrf = '' }) {
  const err = (name) => (errors[name] ? errors[name][locale] || errors[name].ar : '');
  const val = (name, fallback = '') => values[name] || fallback;
  const systemOptions = [
    { value: '', label: bi(locale, 'اختار النظام', 'Choose a system') },
    { value: 'store', label: systemLabel(locale, 'store') },
    { value: 'seller', label: systemLabel(locale, 'seller') },
    { value: 'ship', label: systemLabel(locale, 'ship') },
    { value: 'business', label: systemLabel(locale, 'business') },
    { value: 'business_pro', label: systemLabel(locale, 'business_pro') },
    { value: 'enterprise', label: systemLabel(locale, 'enterprise') }
  ];
  const body = `${head({ locale, brand })}
<section class="section u-13">
  <div class="wrap u-14">
    <div class="section-head u-15">
      <h2>${esc(bi(locale, 'اطلب حساب على ZENO', 'Request a ZENO account'))}</h2>
      <p>${esc(bi(locale, 'الطلب بيتراجع من فريق ZENO. بعد الموافقة فريق ZENO هيسلّمك رابط التفعيل بنفسه، مفيش بريد ولا رسايل بتتبعت من النظام.', 'Requests are reviewed by the ZENO team. Once approved, the ZENO team hands you the setup link themselves; this build sends no email and no messages.'))}</p>
    </div>
    ${notice ? `<div class="alert alert-warn">${esc(notice)}</div>` : ''}
    <form method="post" action="/register?lang=${locale}" class="panel" novalidate>
      ${csrf ? `<input type="hidden" name="_csrf" value="${attr(csrf)}">` : ''}
      <div class="form-grid">
        ${field({ name: 'full_name', label: t(locale, 'label.full_name'), value: val('full_name'), error: err('full_name'), required: true, locale })}
        ${field({ name: 'company_name', label: t(locale, 'label.company_name'), value: val('company_name'), error: err('company_name'), required: true, locale })}
        ${field({ name: 'email', label: t(locale, 'label.email'), type: 'email', value: val('email'), error: err('email'), required: true, locale })}
        ${field({ name: 'phone', label: t(locale, 'label.phone'), type: 'tel', value: val('phone'), error: err('phone'), required: true, placeholder: '01012345678', locale })}
        ${field({ name: 'password', label: t(locale, 'label.password'), type: 'password', error: err('password'), required: true, hint: bi(locale, '١٠ أحرف على الأقل، فيها حرف ورقم', 'At least 10 characters, with a letter and a number'), locale })}
        ${field({ name: 'password_confirm', label: t(locale, 'label.password_confirm'), type: 'password', error: err('password_confirm'), required: true, locale })}
        ${field({ name: 'business_activity', label: t(locale, 'label.business_activity'), value: val('business_activity'), error: err('business_activity'), required: true, placeholder: bi(locale, 'مثال: ملابس، سوبر ماركت، صيدلية', 'e.g. clothing, supermarket, pharmacy'), locale })}
        ${field({ name: 'requested_system', label: t(locale, 'label.requested_system'), type: 'select', value: val('requested_system'), error: err('requested_system'), required: true, options: systemOptions, locale })}
        ${field({ name: 'country', label: t(locale, 'label.country'), value: val('country', 'مصر'), error: err('country'), required: true, locale })}
        ${field({ name: 'city', label: t(locale, 'label.city'), value: val('city'), error: err('city'), required: true, placeholder: bi(locale, 'مثال: بنها', 'e.g. Banha'), locale })}
        <div class="span-2">
          ${field({ name: 'business_description', label: t(locale, 'label.business_description'), type: 'textarea', value: val('business_description'), error: err('business_description'), rows: 4, hint: bi(locale, 'اختياري — بيساعدنا نراجع الطلب أسرع', 'Optional — helps us review faster'), locale })}
        </div>
        <div class="span-2">
          <label class="check">
            <input type="checkbox" name="terms" ${val('terms') ? 'checked' : ''}>
            <span>${esc(bi(locale, 'أوافق على شروط الاستخدام وسياسة الخصوصية، وبأكد إن البيانات صحيحة.', 'I accept the terms of use and privacy policy, and confirm the details are accurate.'))}</span>
          </label>
          ${err('terms') ? `<span class="field-error">${esc(err('terms'))}</span>` : ''}
        </div>
      </div>
      <div class="form-actions">
        <button class="btn btn-primary" type="submit">${esc(bi(locale, 'إرسال الطلب', 'Submit request'))}</button>
        <a class="btn btn-ghost" href="/?lang=${locale}">${esc(bi(locale, 'رجوع', 'Back'))}</a>
      </div>
      <p class="muted u-3">${esc(founderLine(locale))}</p>
    </form>
  </div>
</section>`;
  return publicPage({ locale, title: bi(locale, 'اطلب حساب', 'Request access'), brand, body });
}

function registerSuccess({ locale, brand, reference, autoApproved }) {
  const body = `${head({ locale, brand })}
<section class="section">
  <div class="wrap u-16">
    <div class="panel u-17">
      <div class="u-18"><svg class="done-mark" viewBox="0 0 48 48" width="46" height="46" aria-hidden="true"><circle cx="24" cy="24" r="22" fill="none" stroke="rgba(52,211,153,.55)" stroke-width="2"/><path d="M15 24.5l6.2 6.2L33 18" fill="none" stroke="#34d399" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
      <h2>${esc(bi(locale, 'وصلنا طلبك', 'We received your request'))}</h2>
      <p>${esc(
        autoApproved
          ? bi(locale, 'طلبك اتوافق عليه. رابط التفعيل هيتسلّمك من فريق ZENO بنفسه، مفيش بريد ولا رسايل بتتبعت من النظام.', 'Your request was approved. The ZENO team hands you the setup link themselves; this build sends no email and no messages.')
          : bi(locale, 'طلبك لسه تحت المراجعة. لما نوافق عليه، فريق ZENO هيسلّمك رابط التفعيل بنفسه، مفيش بريد ولا رسايل بتتبعت من النظام.', 'Your request is still under review. Once it is approved, the ZENO team hands you the setup link themselves; this build sends no email and no messages.')
      )}</p>
      <div class="detail u-19">
        <span>${esc(bi(locale, 'رقم الطلب', 'Reference'))}</span>
        <strong class="mono">${esc(reference)}</strong>
      </div>
      <div><a class="btn btn-secondary" href="/?lang=${locale}">${esc(bi(locale, 'الصفحة الرئيسية', 'Home'))}</a></div>
    </div>
  </div>
</section>`;
  return publicPage({ locale, title: bi(locale, 'تم استلام الطلب', 'Request received'), brand, body });
}

function setPasswordPage({ locale, brand, token, error = '', done = false, email = '', csrf = '' }) {
  const body = `${head({ locale, brand })}
<section class="section">
  <div class="wrap u-20">
    <div class="panel">
      <h2>${esc(bi(locale, 'تفعيل الحساب', 'Activate your account'))}</h2>
      ${done
        ? `<div class="alert alert-ok">${esc(bi(locale, 'تم تفعيل الحساب. تقدر تدخل دلوقتي.', 'Your account is active. You can sign in now.'))}</div>
           <a class="btn btn-primary" href="/app/login?lang=${locale}">${esc(bi(locale, 'دخول مساحة العمل', 'Sign in to your workspace'))}</a>`
        : `<p class="muted">${esc(bi(locale, 'اختار كلمة مرور جديدة لحسابك.', 'Choose a new password for your account.'))} ${email ? esc(email) : ''}</p>
           ${error ? `<div class="alert alert-danger">${esc(error)}</div>` : ''}
           <form method="post" action="/set-password?lang=${locale}">
             <input type="hidden" name="token" value="${attr(token)}">
             ${csrf ? `<input type="hidden" name="_csrf" value="${attr(csrf)}">` : ''}
             ${field({ name: 'password', label: t(locale, 'label.password'), type: 'password', required: true, locale, hint: bi(locale, '١٠ أحرف على الأقل، فيها حرف ورقم', 'At least 10 characters, with a letter and a number') })}
             ${field({ name: 'password_confirm', label: t(locale, 'label.password_confirm'), type: 'password', required: true, locale })}
             <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'تفعيل الحساب', 'Activate account'))}</button></div>
           </form>`}
    </div>
  </div>
</section>`;
  return publicPage({ locale, title: bi(locale, 'تفعيل الحساب', 'Activate account'), brand, body });
}

/**
 * The one door beside the sign-in form: become a client of the platform.
 *
 * A client account is a person — his name, his number and how to reach him —
 * and nothing else. Asking for a system is a different door: it is the
 * landing page's own request, and it also lives inside his account once he is
 * signed in. Keeping them apart is the point.
 */
function loginPage({ locale, brand, surface = 'app', next = '', error = '', email = '', csrf = '', lookup = null }) {
  const isControl = surface === 'control';
  const isShip = surface === 'ship';
  const action = isControl ? '/control/login' : isShip ? '/ship/login' : '/app/login';
  // One card, one job. The per-door sentence is the only copy that changes
  // between the three doors: the platform's own team, the shipping desk, and a
  // client signing in to the systems they rent.
  const title = bi(locale, 'تسجيل الدخول', 'Sign in');
  const subtitle = isControl
    ? bi(locale, 'بريد فريق المنصة وكلمة المرور', 'Platform email and password')
    : isShip
      ? bi(locale, 'بريد حساب المتجر وكلمة المرور', 'Store account email and password')
      : bi(locale, 'بريد حسابك وكلمة المرور', 'Your account email and password');
  const otherLocale = locale === 'en' ? 'ar' : 'en';
  // Everything that used to sit beside the form now sits under the card as one
  // row of small links: the other door, the language switch, and on the
  // platform's own door the founder line.
  const links = [
    isControl
      ? `<a href="/app/login?lang=${locale}">${esc(bi(locale, 'مش من فريق المنصة؟ دخول مساحة العمل', 'Not platform staff? Workspace sign-in'))}</a>`
      : `<a href="/control/login?lang=${locale}">${esc(bi(locale, 'دخول الإدارة', 'Control sign-in'))}</a>`,
    `<a href="?lang=${otherLocale}">${locale === 'en' ? 'العربية' : 'English'}</a>`
  ];
  const body = `<div class="auth-door">
  <div class="auth-lockup">
    <img class="lockup lockup-img lk-auth" src="/brand/zeno-lockup.jpg" alt="ZENO — زينو للبرمجة — POWER YOUR BUSINESS." width="1072" height="1072" decoding="async">
  </div>
  <section class="auth-card">
    <h1>${esc(title)}</h1>
    <p class="sub">${esc(subtitle)}</p>
    <form method="post" action="${action}?lang=${locale}">
      <input type="hidden" name="next" value="${attr(next)}">
      ${csrf ? `<input type="hidden" name="_csrf" value="${attr(csrf)}">` : ''}
      ${field({ name: 'email', label: t(locale, 'label.email'), type: 'email', value: email, required: true, locale })}
      ${field({ name: 'password', label: t(locale, 'label.password'), type: 'password', required: true, locale })}
      <button class="btn btn-primary btn-block" type="submit">${esc(bi(locale, 'دخول', 'Sign in'))}</button>
    </form>
    ${
      // A person with no account is standing on the client door: the way to ask
      // for one belongs under the button he just looked at, not in the row of
      // small links where the language switch lives.
      isControl || isShip
        ? ''
        : `<p class="auth-signup">${esc(bi(locale, 'معندكش حساب؟', 'No account yet?'))} <a href="/client/register?lang=${attr(locale)}">${esc(bi(locale, 'تسجيل عميل جديد', 'Register as a client'))}</a></p>`
    }
  </section>
  <nav class="auth-foot" aria-label="${attr(bi(locale, 'روابط', 'Links'))}">
    ${links.join('<span class="sep" aria-hidden="true">·</span>')}
    <span class="auth-founder">${esc(founderLine(locale))}</span>
  </nav>
</div>
${error ? `<div class="auth-toast" role="alert" data-auth-toast>
  <span class="auth-toast-dot" aria-hidden="true">!</span>
  <span>${esc(error)}</span>
</div>` : ''}`;
  return publicPage({
    locale,
    title: bi(locale, 'تسجيل الدخول', 'Sign in'),
    brand,
    body,
    bodyClass: 'page-auth',
    chrome: 'platform',
    footer: false
  });
}

function errorPage({ locale, brand, status = 404, titleAr = 'الصفحة مش موجودة', titleEn = 'Page not found', messageAr = '', messageEn = '', tenant = null }) {
  // An error inside a customer's own address stays inside their identity: no
  // platform header, no platform footer, and a way back to their own sign-in.
  const body = `${tenant ? '' : head({ locale, brand })}
<section class="section">
  <div class="wrap u-22">
    <div class="panel u-23">
      <div class="muted u-24">${esc(status)}</div>
      <h2>${esc(bi(locale, titleAr, titleEn))}</h2>
      <p>${esc(bi(locale, messageAr || 'الرابط اللي فتحته مش متاح.', messageEn || 'The link you opened is not available.'))}</p>
      <a class="btn btn-secondary" href="${tenant ? `/${attr(tenant.slug)}/login` : '/'}?lang=${locale}">${esc(tenant ? bi(locale, 'تسجيل الدخول', 'Sign in') : bi(locale, 'الصفحة الرئيسية', 'Home'))}</a>
    </div>
  </div>
</section>`;
  return publicPage({
    locale,
    title: bi(locale, titleAr, titleEn),
    brand,
    body,
    chrome: tenant ? 'tenant' : 'platform',
    tenant
  });
}

/**
 * The tenant's own sign-in page.
 *
 * This is the first screen a customer ever sees of what he bought, so it carries
 * his identity and not ours: his logo, his name, his colours, on his address.
 * There is nothing of the platform on it at all: no mark, no name, no number, no
 * platform chrome, and nothing that changes or requests a password — a forgotten one goes to whoever runs his system, and the
 * page says so in one plain line.
 */
/**
 * The role picker on the sign-in card: one tile per door. The card is the
 * tenant's, so the tiles carry no platform mark; the only thing that changes
 * with the choice is the submit button's label.
 *
 * Lucide geometry, 20x20, stroke 2, drawn in the tile's own colour.
 */
const ROLE_ICONS = {
  owner: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/></svg>',
  user: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
  store: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/><path d="M22 7v3a2 2 0 0 1-2 2a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7"/></svg>',
  courier: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/></svg>'
};

/**
 * The four doors, with the definite spellings: المالك / المستخدم / التاجر /
 * المندوب. A door's label is the role it opens; the button under the fields
 * names the same door.
 */
const LOGIN_ROLES = {
  app: [
    { key: 'owner', ar: 'المالك', en: 'Owner', icon: 'owner', buttonAr: 'دخول بوابة المالك', buttonEn: 'Owner portal sign-in' },
    { key: 'manager', ar: 'المستخدم', en: 'Staff', icon: 'user', buttonAr: 'دخول بوابة المستخدم', buttonEn: 'Staff portal sign-in' },
    { key: 'merchant', ar: 'التاجر', en: 'Merchant', icon: 'store', buttonAr: 'دخول بوابة التاجر', buttonEn: 'Merchant portal sign-in' },
    { key: 'courier', ar: 'المندوب', en: 'Delegate', icon: 'courier', buttonAr: 'دخول بوابة المندوب', buttonEn: 'Delegate portal sign-in' }
  ],
  ship: [
    { key: 'owner', ar: 'المالك', en: 'Owner', icon: 'owner', buttonAr: 'دخول بوابة المالك', buttonEn: 'Owner portal sign-in' },
    { key: 'manager', ar: 'المشرف', en: 'Supervisor', icon: 'user', buttonAr: 'دخول بوابة المشرف', buttonEn: 'Supervisor portal sign-in' },
    { key: 'courier', ar: 'المندوب', en: 'Courier', icon: 'courier', buttonAr: 'دخول بوابة المندوب', buttonEn: 'Courier portal sign-in' },
    { key: 'receiving', ar: 'الاستلام', en: 'Receiving', icon: 'user', buttonAr: 'دخول بوابة الاستلام', buttonEn: 'Receiving portal sign-in' }
  ]
};

/**
 * The tiles, for a tenant's own list of doors. The first door is selected when
 * nothing is chosen yet, so the card always has exactly one filled tile.
 */
function roleTilesFrom(locale, doors, selected) {
  if (!doors || !doors.length) return '';
  const active = doors.some((d) => d.key === selected) ? selected : doors[0].key;
  return `<div class="role-tiles role-tiles-${doors.length}" role="radiogroup" aria-label="${attr(bi(locale, 'نوع الحساب', 'Account type'))}">${doors
    .map((d) => `<label class="role-tile" data-role="${attr(d.key)}">
      <input type="radio" name="role" value="${attr(d.key)}" ${d.key === active ? 'checked' : ''}>
      <span class="role-tile-face">${ROLE_ICONS[d.icon] || ROLE_ICONS.user}<span class="role-tile-label">${esc(locale === 'en' ? d.en : d.ar)}</span></span>
    </label>`)
    .join('')}</div>`;
}

/** The submit button's label follows the chosen door. */
function roleButtonLabel(locale, doors, selected) {
  if (!doors || !doors.length) return bi(locale, 'دخول', 'Sign in');
  const hit = doors.find((d) => d.key === selected) || doors[0];
  return locale === 'en' ? hit.buttonEn : hit.buttonAr;
}

function tenantLoginPage({ locale, tenant, branding, csrf = '', error = '', email = '', next = '', action = '', doors = null, role = '', system = 'app' }) {
  const name = (branding && branding.display_name) || tenant.name;
  const baseDoors = Array.isArray(doors) && doors.length ? doors : LOGIN_ROLES[system === 'ship' ? 'ship' : 'app'];
  // How many doors the card carries is the plan's call: a plan without
  // self-registration opens the owner and staff doors only. The server refuses
  // the other doors whether or not they are drawn.
  const doorsShown = require('../services/doors').forTenant(tenant && tenant.id, baseDoors);
  // A platform asset is never a tenant's mark: /brand/ belongs to us, so it is
  // ignored here. A tenant who has uploaded a logo gets their logo. A tenant
  // who has not gets nothing at all — no letter in a coloured square, because a
  // square with the first letter of the name in it reads as a logo and is not
  // one, and he saw it and asked what it was.
  const ownLogo = branding && branding.logo_url && !String(branding.logo_url).startsWith('/brand/') ? branding.logo_url : null;
  const logo = ownLogo
    ? `<img class="tlogin-logo" src="${attr(ownLogo)}" alt="" width="64" height="64">`
    : '';
  const contact = [branding && branding.contact_phone, branding && branding.contact_email].filter((v) => v && String(v).trim()).join(' \u00b7 ');
  const body = `<div class="tlogin">
  <div class="tlogin-card">
    <div class="tlogin-brand">
      ${logo}
      <h1>${esc(name)}</h1>
      <p>${esc(bi(locale, 'تسجيل الدخول إلى نظام شركتك', "Sign in to your company's system"))}</p>
    </div>
    ${error ? `<div class="alert alert-danger">${esc(error)}</div>` : ''}
    <form method="post" action="${attr(action || '#')}${action && action.includes('?') ? '&' : '?'}lang=${locale}">
      <input type="hidden" name="next" value="${attr(next)}">
      ${csrf ? `<input type="hidden" name="_csrf" value="${attr(csrf)}">` : ''}
      <input type="hidden" name="tenantSlug" value="${attr(tenant.slug)}">
      ${roleTilesFrom(locale, doorsShown, role)}
      ${field({ name: 'email', label: t(locale, 'label.email'), type: 'email', value: email, required: true, locale })}
      ${field({ name: 'password', label: t(locale, 'label.password'), type: 'password', required: true, locale })}
      <button class="btn btn-primary btn-block" type="submit" data-role-submit>${esc(roleButtonLabel(locale, doorsShown, role))}</button>
    </form>
    <p class="tlogin-note">${esc(bi(locale, 'لو نسيت كلمة المرور، تواصل مع مدير النظام.', 'If you forget your password, contact your system administrator.'))}</p>
    <p class="tlogin-foot">${contact ? `<span dir="ltr">${esc(contact)}</span>` : esc(bi(locale, 'دخول المالك والموظفين على عنوان الشركة.', 'Owner and staff sign-in, on the company address.'))}</p>
  </div>
</div>`;
  return `<!doctype html>
<html lang="${locale}" dir="${locale === 'en' ? 'ltr' : 'rtl'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(name)}</title>
${tenantIcon({ logoUrl: ownLogo, name, color: branding && branding.color_primary })}
<meta name="theme-color" content="${attr(hexOr(branding && branding.color_primary, '#0F2A47'))}">
<link rel="stylesheet" href="/assets/styles.css">
<link rel="stylesheet" href="/assets/theme-dark.css">
<link rel="stylesheet" href="/assets/brand.css">
<link rel="stylesheet" href="/assets/ui.css">
<link rel="stylesheet" href="/assets/tenant-login.css">
<link rel="stylesheet" href="/theme.css?t=${encodeURIComponent(tenant.id)}">
</head>
<body class="tlogin-body">
${body}
<script src="/assets/role-tiles.js" defer></script>
</body>
</html>`;
}

/** A client account: a person, his number, and how to reach him. Nothing else. */
function clientRegisterPage({ locale, brand, csrf = '', errors = {}, values = {}, notice = '' }) {
  const err = (name) => (errors[name] ? errors[name][locale] || errors[name].ar : '');
  const val = (name, fallback = '') => values[name] || fallback;
  const body = `${head({ locale, brand })}
<section class="section">
  <div class="wrap u-14">
    <div class="section-head u-15">
      <h2>${esc(bi(locale, 'تسجيل حساب عميل جديد', 'Register a new client account'))}</h2>
      <p>${esc(bi(locale, 'اسمك ورقمك وإيميلك وخلاص. الحساب ده بيعرّفنا عليك؛ وطلب السيستم حاجة تانية لوحده.', 'Your name, your number and your email, and that is all. This account introduces you to us; asking for a system is a separate thing.'))}</p>
    </div>
    ${notice ? `<div class="alert alert-warn">${esc(notice)}</div>` : ''}
    <form method="post" action="/client/register?lang=${locale}" class="panel" novalidate>
      ${csrf ? `<input type="hidden" name="_csrf" value="${attr(csrf)}">` : ''}
      <div class="form-grid">
        ${field({ name: 'name', label: bi(locale, 'الاسم', 'Name'), value: val('name'), error: err('name'), required: true, locale })}
        ${field({ name: 'phone', label: bi(locale, 'رقم الموبايل', 'Mobile number'), type: 'tel', value: val('phone'), error: err('phone'), required: true, placeholder: '01012345678', locale })}
        ${field({ name: 'email', label: bi(locale, 'البريد الإلكتروني', 'Email'), type: 'email', value: val('email'), error: err('email'), required: true, locale })}
        <div class="span-2">
          ${field({ name: 'contact', label: bi(locale, 'إزاي نوصلك', 'How to reach you'), type: 'textarea', value: val('contact'), error: err('contact'), rows: 3, hint: bi(locale, 'اختياري — واتساب، وقت مناسب للاتصال، أي حاجة تساعدنا', 'Optional — WhatsApp, a good time to call, anything that helps'), locale })}
        </div>
      </div>
      <div class="form-actions">
        <button class="btn btn-primary" type="submit">${esc(bi(locale, 'سجّل الحساب', 'Create the account'))}</button>
        <a class="btn btn-ghost" href="/app/login?lang=${locale}">${esc(bi(locale, 'رجوع', 'Back'))}</a>
      </div>
    </form>
  </div>
</section>`;
  return publicPage({ locale, title: bi(locale, 'تسجيل عميل جديد', 'Register as a client'), brand, body, bodyClass: 'page-auth-client', chrome: 'none' });
}

function clientRegisterSuccess({ locale, brand, reference = '' }) {
  const body = `${head({ locale, brand })}
<section class="section">
  <div class="wrap u-16">
    <div class="panel">
      <h2>${esc(bi(locale, 'تم تسجيل حسابك', 'Your account is registered'))}</h2>
      <p>${esc(bi(locale, 'حسابك عندنا باسمك ورقمك، وهنكلمك على الرقم اللي سجلته.', 'We have your name and your number, and we will call you on the number you registered.'))}</p>
      ${reference ? `<p class="muted">${esc(bi(locale, 'رقمك المرجعي', 'Your reference'))}: <span class="mono" dir="ltr">${esc(reference)}</span></p>` : ''}
      <div class="form-actions">
        <a class="btn btn-primary" href="/register?lang=${locale}">${esc(bi(locale, 'عايز نظام؟ اطلب سيستمك', 'Want a system? Request one'))}</a>
        <a class="btn btn-ghost" href="/?lang=${locale}">${esc(bi(locale, 'الرئيسية', 'Home'))}</a>
      </div>
    </div>
  </div>
</section>`;
  return publicPage({ locale, title: bi(locale, 'تم التسجيل', 'Registered'), brand, body, bodyClass: 'page-auth-client', chrome: 'none' });
}

module.exports = { aboutPage, landing, pricing, registerPage, registerSuccess, clientRegisterPage, clientRegisterSuccess, setPasswordPage, loginPage, tenantLoginPage, errorPage, head };
