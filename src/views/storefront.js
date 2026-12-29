'use strict';
/**
 * Public storefront pages. The shop carries the tenant's own name and colours —
 * no ZENO chrome — because a store is the merchant's business, not ours.
 */
const { esc, attr, money, tenantIcon, hexOr } = require('./layout');
const { bi } = require('../core/i18n');
const { tenantLoginPath } = require('../core/tenant-paths');

function deliveryLine(locale, store) {
  const delivery = store.delivery || {};
  if (delivery.zones) {
    const eta = delivery.etaMin ? bi(locale, ` · التوصيل من ${delivery.etaMin} يوم`, ` · delivery from ${delivery.etaMin} day(s)`) : '';
    return `<p class="muted">${esc(bi(locale, 'سعر التوصيل بيتحسب حسب المدينة عند إتمام الطلب', 'Delivery is calculated for your city at checkout'))}${esc(eta)}</p>`;
  }
  if (store.shipping_fee === null || store.shipping_fee === undefined) return '';
  const free = store.free_shipping_over ? bi(locale, ` · مجانًا فوق ${money(store.free_shipping_over)}`, ` · free over ${money(store.free_shipping_over)}`) : '';
  return `<p class="muted">${esc(bi(locale, `الشحن ${money(store.shipping_fee)}`, `Shipping ${money(store.shipping_fee)}`))}${esc(free)}</p>`;
}

function shopShell({ locale, store, cart, body, title, toast = '' }) {
  const dir = locale === 'en' ? 'ltr' : 'rtl';
  // The storefront never renders a header without the merchant's identity:
  // the logo when there is one, the store's name as text when there is not.
  const storeName = store.store_name || store.name || '';
  // The merchant's own font, applied here and nowhere else in ZENO.
  const font = store.theme_font || 'default';
  const announceText = String(store.announce_text || '').slice(0, 120);
  const announceOn = !!store.announce_enabled && !!announceText;
  return `<!doctype html>
<html lang="${locale}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title ? `${title} · ${storeName}` : storeName)}</title>
<meta name="description" content="${attr(store.tagline || storeName)}">
${tenantIcon({ logoUrl: store.logo_url, name: storeName, color: store.theme_primary })}
<meta name="theme-color" content="${attr(hexOr(store.theme_primary, '#0B1B2C'))}">
<link rel="stylesheet" href="/assets/styles.css">
<link rel="stylesheet" href="/theme.css?t=${encodeURIComponent(store.tenant_id || store.slug || '')}">
${font !== 'default' ? '<link rel="stylesheet" href="/assets/shop-fonts.css">' : ''}
<link rel="stylesheet" href="/assets/shop-touch.css">
</head>
<body class="shop" data-font="${attr(font)}">
${announceOn
  ? `<div class="shop-announce" data-announce>
      <div class="shop-announce-viewport">
        <div class="shop-announce-track" data-announce-track>
          <span class="shop-announce-text">${
            store.announce_link
              ? `<a href="${attr(store.announce_link)}">${esc(announceText)}</a>`
              : esc(announceText)
          }</span>
        </div>
      </div>
    </div>`
  : ''}
<header class="shop-head">
  <div class="wrap shop-head-inner">
    <a class="shop-brand" href="/s/${attr(store.slug)}">
      ${store.logo_url ? `<img class="shop-logo" src="${attr(store.logo_url)}" alt="${attr(storeName)}">` : ''}
      <span class="shop-brand-name">${esc(storeName)}</span>
    </a>
    <nav class="shop-nav">
      <a href="/s/${attr(store.slug)}">${esc(bi(locale, 'المتجر', 'Shop'))}</a>
      <a class="shop-cart-link${toast ? ' is-bumped' : ''}" href="/s/${attr(store.slug)}/cart">${esc(bi(locale, 'السلة', 'Cart'))}${cart && cart.count ? ` (${cart.count})` : ''}</a>
      ${store.contact_phone ? `<a class="shop-phone" href="tel:${attr(store.contact_phone)}" dir="ltr">${esc(store.contact_phone)}</a>` : ''}
      <a class="shop-door" href="${attr(tenantLoginPath(store.tenant_slug || store.slug))}">${esc(bi(locale, 'دخول', 'Sign in'))}</a>
    </nav>
  </div>
</header>
<main>${body}</main>
${toast ? `<div class="shop-toast" data-toast role="status">${esc(toast)}</div>` : ''}
<footer class="shop-foot">
  <div class="wrap shop-foot-grid">
    <div>
      <strong>${esc(storeName)}</strong>
      ${store.tagline ? `<p class="muted">${esc(store.tagline)}</p>` : ''}
    </div>
    <div>
      ${store.address ? `<p>${esc(store.address)}</p>` : ''}
      ${store.contact_phone ? `<p><a href="tel:${attr(store.contact_phone)}" dir="ltr">${esc(store.contact_phone)}</a></p>` : ''}
      ${store.contact_email ? `<p><a href="mailto:${attr(store.contact_email)}" dir="ltr">${esc(store.contact_email)}</a></p>` : ''}
    </div>
    <div>
      <p>${esc(store.cod_enabled
        ? bi(locale, 'الدفع عند الاستلام متاح لكل الطلبات.', 'Cash on delivery on every order.')
        : bi(locale, 'الدفع بتحويل بنكي، والمتجر بيكلمك لتأكيد الطلب.', 'Payment by bank transfer; the shop calls you to confirm.'))}</p>
      ${deliveryLine(locale, store)}
      ${store.return_policy ? `<p class="muted">${esc(store.return_policy)}</p>` : ''}
    </div>
  </div>
</footer>
<script src="/assets/app.js" defer></script>
<script src="/assets/shop.js" defer></script>
</body></html>`;
}

function productCard(locale, store, product, csrf = '') {
  const out = product.track_stock && product.stock <= 0;
  return `<article class="shop-card">
    <a href="/s/${attr(store.slug)}/product/${attr(product.id)}" class="shop-card-media">
      ${product.image_url ? `<img src="${attr(product.image_url)}" alt="${attr(product.name)}" loading="lazy">` : `<span class="shop-card-ph">${esc(product.name.slice(0, 1))}</span>`}
      ${out ? `<span class="shop-card-flag">${esc(bi(locale, 'خلص', 'Out of stock'))}</span>` : ''}
    </a>
    <div class="shop-card-body">
      <a class="shop-card-title" href="/s/${attr(store.slug)}/product/${attr(product.id)}">${esc(product.name)}</a>
      ${product.category_name ? `<span class="shop-card-cat">${esc(product.category_name)}</span>` : ''}
      <div class="shop-card-foot">
        <div class="shop-price">${esc(money(product.price))}${product.compare_price && product.compare_price > product.price ? ` <s class="shop-was">${esc(money(product.compare_price))}</s>` : ''}</div>
        <form method="post" action="/s/${attr(store.slug)}/cart" class="shop-card-add">
          <input type="hidden" name="_csrf" value="${attr(csrf)}">
          <input type="hidden" name="product_id" value="${attr(product.id)}">
          <input type="hidden" name="quantity" value="1">
          <input type="hidden" name="return_to" value="shop">
          <button class="btn btn-primary btn-sm" type="submit" ${out ? 'disabled' : ''}>${esc(bi(locale, 'أضف', 'Add'))}</button>
        </form>
      </div>
    </div>
  </article>`;
}

function home({
  locale,
  store,
  categories,
  products,
  cart,
  query = {},
  csrf = '',
  identity = null,
  featured = [],
  bestSellers = [],
  newArrivals = [],
  added = false
}) {
  const storeName = store.store_name || store.name || '';
  const cats = categories.length
    ? `<div class="shop-cats">${categories
        .map((c) => `<a class="${query.category === c.slug ? 'is-active' : ''}" href="/s/${attr(store.slug)}?category=${attr(c.slug)}">${esc(c.name)}</a>`)
        .join('')}</div>`
    : '';
  const grid = products.rows.length
    ? `<div class="shop-grid">${products.rows.map((p) => productCard(locale, store, p, csrf)).join('')}</div>`
    : `<div class="empty">${esc(bi(locale, 'مفيش منتجات معروضة دلوقتي.', 'No products are listed yet.'))}</div>`;

  // No hardcoded delivery price anywhere: with zones, the cost depends on the
  // city and is calculated at checkout; without them the store's own fee is the
  // real number and may be printed.
  const shippingPoint = store.delivery && store.delivery.zones
    ? bi(locale, 'سعر التوصيل بيتحسب حسب المدينة عند إتمام الطلب', 'Delivery is calculated for your city at checkout')
    : store.shipping_fee
      ? bi(locale, `الشحن ${money(store.shipping_fee)}`, `Shipping ${money(store.shipping_fee)}`)
      : bi(locale, 'شحن مجاني', 'Free shipping');
  // Only facts the store actually has: a hero never advertises something the
  // merchant turned off.
  const points = [
    shippingPoint + (store.free_shipping_over && !(store.delivery && store.delivery.zones) ? bi(locale, ` · مجانًا فوق ${money(store.free_shipping_over)}`, ` · free over ${money(store.free_shipping_over)}`) : ''),
    store.cod_enabled ? bi(locale, 'الدفع عند الاستلام', 'Cash on delivery') : null,
    bi(locale, `${products.total || 0} منتج في ${categories.length} تصنيف`, `${products.total || 0} products in ${categories.length} categories`),
    store.address || null
  ].filter(Boolean).slice(0, 4);

  const heroHtml = `<section class="shop-hero${store.cover_url ? ' has-cover' : ''}">
  ${store.cover_url ? `<img class="shop-hero-cover" src="${attr(store.cover_url)}" alt="">` : ''}
  <div class="wrap shop-hero-inner">
    <div class="shop-hero-copy">
      ${store.logo_url ? `<img class="shop-hero-logo" src="${attr(store.logo_url)}" alt="${attr(storeName)}">` : ''}
      <h1>${esc(storeName)}</h1>
      ${store.tagline ? `<p class="shop-hero-tag">${esc(store.tagline)}</p>` : ''}
      <form method="get" action="/s/${attr(store.slug)}" class="shop-search">
        <input type="search" name="q" value="${attr(query.q || '')}" placeholder="${attr(bi(locale, 'ابحث في المتجر', 'Search the store'))}">
        <button class="btn btn-primary btn-sm" type="submit">${esc(bi(locale, 'بحث', 'Search'))}</button>
      </form>
    </div>
    <ul class="shop-hero-points">
      ${points.map((point) => `<li>${esc(point)}</li>`).join('')}
      ${store.contact_phone ? `<li dir="ltr">${esc(store.contact_phone)}</li>` : ''}
    </ul>
  </div>
</section>`;

  const sectionHead = (ar, en) =>
    `<div class="shop-section-head"><h2>${esc(bi(locale, ar, en))}</h2></div>`;
  const gridOf = (rows) => `<div class="shop-grid">${rows.map((p) => productCard(locale, store, p, csrf)).join('')}</div>`;

  // Each block the merchant can order or hide. A block with nothing to show
  // renders nothing at all, so an empty section never leaves a blank stripe.
  const blocks = {
    hero: () => heroHtml,
    categories: () => (cats ? `<section class="shop-section"><div class="wrap">${cats}</div></section>` : ''),
    featured: () =>
      featured.length
        ? `<section class="shop-section"><div class="wrap">${sectionHead('منتجات مميزة', 'Featured products')}${gridOf(featured)}</div></section>`
        : '',
    best_sellers: () =>
      bestSellers.length
        ? `<section class="shop-section"><div class="wrap">${sectionHead('الأكثر مبيعًا', 'Best sellers')}${gridOf(bestSellers)}</div></section>`
        : '',
    new_arrivals: () =>
      newArrivals.length
        ? `<section class="shop-section"><div class="wrap">${sectionHead('وصل حديثًا', 'New arrivals')}${gridOf(newArrivals)}</div></section>`
        : '',
    all_products: () =>
      `<section class="shop-section${query.category || query.q ? '' : ' u-25'}"><div class="wrap">${query.category || query.q ? sectionHead('نتايج البحث', 'Results') : ''}${grid}</div></section>`,
    about: () =>
      store.about
        ? `<section class="shop-section"><div class="wrap"><div class="shop-about">
            <h2>${esc(bi(locale, 'عن المتجر', 'About the store'))}</h2>
            <p>${esc(store.about)}</p>
          </div></div></section>`
        : '',
    contact: () =>
      store.contact_phone || store.contact_email || store.address
        ? `<section class="shop-section"><div class="wrap"><div class="shop-about">
            <h2>${esc(bi(locale, 'تواصل معنا', 'Contact us'))}</h2>
            <ul class="shop-contact">
              ${store.contact_phone ? `<li><span>${esc(bi(locale, 'تليفون', 'Phone'))}</span><a href="tel:${attr(store.contact_phone)}" dir="ltr">${esc(store.contact_phone)}</a></li>` : ''}
              ${store.contact_email ? `<li><span>${esc(bi(locale, 'بريد', 'Email'))}</span><a href="mailto:${attr(store.contact_email)}" dir="ltr">${esc(store.contact_email)}</a></li>` : ''}
              ${store.address ? `<li><span>${esc(bi(locale, 'العنوان', 'Address'))}</span><strong>${esc(store.address)}</strong></li>` : ''}
            </ul>
          </div></div></section>`
        : ''
  };

  const sections = identity && Array.isArray(identity.sections) && identity.sections.length
    ? identity.sections
    : [
        { key: 'hero', visible: true },
        { key: 'categories', visible: true },
        { key: 'all_products', visible: true }
      ];
  // A search or a category filter is a results page: the merchant's extra
  // blocks would only push the results down, so only the hero stays above them.
  const filtering = !!(query.q || query.category);
  const visible = sections.filter((s) => s.visible && blocks[s.key]);
  const ordered = filtering
    ? visible.filter((s) => s.key === 'hero' || s.key === 'all_products')
    : visible;
  const list = ordered.length ? ordered : [{ key: 'all_products', visible: true }];
  const body = list.map((section) => blocks[section.key]()).join('\n');
  return shopShell({
    locale,
    store,
    cart,
    body,
    toast: added ? bi(locale, 'تمت الإضافة للسلة', 'Added to the cart') : ''
  });
}

function productPage({ locale, store, product, cart, flash, csrf = '' }) {
  const storeName = store.store_name || store.name || '';
  const images = Array.isArray(product.images) ? product.images : [];
  const mainImage = product.image_url || (images[0] && images[0].url) || '';
  const out = product.track_stock && product.stock <= 0;
  const stockLine = out
    ? `<div class="alert alert-danger">${esc(bi(locale, 'المنتج خلص دلوقتي.', 'This product is out of stock.'))}</div>`
    : product.track_stock
      ? `<p class="shop-stock">${esc(bi(locale, 'متاح', 'In stock'))}: <strong>${product.stock}</strong></p>`
      : '';

  const thumbs = images.length > 1
    ? `<div class="shop-thumbs">${images.map((i) => `<img src="${attr(i.url)}" alt="${attr(product.name)}">`).join('')}</div>`
    : '';

  const specs = [
    product.sku ? [bi(locale, 'الكود', 'SKU'), product.sku] : null,
    product.category_name ? [bi(locale, 'التصنيف', 'Category'), product.category_name] : null,
    product.weight_g ? [bi(locale, 'الوزن', 'Weight'), `${product.weight_g} g`] : null,
    product.barcode ? [bi(locale, 'الباركود', 'Barcode'), product.barcode] : null,
    [bi(locale, 'التوفر', 'Availability'), out ? bi(locale, 'غير متوفر', 'Out of stock') : bi(locale, 'متوفر', 'Available')]
  ].filter(Boolean);
  const specList = `<ul class="shop-specs">${specs
    .map(([label, value]) => `<li><span>${esc(label)}</span><strong>${esc(String(value))}</strong></li>`)
    .join('')}</ul>`;

  const related = Array.isArray(product.related) && product.related.length
    ? `<div class="panel u-35">
        <div class="panel-head"><h2>${esc(bi(locale, 'منتجات قريبة', 'More like this'))}</h2></div>
        <div class="shop-grid shop-grid-4">${product.related.map((p) => productCard(locale, store, p, csrf)).join('')}</div>
      </div>`
    : '';

  const reviews = product.reviews.length
    ? `<ul class="timeline">${product.reviews
        .map((r) => `<li><strong>${esc(r.customer_name)} · ${'★'.repeat(r.rating)}</strong><br><span class="muted">${esc(r.body || '')}</span></li>`)
        .join('')}</ul>`
    : `<div class="empty">${esc(bi(locale, 'مفيش تقييمات لسه.', 'No reviews yet.'))}</div>`;

  const body = `
<section class="section u-25">
  <div class="wrap">
    ${flash ? `<div class="alert alert-${flash.type === 'error' ? 'danger' : 'ok'}">${esc(flash.message)}</div>` : ''}
    <nav class="shop-crumbs">
      <a href="/s/${attr(store.slug)}">${esc(bi(locale, 'المتجر', 'Shop'))}</a>
      <span>›</span>
      ${product.category_name ? `<a href="/s/${attr(store.slug)}?category=${attr(product.category_slug || '')}">${esc(product.category_name)}</a><span>›</span>` : ''}
      <span class="shop-crumbs-now">${esc(product.name)}</span>
    </nav>
    <div class="shop-product">
      <div class="shop-product-media">
        ${mainImage ? `<img class="shop-product-image" src="${attr(mainImage)}" alt="${attr(product.name)}">` : `<span class="shop-product-ph">${esc(product.name.slice(0, 1))}</span>`}
        ${thumbs}
      </div>
      <div class="shop-product-info">
        <h1>${esc(product.name)}</h1>
        ${product.category_name ? `<p class="muted">${esc(product.category_name)}</p>` : ''}
        <div class="shop-price-lg">${esc(money(product.price))}${product.compare_price && product.compare_price > product.price ? ` <s class="shop-was">${esc(money(product.compare_price))}</s>` : ''}</div>
        ${stockLine}
        <form method="post" action="/s/${attr(store.slug)}/cart" class="shop-add">
          <input type="hidden" name="_csrf" value="${attr(csrf)}">
          <input type="hidden" name="product_id" value="${attr(product.id)}">
          <input type="number" name="quantity" value="1" min="1" max="99" class="u-26">
          <button class="btn btn-primary" type="submit" ${out ? 'disabled' : ''}>${esc(bi(locale, 'أضف للسلة', 'Add to cart'))}</button>
        </form>
        ${product.description ? `<div class="shop-desc">${esc(product.description)}</div>` : ''}
        ${specList}
        <div class="shop-product-links">
          <a class="btn btn-ghost btn-sm" href="/s/${attr(store.slug)}"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 6l-6 6 6 6"/></svg> ${esc(bi(locale, 'رجوع لكل المنتجات', 'Back to all products'))}</a>
          <a class="btn btn-ghost btn-sm" href="/s/${attr(store.slug)}/cart">${esc(bi(locale, 'السلة', 'Cart'))}${cart && cart.count ? ` (${cart.count})` : ''}</a>
        </div>
      </div>
    </div>
    ${related}
    <div class="panel u-27">
      <div class="panel-head"><h2>${esc(bi(locale, 'التقييمات', 'Reviews'))}</h2></div>
      ${reviews}
      <form method="post" action="/s/${attr(store.slug)}/reviews" class="form-grid u-7">
        <input type="hidden" name="_csrf" value="${attr(csrf)}">
        <input type="hidden" name="product_id" value="${attr(product.id)}">
        <label class="field"><span class="field-label">${esc(bi(locale, 'اسمك', 'Your name'))}</span><input type="text" name="name" required></label>
        <label class="field"><span class="field-label">${esc(bi(locale, 'التقييم', 'Rating'))}</span>
          <select name="rating">${[5, 4, 3, 2, 1].map((n) => `<option value="${n}">${'★'.repeat(n)}</option>`).join('')}</select>
        </label>
        <div class="span-2"><label class="field"><span class="field-label">${esc(bi(locale, 'تعليقك', 'Your review'))}</span><textarea name="body" rows="2"></textarea></label></div>
        <div class="span-2"><button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'إرسال التقييم', 'Submit review'))}</button></div>
      </form>
    </div>
  </div>
</section>`;
  return shopShell({ locale, store, cart, body, title: product.name });
}

function cartPage({ locale, store, cart, flash, csrf = '' }) {
  const rows = cart.items.length
    ? `<table class="table"><thead><tr><th>${esc(bi(locale, 'المنتج', 'Product'))}</th><th>${esc(bi(locale, 'السعر', 'Price'))}</th><th>${esc(bi(locale, 'الكمية', 'Qty'))}</th><th>${esc(bi(locale, 'الإجمالي', 'Total'))}</th><th></th></tr></thead><tbody>
        ${cart.items
          .map(
            (item) => `<tr>
              <td>${esc(item.name)}</td>
              <td>${esc(money(item.unit_price))}</td>
              <td>${item.quantity}</td>
              <td>${esc(money(item.unit_price * item.quantity))}</td>
              <td><form method="post" action="/s/${attr(store.slug)}/cart/remove" class="inline-form"><input type="hidden" name="_csrf" value="${attr(csrf)}"><input type="hidden" name="product_id" value="${attr(item.product_id)}"><button class="btn btn-ghost btn-sm" type="submit">×</button></form></td>
            </tr>`
          )
          .join('')}
      </tbody></table>`
    : `<div class="empty">${esc(bi(locale, 'السلة فاضية.', 'Your cart is empty.'))}</div>`;
  const body = `
<section class="section u-25">
  <div class="wrap">
    ${flash ? `<div class="alert alert-${flash.type === 'error' ? 'danger' : 'ok'}">${esc(flash.message)}</div>` : ''}
    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'سلة الشراء', 'Your cart'))}</h2></div>
      ${rows}
      ${cart.items.length ? `<div class="kv u-2"><span>${esc(bi(locale, 'الإجمالي الفرعي', 'Subtotal'))}</span><strong>${esc(money(cart.subtotal))}</strong></div>
        <div class="form-actions"><a class="btn btn-primary" href="/s/${attr(store.slug)}/checkout">${esc(bi(locale, 'إتمام الطلب', 'Checkout'))}</a></div>` : ''}
    </div>
  </div>
</section>`;
  return shopShell({ locale, store, cart, body, title: bi(locale, 'السلة', 'Cart') });
}

function checkoutPage({ locale, store, cart, error, csrf = '', cities = [], quote = null }) {
  // The shopper sees the delivery cost before confirming. The list is the
  // merchant's own zone list, and every number below is recalculated on the
  // server when the city or the payment method changes.
  const cityOptions = cities.map((entry) => `<option value="${attr(entry.city)}">${esc(entry.zone)}</option>`).join('');
  const eta = quote && quote.etaDaysMin ? bi(locale, `${quote.etaDaysMin}-${quote.etaDaysMax || quote.etaDaysMin} يوم`, `${quote.etaDaysMin}-${quote.etaDaysMax || quote.etaDaysMin} days`) : '';
  const body = `
<section class="section u-25">
  <div class="wrap u-28">
    ${error ? `<div class="alert alert-danger">${esc(error)}</div>` : ''}
    <form method="post" action="/s/${attr(store.slug)}/checkout" class="panel" data-shop-quote data-slug="${attr(store.slug)}" data-token="${attr(cart.token || '')}">
      <input type="hidden" name="_csrf" value="${attr(csrf)}">
      <div class="panel-head"><h2>${esc(bi(locale, 'بيانات التوصيل', 'Delivery details'))}</h2><span class="muted">${esc(bi(locale, 'المنتجات', 'Items'))}: ${esc(money(cart.subtotal))}</span></div>
      <div class="form-grid">
        <label class="field"><span class="field-label">${esc(bi(locale, 'الاسم', 'Full name'))} *</span><input type="text" name="name" required></label>
        <label class="field"><span class="field-label">${esc(bi(locale, 'الموبايل', 'Mobile'))} *</span><input type="tel" name="phone" placeholder="01012345678" required></label>
        <label class="field"><span class="field-label">${esc(bi(locale, 'البريد', 'Email'))}</span><input type="email" name="email"></label>
        <label class="field"><span class="field-label">${esc(bi(locale, 'المدينة', 'City'))}</span>
          <input type="text" name="city" list="shop-cities" autocomplete="off" required>
          <datalist id="shop-cities">${cityOptions}</datalist>
        </label>
        <div class="span-2"><label class="field"><span class="field-label">${esc(bi(locale, 'العنوان', 'Address'))} *</span><textarea name="address" rows="2" required></textarea></label></div>
        <label class="field"><span class="field-label">${esc(bi(locale, 'طريقة الدفع', 'Payment method'))}</span>
          <select name="payment_method">
            ${store.cod_enabled ? `<option value="cod">${esc(bi(locale, 'الدفع عند الاستلام', 'Cash on delivery'))}</option>` : ''}
            <option value="manual_transfer">${esc(bi(locale, 'تحويل بنكي', 'Bank transfer'))}</option>
          </select>
        </label>
        <label class="field"><span class="field-label">${esc(bi(locale, 'كوبون خصم', 'Coupon'))}</span><input type="text" name="coupon"></label>
        <div class="span-2"><label class="field"><span class="field-label">${esc(bi(locale, 'ملاحظات', 'Notes'))}</span><textarea name="notes" rows="2"></textarea></label></div>
      </div>
      <div class="kv"><span>${esc(bi(locale, 'المنتجات', 'Items'))}</span><strong>${esc(money(cart.subtotal))}</strong></div>
      <div class="kv"><span>${esc(bi(locale, 'الشحن', 'Shipping'))}</span><strong data-shop-ship>${esc(quote ? money(quote.charged) : '—')}</strong></div>
      <p class="muted" data-shop-ship-note>${esc(eta || bi(locale, 'اكتب مدينتك عشان يظهر سعر التوصيل.', 'Enter your city to see the delivery price.'))}</p>
      <div class="kv"><span>${esc(bi(locale, 'الإجمالي', 'Total'))}</span><strong data-shop-total>${esc(quote ? money(quote.total) : money(cart.subtotal))}</strong></div>
      <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'تأكيد الطلب', 'Place order'))}</button></div>
    </form>
  </div>
</section>`;
  return shopShell({ locale, store, cart, body, title: bi(locale, 'إتمام الطلب', 'Checkout') });
}

function confirmation({ locale, store, order, cart }) {
  const body = `
<section class="section u-29">
  <div class="wrap u-30">
    <div class="panel u-31">
      <div class="u-32"><svg class="done-mark" viewBox="0 0 48 48" width="46" height="46" aria-hidden="true"><circle cx="24" cy="24" r="22" fill="none" stroke="rgba(52,211,153,.55)" stroke-width="2"/><path d="M15 24.5l6.2 6.2L33 18" fill="none" stroke="#34d399" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
      <h2>${esc(bi(locale, 'تم استلام طلبك', 'Your order is placed'))}</h2>
      <p class="muted">${esc(order && order.payment_method === 'manual_transfer'
        ? bi(locale, 'هنكلمك لتأكيد التوصيل. الدفع بتحويل بنكي.', 'We will call to confirm delivery. Payment by bank transfer.')
        : bi(locale, 'هنكلمك لتأكيد التوصيل. الدفع عند الاستلام.', 'We will call to confirm delivery. Payment on delivery.'))}</p>
      <div class="detail u-33"><span>${esc(bi(locale, 'رقم الطلب', 'Order number'))}</span><strong class="mono">${esc(order.number)}</strong></div>
      <div class="kv"><span>${esc(bi(locale, 'الإجمالي', 'Total'))}</span><strong>${esc(money(order.total))}</strong></div>
      <a class="btn btn-secondary" href="/s/${attr(store.slug)}">${esc(bi(locale, 'رجوع للمتجر', 'Back to the shop'))}</a>
    </div>
  </div>
</section>`;
  return shopShell({ locale, store, cart, body, title: bi(locale, 'تم الطلب', 'Order placed') });
}

function notFound({ locale }) {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>404</title>
  <link rel="stylesheet" href="/assets/styles.css"></head>
  <body class="public"><div class="wrap u-34">
  <h1>${esc(bi(locale, 'المتجر مش موجود', 'Store not found'))}</h1>
  <p class="muted">${esc(bi(locale, 'الرابط ده مش شغال أو المتجر متوقف.', 'This address is not active.'))}</p>
  <a class="btn btn-secondary" href="/">${esc(bi(locale, 'الرئيسية', 'Home'))}</a>
  </div></body></html>`;
}

module.exports = { shopShell, home, productPage, cartPage, checkoutPage, confirmation, notFound, productCard };
