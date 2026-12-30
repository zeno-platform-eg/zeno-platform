'use strict';
/** Progressive enhancement: confirmations, copy, motion. Core flows work without it. */
(function () {
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Route progress bar + skeleton-style fade between pages.
  var bar = document.createElement('div');
  bar.className = 'route-progress';
  document.body.appendChild(bar);

  document.addEventListener('click', function (event) {
    var link = event.target.closest('a[href]');
    if (link && link.target !== '_blank' && link.origin === location.origin && !link.hash) {
      bar.classList.add('is-active');
      document.body.classList.add('is-navigating');
    }
    var confirmTarget = event.target.closest('[data-confirm]');
    if (confirmTarget) {
      var message = confirmTarget.getAttribute('data-confirm');
      if (message && !window.confirm(message)) event.preventDefault();
    }
  });

  window.addEventListener('pageshow', function () {
    bar.classList.remove('is-active');
    document.body.classList.remove('is-navigating');
  });

  // Panel and card entrance, plus staggered list rows.
  requestAnimationFrame(function () {
    document.body.classList.add('is-ready');
    document.querySelectorAll('.table tbody').forEach(function (body) {
      Array.prototype.forEach.call(body.rows, function (row, index) {
        row.style.animationDelay = Math.min(index, 12) * 24 + 'ms';
      });
    });
  });

  // Live preview of tenant brand colours in the sidebar.
  document.querySelectorAll('input[type="color"]').forEach(function (input) {
    input.addEventListener('input', function () {
      var map = { color_primary: '--tb-primary', color_secondary: '--tb-secondary', color_accent: '--tb-accent' };
      var variable = map[input.name];
      if (variable) document.documentElement.style.setProperty(variable, input.value);
    });
  });

  // Copy buttons.
  document.addEventListener('click', function (event) {
    var copy = event.target.closest('[data-copy]');
    if (copy && navigator.clipboard) {
      event.preventDefault();
      navigator.clipboard.writeText(copy.getAttribute('data-copy')).then(function () {
        var original = copy.textContent;
        copy.textContent = '✓';
        setTimeout(function () { copy.textContent = original; }, 1200);
      });
    }
  });
})();

// Image fields: the file is the request body, so an upload is one fetch and the
// stored path lands in the form's hidden field. No multipart, no page reload
// unless the field asks for one (the product gallery does).
document.querySelectorAll('[data-upload]').forEach(function (box) {
  var input = box.querySelector('[data-upload-input]');
  var hidden = box.querySelector('[data-upload-value]');
  var csrf = box.querySelector('[data-upload-csrf]');
  var status = box.querySelector('[data-upload-status]');
  var preview = box.querySelector('[data-upload-preview]');
  var fileName = box.querySelector('[data-upload-name]');
  if (!input || !csrf) return;
  input.addEventListener('change', function () {
    if (fileName) fileName.textContent = input.files && input.files[0] ? input.files[0].name : 'مفيش ملف مختار';
  });
  input.addEventListener('change', function () {
    var file = input.files && input.files[0];
    if (!file) return;
    if (status) status.textContent = 'جارٍ رفع الصورة…';
    fetch(box.getAttribute('data-action'), {
      method: 'POST',
      headers: { 'content-type': file.type, 'x-csrf-token': csrf.value },
      body: file
    })
      .then(function (res) {
        return res.json().then(function (body) {
          if (!res.ok) throw new Error(body.error || 'تعذر رفع الصورة');
          return body;
        });
      })
      .then(function (body) {
        if (body.url && hidden) hidden.value = body.url;
        if (body.url && preview) {
          preview.src = body.url;
          preview.removeAttribute('data-empty');
          preview.classList.remove('upload-empty');
        }
        // The truth about what just happened: a store logo or cover is applied
        // at once, a product picture waits for the product form's save.
        if (status) {
          status.textContent = body.applied
            ? 'اتحفظت وظهرت في المتجر.'
            : 'اترفعت — اضغط حفظ عشان تظهر.';
        }
        if (box.getAttribute('data-reload') === '1') window.location.reload();
      })
      .catch(function (err) {
        if (status) status.textContent = err.message;
      });
  });
});

// The impersonation bar is a strip above the whole workspace. The sidebar is
// sticky on a wide screen and a fixed drawer on a phone, and either one would
// slide under that strip and take its first rows — or the way out of the client's
// account — with it. Its measured height is published as --imp-bar-h so the
// workspace starts below it at every width, including when the bar wraps to two
// lines on a phone.
(function () {
  var bar = document.querySelector('.impersonation-bar');
  var root = document.documentElement;
  function sync() {
    root.style.setProperty('--imp-bar-h', bar ? Math.round(bar.getBoundingClientRect().height) + 'px' : '0px');
  }
  sync();
  if (bar && window.ResizeObserver) new ResizeObserver(sync).observe(bar);
  window.addEventListener('resize', sync);
  window.addEventListener('orientationchange', sync);
})();

// Small screens: the section list is a drawer. The toggle opens it, the
// backdrop or Escape closes it, and it closes itself after a section is picked.
(function () {
  var toggle = document.querySelector('[data-nav-toggle]');
  var backdrop = document.querySelector('[data-nav-backdrop]');
  if (!toggle) return;
  function close() { document.body.classList.remove('nav-open'); }
  toggle.addEventListener('click', function () { document.body.classList.toggle('nav-open'); });
  if (backdrop) backdrop.addEventListener('click', close);
  document.querySelectorAll('.nav-item').forEach(function (item) { item.addEventListener('click', close); });
  document.addEventListener('keydown', function (event) { if (event.key === 'Escape') close(); });
})();

// Approving a request: the address the customer is handed follows the system,
// and the plan list only offers plans from that system's family. The same rule
// is enforced on the server; this only stops him picking a mismatch.
document.querySelectorAll('[data-approval-form]').forEach(function (form) {
  var select = form.querySelector('[data-system-select]');
  var preview = form.querySelector('[data-access-preview]');
  var label = form.querySelector('[data-access-label]');
  var planSelect = form.querySelector('[data-plan-select]');
  var slugInput = form.querySelector('[data-slug-input]');
  var slugNote = form.querySelector('[data-slug-note]');
  var slugAddress = form.querySelector('[data-slug-address]');
  if (!select) return;
  var links = {};
  try {
    links = JSON.parse(form.getAttribute('data-links') || '{}');
  } catch (err) {
    links = {};
  }
  var base = form.getAttribute('data-slug-base') || '';
  var taken = [];
  var reserved = [];
  try {
    taken = JSON.parse(form.getAttribute('data-taken') || '[]');
  } catch (err) {
    taken = [];
  }
  try {
    reserved = JSON.parse(form.getAttribute('data-reserved') || '[]');
  } catch (err) {
    reserved = [];
  }

  // What he typed wins over the derived address, and the address under the form
  // follows him letter by letter. The same rules are checked on the server; this
  // only says them at the moment he types.
  function slugProblem() {
    if (!slugInput) return '';
    var value = slugInput.value.trim().toLowerCase();
    if (!value) return '';
    if (value.length < 3) return 'الرابط قصير — ٣ حروف على الأقل';
    if (value.length > 40) return 'الرابط طويل — ٤٠ حرف على الأقصى';
    if (!/^[a-z0-9-]+$/.test(value)) return 'حروف إنجليزي صغيرة وأرقام وشرطة بس';
    if (/^-|-$/.test(value)) return 'مينفعش يبدأ أو ينتهي بشرطة';
    if (reserved.indexOf(value) !== -1) return 'الاسم ده محجوز للنظام';
    if (taken.indexOf(value) !== -1) return 'الرابط ده مستخدم بالفعل';
    return '';
  }

  function sync() {
    var key = select.value;
    var link = links[key];
    var typed = slugInput ? slugInput.value.trim().toLowerCase() : '';
    var shown = typed || base;
    var path = link ? link.path : '';
    if (link && preview) {
      var template = preview.getAttribute('data-template') || link.path;
      path = template.indexOf('{slug}') !== -1 ? template.replace('{slug}', shown) : link.path;
      preview.textContent = path;
    }
    if (slugAddress) slugAddress.textContent = path;
    if (slugNote) {
      var problem = slugProblem();
      slugNote.textContent = problem;
      slugNote.hidden = !problem;
    }
    if (link && label) label.textContent = document.documentElement.lang === 'en' ? link.labelEn : link.labelAr;
    // The two-package comparison follows the system too: showing a store
    // comparison while he approves a shipping client would be a different page.
    Array.prototype.forEach.call(form.querySelectorAll('[data-compare-system]'), function (block) {
      block.hidden = block.getAttribute('data-compare-system') !== key;
    });
    if (!planSelect) return;
    Array.prototype.forEach.call(planSelect.options, function (option) {
      var match = option.getAttribute('data-system') === key;
      option.hidden = !match;
      option.disabled = !match;
    });
    var current = planSelect.options[planSelect.selectedIndex];
    if (!current || current.disabled) {
      for (var i = 0; i < planSelect.options.length; i++) {
        if (!planSelect.options[i].disabled) {
          planSelect.selectedIndex = i;
          break;
        }
      }
    }
  }
  select.addEventListener('change', sync);
  if (slugInput) slugInput.addEventListener('input', sync);
  sync();
});

// A sign-in error is a toast at the top of the viewport: it says what went
// wrong, then leaves on its own so the form is clear to try again. The form
// keeps its values and nothing inside the card moves.
(function () {
  var toast = document.querySelector('[data-auth-toast]');
  if (!toast) return;
  window.setTimeout(function () {
    toast.classList.add('is-leaving');
    window.setTimeout(function () {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 300);
  }, 4000);
})();
