/**
 * Storefront motion. Everything here is opt-in and skippable: with JavaScript
 * off, or with reduced motion asked for, the shop renders exactly as before.
 *
 *  - the announcement bar scrolls only when its text is wider than the bar,
 *    and pulses when it is short;
 *  - homepage sections rise into place once, as they enter the viewport;
 *  - the toast after adding to the cart dismisses itself.
 */
(function () {
  'use strict';
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  function reduced() {
    return !!(reduce && reduce.matches);
  }

  // ── Announcement bar ───────────────────────────────────────────────────
  function setupAnnounce() {
    var bar = document.querySelector('[data-announce]');
    var track = bar && bar.querySelector('[data-announce-track]');
    if (!bar || !track) return;
    var viewport = bar.querySelector('.shop-announce-viewport');
    var first = track.firstElementChild;
    if (!first) return;

    // A second, identical copy makes the loop seamless: when the track has
    // moved exactly one copy's width, the picture is the one it started on.
    if (track.scrollWidth > viewport.clientWidth + 2) {
      var copy = first.cloneNode(true);
      copy.setAttribute('aria-hidden', 'true');
      copy.querySelectorAll('a').forEach(function (a) {
        a.setAttribute('tabindex', '-1');
      });
      track.appendChild(copy);
      bar.classList.add('is-scrolling');
      var width = track.scrollWidth / 2;
      // Slow and steady: about 45px a second, never a blur.
      track.style.animationDuration = Math.max(12, Math.round(width / 45)) + 's';
    } else {
      bar.classList.add('is-pulsing');
    }

    if (reduced()) {
      bar.classList.add('is-static');
      if (reduce.addEventListener) {
        reduce.addEventListener('change', function () {
          bar.classList.toggle('is-static', reduced());
        });
      }
    }
  }

  // ── Sections reveal once, as they come into view ───────────────────────
  function setupReveal() {
    var sections = Array.prototype.slice.call(document.querySelectorAll('.shop-section'));
    if (!sections.length || reduced()) return;
    if (!('IntersectionObserver' in window)) return;
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          observer.unobserve(entry.target); // once, never on every pass
          entry.target.animate(
            [
              { opacity: 0, transform: 'translateY(14px)' },
              { opacity: 1, transform: 'translateY(0)' }
            ],
            { duration: 420, easing: 'cubic-bezier(.22,.61,.36,1)', fill: 'backwards' }
          );
        });
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.12 }
    );
    sections.forEach(function (section) {
      // A section already on screen when the page loads is simply there: no
      // fade over content somebody is already reading.
      var box = section.getBoundingClientRect();
      if (box.top < window.innerHeight * 0.9) return;
      observer.observe(section);
    });
  }

  // ── The toast after adding to the cart ─────────────────────────────────
  function setupToast() {
    var toast = document.querySelector('[data-toast]');
    if (!toast) return;
    window.setTimeout(function () {
      toast.classList.add('is-leaving');
    }, 2400);
  }


  // ── The delivery price, before the order is placed ─────────────────────
  // Every number comes back from the server: this only asks the question and
  // shows the answer, so a shopper cannot price their own delivery.
  function setupQuote() {
    var form = document.querySelector('[data-shop-quote]');
    if (!form) return;
    var ship = form.querySelector('[data-shop-ship]');
    var total = form.querySelector('[data-shop-total]');
    var note = form.querySelector('[data-shop-ship-note]');
    var city = form.querySelector('input[name=city]');
    var payment = form.querySelector('select[name=payment_method]');
    var coupon = form.querySelector('input[name=coupon]');
    if (!ship || !total || !city) return;
    var timer = null;
    function money(value) {
      return '\u2066' + Number(value || 0).toLocaleString('en-US') + ' ج.م\u2069';
    }
    function refresh() {
      var body = JSON.stringify({
        token: form.getAttribute('data-token') || '',
        city: city.value || '',
        payment_method: payment ? payment.value : 'cod',
        coupon: coupon ? coupon.value : ''
      });
      fetch('/api/v1/storefront/' + encodeURIComponent(form.getAttribute('data-slug')) + '/shipping-quote', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: body
      })
        .then(function (response) { return response.json(); })
        .then(function (payload) {
          var quote = payload && payload.quote;
          if (!quote) return;
          if (!quote.ok) {
            ship.textContent = '—';
            total.textContent = money(quote.subtotal - quote.discount);
            note.textContent = quote.message || '';
            return;
          }
          ship.textContent = money(quote.charged);
          total.textContent = money(quote.total);
          var parts = [];
          if (quote.freeShipping) parts.push('الشحن مجاني فوق ' + money(quote.freeOver));
          if (quote.etaDaysMin) parts.push('التوصيل ' + quote.etaDaysMin + '-' + (quote.etaDaysMax || quote.etaDaysMin) + ' يوم');
          if (quote.codFee) parts.push('رسوم التحصيل ' + money(quote.codFee));
          note.textContent = parts.join(' · ');
        })
        .catch(function () {});
    }
    function later() {
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, 350);
    }
    city.addEventListener('input', later);
    city.addEventListener('change', later);
    if (payment) payment.addEventListener('change', refresh);
    if (coupon) coupon.addEventListener('change', refresh);
  }

  function start() {
    setupAnnounce();
    setupReveal();
    setupToast();
    setupQuote();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
