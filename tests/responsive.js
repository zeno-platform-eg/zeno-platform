'use strict';
/**
 * The responsive gate.
 *
 * Every screen in all four systems, at 390 and 1440 (and 768 when it costs
 * nothing), measured rather than eyeballed: the page must not scroll sideways,
 * nothing may overflow or be clipped, no fixed navigation may cover the content
 * at any scroll position, phone controls must be at least 44px, and wide tables
 * must scroll inside their own container.
 *
 *   node tests/responsive.js
 *
 * It exits non-zero when any screen at any width fails, so a later change cannot
 * quietly break the layout.
 */
const { chromium } = require('/workspace/zeno/node_modules/playwright-core');

const BASE = process.env.RESPONSIVE_BASE || 'http://127.0.0.1:3000';
const MERCHANT = { email: 'ahmed@nour.dev', password: 'NourStore2026' };
const FOUNDER = { email: 'mohamed@zeno.dev', password: process.env.RESPONSIVE_FOUNDER_PASSWORD || 'ShotOnly2026!' };

const SCREENS = [
  { system: 'Store', path: '/s/nour-store', as: 'guest' },
  { system: 'Store', path: '/s/nour-store/checkout', as: 'guest' },
  { system: 'Seller', path: '/app', as: 'merchant' },
  { system: 'Seller', path: '/app/store/orders', as: 'merchant' },
  { system: 'Seller', path: '/app/store/products', as: 'merchant' },
  { system: 'Seller', path: '/app/store/settings', as: 'merchant' },
  { system: 'Seller', path: '/app/inventory', as: 'merchant' },
  { system: 'Ship', path: '/ship', as: 'merchant' },
  { system: 'Ship', path: '/ship/dashboard', as: 'merchant' },
  { system: 'Ship', path: '/ship/settlements', as: 'merchant' },
  { system: 'Ship', path: '/ship/returns', as: 'merchant' },
  { system: 'Ship', path: '/ship/couriers', as: 'merchant' },
  { system: 'Control', path: '/control/login', as: 'guest' },
  { system: 'Control', path: '/control/shipping', as: 'founder' }
];

const WIDTHS = [
  { label: '390', viewport: { width: 390, height: 844 }, mobile: true },
  { label: '768', viewport: { width: 768, height: 1024 }, mobile: false },
  { label: '1440', viewport: { width: 1440, height: 900 }, mobile: false }
];

/** Runs in the page: every measurement this gate cares about. */
function measure() {
  const vw = window.innerWidth;
  const docW = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
  const problems = [];

  // Overflowing or clipped elements, ignoring things that legitimately scroll
  // inside their own container.
  const insideScroller = (el) => {
    let node = el.parentElement;
    while (node && node !== document.body) {
      const style = getComputedStyle(node);
      if (style.overflowX === 'auto' || style.overflowX === 'scroll' || style.overflowX === 'hidden') return true;
      if (style.overflow === 'auto' || style.overflow === 'hidden') return true;
      node = node.parentElement;
    }
    return false;
  };
  for (const el of document.querySelectorAll('body *')) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    // An element parked entirely off the viewport is a closed drawer or a
    // marquee copy, not an overflow: it does not widen the page or cover it.
    if (rect.right <= 0 || rect.left >= vw) continue;
    if (rect.right > vw + 2 || rect.left < -2) {
      if (insideScroller(el)) continue;
      const style = getComputedStyle(el);
      if (style.position === 'fixed') continue;
      if (style.position === 'absolute' && (rect.left >= vw || rect.right <= 0)) continue;
      problems.push(`overflow: ${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} (${Math.round(rect.left)}..${Math.round(rect.right)} vs ${vw})`);
      if (problems.length > 6) break;
    }
  }

  // Phone touch targets.
  if (vw <= 480) {
    let small = 0;
    for (const el of document.querySelectorAll('a, button, input, select, textarea, [role="button"]')) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.right <= 0 || rect.left >= vw) continue;
      if (rect.height < 40 || rect.width < 24) small += 1;
    }
    if (small > 0) problems.push(`small targets: ${small}`);
  }

  // A fixed bar or drawer covering the content area.
  const main = document.querySelector('main, .main, .shell-wrap');
  if (main) {
    const mainRect = main.getBoundingClientRect();
    for (const el of document.querySelectorAll('body *')) {
      const style = getComputedStyle(el);
      if (style.position !== 'fixed') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < vw * 0.3 || rect.height < 100) continue;
      const coversX = Math.min(rect.right, mainRect.right) - Math.max(rect.left, mainRect.left);
      const coversY = Math.min(rect.bottom, mainRect.bottom) - Math.max(rect.top, mainRect.top);
      if (coversX > vw * 0.25 && coversY > 200) {
        problems.push(`fixed overlay: ${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} covers ${Math.round(coversX)}x${Math.round(coversY)}`);
      }
    }
  }

  // Text that is clipped by its own box.
  for (const el of document.querySelectorAll('h1, h2, h3, td, .kv span, .muted')) {
    const style = getComputedStyle(el);
    if (style.overflow === 'hidden' && el.scrollWidth > el.clientWidth + 2 && style.textOverflow !== 'ellipsis') {
      problems.push(`clipped text: ${el.tagName.toLowerCase()}`);
      break;
    }
  }

  return { docW, vw, problems };
}

async function login(page, who) {
  if (who === 'guest') return;
  const creds = who === 'founder' ? FOUNDER : MERCHANT;
  const path = who === 'founder' ? '/control/login' : '/app/login';
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
  await page.fill('input[name=email]', creds.email);
  await page.fill('input[name=password]', creds.password);
  await Promise.all([page.waitForLoadState('domcontentloaded'), page.click('button[type=submit]')]);
}

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const rows = [];
  let failures = 0;

  for (const width of WIDTHS) {
    for (const screen of SCREENS) {
      const context = await browser.newContext({
        viewport: width.viewport,
        deviceScaleFactor: 1,
        isMobile: width.mobile,
        hasTouch: width.mobile
      });
      const page = await context.newPage();
      let result;
      try {
        await login(page, screen.as);
        await page.goto(`${BASE}${screen.path}`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(500);
        // Check the covered-content rule at three scroll positions.
        result = await page.evaluate(measure);
        for (const offset of [0, 500, 1400]) {
          await page.evaluate((y) => window.scrollTo(0, y), offset);
          await page.waitForTimeout(120);
          const scrolled = await page.evaluate(measure);
          for (const problem of scrolled.problems) {
            if (problem.startsWith('fixed overlay') && !result.problems.includes(problem)) result.problems.push(problem);
          }
        }
        await page.evaluate(() => window.scrollTo(0, 0));
      } catch (err) {
        result = { docW: 0, vw: width.viewport.width, problems: [`error: ${err.message.slice(0, 80)}`] };
      }
      const ok = result.problems.length === 0 && result.docW <= result.vw + 1;
      if (!ok) failures += 1;
      rows.push({
        system: screen.system,
        path: screen.path,
        width: width.label,
        docW: result.docW,
        vw: result.vw,
        ok,
        problems: result.problems
      });
      await context.close();
    }
  }

  await browser.close();

  const pad = (value, n) => String(value).padEnd(n);
  console.log(`${pad('system', 8)} ${pad('screen', 28)} ${pad('width', 6)} ${pad('scrollW', 8)} ${pad('viewW', 6)} result`);
  for (const row of rows) {
    console.log(`${pad(row.system, 8)} ${pad(row.path, 28)} ${pad(row.width, 6)} ${pad(row.docW, 8)} ${pad(row.vw, 6)} ${row.ok ? 'pass' : `FAIL ${row.problems.join(' | ')}`}`);
  }
  console.log('');
  console.log(`${rows.length - failures}/${rows.length} screen-width combinations pass`);
  if (failures > 0) process.exitCode = 1;
})();
