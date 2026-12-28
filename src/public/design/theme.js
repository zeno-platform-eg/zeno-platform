/**
 * ZENO Theme Manager.
 *
 * The identity, the mode and the performance level live as three attributes on
 * the root element. This file reads the saved choice, applies it before the page
 * paints, and writes it back when it changes, so the next page and the next
 * visit start in the same identity without a rebuild.
 */
(function () {
  var KEY = 'zeno.appearance.v1';
  var THEMES = ['blue', 'green'];
  var MODES = ['dark', 'light'];
  var LEVELS = ['light', 'balanced', 'immersive'];
  var DEFAULTS = { theme: 'blue', mode: 'dark', performance: 'balanced' };
  var root = document.documentElement;

  function read() {
    var saved = null;
    try {
      saved = JSON.parse(window.localStorage.getItem(KEY) || 'null');
    } catch (err) {
      saved = null;
    }
    if (!saved) saved = readCookie();
    // A page can arrive already dressed by the server; nothing saved means keep it.
    var out = {
      theme: THEMES.indexOf(root.getAttribute('data-z-theme')) >= 0 ? root.getAttribute('data-z-theme') : DEFAULTS.theme,
      mode: MODES.indexOf(root.getAttribute('data-z-mode')) >= 0 ? root.getAttribute('data-z-mode') : DEFAULTS.mode,
      performance: LEVELS.indexOf(root.getAttribute('data-z-perf')) >= 0 ? root.getAttribute('data-z-perf') : DEFAULTS.performance
    };
    if (saved) {
      if (THEMES.indexOf(saved.theme) >= 0) out.theme = saved.theme;
      if (MODES.indexOf(saved.mode) >= 0) out.mode = saved.mode;
      if (LEVELS.indexOf(saved.performance) >= 0) out.performance = saved.performance;
    }
    return out;
  }

  function readCookie() {
    var match = document.cookie.match(/(?:^|;\s*)zeno_appearance=([^;]+)/);
    if (!match) return null;
    try {
      return JSON.parse(decodeURIComponent(match[1]));
    } catch (err) {
      return null;
    }
  }

  function writeCookie(value) {
    var oneYear = 60 * 60 * 24 * 365;
    document.cookie = 'zeno_appearance=' + encodeURIComponent(JSON.stringify(value)) + ';path=/;max-age=' + oneYear + ';samesite=lax';
  }

  function apply(value) {
    root.setAttribute('data-z-theme', value.theme);
    root.setAttribute('data-z-mode', value.mode);
    root.setAttribute('data-z-perf', value.performance);
    root.style.colorScheme = value.mode === 'dark' ? 'dark' : 'light';
    document.dispatchEvent(new CustomEvent('zeno:appearance', { detail: value }));
  }

  var current = read();
  apply(current);

  /** Change one or more settings. Anything unrecognised is ignored. */
  function set(patch) {
    var next = { theme: current.theme, mode: current.mode, performance: current.performance };
    if (patch && THEMES.indexOf(patch.theme) >= 0) next.theme = patch.theme;
    if (patch && MODES.indexOf(patch.mode) >= 0) next.mode = patch.mode;
    if (patch && LEVELS.indexOf(patch.performance) >= 0) next.performance = patch.performance;
    current = next;
    try {
      window.localStorage.setItem(KEY, JSON.stringify(next));
    } catch (err) {
      /* private mode: the cookie still carries it */
    }
    writeCookie(next);
    apply(next);
    // The choice belongs to the account too, so the next device starts here.
    if (window.fetch) {
      var meta = document.querySelector('meta[name="csrf-token"]');
      window.fetch('/api/v1/me/appearance', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': meta ? meta.getAttribute('content') : '' },
        credentials: 'same-origin',
        body: JSON.stringify(next)
      }).catch(function () {});
    }
    return next;
  }

  // Every Appearance & Experience switch on the page drives the same manager.
  function wireSwitches() {
    var buttons = document.querySelectorAll('[data-z-set]');
    for (var i = 0; i < buttons.length; i += 1) {
      buttons[i].addEventListener('click', function (event) {
        var kind = event.currentTarget.getAttribute('data-z-set');
        var value = event.currentTarget.getAttribute('data-z-value');
        var patch = {};
        patch[kind] = value;
        set(patch);
      });
    }
  }

  function paintPressed() {
    var buttons = document.querySelectorAll('[data-z-set]');
    for (var i = 0; i < buttons.length; i += 1) {
      var kind = buttons[i].getAttribute('data-z-set');
      var value = buttons[i].getAttribute('data-z-value');
      buttons[i].setAttribute('aria-pressed', current[kind] === value ? 'true' : 'false');
    }
  }

  document.addEventListener('zeno:appearance', paintPressed);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { wireSwitches(); paintPressed(); });
  } else {
    wireSwitches();
    paintPressed();
  }

  window.ZENOTheme = {
    KEY: KEY,
    defaults: DEFAULTS,
    themes: THEMES,
    modes: MODES,
    levels: LEVELS,
    current: function () { return current; },
    set: set,
    apply: apply
  };
})();
