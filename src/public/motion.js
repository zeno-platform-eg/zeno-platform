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

  // 2. Scroll reveals. A reveal happens once and stays revealed.
  //    Two things used to make a phone glitch: the trigger band started 8% above
  //    the bottom of the screen, so an element sitting at the fold was hidden
  //    while it was on screen and popped in on a one-pixel scroll; and every
  //    element below the fold was hidden at load, including the ones a person
  //    could already half-see. Anything within a screen and a bit is shown now,
  //    nothing is ever hidden again, and the stagger is two steps so a row of
  //    them cannot ripple while the page is being scrolled.
  var revealables = document.querySelectorAll('[data-reveal], .section, .card, .pkg-card, .sys-row, .plan, .foot-brand');
  var vh = window.innerHeight || 800;
  var PRE_REVEAL = vh * 1.25;
  var groups = new Map();

  function show(el) {
    if (!el || el.classList.contains('is-in')) return;
    el.classList.add('is-in');
    var delay = parseFloat(el.style.transitionDelay) || 0;
    // The stagger belongs to the entrance. Once it has played, the class that
    // carries it goes away, so nothing can replay or re-hide this element.
    window.setTimeout(function () {
      el.classList.remove('will-reveal');
      el.style.transitionDelay = '0ms';
    }, 560 + delay);
  }

  Array.prototype.forEach.call(revealables, function (el) {
    var box = el.getBoundingClientRect();
    if (box.top < PRE_REVEAL) {
      // Already on screen, or close enough that hiding it would be a flash.
      el.classList.add('is-in');
      return;
    }
    el.classList.add('will-reveal');
    var parent = el.parentElement || document.body;
    var index = groups.get(parent) || 0;
    groups.set(parent, index + 1);
    el.style.transitionDelay = Math.min(index, 2) * 60 + 'ms';
  });

  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          // Unobserved first: one element, one entrance, whatever the scroll does.
          io.unobserve(entry.target);
          show(entry.target);
        });
      },
      // Any pixel of the element counts, with no inset band to hide the bottom
      // of the screen, so the fold is not a place where things appear twice.
      { rootMargin: '0px 0px 0px 0px', threshold: 0 }
    );
    Array.prototype.forEach.call(document.querySelectorAll('.will-reveal'), function (el) { io.observe(el); });
  } else {
    Array.prototype.forEach.call(document.querySelectorAll('.will-reveal'), function (el) { show(el); });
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
