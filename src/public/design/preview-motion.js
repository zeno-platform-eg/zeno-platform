/*
 * The motion layer for the public home page.
 *
 * It adds movement on top of the design and changes none of it: no colour, no
 * size, no layout. Everything here is opacity and transform, it is driven by
 * CSS classes this file toggles, and every part of it stops for anyone who
 * asked their system for less motion.
 *
 * The page is complete without this file: if it never loads, nothing is hidden.
 */
(function () {
  'use strict';

  var root = document.documentElement;
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Mark the document as motion-capable before anything paints, so the first
  // frame already has the hero in its starting position and nothing flashes.
  root.className += ' hp-js';

  function ready() {
    if (reduced) {
      root.classList.add('hp-ready');
      revealAll();
      return;
    }
    // One frame in the starting position, then let the entrance run.
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        root.classList.add('hp-ready');
      });
    });
    watch();
  }

  var observer = null;

  function reveal(element) {
    element.classList.add('is-in');
    if (observer) observer.unobserve(element);
    count(element);
  }

  // The number cards count up once, when they come into view. The figure is
  // written from the page's own data; the animation only walks up to it.
  function count(element) {
    var target = element.querySelector('[data-count-target]');
    if (!target || target.dataset.counted === '1') return;
    var to = Number(element.getAttribute('data-count-to') || '0');
    target.dataset.counted = '1';
    if (reduced || !isFinite(to)) {
      target.textContent = format(to);
      return;
    }
    var delay = Number(element.getAttribute('data-count-delay') || '0');
    var duration = 900;
    var start = null;
    function step(now) {
      if (start === null) start = now;
      var t = Math.min(1, (now - start) / duration);
      var eased = 1 - Math.pow(1 - t, 3);
      target.textContent = format(Math.round(to * eased));
      if (t < 1) requestAnimationFrame(step);
    }
    setTimeout(function () { requestAnimationFrame(step); }, delay);
  }

  function format(value) {
    return Number(value).toLocaleString('en-US');
  }

  function revealAll() {
    var items = document.querySelectorAll('[data-hp-reveal]');
    for (var i = 0; i < items.length; i += 1) reveal(items[i]);
  }

  function watch() {
    var items = document.querySelectorAll('[data-hp-reveal]');
    if (!items.length) return;
    if (!('IntersectionObserver' in window)) {
      revealAll();
      return;
    }
    observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) reveal(entry.target);
        });
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.12 }
    );
    for (var i = 0; i < items.length; i += 1) observer.observe(items[i]);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ready, { once: true });
  } else {
    ready();
  }
})();
