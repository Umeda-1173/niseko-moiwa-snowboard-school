// 予約の確認・キャンセル（mybooking.html）
// お客様にはメールで ?id=予約番号&t=お客様用キー 付きのリンクを送っている
(function () {
  'use strict';
  var L = (document.documentElement.lang || 'ja').slice(0, 2);
  if (!window.NMSS_T[L]) L = 'ja';
  var T = window.NMSS_T[L], C = window.NMSS_CONFIG || {};

  if (C.testMode) {
    var tb = document.createElement('p');
    tb.className = 'test-banner';
    tb.textContent = { ja: 'テスト中：本番の予約ではありません（お金は動きません）', en: 'TEST MODE: bookings made here are not real (no payment is taken)', zh: '测试中：此处的预约不是正式预约（不会产生费用）' }[L] || 'TEST MODE';
    document.body.insertBefore(tb, document.body.firstChild);
  }
  var DEMO = !C.api || C.api.indexOf('XXXX') >= 0;
  var app = document.getElementById('app');
  var q = new URLSearchParams(location.search);
  var id = q.get('id') || '', tok = q.get('t') || '';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function yen(n) { return '¥' + Number(n).toLocaleString('en-US'); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dateLabel(s) { var p = s.split('-').map(Number); return T.dfmt(p[0], p[1], p[2], T.wd[new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay()]); }

  function api(method, data) {
    if (DEMO) return demo(method);
    if (method === 'GET') return fetch(C.api + '?api=booking&id=' + encodeURIComponent(id) + '&t=' + encodeURIComponent(tok)).then(function (r) { return r.json(); });
    return fetch(C.api, { method: 'POST', body: JSON.stringify(data) }).then(function (r) { return r.json(); });
  }
  function demo(method) {
    return new Promise(function (res) {
      setTimeout(function () {
        if (method === 'POST') return res({ ok: true, fee: 0, refund: 0 });
        var d = new Date(Date.now() + 9 * 3600000 + 10 * 86400000);
        res({ ok: true, id: 'NM000000-DEMO', status: 'APPROVED', program: T.p_std3, lang: 'ja', date: d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()),
          start: '09:00', end: '12:00', people: 2, total: 44000, rep: 'Demo', payUrl: '#', payDeadline: '----', cancellable: true, fee: 0, refund: 0, rate: 0 });
      }, 250);
    });
  }

  function load() {
    app.innerHTML = '<p class="muted">' + esc(T.mb_loading) + '</p>';
    if (!DEMO && (!id || !tok)) { app.innerHTML = '<p class="err">' + esc(T.mb_nf) + '</p>'; return; }
    api('GET').then(function (b) {
      if (!b || !b.ok) { app.innerHTML = '<p class="err">' + esc(T.mb_nf) + '</p>'; return; }
      render(b);
    }).catch(function () { app.innerHTML = '<p class="err">' + esc(T.e_server) + '</p>'; });
  }

  function render(b) {
    var s = T['st_' + b.status] || [b.status, ''];
    var h = [];
    if (DEMO) h.push('<p class="demo">' + esc(T.demo) + '</p>');
    h.push('<div class="mb-st st-' + esc(b.status) + '"><h2>' + esc(s[0]) + '</h2>' + (s[1] ? '<p>' + esc(s[1]) + '</p>' : ''));
    if (b.status === 'APPROVED' && /^https:\/\//.test(b.payUrl || '')) {
      h.push('<a class="btn btn--accent" href="' + esc(b.payUrl) + '" rel="noopener">' + esc(T.pay) + '</a>');
      if (b.payDeadline) h.push('<p class="hint">' + esc(T.deadline) + '：' + esc(b.payDeadline) + '</p>');
      h.push('<p class="hint">' + esc(T.paidWait) + ' <button type="button" class="linkbtn" id="reload">' + esc(T.reload) + '</button></p>');
    }
    h.push('</div>');
    h.push('<dl class="mb-d">' + [
      [T.d_no, b.id], [T.d_prog, b.program], [T.d_lang, b.langLabel || T[b.lang]], [T.d_date, dateLabel(b.date) + ' ' + b.start + '–' + b.end],
      [T.d_people, b.people + T.unitP], [T.d_total, yen(b.total)]
    ].map(function (r) { return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') + '</dl>');
    if (b.cancellable) {
      var msg = b.fee > 0 || b.status === 'PAID' ? T.cxFee(yen(b.fee), yen(b.refund), Math.round(b.rate * 100)) : T.cxFree;
      h.push('<section class="mb-cx"><h3>' + esc(T.cxH) + '</h3><p>' + esc(msg) + '</p><p class="hint">' + esc(T.cxNote) + '</p>' +
        '<button type="button" class="btn btn--danger-outline" id="cx">' + esc(T.cxBtn) + '</button>' +
        '<div id="cxask" hidden><p class="warn">' + esc(T.cxSure) + '</p><button type="button" class="btn btn--danger" id="cxyes">' + esc(T.cxYes) + '</button> <button type="button" class="btn btn--outline" id="cxno">' + esc(T.cxNo) + '</button></div>' +
        '<p class="err" id="cxerr" role="alert"></p></section>');
    }
    h.push('<p class="hint">' + esc(T.contact) + '<a href="mailto:nisekomoiwa.ss@gmail.com">nisekomoiwa.ss@gmail.com</a></p>');
    app.innerHTML = h.join('');
    var rl = document.getElementById('reload'); if (rl) rl.onclick = load;
    var cx = document.getElementById('cx');
    if (cx) {
      cx.onclick = function () { cx.hidden = true; document.getElementById('cxask').hidden = false; };
      document.getElementById('cxno').onclick = function () { cx.hidden = false; document.getElementById('cxask').hidden = true; };
      document.getElementById('cxyes').onclick = function () {
        var y = this; y.disabled = true;
        api('POST', { api: 'cancel', id: id, t: tok }).then(function (r) {
          if (r && r.ok) { app.innerHTML = '<div class="mb-st st-CANCELLED_CUSTOMER"><h2>' + esc(T.cxDone) + '</h2></div>'; return; }
          document.getElementById('cxerr').textContent = T.e_server; y.disabled = false;
        }).catch(function () { document.getElementById('cxerr').textContent = T.e_server; y.disabled = false; });
      };
    }
  }

  // 言語を切り替えても予約番号とキーを引き継ぐ
  [].forEach.call(document.querySelectorAll('a[data-keep-query]'), function (a) { a.href += location.search; });

  load();
})();
