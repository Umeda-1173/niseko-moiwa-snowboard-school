// トップページの動き：スマホ下部のボタン、予約ダイアログ
(function () {
  'use strict';

  // スマホ下部のボタンは、トップの予約ボタンか、予約・お問い合わせ欄が見えている間は隠す
  var bar = document.getElementById('mobile-cta');
  if (bar && 'IntersectionObserver' in window) {
    var visible = new Set();
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      });
      bar.classList.toggle('is-hidden', visible.size > 0);
    });
    document.querySelectorAll('.hero__actions, #contact').forEach(function (el) { observer.observe(el); });
  }

  // 予約ページへのリンクは、画面を移動せずにダイアログで開く（JavaScript が使えない場合は普通に移動する）
  var dialog = document.getElementById('booking-dialog');
  if (!dialog || typeof dialog.showModal !== 'function') return;
  var frame = dialog.querySelector('iframe');

  function open(href) {
    var url = new URL(href, location.href);
    url.searchParams.set('embed', '1');
    frame.src = url.pathname.split('/').pop() + url.search;
    dialog.showModal();
    document.documentElement.classList.add('has-dialog');
  }

  function close() {
    dialog.close();
  }

  dialog.addEventListener('close', function () {
    document.documentElement.classList.remove('has-dialog');
    frame.src = 'about:blank';
  });

  dialog.querySelector('[data-close]').addEventListener('click', close);

  document.addEventListener('click', function (e) {
    var link = e.target.closest('a[href^="book.html"]');
    if (!link || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    open(link.getAttribute('href'));
  });

  window.addEventListener('message', function (e) {
    if (e.origin === location.origin && e.data && e.data.type === 'booking:close') close();
  });
})();
