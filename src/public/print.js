'use strict';
/**
 * The print button on a printable document.
 *
 * It lives in a file rather than an onclick attribute because the page CSP is
 * `script-src 'self'`: an inline handler is silently dropped, and the merchant
 * presses a button that does nothing at the counter.
 */
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-print]');
  if (!button) return;
  event.preventDefault();
  window.print();
});
