'use strict';
/**
 * ZENO COSMIC UNIVERSE — the design tokens.
 *
 * One token set, two identities, two modes. Every colour, radius, shadow,
 * duration and easing in the new system is named here and emitted as a CSS
 * variable, so switching identity changes every component at once and no
 * component ever carries a hard-coded colour of its own.
 *
 * The identity is chosen from Appearance & Experience and is remembered; the
 * mode follows it. Neither needs a page rebuild, only a `data-` attribute on
 * the root element.
 */

const IDENTITIES = {
  blue: {
    label_ar: 'الأزرق الكوني',
    label_en: 'Cosmic blue',
    dark: {
      'z-bg': '#050a1c',
      'z-bg-deep': '#02040e',
      'z-surface': '#0a1430',
      'z-surface-2': '#0d1b3e',
      'z-surface-3': '#122450',
      'z-line': 'rgba(120,170,255,.16)',
      'z-line-strong': 'rgba(120,170,255,.34)',
      'z-brand': '#2563eb',
      'z-brand-soft': 'rgba(37,99,235,.18)',
      'z-accent': '#67e8f9',
      'z-accent-soft': 'rgba(103,232,249,.16)',
      'z-violet': '#7c5cff',
      'z-text': '#e6f2ff',
      'z-text-soft': '#a9bcdd',
      'z-text-mute': '#7288ad',
      'z-ok': '#34d399',
      'z-warn': '#fbbf24',
      'z-danger': '#f87171',
      'z-glow': 'rgba(103,232,249,.45)',
      'z-shadow': '0 24px 60px rgba(2,6,23,.55)',
      'z-ring': 'rgba(103,232,249,.55)',
      'z-sky': 'radial-gradient(1200px 600px at 15% -10%, rgba(37,99,235,.32), transparent 60%), radial-gradient(900px 500px at 85% 0%, rgba(124,92,255,.22), transparent 62%)'
    },
    light: {
      'z-bg': '#f4f7ff',
      'z-bg-deep': '#e8eefc',
      'z-surface': '#ffffff',
      'z-surface-2': '#f7f9ff',
      'z-surface-3': '#eef3ff',
      'z-line': 'rgba(14,30,66,.12)',
      'z-line-strong': 'rgba(14,30,66,.24)',
      'z-brand': '#1d4ed8',
      'z-brand-soft': 'rgba(29,78,216,.10)',
      'z-accent': '#0891b2',
      'z-accent-soft': 'rgba(8,145,178,.12)',
      'z-violet': '#6d4bff',
      'z-text': '#0a1430',
      'z-text-soft': '#3d5079',
      'z-text-mute': '#66799d',
      'z-ok': '#0f9f6e',
      'z-warn': '#b45309',
      'z-danger': '#dc2626',
      'z-glow': 'rgba(8,145,178,.28)',
      'z-shadow': '0 18px 40px rgba(14,30,66,.10)',
      'z-ring': 'rgba(29,78,216,.45)',
      'z-sky': 'radial-gradient(1100px 560px at 12% -10%, rgba(37,99,235,.12), transparent 60%), radial-gradient(900px 480px at 88% 0%, rgba(124,92,255,.10), transparent 62%)'
    }
  },
  green: {
    label_ar: 'الزمردي',
    label_en: 'Emerald universe',
    dark: {
      'z-bg': '#03231a',
      'z-bg-deep': '#01150f',
      'z-surface': '#053a2b',
      'z-surface-2': '#06442f',
      'z-surface-3': '#0a5540',
      'z-line': 'rgba(120,255,200,.16)',
      'z-line-strong': 'rgba(120,255,200,.34)',
      'z-brand': '#22e07a',
      'z-brand-soft': 'rgba(34,224,122,.16)',
      'z-accent': '#a8f5cf',
      'z-accent-soft': 'rgba(168,245,207,.14)',
      'z-violet': '#5ce1c0',
      'z-text': '#e8fff4',
      'z-text-soft': '#a8d9c4',
      'z-text-mute': '#6fa48c',
      'z-ok': '#22e07a',
      'z-warn': '#fbbf24',
      'z-danger': '#f87171',
      'z-glow': 'rgba(34,224,122,.42)',
      'z-shadow': '0 24px 60px rgba(1,21,15,.55)',
      'z-ring': 'rgba(168,245,207,.55)',
      'z-sky': 'radial-gradient(1200px 600px at 15% -10%, rgba(34,224,122,.26), transparent 60%), radial-gradient(900px 500px at 85% 0%, rgba(92,225,192,.18), transparent 62%)'
    },
    light: {
      'z-bg': '#f2fbf7',
      'z-bg-deep': '#e4f7ee',
      'z-surface': '#ffffff',
      'z-surface-2': '#f5fdf9',
      'z-surface-3': '#e9f9f1',
      'z-line': 'rgba(6,60,44,.12)',
      'z-line-strong': 'rgba(6,60,44,.24)',
      'z-brand': '#0f9f6e',
      'z-brand-soft': 'rgba(15,159,110,.10)',
      'z-accent': '#0d9488',
      'z-accent-soft': 'rgba(13,148,136,.12)',
      'z-violet': '#0f9f8e',
      'z-text': '#03231a',
      'z-text-soft': '#2f6353',
      'z-text-mute': '#5c8a7a',
      'z-ok': '#0f9f6e',
      'z-warn': '#b45309',
      'z-danger': '#dc2626',
      'z-glow': 'rgba(15,159,110,.26)',
      'z-shadow': '0 18px 40px rgba(6,60,44,.10)',
      'z-ring': 'rgba(15,159,110,.42)',
      'z-sky': 'radial-gradient(1100px 560px at 12% -10%, rgba(34,224,122,.12), transparent 60%), radial-gradient(900px 480px at 88% 0%, rgba(92,225,192,.10), transparent 62%)'
    }
  }
};

/** Everything that is the same in both identities. */
const SHARED = {
  'z-font-sans': '"Cairo", "Tajawal", system-ui, -apple-system, "Segoe UI", sans-serif',
  'z-font-mono': 'ui-monospace, "SF Mono", Menlo, monospace',
  'z-fs-1': '0.75rem',
  'z-fs-2': '0.875rem',
  'z-fs-3': '1rem',
  'z-fs-4': '1.125rem',
  'z-fs-5': '1.375rem',
  'z-fs-6': '1.75rem',
  'z-fs-7': '2.25rem',
  'z-fs-8': '3rem',
  'z-lh-tight': '1.2',
  'z-lh-body': '1.65',
  'z-radius-sm': '8px',
  'z-radius': '14px',
  'z-radius-lg': '22px',
  'z-radius-cut': '0 0 22px 0',
  'z-space-1': '4px',
  'z-space-2': '8px',
  'z-space-3': '12px',
  'z-space-4': '16px',
  'z-space-5': '24px',
  'z-space-6': '32px',
  'z-space-7': '48px',
  'z-space-8': '72px',
  'z-wrap': '1180px',
  'z-dur-fast': '120ms',
  'z-dur': '220ms',
  'z-dur-slow': '420ms',
  'z-dur-reveal': '620ms',
  'z-ease': 'cubic-bezier(.22,.61,.36,1)',
  'z-ease-out': 'cubic-bezier(.16,1,.3,1)',
  'z-ease-in-out': 'cubic-bezier(.65,.05,.36,1)'
};

const PERFORMANCE_LEVELS = ['light', 'balanced', 'immersive'];
const MODES = ['dark', 'light'];
const THEMES = Object.keys(IDENTITIES);

function block(selector, tokens) {
  const body = Object.entries(tokens)
    .map(([name, value]) => `  --${name}: ${value};`)
    .join('\n');
  return `${selector} {\n${body}\n}`;
}

/**
 * The whole token sheet. `:root` carries the default identity in dark mode, so a
 * page with no attribute at all still renders correctly.
 */
function css() {
  const parts = [
    '/* ZENO COSMIC UNIVERSE — generated from src/design/tokens.js */',
    block(':root', { ...SHARED, ...IDENTITIES.blue.dark })
  ];
  for (const theme of THEMES) {
    for (const mode of MODES) {
      parts.push(block(`[data-z-theme="${theme}"][data-z-mode="${mode}"]`, IDENTITIES[theme][mode]));
    }
  }
  // Motion is switched off at the root for anyone who asked for less of it, and
  // for the light performance level. Every motion class reads these.
  parts.push(`@media (prefers-reduced-motion: reduce) {
  :root {
    --z-dur-fast: 0ms;
    --z-dur: 0ms;
    --z-dur-slow: 0ms;
    --z-dur-reveal: 0ms;
  }
}`);
  parts.push(`[data-z-perf="light"] {
  --z-dur-fast: 80ms;
  --z-dur: 120ms;
  --z-dur-slow: 160ms;
  --z-dur-reveal: 200ms;
  --z-shadow: none;
}`);
  return parts.join('\n\n') + '\n';
}

module.exports = { IDENTITIES, SHARED, PERFORMANCE_LEVELS, MODES, THEMES, css };
