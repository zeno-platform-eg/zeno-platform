/**
 * Live preview for the store identity screen: picking a font re-draws the
 * sample product card and heading in that font before the merchant saves.
 * A separate file because the page CSP allows same-origin scripts only.
 */
(function () {
  'use strict';
  var preview = document.querySelector('[data-font-preview]');
  if (!preview) return;
  function apply(value) {
    preview.setAttribute('data-font', value || 'default');
  }
  var inputs = document.querySelectorAll('input[name="theme_font"]');
  Array.prototype.forEach.call(inputs, function (input) {
    input.addEventListener('change', function () {
      if (input.checked) apply(input.value);
      var label = input.closest ? input.closest('.font-option') : null;
      Array.prototype.forEach.call(document.querySelectorAll('.font-option'), function (el) {
        el.classList.toggle('is-on', el === label);
      });
    });
  });
  var checked = document.querySelector('input[name="theme_font"]:checked');
  apply(checked ? checked.value : preview.getAttribute('data-font'));
})();

/* Copy buttons on the DNS records: the value has to be copied exactly, so it
   is copied from the button's own attribute rather than from the text node. */
(function () {
  'use strict';
  function flash(button, text) {
    if (!button.dataset.label) button.dataset.label = button.textContent;
    button.textContent = text;
    window.setTimeout(function () {
      button.textContent = button.dataset.label;
    }, 1600);
  }
  function copy(value) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(value);
    var area = document.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', 'readonly');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
    } catch (err) {
      /* nothing else to try: the value stays visible and selectable */
    }
    document.body.removeChild(area);
    return Promise.resolve();
  }
  document.addEventListener('click', function (event) {
    var button = event.target.closest ? event.target.closest('[data-copy]') : null;
    if (!button) return;
    event.preventDefault();
    var value = button.getAttribute('data-copy') || '';
    copy(value).then(function () {
      flash(button, 'تم النسخ');
    });
  });
})();
