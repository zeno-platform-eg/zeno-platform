'use strict';
/**
 * The motion layer. Everything here is decoration: the page is complete and
 * correct without it, every number is rendered by the server, and nothing moves
 * for anyone who asked for reduced motion.
 */
(function () {
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) { document.documentElement.classList.add('no-motion'); return; }

  var docEl = document.documentElement;

  // 1. Hero entrance: headline line by line, then a single shine across the mark.
  requestAnimationFrame(function () {
    docEl.classList.add('motion-ready');
  });

  // 2. Scroll reveals. Anything already on screen at load is marked immediately
  //    and never animates, so nothing replays above the fold.
  var revealables = document.querySelectorAll('[data-reveal], .section, .card, .pkg-card, .sys-row, .plan, .foot-brand');
  var vh = window.innerHeight || 800;
  var groups = new Map();

  Array.prototype.forEach.call(revealables, function (el) {
    var box = el.getBoundingClientRect();
    if (box.top < vh * 0.92 && box.bottom > 0) {
      el.classList.add('is-in');
      return;
    }
    el.classList.add('will-reveal');
    var parent = el.parentElement || document.body;
    var index = groups.get(parent) || 0;
    groups.set(parent, index + 1);
    el.style.transitionDelay = Math.min(index, 6) * 70 + 'ms';
  });

  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-in');
          io.unobserve(entry.target);
        });
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 }
    );
    Array.prototype.forEach.call(document.querySelectorAll('.will-reveal'), function (el) { io.observe(el); });
  } else {
    Array.prototype.forEach.call(document.querySelectorAll('.will-reveal'), function (el) { el.classList.add('is-in'); });
  }

  // 3. Counters. The server already printed the real number; this only animates
  //    up to it once, and it lands exactly on the value in the markup.
  function animate(el) {
    var raw = el.textContent.trim();
    var match = raw.match(/^([^0-9\-]*)(-?[0-9][0-9,]*)(.*)$/);
    if (!match) return;
    var prefix = match[1], digits = match[2], suffix = match[3];
    var target = Number(digits.replace(/,/g, ''));
    if (!isFinite(target) || target === 0) return;
    var decimals = 0, start = performance.now(), duration = 700;
    function frame(now) {
      var p = Math.min(1, (now - start) / duration);
      var eased = 1 - Math.pow(1 - p, 3);
      var value = Math.round(target * eased);
      el.textContent = prefix + value.toLocaleString('en-US') + suffix;
      if (p < 1) requestAnimationFrame(frame);
      else el.textContent = prefix + target.toLocaleString('en-US') + suffix;
    }
    el.dataset.counted = '1';
    requestAnimationFrame(frame);
  }

  // A price is not a decoration. Counting a figure up from zero shows a wrong
  // number for a moment, and a wrong price can be screenshotted, quoted or
  // compared before it lands. Prices, money and percentages are never animated;
  // a plain count of things (orders, products, users) still is.
  var MONEY = /\u2066|ج\.م|EGP|\$|%|ريال|درهم/;
  var counters = document.querySelectorAll('.stat-value, [data-count]');
  var pending = [];
  Array.prototype.forEach.call(counters, function (el) {
    if (el.closest('.price, .price-annual, .pkg-card, [data-no-count]')) return;
    if (MONEY.test(el.textContent)) return;
    if (!/[0-9]/.test(el.textContent)) return;
    var box = el.getBoundingClientRect();
    if (box.top < vh && box.bottom > 0) return; // already visible: show the truth, do not animate
    pending.push(el);
  });
  if ('IntersectionObserver' in window && pending.length) {
    var cio = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting || entry.target.dataset.counted) return;
          animate(entry.target);
          cio.unobserve(entry.target);
        });
      },
      { threshold: 0.4 }
    );
    pending.forEach(function (el) { cio.observe(el); });
  }
})();
