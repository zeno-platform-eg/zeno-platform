/* الاستلام: uploading the day's list.
 *
 * The page has to work with the keyboard and without JavaScript, so the textarea
 * inside the same form posts on its own. When the clerk picks a file, this script
 * reads it and sends its bytes to the same address, because a spreadsheet cannot
 * travel inside a urlencoded form and ZENO takes no file uploads on this route.
 *
 * The server answers with a redirect; the page it lands on carries the result.
 */
(function () {
  var form = document.querySelector('[data-intake-import]');
  if (!form) return;
  var fileInput = form.querySelector('input[type="file"]');
  var status = form.querySelector('[data-import-status]');
  if (!fileInput) return;

  function say(text) {
    if (status) status.textContent = text;
  }

  form.addEventListener('submit', function (event) {
    if (!fileInput.files || !fileInput.files.length) return; // the pasted rows post normally
    event.preventDefault();
    var file = fileInput.files[0];
    var isExcel = /\.xlsx$/i.test(file.name || '');
    say('بنقرا الملف…');
    var reader = new FileReader();
    reader.onerror = function () {
      say('مش قدرنا نقرا الملف — جرّب تاني أو الزق الصفوف.');
    };
    reader.onload = function () {
      fetch(form.getAttribute('action'), {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'content-type': isExcel
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'text/csv; charset=utf-8',
          'x-csrf-token': form.getAttribute('data-csrf') || ''
        },
        body: reader.result
      })
        .then(function (res) {
          if (!res.ok && res.status !== 303) {
            return res.text().then(function (html) {
              var match = html && html.match(/alert-danger[^>]*>\s*<div>([^<]+)/);
              say(match ? match[1] : 'الرفع فشل — جرّب تاني.');
            });
          }
          window.location.assign('/ship/intake');
          return null;
        })
        .catch(function () {
          say('الرفع فشل — جرّب تاني أو الزق الصفوف في الخانة.');
        });
    };
    reader.readAsArrayBuffer(file);
  });
})();
