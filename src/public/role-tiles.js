// The sign-in button names the door picked above it. No inline script: the page's
// policy allows only files served from this origin.
(function () {
  var LABELS = {
    owner: ['دخول بوابة المالك', 'Owner portal sign-in'],
    manager: ['دخول بوابة المستخدم', 'Staff portal sign-in'],
    merchant: ['دخول بوابة التاجر', 'Merchant portal sign-in'],
    cashier: ['دخول بوابة الكاشير', 'Cashier portal sign-in'],
    courier: ['دخول بوابة المندوب', 'Courier portal sign-in'],
    support: ['دخول بوابة الدعم', 'Support portal sign-in'],
    accountant: ['دخول بوابة المحاسب', 'Accountant portal sign-in'],
    receiving: ['دخول بوابة الاستلام', 'Receiving portal sign-in']
  };
  function isEnglish() { return document.documentElement.lang === 'en'; }
  function paint() {
    var checked = document.querySelector('.role-tile input:checked');
    var button = document.querySelector('[data-role-submit]');
    if (!checked || !button) return;
    var pair = LABELS[checked.value];
    if (pair) button.textContent = isEnglish() ? pair[1] : pair[0];
  }
  document.addEventListener('change', function (event) {
    if (event.target && event.target.name === 'role') paint();
  });
  if (document.readyState !== 'loading') paint();
  else document.addEventListener('DOMContentLoaded', paint);
})();
