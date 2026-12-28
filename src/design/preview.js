'use strict';
/**
 * The public home page, restored to the design the owner pointed at in his
 * screenshots: the centred hero with the badge, the three systems as expandable
 * detail cards, the packages section, the trial section with the "من نحن" card,
 * and the footer.
 *
 * This page is deliberately self-contained. It does not load the design-system
 * tokens or component sheets, because the owner asked for the design in the
 * screenshots and for nothing about it to change. It sits on its own address
 * until he approves moving it onto the live home page.
 *
 * The copy is the copy in the screenshots. Every price and every package name
 * is read from the plans table, and the annual figure is the one stored with
 * the plan, so nothing on this page is invented.
 */
const { esc, attr } = require('../views/layout');
const { bi } = require('../core/i18n');

const num = (value) => Number(value).toLocaleString('en-US');

const SYSTEMS = [
  {
    key: 'store',
    num: '01',
    ar: 'المتجر',
    en: 'Store',
    descAr: 'متجر إلكتروني كامل، من المنتج لحد الفاتورة الإلكترونية.',
    descEn: 'A complete online store, from the product to the electronic invoice.',
    pointsAr: [
      'منتجات وفواتير واشتراكات، وصور، وسعر تلقائي وتكلفة',
      'سلة وشراء كاش، تحويلات بنك، وفيزا، ودفع عند الاستلام'
    ],
    pointsEn: [
      'Products, invoices and subscriptions, with pictures, prices and cost',
      'A cart with cash, bank transfer, card, and cash on delivery'
    ],
    moreAr: [
      'صفحة متجرك باسمك وهوية شركتك، ورابط خاص بيك',
      'دومين مخصص وتقارير مبيعات على الباقة الأعلى'
    ],
    moreEn: [
      'Your store page under your own name, identity and address',
      'A custom domain and sales reports on the higher package'
    ]
  },
  {
    key: 'seller',
    num: '02',
    ar: 'البيع',
    en: 'Seller',
    descAr: 'كاشير ومخزون، البيع من الفرع ومن الموقع.',
    descEn: 'A cashier and stock, selling from the branch and from the site.',
    pointsAr: [
      'كاشير سريع، بحث بالباركود، سلة، وخصم لحد أقصى تحدده',
      'تعامل واستلام الفواتير، وإعادة البيع من الصفحة'
    ],
    pointsEn: [
      'A fast cashier with barcode search, a cart, and a discount ceiling you set',
      'Issuing and receiving invoices, and re-selling from the same screen'
    ],
    moreAr: [
      'مخزون وتكلفة كل صنف، وتنبيه عند النقص',
      'دفتر مزدوج: أرباح وخسائر، وميزانية، ومحفظة'
    ],
    moreEn: [
      'Stock and cost per item, with a warning when it runs low',
      'Double-entry books: profit and loss, a balance sheet, and a wallet'
    ]
  },
  {
    key: 'ship',
    num: '03',
    ar: 'الشحن',
    en: 'Ship',
    descAr: 'نظام شحن مستقل: شحنات ومندوبين وناقلين وتحصيل وتسويات.',
    descEn: 'An independent shipping system: shipments, couriers, carriers, collection and settlements.',
    pointsAr: [
      'شحنة برقم تتبع وواجهة، وتحصيل، ونقل',
      'سعر متغيّر حسب المسافة والاتفاق، ومناطق وأسعار لكل مدينة'
    ],
    pointsEn: [
      'A shipment with a tracking number and its own screen, collection, and transfer',
      'A price that follows distance and agreement, with areas and rates per city'
    ],
    moreAr: [
      'مندوبين وصلاحيات، وتقارير تحصيل',
      'ربط مع الناقلين اللي عندهم واجهة برمجية موثّقة'
    ],
    moreEn: [
      'Couriers and their permissions, and collection reports',
      'Connections to the carriers that publish a documented API'
    ]
  }
];

/** One price card: the name, the monthly price, and the annual price with what it saves. */
function planCard(plan, locale) {
  const months = Math.round(Number(plan.price_annual) / Number(plan.price_monthly));
  const free = 12 - months;
  const annualNote = free > 0
    ? bi(locale, `— ${free === 1 ? 'شهر مجانًا' : `${free} شهرين مجانًا`}`, `— ${free} months free`)
    : '';
  return `<a class="pk-card" data-hp-reveal href="/register?system=${attr(plan.system)}">
      <span class="pk-name">${esc(locale === 'en' ? (plan.name_en || plan.name_ar) : plan.name_ar)}</span>
      <span class="pk-price"><strong>${esc(num(plan.price_monthly))}</strong><span class="pk-unit">${esc(bi(locale, 'ج.م / شهر', 'EGP / month'))}</span></span>
      <span class="pk-annual">${esc(`${num(plan.price_annual)} ${bi(locale, 'ج.م / سنة', 'EGP / year')} ${annualNote}`)}</span>
    </a>`;
}

/** A composite plan as a detailed card: what it includes, what its limits are, and its price. */
function planDetail(plan, byId, locale) {
  const included = (plan.includes || [])
    .map((id) => byId[id])
    .filter(Boolean)
    .map((inner) => (locale === 'en' ? (inner.name_en || inner.name_ar) : inner.name_ar));
  // A limit reads as a number and a unit in the merchant's own words: "50 مستخدم",
  // never "50 المستخدمين".
  const UNIT_AR = {
    users: 'مستخدم',
    products: 'منتج',
    monthly_orders: 'طلب شهريًا',
    storage_gb: 'جيجا مساحة',
    branches: 'فرع',
    warehouses: 'مخزن',
    monthly_shipments: 'شحنة شهريًا'
  };
  const limits = (plan.features || [])
    .filter((feature) => Number(feature.enabled) === 1 && feature.limit_value !== null && feature.unit === 'count')
    .slice(0, 5)
    .map((feature) => {
      const unit = locale === 'en' ? (feature.name_en || feature.feature_key) : (UNIT_AR[feature.feature_key] || feature.name_ar.replace('عدد ', ''));
      return `${esc(num(feature.limit_value))} ${esc(unit)}`;
    });
  const months = Math.round(Number(plan.price_annual) / Number(plan.price_monthly));
  return `<div class="pk-detail" data-hp-reveal>
      <div class="pk-detail-top">
        <span class="pk-name">${esc(locale === 'en' ? (plan.name_en || plan.name_ar) : plan.name_ar)}</span>
        ${included.map((name) => `<span class="pk-chip">${esc(name)}</span>`).join('')}
      </div>
      <ul class="pk-list">${limits.map((line) => `<li>${line}</li>`).join('')}</ul>
      <div class="pk-detail-foot">
        <span class="pk-price"><strong>${esc(num(plan.price_monthly))}</strong><span class="pk-unit">${esc(bi(locale, 'ج.م / شهر', 'EGP / month'))}</span></span>
        <span class="pk-annual">${esc(`${num(plan.price_annual)} ${bi(locale, 'ج.م / سنة', 'EGP / year')}`)}</span>
      </div>
      <a class="pk-order" href="/register?system=${attr(plan.system)}">${esc(bi(locale, 'اطلب الباقة', 'Order this package'))}</a>
    </div>`;
}

function systemCard(system, locale) {
  const points = locale === 'en' ? system.pointsEn : system.pointsAr;
  const more = locale === 'en' ? system.moreEn : system.moreAr;
  return `<div class="sys-card" data-hp-reveal>
      <div class="sys-head">
        <h3 class="sys-title">${esc(bi(locale, system.ar, system.en))}</h3>
        <span class="sys-num">${esc(system.num)}</span>
      </div>
      <p class="sys-desc">${esc(bi(locale, system.descAr, system.descEn))}</p>
      <ul class="sys-points">${points.map((line) => `<li>${esc(line)}</li>`).join('')}</ul>
      <details class="sys-more-wrap">
        <summary class="sys-more"><span>${esc(bi(locale, 'عرض المزيد', 'Show more'))}</span><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path></svg></summary>
        <ul class="sys-points sys-extra">${more.map((line) => `<li>${esc(line)}</li>`).join('')}</ul>
      </details>
    </div>`;
}

function doc({ locale, plans, demoStats }) {
  const isEn = locale === 'en';
  const list = (plans || []).filter((plan) => Number(plan.is_active) !== 0);
  const byId = Object.fromEntries(list.map((plan) => [plan.id, plan]));
  // A composite plan is the one that carries other plans inside it, so the flag
  // on the row is what sorts them, not the name of the system it belongs to.
  const composites = list.filter((plan) => Number(plan.is_composite) === 1);
  const nav = [
    [bi(locale, 'الرئيسية', 'Home'), '/design/preview/home'],
    [bi(locale, 'الأنظمة', 'Systems'), '#systems'],
    [bi(locale, 'الأسعار', 'Prices'), '#packages'],
    [bi(locale, 'تجربة الأنظمة', 'Try the systems'), '#trial'],
    [bi(locale, 'من نحن', 'About'), '/about'],
    [bi(locale, 'تواصل معنا', 'Contact'), '/about']
  ];

  return `<!doctype html>
<html lang="${attr(locale)}" dir="${isEn ? 'ltr' : 'rtl'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(bi(locale, 'ZENO — كل أعمالك تحت سيطرتك', 'ZENO — all your business under your control'))}</title>
<link rel="stylesheet" href="/assets/design/preview.css">
<script src="/assets/design/preview-motion.js"></script>
</head>
<body class="hp">
<div class="hp-glow" aria-hidden="true"></div>

<header class="hp-nav">
  <div class="hp-wrap hp-nav-inner">
    <a class="hp-lockup" href="/design/preview/home" aria-label="ZENO — زينو للبرمجة — POWER YOUR BUSINESS."><span class="hp-lockup-plate plate-run"><img class="hp-lockup-img" src="/brand/zeno-lockup.jpg" alt="ZENO — زينو للبرمجة — POWER YOUR BUSINESS." width="1254" height="1254" fetchpriority="high"></span><span class="hp-lockup-div" aria-hidden="true"></span><span class="hp-lockup-body"><span class="hp-lockup-word">ZENO</span><span class="hp-lockup-ar"><i class="hp-lockup-dash" aria-hidden="true"></i>${esc(bi(locale, 'زينو للبرمجة', 'Zeno for programming'))}<i class="hp-lockup-dash" aria-hidden="true"></i></span></span></a>
    <nav class="hp-links">
      <a href="#systems">${esc(bi(locale, 'السيستمات', 'Systems'))}</a>
      <a href="#packages">${esc(bi(locale, 'الباقات', 'Packages'))}</a>
      <a href="/about">${esc(bi(locale, 'من نحن', 'About'))}</a>
      <a href="/register">${esc(bi(locale, 'تسجيل', 'Register'))}</a>
      <a class="hp-pill hp-pill-primary" href="/register">${esc(bi(locale, 'ابدأ الآن', 'Start now'))}</a>
      <a class="hp-signin" href="/app/login">${esc(bi(locale, 'دخول', 'Sign in'))}</a>
      <a class="hp-lang" href="?lang=${isEn ? 'ar' : 'en'}">${isEn ? 'ع' : 'EN'}</a>
    </nav>
  </div>
</header>

<main>
  <section class="hp-wrap hp-hero">
    <span class="hp-brand-plate plate-run"><img src="/brand/zeno-lockup.jpg" alt="ZENO — زينو للبرمجة — POWER YOUR BUSINESS." width="1254" height="1254" fetchpriority="high" decoding="async"></span>
    <span class="hp-badge"><span class="hp-badge-dot" aria-hidden="true"></span>${esc(bi(locale, 'حلّك الرقمي من منصة واحدة', 'Your digital answer, from one platform'))}</span>
    <h1 class="hp-title">${esc(bi(locale, 'نمنح لأعمالك', 'We give your business'))}<span class="hp-title-grad">${esc(bi(locale, 'قوة', 'its power'))}</span></h1>
    <span class="hp-slogan">POWER YOUR BUSINESS.</span>
    <p class="hp-lead">${esc(bi(locale, 'اطلب سيستمك لوجو شركتك، وقاعدة بياناتك لوحدك، وإحنا معاك لحد ما يشتغل.', 'Order your system under your own logo, on a database of your own, and we stay with you until it runs.'))}</p>
    <div class="hp-actions">
      <a class="hp-btn hp-btn-primary" href="/register">${esc(bi(locale, 'ابدأ الآن', 'Start now'))}</a>
      <a class="hp-link" href="#systems">${esc(bi(locale, 'اكتشف الأنظمة', 'Discover the systems'))}</a>
      <a class="hp-link" href="#trial">${esc(bi(locale, 'جرّب الأنظمة', 'Try the systems'))} <span aria-hidden="true">›</span></a>
    </div>
    <ul class="hp-points">
      <li><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="3" width="7" height="7" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"></rect><rect x="14" y="3" width="7" height="7" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"></rect><rect x="3" y="14" width="7" height="7" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"></rect><rect x="14" y="14" width="7" height="7" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"></rect></svg>${esc(bi(locale, 'أنظمة متكاملة', 'Systems that fit together'))}</li>
      <li><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><ellipse cx="12" cy="6" rx="7" ry="3" fill="none" stroke="currentColor" stroke-width="1.8"></ellipse><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6" fill="none" stroke="currentColor" stroke-width="1.8"></path><path d="M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" fill="none" stroke="currentColor" stroke-width="1.8"></path></svg>${esc(bi(locale, 'قاعدة بيانات مستقلة لكل تاجر', 'A database of your own'))}</li>
      <li><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 13a8 8 0 0 1 16 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"></path><rect x="3" y="13" width="4" height="7" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"></rect><rect x="17" y="13" width="4" height="7" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"></rect></svg>${esc(bi(locale, 'دعم فني بالعربي', 'Support in Arabic'))}</li>
    </ul>
    <p class="hp-founder-line">${esc(bi(locale, 'تواصل مباشر مع المؤسس:', 'Speak to the founder:'))} <span class="hp-ltr">Mohamed Fathey</span> <a class="hp-ltr" href="tel:+201229815132">+20 122 981 5132</a></p>
  </section>

  <section class="hp-wrap hp-section" id="systems">
    <h2 class="hp-h2" data-hp-reveal>${esc(bi(locale, 'كل نظام شغال لوحده أو متوصل بغيره', 'Every system runs alone, or connected to the others'))}</h2>
    <p class="hp-sub" data-hp-reveal>${esc(bi(locale, 'تبدأ بنظام واحد، وتضيف التاني وقت ما تحتاجه. البيانات بتفضل بتاعتك.', 'Start with one system and add the next when you need it. The data stays yours.'))}</p>
    <div class="hp-systems">${SYSTEMS.map((system) => systemCard(system, locale)).join('')}</div>
  </section>

  <section class="hp-wrap hp-section" id="packages">
    <h2 class="hp-h2" data-hp-reveal>${esc(bi(locale, 'باقات جاهزة بأسعار واضحة', 'Ready packages at clear prices'))}</h2>
    <p class="hp-sub" data-hp-reveal>${esc(bi(locale, 'كل الأسعار بالجنيه المصري، شهري أو سنوي.', 'All prices are in Egyptian pounds, monthly or yearly.'))}</p>
    <div class="hp-packages">${composites.map((plan) => planCard(plan, locale)).join('')}</div>
    <p class="hp-note">${esc(bi(locale, 'مش لاقي اللي تحتاجه؟ اختار الأنظمة اللي محتاجها وابعتلنا.', 'Not what you need? Pick the systems you want and tell us.'))}</p>
  </section>

  <section class="hp-trial-band" id="trial">
    <div class="hp-wrap hp-trial">
      <div class="hp-trial-text" data-hp-reveal>
        <h2 class="hp-h2">${esc(bi(locale, 'جرّب الأنظمة قبل ما تدفع', 'Try the systems before you pay'))}</h2>
        <p class="hp-sub">${esc(bi(locale, 'متجر حقيقي كامل بمحتواه، ولوحة تاجر فيها مبيعات وتقارير. جرّب براحتك، والدفع بعد ما تقرر.', 'A real store with real content, and a merchant dashboard with sales and reports. Try it as long as you like; you pay when you decide.'))}</p>
        <div class="hp-actions hp-actions-start">
          <a class="hp-btn hp-btn-accent" href="/s/nour-store">${esc(bi(locale, 'جرّب الشراء', 'Try buying'))}</a>
          <a class="hp-btn hp-btn-ghost" href="/app/login">${esc(bi(locale, 'ادخل لوحة التاجر', 'Enter the merchant dashboard'))}</a>
        </div>
      </div>
      <aside class="hp-about" data-hp-reveal>
        <span class="hp-about-label">${esc(bi(locale, 'من نحن', 'About us'))}</span>
        <p>${esc(bi(locale, 'ZENO منصة عربية لإدارة وتشغيل الشركات.', 'ZENO is an Arabic platform for running companies.'))}</p>
        <p class="hp-about-founder">${esc(bi(locale, 'المؤسس:', 'Founder:'))} <span class="hp-ltr">Mohamed Fathey</span></p>
      </aside>
    </div>
  </section>

  <section class="hp-wrap hp-section" id="how">
    <h2 class="hp-h2" data-hp-reveal>${esc(bi(locale, 'إزاي بتبدأ', 'How you start'))}</h2>
    <p class="hp-sub" data-hp-reveal>${esc(bi(locale, 'تلات خطوات، وإحنا معاك في كل واحدة.', 'Three steps, and we are with you in each one.'))}</p>
    <div class="hp-steps">
      ${[
        ['١', bi(locale, 'اطلب حساب', 'Order an account'), bi(locale, 'املأ بيانات شركتك واختار النظام اللي محتاجه.', 'Fill in your company details and choose the system you need.')],
        ['٢', bi(locale, 'مراجعة وموافقة', 'Review and approval'), bi(locale, 'فريق ZENO بيراجع الطلب ويحدد الباقة والتجربة لو متاحة.', 'The ZENO team reviews the request and sets the package and the trial if one is available.')],
        ['٣', bi(locale, 'حسابك بهويتك', 'Your account, your identity'), bi(locale, 'تستلم رابط تفعيل، وتظبط شعارك وألوانك وتبدأ شغل.', 'You receive an activation link, set your logo and colours, and start working.')]
      ].map(([step, title, body]) => `<article class="hp-step" data-hp-reveal>
        <span class="hp-step-num">${esc(step)}</span>
        <h3 class="hp-step-title">${esc(title)}</h3>
        <p class="hp-step-body">${esc(body)}</p>
      </article>`).join('')}
    </div>
  </section>
</main>

<footer class="hp-foot">
  <div class="hp-wave" aria-hidden="true"></div>
  <div class="hp-wrap hp-foot-inner">
    <span class="hp-slogan hp-slogan-foot">POWERING YOUR BUSINESS</span>
    <nav class="hp-foot-links">
      <a href="#packages">${esc(bi(locale, 'الباقات', 'Packages'))}</a>
      <a href="/register">${esc(bi(locale, 'اطلب حساب', 'Order an account'))}</a>
      <a href="/app/login">${esc(bi(locale, 'دخول', 'Sign in'))}</a>
      <a href="/about">${esc(bi(locale, 'من نحن', 'About'))}</a>
    </nav>
  </div>
</footer>
</body>
</html>`;
}

module.exports = { doc };
