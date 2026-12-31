'use strict';
/**
 * The company site: the showcase, the request door, and the Founder's inbox for
 * what comes through it.
 *
 * Two faces, one system. Every page here is rendered by the same publicPage
 * frame the rest of the site uses, with the same header, the same tokens and the
 * same fonts, so a person moving from "here is what we build" to "subscribe" or
 * "ask for a quote" never leaves the product.
 *
 * One rule is enforced in this file rather than trusted to the copy: a product's
 * call to action comes from its row (status + plan code), never from the page.
 * A product that is not built cannot get a subscribe button, because the view
 * does not have one to give it.
 */
const L = require('./layout');
const { esc, attr, publicPage, lockup, field, csrfInput, merchantUrl } = L;
const { bi } = require('../core/i18n');

const STAGE = {
  idea: { ar: 'فكرة', en: 'Idea', tone: 'muted' },
  researching: { ar: 'قيد البحث', en: 'Researching', tone: 'info' },
  validated: { ar: 'متحقَّقة', en: 'Validated', tone: 'ok' },
  evaluating: { ar: 'قيد التقييم', en: 'Evaluating', tone: 'info' },
  approved: { ar: 'معتمدة للتطوير', en: 'Approved', tone: 'ok' },
  in_development: { ar: 'قيد التنفيذ', en: 'In development', tone: 'warn' },
  launched: { ar: 'مطلقة', en: 'Launched', tone: 'ok' },
  archived: { ar: 'مؤرشفة', en: 'Archived', tone: 'muted' }
};

const CONFIDENCE = {
  hypothesis: { ar: 'فرضية — لسه ما اتأكدتش', en: 'Hypothesis — not confirmed yet', tone: 'warn' },
  evidence: { ar: 'عليها أدلة من بحث السوق', en: 'Backed by market evidence', tone: 'info' },
  verified: { ar: 'مؤكدة بمقابلات عملاء', en: 'Confirmed in client interviews', tone: 'ok' }
};

const PRODUCT_STATUS = {
  live: { ar: 'جاهز الآن', en: 'Ready now', tone: 'ok' },
  in_development: { ar: 'قيد التنفيذ', en: 'In development', tone: 'warn' },
  planned: { ar: 'مخطط — مش للبيع لسه', en: 'Planned — not for sale yet', tone: 'muted' },
  retired: { ar: 'متوقف', en: 'Retired', tone: 'muted' }
};

const LEAD_STATUS = {
  new: { ar: 'جديد', en: 'New', tone: 'info' },
  contacted: { ar: 'تم التواصل', en: 'Contacted', tone: 'info' },
  qualified: { ar: 'مؤهل', en: 'Qualified', tone: 'ok' },
  proposal: { ar: 'عرض سعر', en: 'Proposal', tone: 'warn' },
  won: { ar: 'تم', en: 'Won', tone: 'ok' },
  lost: { ar: 'خسارة', en: 'Lost', tone: 'muted' }
};

function pill(entry, locale) {
  const tone = entry ? entry.tone : 'muted';
  const label = entry ? (locale === 'en' ? entry.en : entry.ar) : '—';
  return `<span class="badge badge-${tone}">${esc(label)}</span>`;
}

function label(locale, row, field_) {
  return locale === 'en' ? row[`${field_}_en`] : row[`${field_}_ar`];
}

/**
 * The one header, on every company page. The primary button follows the visitor:
 * a person already signed in is sent to his account, not asked to register again.
 */
function companyHead({ locale, signedIn = false, active = '' }) {
  const items = [
    { key: 'categories', href: '/categories', ar: 'الأنواع', en: 'Categories' },
    { key: 'products', href: '/products', ar: 'المنتجات', en: 'Products' },
    { key: 'solutions', href: '/solutions', ar: 'الحلول', en: 'Solutions' },
    { key: 'sectors', href: '/sectors', ar: 'القطاعات', en: 'Sectors' },
    { key: 'discovery', href: '/discovery', ar: 'مركز الاكتشاف', en: 'Discovery' },
    { key: 'pricing', href: '/pricing', ar: 'الباقات', en: 'Packages', merchant: true },
    { key: 'about', href: '/about', ar: 'من نحن', en: 'About' }
  ];
  const nav = items
    .map(
      (item) =>
        `<a href="${attr(merchantUrl(`${item.href}?lang=${locale}`))}"${item.key === active ? ' class="is-active"' : ''}>${esc(bi(locale, item.ar, item.en))}</a>`
    )
    .join('');
  const door = signedIn
    ? `<a class="btn btn-primary btn-sm head-cta" href="${attr(merchantUrl(`/app?lang=${locale}`))}">${esc(bi(locale, 'حسابي', 'My account'))}</a>`
    : `<a class="btn btn-primary btn-sm head-cta" href="${attr(merchantUrl(`/register?lang=${locale}`))}">${esc(bi(locale, 'ابدأ الآن', 'Start now'))}</a>`;
  return `<header class="site-head company-head">
  <div class="wrap">
    <a class="head-brand" href="${attr(merchantUrl(`/?lang=${locale}`))}">${lockup({ size: 40, compact: true })}</a>
    <nav class="head-nav company-nav">${nav}</nav>
    <div class="company-head-doors">
      ${door}
      <a class="head-login" href="${attr(merchantUrl(signedIn ? '/app' : '/app/login'))}?lang=${locale}">${esc(
        signedIn ? bi(locale, 'لوحتي', 'Workspace') : bi(locale, 'دخول العميل', 'Client sign-in')
      )}</a>
    </div>
  </div>
</header>`;
}

function companyPage({ locale, brand, title, description, body, active = '', signedIn = false, bodyClass = 'page-company' }) {
  return publicPage({
    locale,
    title,
    brand,
    description,
    bodyClass,
    extraCss: ['/assets/company.css', '/assets/company-look.css'],
    body: `${companyHead({ locale, signedIn, active })}${body}`
  });
}

function crumbs(locale, parts) {
  return `<nav class="crumbs" aria-label="${attr(bi(locale, 'مسار الصفحة', 'Breadcrumb'))}">${parts
    .map((part, index) =>
      part.href
        ? `<a href="${attr(part.href)}">${esc(part.label)}</a><span aria-hidden="true">/</span>`
        : `<span>${esc(part.label)}</span>`
    )
    .join('')}</nav>`;
}

/**
 * The two doors, on every category and every product page.
 *
 * Door one is the ready thing, and it exists only when a row says it does. Door
 * two is the request, and it is always here: the founder's rule is that if ZENO
 * has not built it, ZENO provides it.
 */
function doors({ locale, door = null, requestHref, requestLabelAr, requestLabelEn, note = '' }) {
  const ready = door
    ? `<a class="btn btn-primary" href="${attr(merchantUrl(door.href))}?lang=${locale}">${esc(
        bi(locale, door.labelAr, door.labelEn)
      )}</a>`
    : '';
  return `<div class="doors">
    ${ready}
    <a class="btn ${ready ? 'btn-secondary' : 'btn-primary'}" href="${attr(requestHref)}&lang=${locale}">${esc(
      bi(locale, requestLabelAr, requestLabelEn)
    )}</a>
    ${note ? `<p class="doors-note">${esc(note)}</p>` : ''}
  </div>`;
}

// ── Categories ────────────────────────────────────────────────────────────
function categoriesPage({ locale, brand, categories, signedIn }) {
  const body = `<section class="section">
  <div class="wrap">
    <div class="section-head">
      <h1>${esc(bi(locale, 'أنواع الشغل اللي ', 'The kinds of work '))}<span class="w-accent">ZENO</span>${esc(
        bi(locale, ' بتعمله', ' does')
      )}</h1>
      <p>${esc(
        bi(
          locale,
          'كل نوع من دول فيه حاجتين: اللي جاهز تشتريه أو تشترك فيه حالاً، واللي مش جاهز فإحنا بنعمله لك. الصفحة دي بتوريك الجاهز، وباب الطلب مفتوح في كل نوع.',
          'Every kind of work here has two halves: what is ready to buy or subscribe to now, and what is not ready, which we build for you. This page shows you what is ready, and the request door is open in every one.'
        )
      )}</p>
    </div>
    <div class="cat-grid">
      ${categories
        .map(
          (category) => `<a class="cat-card" href="/categories/${attr(category.slug)}?lang=${locale}">
        <span class="cat-name">${esc(label(locale, category, 'name'))}</span>
        <span class="cat-summary">${esc(label(locale, category, 'summary'))}</span>
        <span class="cat-meta">${esc(
          bi(
            locale,
            `${category.live_count} جاهز · ${category.product_count - category.live_count} قيد التنفيذ · ${category.service_count} خدمة`,
            `${category.live_count} ready · ${category.product_count - category.live_count} in progress · ${category.service_count} services`
          )
        )}</span>
      </a>`
        )
        .join('')}
    </div>
    <div class="band">
      <div>
        <h2>${esc(bi(locale, 'عندك حاجة مش من دول؟', 'Need something that is not here?'))}</h2>
        <p>${esc(
          bi(
            locale,
            'قول لنا المشكلة، وإحنا نبنيها. ده الشغل الأصلي بتاع ZENO، مش الاستثناء.',
            'Tell us the problem and we will build it. That is ZENO original work, not the exception.'
          )
        )}</p>
      </div>
      ${doors({
        locale,
        requestHref: '/quote?source=categories',
        requestLabelAr: 'اطلب عرض سعر',
        requestLabelEn: 'Ask for a quote'
      })}
    </div>
  </div>
</section>`;
  return companyPage({
    locale,
    brand,
    title: bi(locale, 'أنواع الحلول', 'Categories'),
    description: bi(locale, 'أنظمة جاهزة وحلول مبنية على المقاس، كلها من شركة واحدة.', 'Ready systems and solutions built to fit, from one company.'),
    body,
    active: 'categories',
    signedIn
  });
}

function categoryPage({ locale, brand, category, products, services, signedIn }) {
  const live = products.filter((p) => p.status === 'live');
  const upcoming = products.filter((p) => p.status !== 'live');
  const readyBlock = live.length
    ? `<div class="grid-3">${live
        .map(
          (product) => `<article class="card card-feature">
        <span class="plan-tag">${esc(bi(locale, 'جاهز الآن', 'Ready now'))}</span>
        <h3>${esc(product.name_ar)}</h3>
        <p>${esc(label(locale, product, 'tagline'))}</p>
        <div class="form-actions"><a class="btn btn-primary btn-sm" href="/products/${attr(product.slug)}?lang=${locale}">${esc(
            bi(locale, 'شوف المنتج', 'See the product')
          )}</a></div>
      </article>`
        )
        .join('')}</div>`
    : `<div class="empty-state">
      <p>${esc(
        bi(
          locale,
          'مفيش منتج جاهز في النوع ده لسه. اللي موجود إننا بنبنيه لك كحل مخصص، والباب مفتوح تحت.',
          'Nothing is ready to buy in this category yet. What exists is that we build it for you as a custom solution, and the door is open below.'
        )
      )}</p>
    </div>`;
  const upcomingBlock = upcoming.length
    ? `<h2 class="sub-head">${esc(bi(locale, 'قيد التنفيذ أو في الخطة', 'In progress or planned'))}</h2>
    <ul class="plain-list">${upcoming
      .map(
        (product) => `<li>
        <a href="/products/${attr(product.slug)}?lang=${locale}">${esc(product.name_ar)}</a>
        ${pill(PRODUCT_STATUS[product.status], locale)}
        <span class="muted">${esc(label(locale, product, 'tagline'))}</span>
      </li>`
      )
      .join('')}</ul>`
    : '';
  const servicesBlock = services.length
    ? `<h2 class="sub-head">${esc(bi(locale, 'الحلول اللي بنقدمها في النوع ده', 'How we deliver it'))}</h2>
    <div class="grid-2">${services
      .map(
        (service) => `<article class="card">
        <h3><a href="/solutions/${attr(service.slug)}?lang=${locale}">${esc(label(locale, service, 'name'))}</a></h3>
        <p>${esc(label(locale, service, 'summary'))}</p>
      </article>`
      )
      .join('')}</div>`
    : '';
  const body = `<section class="section">
  <div class="wrap">
    ${crumbs(locale, [
      { label: bi(locale, 'الرئيسية', 'Home'), href: `/?lang=${locale}` },
      { label: bi(locale, 'الأنواع', 'Categories'), href: `/categories?lang=${locale}` },
      { label: label(locale, category, 'name') }
    ])}
    <div class="section-head">
      <h1>${esc(label(locale, category, 'name'))}</h1>
      <p>${esc(label(locale, category, 'summary'))}</p>
    </div>
    <h2 class="sub-head">${esc(bi(locale, 'جاهز تشتريه أو تشترك فيه', 'Ready to buy or subscribe'))}</h2>
    ${readyBlock}
    ${upcomingBlock}
    ${servicesBlock}
    <div class="band">
      <div>
        <h2>${esc(bi(locale, 'محتاج حاجة في النوع ده مش موجودة؟', 'Need something in this category that does not exist?'))}</h2>
        <p>${esc(bi(locale, 'بنعملها لك. ابعت المطلوب ونرد بعرض سعر مكتوب.', 'We build it for you. Send what you need and we answer with a written quote.'))}</p>
      </div>
      ${doors({
        locale,
        requestHref: `/quote?category=${encodeURIComponent(category.slug)}`,
        requestLabelAr: 'اطلب عرض سعر',
        requestLabelEn: 'Ask for a quote'
      })}
    </div>
  </div>
</section>`;
  return companyPage({
    locale,
    brand,
    title: label(locale, category, 'name'),
    description: label(locale, category, 'summary'),
    body,
    active: 'categories',
    signedIn
  });
}

// ── Products ──────────────────────────────────────────────────────────────
function productsPage({ locale, brand, products, signedIn }) {
  const body = `<section class="section">
  <div class="wrap">
    <div class="section-head">
      <h1>${esc(bi(locale, 'المنتجات', 'Products'))}</h1>
      <p>${esc(
        bi(
          locale,
          'كل منتج هنا حالته مكتوبة على وشه: جاهز تشترك فيه، أو قيد التنفيذ، أو مخطط. اللي مش جاهز مفيش له زرار شراء، وفيه مكان تطلب بداله.',
          'Every product here carries its real state: ready to subscribe, in development, or planned. What is not ready has no buy button, and has a request door instead.'
        )
      )}</p>
    </div>
    <div class="grid-3">
      ${products
        .map(
          (product) => `<article class="card card-feature">
        <span class="plan-tag">${esc(product.name_ar)}</span>
        ${pill(PRODUCT_STATUS[product.status], locale)}
        <p>${esc(label(locale, product, 'tagline'))}</p>
        <div class="form-actions">
          <a class="btn btn-secondary btn-sm" href="/products/${attr(product.slug)}?lang=${locale}">${esc(
            bi(locale, 'التفاصيل', 'Details')
          )}</a>
          <a class="btn btn-primary btn-sm" href="${attr(merchantUrl(product.door.href))}${product.door.href.includes('?') ? '&' : '?'}lang=${locale}">${esc(
            bi(locale, product.door.labelAr, product.door.labelEn)
          )}</a>
        </div>
      </article>`
        )
        .join('')}
    </div>
  </div>
</section>`;
  return companyPage({
    locale,
    brand,
    title: bi(locale, 'المنتجات', 'Products'),
    description: bi(locale, 'أنظمة ZENO الجاهزة، وحالتها الحقيقية.', 'The ZENO systems and their real state.'),
    body,
    active: 'products',
    signedIn
  });
}

function productPage({ locale, brand, product, door, signedIn }) {
  const features = (product.features || []).map((f) => `<li>${esc(f)}</li>`).join('');
  const categoryLink = product.category
    ? `<a class="chip" href="/categories/${attr(product.category.slug)}?lang=${locale}">${esc(
        label(locale, product.category, 'name')
      )}</a>`
    : '';
  const body = `<section class="section">
  <div class="wrap">
    ${crumbs(locale, [
      { label: bi(locale, 'المنتجات', 'Products'), href: `/products?lang=${locale}` },
      { label: product.name_ar }
    ])}
    <div class="detail-grid">
      <div>
        <h1>${esc(product.name_ar)}</h1>
        <p class="lead">${esc(label(locale, product, 'tagline'))}</p>
        ${pill(PRODUCT_STATUS[product.status], locale)} ${categoryLink}
        <h2 class="sub-head">${esc(bi(locale, 'المشكلة اللي بيحلها', 'The problem it solves'))}</h2>
        <p>${esc(label(locale, product, 'problem'))}</p>
        <h2 class="sub-head">${esc(bi(locale, 'المنتج', 'The product'))}</h2>
        <p>${esc(label(locale, product, 'summary'))}</p>
        <h2 class="sub-head">${esc(bi(locale, 'المميزات', 'Features'))}</h2>
        <ul class="feature-list">${features}</ul>
      </div>
      <aside class="card side-card">
        <h3>${esc(bi(locale, 'إزاي تبدأ', 'How to start'))}</h3>
        ${doors({
          locale,
          door,
          requestHref: `/quote?product=${encodeURIComponent(product.slug)}`,
          requestLabelAr: 'اطلب عرض سعر',
          requestLabelEn: 'Ask for a quote',
          note:
            product.status === 'live'
              ? bi(locale, 'الاشتراك بيمر على نفس خطوة التسجيل المعتادة، وبعدها بيتبعت لك رابط تفعيل.', 'Subscribing goes through the normal registration step, and a setup link follows.')
              : bi(locale, 'المنتج ده لسه مش جاهز للبيع. لو محتاجه دلوقتي، بنبنيه لك على المقاس.', 'This product is not ready to sell yet. If you need it now, we build it to fit.')
        })}
      </aside>
    </div>
  </div>
</section>`;
  return companyPage({
    locale,
    brand,
    title: product.name_ar,
    description: label(locale, product, 'tagline'),
    body,
    active: 'products',
    signedIn
  });
}

// ── Services (solutions) ──────────────────────────────────────────────────
function solutionsPage({ locale, brand, services, signedIn }) {
  const body = `<section class="section">
  <div class="wrap">
    <div class="section-head">
      <h1>${esc(bi(locale, 'الحلول و', 'Solutions and '))}<span class="w-accent">${esc(
        bi(locale, 'الخدمات', 'services')
      )}</span></h1>
      <p>${esc(bi(locale, 'اللي بنعمله لما تحتاج حاجة مبنية على مقاس شغلك.', 'What we do when you need something built to the shape of your work.'))}</p>
    </div>
    <div class="grid-3">
      ${services
        .map(
          (service) => `<article class="card card-feature">
        <span class="plan-tag">${esc(label(locale, service, 'name'))}</span>
        <p>${esc(label(locale, service, 'summary'))}</p>
        <div class="form-actions"><a class="btn btn-secondary btn-sm" href="/solutions/${attr(service.slug)}?lang=${locale}">${esc(
            bi(locale, 'التفاصيل', 'Details')
          )}</a></div>
      </article>`
        )
        .join('')}
    </div>
    <div class="band">
      <div>
        <h2>${esc(bi(locale, 'مش لاقي اللي محتاجه؟', 'Not finding what you need?'))}</h2>
        <p>${esc(bi(locale, 'ابعت المشكلة، وإحنا نرد بعرض سعر مكتوب بالنطاق والوقت.', 'Send the problem and we answer with a written quote: scope and time.'))}</p>
      </div>
      ${doors({ locale, requestHref: '/quote?source=solutions', requestLabelAr: 'اطلب عرض سعر', requestLabelEn: 'Ask for a quote' })}
    </div>
  </div>
</section>`;
  return companyPage({
    locale,
    brand,
    title: bi(locale, 'الحلول', 'Solutions'),
    description: bi(locale, 'خدمات ZENO: مواقع، تطبيقات، أنظمة، ذكاء اصطناعي، أتمتة، واستشارات.', 'ZENO services: web, apps, systems, AI, automation and consulting.'),
    body,
    active: 'solutions',
    signedIn
  });
}

function servicePage({ locale, brand, service, products, signedIn }) {
  const deliverables = (service.deliverables || []).map((d) => `<li>${esc(d)}</li>`).join('');
  const ready = products.filter((p) => p.status === 'live');
  const body = `<section class="section">
  <div class="wrap">
    ${crumbs(locale, [
      { label: bi(locale, 'الحلول', 'Solutions'), href: `/solutions?lang=${locale}` },
      { label: label(locale, service, 'name') }
    ])}
    <div class="detail-grid">
      <div>
        <h1>${esc(label(locale, service, 'name'))}</h1>
        <p class="lead">${esc(label(locale, service, 'summary'))}</p>
        <p>${esc(label(locale, service, 'body'))}</p>
        <h2 class="sub-head">${esc(bi(locale, 'التسليم بيشمل', 'What delivery includes'))}</h2>
        <ul class="feature-list">${deliverables}</ul>
        ${
          ready.length
            ? `<h2 class="sub-head">${esc(bi(locale, 'جاهز تشتريه حالاً', 'Ready to buy now'))}</h2>
              <ul class="plain-list">${ready
                .map(
                  (product) =>
                    `<li><a href="/products/${attr(product.slug)}?lang=${locale}">${esc(product.name_ar)}</a> <span class="muted">${esc(
                      label(locale, product, 'tagline')
                    )}</span></li>`
                )
                .join('')}</ul>`
            : ''
        }
      </div>
      <aside class="card side-card">
        <h3>${esc(bi(locale, 'اطلب الخدمة دي', 'Ask for this service'))}</h3>
        <p class="muted">${esc(bi(locale, 'بنرد بعرض سعر مكتوب فيه النطاق والوقت والسعر.', 'We answer with a written quote: scope, time and price.'))}</p>
        ${doors({
          locale,
          requestHref: `/quote?service=${encodeURIComponent(service.slug)}`,
          requestLabelAr: 'اطلب عرض سعر',
          requestLabelEn: 'Ask for a quote'
        })}
      </aside>
    </div>
  </div>
</section>`;
  return companyPage({
    locale,
    brand,
    title: label(locale, service, 'name'),
    description: label(locale, service, 'summary'),
    body,
    active: 'solutions',
    signedIn
  });
}

// ── Sectors ───────────────────────────────────────────────────────────────
function sectorsPage({ locale, brand, sectors, signedIn }) {
  const body = `<section class="section">
  <div class="wrap">
    <div class="section-head">
      <h1>${esc(bi(locale, 'القطاعات اللي ', 'The sectors we '))}<span class="w-accent">${esc(
        bi(locale, 'بنشتغل فيها', 'work in')
      )}</span></h1>
      <p>${esc(
        bi(
          locale,
          'بنبدأ من الوجع الحقيقي في القطاع، مش من فكرة منتج. كل قطاع هنا مكتوب فيه الوجع اللي شفناه، واللي لسه بيتأكد.',
          'We start from the real pain in the sector, not from a product idea. Every sector here lists the pain we have seen, and what is still being confirmed.'
        )
      )}</p>
    </div>
    <div class="grid-3">
      ${sectors
        .map(
          (sector) => `<article class="card card-feature">
        <span class="plan-tag">${esc(label(locale, sector, 'name'))}</span>
        <p>${esc(label(locale, sector, 'summary'))}</p>
        <ul class="pain-list">${(sector.pain_points || [])
          .slice(0, 3)
          .map((pain) => `<li>${esc(pain)}</li>`)
          .join('')}</ul>
        <div class="form-actions"><a class="btn btn-secondary btn-sm" href="/sectors/${attr(sector.slug)}?lang=${locale}">${esc(
            bi(locale, 'القطاع', 'Open')
          )}</a></div>
      </article>`
        )
        .join('')}
    </div>
  </div>
</section>`;
  return companyPage({
    locale,
    brand,
    title: bi(locale, 'القطاعات', 'Sectors'),
    description: bi(locale, 'القطاعات اللي ZENO بتخدمها في مصر.', 'The sectors ZENO serves in Egypt.'),
    body,
    active: 'sectors',
    signedIn
  });
}

function sectorPage({ locale, brand, sector, problems, signedIn }) {
  const pains = (sector.pain_points || []).map((p) => `<li>${esc(p)}</li>`).join('');
  const problemRows = problems.length
    ? `<ul class="plain-list">${problems
        .map(
          (problem) => `<li>
        <a href="/discovery/${attr(problem.slug)}?lang=${locale}">${esc(label(locale, problem, 'title'))}</a>
        ${pill(STAGE[problem.stage], locale)} ${pill(CONFIDENCE[problem.confidence], locale)}
      </li>`
        )
        .join('')}</ul>`
    : `<p class="muted">${esc(bi(locale, 'مفيش مشكلة مسجلة في القطاع ده لسه.', 'No problem is recorded in this sector yet.'))}</p>`;
  const body = `<section class="section">
  <div class="wrap">
    ${crumbs(locale, [
      { label: bi(locale, 'القطاعات', 'Sectors'), href: `/sectors?lang=${locale}` },
      { label: label(locale, sector, 'name') }
    ])}
    <div class="section-head">
      <h1>${esc(label(locale, sector, 'name'))}</h1>
      <p>${esc(label(locale, sector, 'summary'))}</p>
    </div>
    <h2 class="sub-head">${esc(bi(locale, 'الوجع اللي شفناه', 'The pain we have seen'))}</h2>
    <ul class="feature-list">${pains}</ul>
    <h2 class="sub-head">${esc(bi(locale, 'اللي اتسجل في مركز الاكتشاف', 'Recorded in the discovery centre'))}</h2>
    ${problemRows}
    <div class="band">
      <div>
        <h2>${esc(bi(locale, 'عندك نفس الوجع في شغلك؟', 'The same pain in your business?'))}</h2>
        <p>${esc(bi(locale, 'احكيه لنا. لو عندنا حل جاهز هنقوله، ولو مفيش، بنعمله.', 'Tell us. If we have something ready we will say so; if not, we build it.'))}</p>
      </div>
      ${doors({
        locale,
        requestHref: `/consultation?sector=${encodeURIComponent(sector.slug)}`,
        requestLabelAr: 'احجز استشارة',
        requestLabelEn: 'Book a consultation'
      })}
    </div>
  </div>
</section>`;
  return companyPage({
    locale,
    brand,
    title: label(locale, sector, 'name'),
    description: label(locale, sector, 'summary'),
    body,
    active: 'sectors',
    signedIn
  });
}

// ── Discovery ─────────────────────────────────────────────────────────────
function discoveryPage({ locale, brand, problems, signedIn }) {
  const rows = problems
    .map(
      (problem) => `<article class="problem-card">
      <div class="problem-head">
        <h3><a href="/discovery/${attr(problem.slug)}?lang=${locale}">${esc(label(locale, problem, 'title'))}</a></h3>
        <div class="problem-pills">${pill(STAGE[problem.stage], locale)}${pill(CONFIDENCE[problem.confidence], locale)}</div>
      </div>
      <p>${esc(label(locale, problem, 'description'))}</p>
    </article>`
    )
    .join('');
  const body = `<section class="section">
  <div class="wrap">
    <div class="section-head">
      <h1>${esc(bi(locale, 'مركز اكتشاف ', 'Problem discovery '))}<span class="w-accent">${esc(
        bi(locale, 'المشكلات', 'centre')
      )}</span></h1>
      <p>${esc(
        bi(
          locale,
          'ده سجل شغلنا البحثي، منشور زي ما هو. كل مشكلة مكتوب عليها المرحلة اللي وصلت لها، ومستوى الثقة في المعلومات. الفرضية بتتكتب فرضية، لحد ما يبقى عليها دليل أو مقابلة.',
          'This is our research record, published as it is. Every problem carries the stage it reached and how much the information can be trusted. A hypothesis is written as a hypothesis until evidence or an interview backs it.'
        )
      )}</p>
    </div>
    <div class="problem-list">${rows}</div>
    <div class="band">
      <div>
        <h2>${esc(bi(locale, 'عندك مشكلة في شغلك؟', 'Got a problem in your work?'))}</h2>
        <p>${esc(
          bi(locale, 'احكيه لنا في استشارة. لو دخل مركز الاكتشاف، بنقول لك بأمانة في أي مرحلة.', 'Tell us in a consultation. If it enters the discovery record, we tell you honestly which stage it is at.')
        )}</p>
      </div>
      ${doors({ locale, requestHref: '/consultation?source=discovery', requestLabelAr: 'احجز استشارة', requestLabelEn: 'Book a consultation' })}
    </div>
  </div>
</section>`;
  return companyPage({
    locale,
    brand,
    title: bi(locale, 'مركز الاكتشاف', 'Discovery'),
    description: bi(locale, 'المشكلات اللي ZENO بتدرسها، بمراحلها وأدلتها.', 'The problems ZENO is studying, with their stages and evidence.'),
    body,
    active: 'discovery',
    signedIn
  });
}

function problemPage({ locale, brand, problem, signedIn }) {
  const body = `<section class="section">
  <div class="wrap">
    ${crumbs(locale, [
      { label: bi(locale, 'مركز الاكتشاف', 'Discovery'), href: `/discovery?lang=${locale}` },
      { label: label(locale, problem, 'title') }
    ])}
    <h1>${esc(label(locale, problem, 'title'))}</h1>
    <div class="problem-pills">${pill(STAGE[problem.stage], locale)}${pill(CONFIDENCE[problem.confidence], locale)}</div>
    <p class="lead">${esc(label(locale, problem, 'description'))}</p>
    ${
      problem.sector
        ? `<p class="muted">${esc(bi(locale, 'القطاع:', 'Sector:'))} <a href="/sectors/${attr(problem.sector.slug)}?lang=${locale}">${esc(
            label(locale, problem.sector, 'name')
          )}</a></p>`
        : ''
    }
    <h2 class="sub-head">${esc(bi(locale, 'الأدلة', 'Evidence'))}</h2>
    <p>${esc(label(locale, problem, 'evidence') || bi(locale, 'مفيش أدلة مسجلة لسه.', 'No evidence recorded yet.'))}</p>
    <h2 class="sub-head">${esc(bi(locale, 'الحل المقترح', 'The proposed solution'))}</h2>
    <p>${esc(label(locale, problem, 'solution') || bi(locale, 'لسه تحت الدراسة.', 'Still under study.'))}</p>
    ${
      problem.last_verified_at
        ? `<p class="muted">${esc(bi(locale, `آخر تحقق: ${problem.last_verified_at}`, `Last checked: ${problem.last_verified_at}`))}</p>`
        : ''
    }
    <div class="band">
      <div>
        <h2>${esc(bi(locale, 'المشكلة دي عندك؟', 'Do you have this problem?'))}</h2>
        <p>${esc(bi(locale, 'احجز استشارة وقول لنا تفاصيلها في شغلك.', 'Book a consultation and tell us how it shows up in your work.'))}</p>
      </div>
      ${doors({ locale, requestHref: '/consultation?source=problem', requestLabelAr: 'احجز استشارة', requestLabelEn: 'Book a consultation' })}
    </div>
  </div>
</section>`;
  return companyPage({
    locale,
    brand,
    title: label(locale, problem, 'title'),
    description: label(locale, problem, 'description'),
    body,
    active: 'discovery',
    signedIn
  });
}

// ── FAQ ───────────────────────────────────────────────────────────────────
function faqPage({ locale, brand, faqs, signedIn }) {
  const body = `<section class="section">
  <div class="wrap">
    <div class="section-head">
      <h1>${esc(bi(locale, 'الأسئلة ', 'Common '))}<span class="w-accent">${esc(
        bi(locale, 'الشائعة', 'questions')
      )}</span></h1>
    </div>
    <div class="faq-list">
      ${faqs
        .map(
          (faq) => `<details class="faq-item">
        <summary>${esc(label(locale, faq, 'question'))}</summary>
        <p>${esc(label(locale, faq, 'answer'))}</p>
      </details>`
        )
        .join('')}
    </div>
    <div class="band">
      <div>
        <h2>${esc(bi(locale, 'سؤالك مش هنا؟', 'Your question is not here?'))}</h2>
        <p>${esc(bi(locale, 'ابعت لنا ونرد عليك.', 'Send it to us and we will answer.'))}</p>
      </div>
      ${doors({ locale, requestHref: '/contact?source=faq', requestLabelAr: 'كلّمنا', requestLabelEn: 'Contact us' })}
    </div>
  </div>
</section>`;
  return companyPage({
    locale,
    brand,
    title: bi(locale, 'الأسئلة الشائعة', 'Questions'),
    description: bi(locale, 'أسئلة عن ZENO وأسعارها وبياناتها ودعمها.', 'Questions about ZENO, its prices, its data and its support.'),
    body,
    active: 'about',
    signedIn
  });
}

// ── The request door ──────────────────────────────────────────────────────
const BUDGETS = [
  { value: '', ar: 'مش محدد', en: 'Not sure' },
  { value: 'lt25', ar: 'أقل من ٢٥ ألف جنيه', en: 'Under EGP 25,000' },
  { value: '25to75', ar: '٢٥ لـ ٧٥ ألف جنيه', en: 'EGP 25,000 to 75,000' },
  { value: '75to200', ar: '٧٥ لـ ٢٠٠ ألف جنيه', en: 'EGP 75,000 to 200,000' },
  { value: 'gt200', ar: 'أكتر من ٢٠٠ ألف جنيه', en: 'Over EGP 200,000' }
];

const TIMELINES = [
  { value: '', ar: 'مش محدد', en: 'Not sure' },
  { value: 'urgent', ar: 'مستعجل، أقل من شهر', en: 'Urgent, under a month' },
  { value: '1to3', ar: 'شهر لـ ٣ شهور', en: 'One to three months' },
  { value: '3to6', ar: '٣ لـ ٦ شهور', en: 'Three to six months' },
  { value: 'later', ar: 'بعد كده', en: 'Later' }
];

const REQUEST_COPY = {
  quote: {
    titleAr: 'طلب عرض سعر',
    titleEn: 'Ask for a quote',
    leadAr: 'اكتب المطلوب بالتفصيل. بنقرأ الطلب، وبنسأل اللي ناقص، وبعدها بنبعت عرض سعر مكتوب فيه النطاق والوقت والسعر.',
    leadEn: 'Describe what you need. We read it, ask what is missing, then send a written quote with the scope, the time and the price.',
    action: '/quote'
  },
  consultation: {
    titleAr: 'حجز استشارة',
    titleEn: 'Book a consultation',
    leadAr: 'جلسة واحدة نسمع فيها المشكلة، ونقول رأينا بصراحة: تنحل بنظام جاهز، ولا محتاجة بناء مخصص.',
    leadEn: 'One session where we hear the problem and say plainly whether a ready system solves it or it needs to be built.',
    action: '/consultation'
  },
  contact: {
    titleAr: 'كلّمنا',
    titleEn: 'Contact us',
    leadAr: 'اكتب رسالتك، وهنرد عليك على نفس الرقم أو البريد.',
    leadEn: 'Write your message and we will reply on the same number or email.',
    action: '/contact'
  }
};

function requestPage({ locale, brand, kind, csrf, values = {}, errors = {}, sectors = [], services = [], products = [], signedIn }) {
  const copy = REQUEST_COPY[kind] || REQUEST_COPY.contact;
  const value = (name) => (values[name] === undefined || values[name] === null ? '' : String(values[name]));
  const errorOf = (name) => (errors[name] ? (locale === 'en' ? errors[name].en : errors[name].ar) : '');
  const sectorOptions = [{ value: '', label: bi(locale, 'اختر القطاع', 'Choose the sector') }].concat(
    sectors.map((sector) => ({ value: sector.id, label: label(locale, sector, 'name') }))
  );
  const serviceOptions = [{ value: '', label: bi(locale, 'اختر الخدمة', 'Choose the service') }].concat(
    services.map((service) => ({ value: service.id, label: label(locale, service, 'name') }))
  );
  const productOptions = [{ value: '', label: bi(locale, 'مفيش منتج محدد', 'No specific product') }].concat(
    products.map((product) => ({ value: product.id, label: product.name_ar }))
  );
  const context = [];
  if (value('product_id')) {
    const found = products.find((product) => product.id === value('product_id'));
    if (found) context.push(bi(locale, `المنتج: ${found.name_ar}`, `Product: ${found.name_ar}`));
  }
  if (value('service_id')) {
    const found = services.find((service) => service.id === value('service_id'));
    if (found) context.push(bi(locale, `الخدمة: ${label(locale, found, 'name')}`, `Service: ${label(locale, found, 'name')}`));
  }
  if (value('sector_id')) {
    const found = sectors.find((sector) => sector.id === value('sector_id'));
    if (found) context.push(bi(locale, `القطاع: ${label(locale, found, 'name')}`, `Sector: ${label(locale, found, 'name')}`));
  }
  const body = `<section class="section">
  <div class="wrap narrow">
    <h1>${esc(bi(locale, copy.titleAr, copy.titleEn))}</h1>
    <p class="lead">${esc(bi(locale, copy.leadAr, copy.leadEn))}</p>
    ${context.length ? `<p class="muted">${esc(context.join(' · '))}</p>` : ''}
    <form method="post" action="${attr(copy.action)}?lang=${locale}" class="card request-form" novalidate>
      ${csrfInput(csrf)}
      <input type="hidden" name="kind" value="${attr(kind)}">
      <input type="hidden" name="source_path" value="${attr(value('source_path'))}">
      <div class="hp-field" aria-hidden="true">
        <label>${esc(bi(locale, 'متسيبش الخانة دي فاضية', 'Leave this field empty'))}
          <input type="text" name="website" tabindex="-1" autocomplete="off">
        </label>
      </div>
      <div class="form-grid">
        ${field({ name: 'name', label: bi(locale, 'الاسم', 'Your name'), value: value('name'), error: errorOf('name'), required: true, locale })}
        ${field({ name: 'phone', label: bi(locale, 'الموبايل', 'Mobile'), type: 'tel', value: value('phone'), error: errorOf('phone'), required: true, locale })}
        ${field({ name: 'email', label: bi(locale, 'البريد الإلكتروني', 'Email'), type: 'email', value: value('email'), error: errorOf('email'), locale })}
        ${field({ name: 'company_name', label: bi(locale, 'اسم الشركة', 'Company'), value: value('company_name'), locale })}
        ${field({ name: 'sector_id', label: bi(locale, 'القطاع', 'Sector'), type: 'select', options: sectorOptions, value: value('sector_id'), locale })}
        ${
          kind === 'contact'
            ? ''
            : field({ name: 'service_id', label: bi(locale, 'الخدمة', 'Service'), type: 'select', options: serviceOptions, value: value('service_id'), locale })
        }
        ${
          kind === 'quote'
            ? `${field({ name: 'product_id', label: bi(locale, 'المنتج', 'Product'), type: 'select', options: productOptions, value: value('product_id'), locale })}
        ${field({ name: 'budget', label: bi(locale, 'الميزانية التقديرية', 'Estimated budget'), type: 'select', options: BUDGETS.map((b) => ({ value: b.value, label: bi(locale, b.ar, b.en) })), value: value('budget'), locale })}
        ${field({ name: 'timeline', label: bi(locale, 'الموعد المطلوب', 'When you need it'), type: 'select', options: TIMELINES.map((t) => ({ value: t.value, label: bi(locale, t.ar, t.en) })), value: value('timeline'), locale })}`
            : ''
        }
      </div>
      ${field({
        name: 'message',
        label: bi(locale, 'المطلوب', 'What you need'),
        type: 'textarea',
        rows: 6,
        value: value('message'),
        error: errorOf('message'),
        required: true,
        locale,
        placeholder: bi(locale, 'اكتب المشكلة اللي عندك، وإيه اللي محتاجه يشتغل.', 'Describe the problem you have and what you need to work.')
      })}
      <div class="form-actions">
        <button class="btn btn-primary" type="submit">${esc(bi(locale, 'ابعت الطلب', 'Send the request'))}</button>
        <a class="btn btn-ghost" href="${attr(merchantUrl(`/?lang=${locale}`))}">${esc(bi(locale, 'رجوع', 'Back'))}</a>
      </div>
      <p class="muted small">${esc(
        bi(
          locale,
          'بنستخدم البيانات دي للرد على طلبك بس. مفيش رسائل تسويقية من غير موافقة.',
          'We use this only to answer your request. No marketing messages without your agreement.'
        )
      )}</p>
    </form>
  </div>
</section>`;
  return companyPage({
    locale,
    brand,
    title: bi(locale, copy.titleAr, copy.titleEn),
    description: bi(locale, copy.leadAr, copy.leadEn),
    body,
    signedIn
  });
}

/**
 * What a person sees after submitting. It answers the two questions a form
 * leaves behind: did it arrive, and what happens now. The reference is the thing
 * he can quote on the phone, and the account offer is the join between the two
 * faces: the request exists before the account does.
 */
function requestThanksPage({ locale, brand, kind, reference, signedIn }) {
  const copy = REQUEST_COPY[kind] || REQUEST_COPY.contact;
  const body = `<section class="section">
  <div class="wrap narrow">
    <div class="card thanks-card">
      <span class="badge badge-ok">${esc(bi(locale, 'وصل', 'Received'))}</span>
      <h1>${esc(bi(locale, 'وصلنا طلبك', 'Your request arrived'))}</h1>
      <p class="lead">${esc(bi(locale, 'رقم الطلب', 'Your reference'))}: <strong dir="ltr">${esc(reference)}</strong></p>
      <p>${esc(
        bi(
          locale,
          'بنقرأ كل طلب بنفسنا. الرد بيوصلك على نفس الرقم أو البريد اللي كتبته، وعادةً في يوم عمل واحد.',
          'We read every request ourselves. The answer comes to the number or email you wrote, usually within one working day.'
        )
      )}</p>
      <p class="muted">${esc(bi(locale, copy.titleAr, copy.titleEn))}</p>
      ${
        signedIn
          ? `<div class="form-actions"><a class="btn btn-primary" href="${attr(merchantUrl(`/app?lang=${locale}`))}">${esc(bi(locale, 'روح لحسابي', 'Go to my account'))}</a></div>`
          : `<div class="form-actions">
        <a class="btn btn-primary" href="${attr(merchantUrl(`/client/register?lang=${locale}`))}">${esc(bi(locale, 'اربط الطلب بحساب', 'Attach it to an account'))}</a>
        <a class="btn btn-ghost" href="${attr(merchantUrl(`/?lang=${locale}`))}">${esc(bi(locale, 'رجوع للموقع', 'Back to the site'))}</a>
      </div>
      <p class="muted small">${esc(
        bi(
          locale,
          'لو عملت حساب بنفس الرقم، الطلب بيتربط بحسابك وبيبقى متابع من لوحتك.',
          'If you open an account with the same number, the request is linked to it and you can follow it from your workspace.'
        )
      )}</p>`
      }
    </div>
  </div>
</section>`;
  return companyPage({
    locale,
    brand,
    title: bi(locale, 'وصلنا طلبك', 'Request received'),
    description: bi(locale, copy.titleAr, copy.titleEn),
    body,
    signedIn
  });
}

// ── Control: the Founder's inbox for what came in ─────────────────────────
function leadsPage(ctx, { leads = [], counts = {}, status = '', kind = '' }) {
  const locale = ctx.locale;
  const control = require('./control');
  const tabs = [
    { key: '', ar: 'الكل', en: 'All' },
    { key: 'new', ar: 'جديد', en: 'New' },
    { key: 'contacted', ar: 'تم التواصل', en: 'Contacted' },
    { key: 'qualified', ar: 'مؤهل', en: 'Qualified' },
    { key: 'proposal', ar: 'عرض سعر', en: 'Proposal' },
    { key: 'won', ar: 'تم', en: 'Won' },
    { key: 'lost', ar: 'خسارة', en: 'Lost' }
  ];
  const rows = leads.length
    ? leads
        .map(
          (lead) => `<tr>
        <td><a href="/control/leads/${attr(lead.id)}" dir="ltr">${esc(lead.reference)}</a></td>
        <td>${esc(lead.name)}<br><span class="muted" dir="ltr">${esc(lead.phone)}</span></td>
        <td>${esc(lead.kind === 'quote' ? bi(locale, 'عرض سعر', 'Quote') : lead.kind === 'consultation' ? bi(locale, 'استشارة', 'Consultation') : bi(locale, 'رسالة', 'Message'))}</td>
        <td>${esc(
          locale === 'en'
            ? lead.product_name_en || lead.service_name_en || lead.sector_name_en || '—'
            : lead.product_name_ar || lead.service_name_ar || lead.sector_name_ar || '—'
        )}</td>
        <td>${pill(LEAD_STATUS[lead.status], locale)}</td>
        <td>${esc(lead.created_at ? String(lead.created_at).slice(0, 16) : '')}</td>
      </tr>`
        )
        .join('')
    : '';
  const body = `<div class="filter-bar">
    <div class="filter-form">
      ${tabs
        .map(
          (tab) =>
            `<a class="chip${tab.key === status ? ' chip-on' : ''}" href="/control/leads${tab.key ? `?status=${tab.key}` : ''}">${esc(
              bi(locale, tab.ar, tab.en)
            )}${counts[tab.key || 'all'] ? ` (${counts[tab.key || 'all']})` : ''}</a>`
        )
        .join('')}
    </div>
  </div>
  ${leads.length
    ? `<div class="table-wrap"><table class="table"><thead><tr>
        <th>${esc(bi(locale, 'الرقم', 'Reference'))}</th>
        <th>${esc(bi(locale, 'الاسم', 'Name'))}</th>
        <th>${esc(bi(locale, 'النوع', 'Kind'))}</th>
        <th>${esc(bi(locale, 'المطلوب', 'About'))}</th>
        <th>${esc(bi(locale, 'الحالة', 'State'))}</th>
        <th>${esc(bi(locale, 'التاريخ', 'Date'))}</th>
      </tr></thead><tbody>${rows}</tbody></table></div>`
    : `<div class="empty">${esc(bi(locale, 'مفيش طلبات في الحالة دي.', 'No requests in this state.'))}</div>`}`;
  return control.page(ctx, {
    title: bi(locale, 'طلبات العملاء', 'Client requests'),
    active: 'leads',
    subtitle: bi(locale, 'اللي جاي من الموقع: عروض سعر، استشارات، ورسائل.', 'What came from the site: quotes, consultations and messages.'),
    body
  });
}

function leadDetail(ctx, { lead, statuses = [] }) {
  const locale = ctx.locale;
  const control = require('./control');
  const rows = [
    [bi(locale, 'الرقم', 'Reference'), `<span dir="ltr">${esc(lead.reference)}</span>`],
    [bi(locale, 'النوع', 'Kind'), esc(lead.kind)],
    [bi(locale, 'الاسم', 'Name'), esc(lead.name)],
    [bi(locale, 'الموبايل', 'Mobile'), `<span dir="ltr">${esc(lead.phone)}</span>`],
    [bi(locale, 'البريد', 'Email'), esc(lead.email || '—')],
    [bi(locale, 'الشركة', 'Company'), esc(lead.company_name || '—')],
    [bi(locale, 'القطاع', 'Sector'), esc(lead.sector_id || '—')],
    [bi(locale, 'الخدمة', 'Service'), esc(lead.service_id || '—')],
    [bi(locale, 'المنتج', 'Product'), esc(lead.product_id || '—')],
    [bi(locale, 'الميزانية', 'Budget'), esc(lead.budget || '—')],
    [bi(locale, 'الموعد', 'Timeline'), esc(lead.timeline || '—')],
    [bi(locale, 'الصفحة', 'From page'), esc(lead.source_path || '—')],
    [bi(locale, 'اللغة', 'Language'), esc(lead.locale || 'ar')],
    [bi(locale, 'التاريخ', 'Created'), esc(lead.created_at || '—')],
    [bi(locale, 'الحساب', 'Account'), esc(lead.tenant_id || lead.user_id || bi(locale, 'لسه مش مربوط', 'Not linked yet'))]
  ];
  const body = `<div class="detail-grid">
    <div class="card">
      <h2>${esc(bi(locale, 'الطلب', 'The request'))}</h2>
      <p class="lead">${esc(lead.message || '—')}</p>
      <table class="kv">${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`).join('')}</table>
    </div>
    <aside class="card side-card">
      <h3>${esc(bi(locale, 'الحالة', 'State'))}</h3>
      <p>${pill(LEAD_STATUS[lead.status], locale)}</p>
      <form method="post" action="/control/leads/${attr(lead.id)}/status" class="stack-form">
        ${require('./layout').csrfInput(ctx.csrf)}
        <label class="field">
          <span class="field-label">${esc(bi(locale, 'انقل الطلب لـ', 'Move it to'))}</span>
          <select name="status">
            ${statuses
              .map(
                (status) =>
                  `<option value="${attr(status)}"${status === lead.status ? ' selected' : ''}>${esc(
                    locale === 'en' ? LEAD_STATUS[status].en : LEAD_STATUS[status].ar
                  )}</option>`
              )
              .join('')}
          </select>
        </label>
        <button class="btn btn-primary" type="submit">${esc(bi(locale, 'حفظ', 'Save'))}</button>
      </form>
      <p class="muted small">${esc(
        bi(locale, 'كل تغيير حالة بيتسجل في سجل النشاط باسمك.', 'Every state change is written to the activity log under your name.')
      )}</p>
      <div class="form-actions">
        <a class="btn btn-secondary btn-sm" href="tel:${attr(lead.phone)}">${esc(bi(locale, 'اتصل', 'Call'))}</a>
        ${lead.email ? `<a class="btn btn-ghost btn-sm" href="mailto:${attr(lead.email)}">${esc(bi(locale, 'ابعت بريد', 'Email'))}</a>` : ''}
      </div>
    </aside>
  </div>`;
  return control.page(ctx, {
    title: lead.reference,
    active: 'leads',
    subtitle: lead.name,
    actions: `<a class="btn btn-ghost btn-sm" href="/control/leads">${esc(bi(locale, 'كل الطلبات', 'All requests'))}</a>`,
    body
  });
}

// ── About: the company's own page ─────────────────────────────────────────
/**
 * The company platform's about page.
 *
 * It exists because a platform that is its own thing cannot send its visitor to
 * another site to read who founded it. The facts are the ones the merchant about
 * page already carries — his name with his title, his photograph, the vision and
 * the mission in his own words — and nothing is added to them.
 */
function companyAboutPage({ locale, brand, signedIn }) {
  const founder = require('../config').brand;
  const vision = bi(
    locale,
    'أن تصبح ZENO شركة تقنية تقدم حلولًا رقمية لمختلف الأنشطة التجارية والمهنية والخدمية، وتساعد الأفراد والشركات على تحويل مشكلاتهم اليومية إلى عمليات أكثر سرعة وتنظيمًا وكفاءة باستخدام التكنولوجيا.',
    'To become a technology company that delivers digital solutions to every kind of business and profession, and helps people and companies turn their daily problems into faster, better organised work.'
  );
  const mission = bi(
    locale,
    'اكتشاف المشكلات الحقيقية في الأسواق، وفهم احتياجات أصحاب الأعمال والمهن، ثم بناء تطبيقات وأنظمة ومواقع وأدوات رقمية تعالج هذه المشكلات بصورة عملية.',
    'To find the real problems in the market, understand what business owners actually need, and then build the applications, systems, sites and tools that solve those problems in practice.'
  );
  const body = `<section class="section">
  <div class="wrap">
    ${crumbs(locale, [{ label: bi(locale, 'من نحن', 'About') }])}
    <div class="section-head">
      <h1>${esc(bi(locale, 'من ', 'About '))}<span class="w-accent">${esc(bi(locale, 'نحن', 'ZENO'))}</span></h1>
      <p class="lead">${esc(
        bi(
          locale,
          'ZENO TECH ECOSYSTEM — شركة تقنية بتبني أنظمة وحلول رقمية، وبتشتغل على مشكلة حقيقية لحد ما تبقى منتج.',
          'ZENO TECH ECOSYSTEM — a technology company that builds systems and digital solutions, and works a real problem until it is a product.'
        )
      )}</p>
    </div>
    <div class="detail-grid">
      <div>
        <h2 class="sub-head">${esc(bi(locale, 'الرؤية', 'Vision'))}</h2>
        <p>${esc(vision)}</p>
        <h2 class="sub-head">${esc(bi(locale, 'الرسالة', 'Mission'))}</h2>
        <p>${esc(mission)}</p>
        <h2 class="sub-head">${esc(bi(locale, 'بنشتغل إزاي', 'How we work'))}</h2>
        <p>${esc(
          bi(
            locale,
            'بنبدأ من المشكلة مش من الفكرة: بنسجلها، وبنشوف مين بيدفع فيها فعلًا، وبعدها بنقرر الشكل اللي تنحل بيه — نظام جاهز، أو أداة صغيرة، أو حاجة مبنية على المقاس. كل مشكلة عندنا ليها مرحلة ومستوى ثقة، والاتنين منشورين في مركز الاكتشاف.',
            'We start from the problem, not the idea: we record it, find out who actually pays for it, then decide the shape it takes — a ready system, a small tool, or something built to fit. Every problem we hold carries a stage and a level of confidence, and both are published in the discovery centre.'
          )
        )}</p>
      </div>
      <aside class="card side-card">
        <img class="founder-frame" src="/brand/founder.png" alt="${attr(`${founder.founderName} — founder of ZENO`)}" width="720" height="960" loading="lazy" decoding="async">
        <h3 dir="ltr">${esc(founder.founderName)}</h3>
        <p class="muted" dir="ltr">${esc(`${founder.founderTitle} — ZENO`)}</p>
        <p class="muted small" dir="ltr">POWER YOUR BUSINESS.</p>
        <div class="form-actions">
          <a class="btn btn-secondary btn-sm" href="/categories?lang=${locale}">${esc(bi(locale, 'الأنواع اللي بنشتغل فيها', 'What we build'))}</a>
          <a class="btn btn-primary btn-sm" href="/quote?lang=${locale}">${esc(bi(locale, 'اطلب عرض سعر', 'Ask for a quote'))}</a>
        </div>
      </aside>
    </div>
  </div>
</section>`;
  return companyPage({
    locale,
    brand,
    title: bi(locale, 'من نحن', 'About'),
    description: bi(locale, 'ZENO TECH ECOSYSTEM: الرؤية والرسالة وطريقة الشغل.', 'ZENO TECH ECOSYSTEM: vision, mission and how we work.'),
    body,
    active: 'about',
    signedIn,
    // Its own class as well as the surface's, so the look can treat the one page
    // that carries a person's photograph differently from the rest.
    bodyClass: 'page-company page-company-about'
  });
}

module.exports = {
  companyHead,
  categoriesPage,
  categoryPage,
  productsPage,
  productPage,
  solutionsPage,
  servicePage,
  sectorsPage,
  sectorPage,
  discoveryPage,
  problemPage,
  faqPage,
  companyAboutPage,
  requestPage,
  requestThanksPage,
  leadsPage,
  leadDetail,
  STAGE,
  CONFIDENCE,
  PRODUCT_STATUS,
  LEAD_STATUS
};
