/**
 * ZENO Performance Manager.
 *
 * The platform has to feel quick on a mid-range phone, so the machine's own
 * numbers decide how much of the cosmic world it is shown: one level is chosen
 * for the device, the visitor can override it, and anything that moves is paused
 * while it is off screen or while the tab is in the background.
 */
(function () {
  var root = document.documentElement;
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function detect() {
    var nav = window.navigator || {};
    var conn = nav.connection || nav.mozConnection || nav.webkitConnection || {};
    var cores = nav.hardwareConcurrency || 4;
    var memory = nav.deviceMemory || 4;
    var slowNetwork = conn.saveData === true || /(^|-)2g$|(^|-)3g$/.test(conn.effectiveType || '');
    if (slowNetwork || cores <= 2 || memory <= 2) return 'light';
    if (reduce) return 'light';
    return 'balanced';
  }

  /** Immersive is never chosen for the visitor; it is only ever picked by hand. */
  function level() {
    var chosen = root.getAttribute('data-z-perf');
    if (chosen === 'light' || chosen === 'balanced' || chosen === 'immersive') return chosen;
    // The server may have dressed the page already; that choice wins over guessing.
    var picked = detect();
    if (document.documentElement.hasAttribute('data-z-perf')) return chosen;
    root.setAttribute('data-z-perf', picked);
    return picked;
  }

  var active = level();

  // Reveal on scroll, once, and never for something already on screen.
  var observer = null;
  if ('IntersectionObserver' in window) {
    observer = new IntersectionObserver(
      function (entries) {
        for (var i = 0; i < entries.length; i += 1) {
          if (!entries[i].isIntersecting) continue;
          entries[i].target.classList.add('z-in');
          observer.unobserve(entries[i].target);
        }
      },
      { rootMargin: '0px 0px -12% 0px', threshold: 0.08 }
    );
  }

  function watch(scope) {
    var nodes = (scope || document).querySelectorAll('[data-z-reveal]:not(.z-in)');
    for (var i = 0; i < nodes.length; i += 1) {
      if (!observer) {
        nodes[i].classList.add('z-in');
        continue;
      }
      observer.observe(nodes[i]);
    }
  }

  // A background tab costs nothing: motion is paused while it is hidden.
  document.addEventListener('visibilitychange', function () {
    root.setAttribute('data-z-idle', document.hidden ? '1' : '0');
  });

  document.addEventListener('zeno:appearance', function (event) {
    active = (event.detail && event.detail.performance) || level();
  });

  window.ZENOPerf = {
    level: function () { return active; },
    detect: detect,
    watch: watch,
    reduced: function () { return reduce; }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { watch(document); });
  } else {
    watch(document);
  }
})();
