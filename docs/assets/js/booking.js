// 予約ページ（book.html）
// 空き状況の取得とリクエストの送信は Google Apps Script のウェブアプリに対して行う
(function () {
  'use strict';
  var L = (document.documentElement.lang || 'ja').slice(0, 2);
  if (!window.NMSS_T[L]) L = 'ja';
  var T = window.NMSS_T[L], D = window.NMSS_DATA, C = window.NMSS_CONFIG || {};

  if (C.testMode) {
    var tb = document.createElement('p');
    tb.className = 'test-banner';
    tb.textContent = { ja: 'テスト中：本番の予約ではありません（お金は動きません）', en: 'TEST MODE: bookings made here are not real (no payment is taken)', zh: '测试中：此处的预约不是正式预约（不会产生费用）' }[L] || 'TEST MODE';
    document.body.insertBefore(tb, document.body.firstChild);
  }
  var DEMO = !C.api || C.api.indexOf('XXXX') >= 0;
  var app = document.getElementById('app');
  var query = new URLSearchParams(location.search);
  var EMBED = query.get('embed') === '1';
  if (EMBED) document.documentElement.classList.add('is-embed');
  // ?test=1 で開いたときだけ、動作確認用の ¥100 テストを出す（予約システム側で TEST_PRICE=on のときだけ受け付ける）
  if (query.get('test') === '1' && !prog('test')) D.programs.push({ id: 'test', group: 'std', kind: 'std', price: { ja: 100, en: 100 }, size: 'per', minAge: 0, slots: [['09:00', '12:00'], ['12:30', '15:30']] });
  var loadedAt = Date.now();
  var st = { program: '', lang: L === 'ja' ? 'ja' : 'en', people: 1, month: '', date: '', slot: -1, days: null, win: null, loading: false, err: false };
  var cache = {};

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function yen(n) { return '¥' + Number(n).toLocaleString('en-US'); }
  function prog(id) { for (var i = 0; i < D.programs.length; i++) if (D.programs[i].id === id) return D.programs[i]; return null; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymdParts(s) { return s.split('-').map(Number); }
  function wdOf(s) { var p = ymdParts(s); return new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay(); }
  function dateLabel(s) { var p = ymdParts(s); return T.dfmt(p[0], p[1], p[2], T.wd[wdOf(s)]); }
  function todayJst() { var d = new Date(Date.now() + 9 * 3600000); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function addMonth(ym, n) { var y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1 + n; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + '-' + pad(m + 1); }
  function $(id) { return document.getElementById(id); }

  // ---------- 画面の組み立て ----------
  function build() {
    var h = [];
    if (DEMO) h.push('<p class="demo" role="note">' + esc(T.demo) + '</p>');
    h.push('<ol class="booking-steps">' + T.flow.map(function (x, i) { return '<li><b>' + (i + 1) + '</b>' + esc(x) + '</li>'; }).join('') + '</ol>');
    h.push('<form id="f" novalidate>');

    // Step 1：コース・日程・人数
    h.push(step(1, T.st1,
      '<h3 class="booking-sub">' + esc(T.sub_prog) + '</h3>' + programOptions() + '<p class="err" id="e_program"></p>' +
      '<div class="row2"><fieldset><legend>' + esc(T.lang) + '</legend><div class="seg">' +
      '<label><input type="radio" name="lang" value="ja"' + (st.lang === 'ja' ? ' checked' : '') + '><span id="langJa">' + esc(T.ja) + '</span></label>' +
      '<label><input type="radio" name="lang" value="en"' + (st.lang === 'en' ? ' checked' : '') + '><span id="langEn">' + esc(T.en) + '</span></label></div></fieldset>' +
      '<fieldset><legend>' + esc(T.people) + '</legend><div class="seg seg--people" id="peopleSeg"></div></fieldset></div>' +
      '<p class="warn" id="pairNote" hidden>' + esc(T.pairNote) + '</p>' +
      '<p class="hint">' + esc(T.moreP) + ' <a href="mailto:nisekomoiwa.ss@gmail.com">nisekomoiwa.ss@gmail.com</a></p>' +
      '<h3 class="booking-sub">' + esc(T.sub_date) + '</h3>' +
      '<div id="cal" class="cal"><p class="muted">' + esc(T.e_choose) + '</p></div><div id="slots" class="slots"></div><p class="err" id="e_date"></p>'));

    // Step 2：参加者・連絡先
    h.push(step(2, T.st2,
      '<div id="parts"></div>' +
      '<h3 class="booking-sub">' + esc(T.s5) + '</h3>' +
      field('rep_name', T.repName, '<input id="rep_name" autocomplete="name" maxlength="60">') +
      field('rep_email', T.email, '<input id="rep_email" type="email" autocomplete="email" inputmode="email" maxlength="120">') +
      field('rep_email2', T.email2, '<input id="rep_email2" type="email" autocomplete="off" inputmode="email" maxlength="120">') +
      field('rep_phone', T.phone, '<input id="rep_phone" type="tel" autocomplete="tel" inputmode="tel" maxlength="30">') +
      field('rep_whatsapp', T.whatsapp, '<input id="rep_whatsapp" type="tel" inputmode="tel" maxlength="30" placeholder="+1 555 123 4567"><p class="hint">' + esc(T.whatsappHint) + '</p>', true) +
      field('message', T.message, '<textarea id="message" rows="3" maxlength="1000"></textarea>', true)));

    // Step 3：同意・送信
    h.push(step(3, T.st3,
      '<p class="hint">' + esc(T.noLift) + '</p>' +
      check('agree', T.agree) + check('agree_cancel', T.agreeCancel) + check('insurance', esc(T.insurance)) +
      '<div id="w_guardian" hidden>' + check('guardian', esc(T.guardian)) + '</div>' +
      '<div id="w_guide" hidden>' + check('risk', esc(T.risk)) + check('gear', esc(T.gear)) + '</div>' +
      '<div class="sum" id="sum"></div>' +
      '<input type="text" name="website" id="website" tabindex="-1" autocomplete="off" class="hp" aria-hidden="true">' +
      (C.turnstileSiteKey && !DEMO ? '<div class="cf-turnstile" data-sitekey="' + esc(C.turnstileSiteKey) + '" data-language="' + (L === 'zh' ? 'zh-cn' : L) + '"></div>' : '') +
      '<p class="err" id="e_submit" role="alert"></p>' +
      '<button type="submit" class="btn btn--accent booking-submit" id="submit">' + esc(T.submit) + '</button>' +
      '<p class="hint center">' + esc(T.notYet) + '</p>'));
    h.push('</form>');
    app.innerHTML = h.join('');
    renderPeople();
    renderParts();
    renderSummary();
    bind();
    var pre = query.get('p');
    var first = D.programs.filter(function (p) { return p.id === pre || p.group === pre || p.kind === pre; })[0];
    if (first) { var r = document.querySelector('input[name=program][value=' + first.id + ']'); if (r) { r.checked = true; setProgram(first.id); } }
    if (C.turnstileSiteKey && !DEMO) { var s = document.createElement('script'); s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js'; s.async = true; document.head.appendChild(s); }
  }
  function sizeOf(p) { return D.sizes[p && p.size] || D.sizes.per; }
  // ハイレベルの en は「日本語＋通訳オプション」
  function langName(p, l) { return p && p.interp ? (l === 'en' ? T.hiEn : T.hiJa) : T[l]; }
  function renderLang() {
    var p = prog(st.program);
    $('langJa').textContent = langName(p, 'ja');
    $('langEn').textContent = langName(p, 'en');
  }
  function maxPeople() { return sizeOf(prog(st.program)).max[st.lang]; }
  function priceOf(p, lang, people) {
    var size = sizeOf(p), unit = p.price[lang];
    var base = p.per ? unit * people : unit;
    var extraN = p.per ? 0 : Math.max(0, people - size.base[lang]);
    var extra = extraN * (size.extra[lang] || 0);
    var interp = p.interp && p.interp[lang] ? p.interp[lang] : 0;
    return { base: base, extraN: extraN, extra: extra, interp: interp, total: base + extra + interp };
  }
  // 人数のボタン（選んでいるプログラムと言語の最大人数まで）
  function renderPeople() {
    var max = maxPeople();
    if (st.people > max) st.people = max;
    var h = '';
    for (var n = 1; n <= max; n++) h += '<label><input type="radio" name="people" value="' + n + '"' + (n === st.people ? ' checked' : '') + '><span>' + esc(T.pN(n)) + '</span></label>';
    $('peopleSeg').innerHTML = h;
    $('pairNote').hidden = st.people < 2;
  }
  function step(n, title, body) { return '<section class="booking-section" id="step' + n + '"><h2><i>' + n + '</i>' + esc(title) + '</h2>' + body + '</section>'; }

  function programOptions() {
    return ['std', 'premium'].map(function (g) {
      var items = D.programs.filter(function (p) { return p.group === g; });
      return '<fieldset class="pg pg-' + g + '"><legend>' + esc(T['g_' + g]) + '</legend>' + items.map(function (p) {
        var price;
        if (p.per) {
          var per = '<span class="nw">' + esc(T.perP) + '</span>';
          price = p.price.ja === p.price.en ? yen(p.price.ja) + '<wbr>' + per
            : '<span class="nw">' + esc(T.priceJa) + ' ' + yen(p.price.ja) + '</span> ／ <span class="nw">' + esc(T.priceEn) + ' ' + yen(p.price.en) + '</span><wbr>' + per;
        } else {
          var sz = sizeOf(p);
          price = p.interp
            ? '<span class="nw">' + esc(T.hiJa) + ' ' + yen(p.price.ja) + esc(T.grp(sz.max.ja)) + '</span> ／ <span class="nw">' + esc(T.withInterp) + '+' + yen(p.interp.en) + '</span>'
            : '<span class="nw">' + esc(T.priceJa) + ' ' + yen(p.price.ja) + esc(T.grp(sz.max.ja)) + '</span> ／ <span class="nw">' + esc(T.priceEn) + ' ' + yen(p.price.en) + esc(T.grp(sz.max.en)) + '</span>';
          if (sz.extra.ja) price += '<span class="opt-extra">' + esc(T.extraP(sz.max.ja + 1, yen(sz.extra.ja))) + '</span>';
        }
        return '<label class="opt"><input type="radio" name="program" value="' + p.id + '"><span><b>' + esc(T['p_' + p.id]) + '</b>' +
          '<small>' + esc(T['t_' + p.id]) + '</small><small>' + esc(T['d_' + p.kind]) + '</small><em>' + price + '</em></span></label>';
      }).join('') + '</fieldset>';
    }).join('');
  }
  function field(id, label, input, optional) { return '<div class="fld"><label for="' + id + '">' + esc(label) + (optional ? '' : '<span class="req" aria-hidden="true">*</span>') + '</label>' + input + '<p class="err" id="e_' + id + '"></p></div>'; }
  function check(id, labelHtml) { return '<label class="chk"><input type="checkbox" id="' + id + '"><span>' + labelHtml + '</span></label><p class="err" id="e_' + id + '"></p>'; }

  function renderParts() {
    var box = $('parts');
    var keep = collectParts();
    var html = [];
    for (var i = 0; i < st.people; i++) {
      var k = 'p' + i;
      html.push('<fieldset class="person-f"><legend>' + esc(T.person(i + 1)) + '</legend>' +
        '<div class="row2">' + field(k + '_name', T.name, '<input id="' + k + '_name" maxlength="60"' + (i === 0 ? ' autocomplete="name"' : '') + '>') +
        field(k + '_age', T.age, '<div class="age"><input id="' + k + '_age" type="number" inputmode="numeric" min="1" max="99">' + (T.ageU ? '<span>' + esc(T.ageU) + '</span>' : '') + '</div>') + '</div>' +
        '<fieldset class="sub"><legend>' + esc(T.level) + '<span class="req" aria-hidden="true">*</span></legend>' + D.levels.map(function (lv) {
          return '<label class="opt opt-s"><input type="radio" name="' + k + '_level" value="' + lv + '"><span><b>' + esc(T[lv][0]) + '</b><small>' + esc(T[lv][1]) + '</small></span></label>';
        }).join('') + '<p class="err" id="e_' + k + '_level"></p><p class="warn" id="w_' + k + '_level" hidden></p></fieldset>' +
        '<fieldset class="sub"><legend>' + esc(T.goal) + '<span class="req" aria-hidden="true">*</span></legend><div class="goals">' + D.goals.map(function (g) {
          return '<label class="tag-c"><input type="checkbox" name="' + k + '_goal" value="' + g + '"><span>' + esc(T[g]) + '</span></label>';
        }).join('') + '</div><div class="fld" id="w_' + k + '_other" hidden><label for="' + k + '_other">' + esc(T.goalOther) + '</label><input id="' + k + '_other" maxlength="100"></div>' +
        '<p class="err" id="e_' + k + '_goal"></p></fieldset>' +
        field(k + '_note', T.note, '<textarea id="' + k + '_note" rows="2" maxlength="300"></textarea>', true) +
        '</fieldset>');
    }
    box.innerHTML = html.join('');
    keep.forEach(function (x, i) { if (i < st.people) restorePart(i, x); });
    for (var j = 0; j < st.people; j++) bindPart(j);
    updateFlags();
  }
  function collectParts() {
    var out = [];
    for (var i = 0; i < 4; i++) {
      var k = 'p' + i, n = $(k + '_name');
      if (!n) break;
      var lv = document.querySelector('input[name=' + k + '_level]:checked');
      out.push({
        name: n.value.trim(), age: $(k + '_age').value.trim(), level: lv ? lv.value : '',
        goals: [].slice.call(document.querySelectorAll('input[name=' + k + '_goal]:checked')).map(function (x) { return x.value; }),
        goalOther: $(k + '_other').value.trim(), note: $(k + '_note').value.trim()
      });
    }
    return out;
  }
  function restorePart(i, x) {
    var k = 'p' + i;
    $(k + '_name').value = x.name; $(k + '_age').value = x.age; $(k + '_other').value = x.goalOther; $(k + '_note').value = x.note;
    if (x.level) { var r = document.querySelector('input[name=' + k + '_level][value=' + x.level + ']'); if (r) r.checked = true; }
    x.goals.forEach(function (g) { var c = document.querySelector('input[name=' + k + '_goal][value=' + g + ']'); if (c) c.checked = true; });
    $('w_' + k + '_other').hidden = x.goals.indexOf('G7') < 0;
  }
  function bindPart(i) {
    var k = 'p' + i;
    [].forEach.call(document.querySelectorAll('input[name=' + k + '_goal]'), function (c) {
      c.addEventListener('change', function () { $('w_' + k + '_other').hidden = !document.querySelector('input[name=' + k + '_goal][value=G7]').checked; clearErr(k + '_goal'); });
    });
    [].forEach.call(document.querySelectorAll('input[name=' + k + '_level]'), function (c) { c.addEventListener('change', function () { clearErr(k + '_level'); updateFlags(); }); });
    $(k + '_age').addEventListener('input', function () { clearErr(k + '_age'); updateFlags(); });
    $(k + '_name').addEventListener('input', function () { clearErr(k + '_name'); if (i === 0 && !$('rep_name').dataset.touched) { $('rep_name').value = $(k + '_name').value; clearErr('rep_name'); } });
  }

  // 未成年・リゾートガイドの確認欄と、レベルが合わないときの注意
  function updateFlags() {
    var p = prog(st.program);
    var minor = false;
    for (var i = 0; i < st.people; i++) {
      var a = Number(($('p' + i + '_age') || {}).value);
      if (a > 0 && a < 18) minor = true;
      var lv = document.querySelector('input[name=p' + i + '_level]:checked');
      var w = $('w_p' + i + '_level');
      var msg = '';
      if (p && lv) {
        if (p.kind === 'guide' && (lv.value === 'L1' || lv.value === 'L2')) msg = T.warnGuide;
        if (p.kind === 'pre' && lv.value === 'L1') msg = T.warnPre;
      }
      if (w) { w.textContent = msg; w.hidden = !msg; }
    }
    $('w_guardian').hidden = !minor;
    $('w_guide').hidden = !(p && p.guide);
  }

  function bind() {
    var f = $('f');
    f.addEventListener('change', function (e) {
      var n = e.target.name;
      if (n === 'program') setProgram(e.target.value);
      // 英語のレッスンは担当できる講師が限られるので、空き状況を読み直す
      if (n === 'lang') { st.lang = e.target.value; st.date = ''; st.slot = -1; renderPeople(); renderParts(); if (st.program) loadMonth(st.month); renderSummary(); }
      if (n === 'people') { st.people = Number(e.target.value); $('pairNote').hidden = st.people < 2; renderParts(); renderSummary(); }
      if (e.target.type === 'checkbox' && e.target.id) clearErr(e.target.id);
    });
    ['rep_name', 'rep_email', 'rep_email2', 'rep_phone', 'rep_whatsapp'].forEach(function (id) {
      $(id).addEventListener('input', function () { clearErr(id); if (id === 'rep_name') $(id).dataset.touched = '1'; });
    });
    f.addEventListener('input', function () { $('e_submit').textContent = ''; });
    f.addEventListener('change', function () { $('e_submit').textContent = ''; });
    f.addEventListener('submit', submit);
  }

  function setProgram(id) {
    var changed = st.program !== id;
    st.program = id;
    clearErr('program');
    if (changed) { st.slot = -1; cache = {}; renderLang(); renderPeople(); renderParts(); }
    updateFlags();
    if (!st.month) {
      var t = todayJst();
      st.month = t.slice(0, 7);
    }
    loadMonth(st.month);
    renderSummary();
  }

  // ---------- 空き状況 ----------
  function loadMonth(month) {
    st.month = month;
    var key = st.program + '_' + st.lang + '_' + month;
    if (cache[key]) { st.days = cache[key].days; st.win = cache[key].window; st.closed = !!cache[key].closed; st.err = false; renderCal(); return; }
    st.loading = true; st.err = false; renderCal();
    api('GET', { api: 'avail', program: st.program, lang: st.lang, month: month }).then(function (r) {
      if (!r || !r.ok) throw new Error('bad');
      cache[key] = r;
      if (st.program + '_' + st.lang + '_' + st.month !== key) return;
      st.days = r.days; st.win = r.window; st.closed = !!r.closed; st.loading = false;
      // 最初の表示で、その月に空きがなく翌月以降が予約可能なら進める
      if (!r.closed && !st.date && !hasOpen(r.days) && r.window && month < r.window.last.slice(0, 7) && !st.autoNext) {
        st.autoNext = true; loadMonth(addMonth(month, 1)); return;
      }
      renderCal();
    }).catch(function () { st.loading = false; st.err = true; renderCal(); });
  }
  function hasOpen(days) { for (var d in days) if (days[d].some(Boolean)) return true; return false; }
  // その日に予約できるレッスンの数（時間帯ごとの最大値）
  function dayCount(slots) { return slots.reduce(function (m, n) { return Math.max(m, Number(n) || 0); }, 0); }

  function renderCal() {
    var cal = $('cal');
    if (!st.program) return;
    var y = +st.month.slice(0, 4), m = +st.month.slice(5, 7);
    var w = st.win;
    var canPrev = !w || st.month > w.first.slice(0, 7);
    var canNext = !w || st.month < w.last.slice(0, 7);
    var h = ['<div class="cal-h"><button type="button" class="cal-nav" id="prevM" aria-label="' + esc(T.prev) + '"' + (canPrev ? '' : ' disabled') + '>‹</button><b aria-live="polite">' + esc(T.ym(y, m)) + '</b>' +
      '<button type="button" class="cal-nav" id="nextM" aria-label="' + esc(T.next) + '"' + (canNext ? '' : ' disabled') + '>›</button></div>'];
    if (st.loading) h.push('<p class="muted cal-msg">' + esc(T.loading) + '</p>');
    else if (st.err) h.push('<p class="err cal-msg">' + esc(T.loadErr) + '</p><button type="button" class="btn btn--outline" id="retry">' + esc(T.retry) + '</button>');
    else if (st.closed) h.push('<p class="cal-msg cal-closed">' + esc(st.lang === 'en' && st.program !== 'guide' ? T.closedEn : T.closed) + '</p>');
    else {
      h.push('<div class="cal-g" role="grid">' + T.wd.map(function (x, i) { return '<span class="wd' + (i === 0 ? ' sun' : i === 6 ? ' sat' : '') + '">' + esc(x) + '</span>'; }).join(''));
      var first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
      var n = new Date(Date.UTC(y, m, 0)).getUTCDate();
      for (var i = 0; i < first; i++) h.push('<span></span>');
      for (var d = 1; d <= n; d++) {
        var key = st.month + '-' + pad(d);
        var slots = (st.days || {})[key] || [];
        var count = dayCount(slots);
        var open = count > 0;
        var cls = 'day' + (open ? ' ok' : ' no') + (open && count === 1 ? ' few' : '') + (key === st.date ? ' sel' : '');
        h.push('<button type="button" class="' + cls + '" data-d="' + key + '"' + (open ? '' : ' disabled') + ' aria-label="' + esc(dateLabel(key) + ' ' + (open ? T.slotLeft(count) : T.legendNo)) + '"' +
          (key === st.date ? ' aria-pressed="true"' : '') + '>' + d + '<i aria-hidden="true">' + (open ? esc(T.left(count)) : '') + '</i></button>');
      }
      h.push('</div><p class="legend"><span class="lg-ok">' + esc(T.legendOk) + '</span><span class="lg-few">' + esc(T.left(1)) + '</span><span class="lg-no">' + esc(T.legendNo) + '</span></p>');
      h.push('<p class="hint">' + esc(T.legendCap) + '</p>');
    }
    cal.innerHTML = h.join('');
    if ($('prevM')) $('prevM').onclick = function () { loadMonth(addMonth(st.month, -1)); };
    if ($('nextM')) $('nextM').onclick = function () { loadMonth(addMonth(st.month, 1)); };
    if ($('retry')) $('retry').onclick = function () { loadMonth(st.month); };
    [].forEach.call(cal.querySelectorAll('.day.ok'), function (b) { b.onclick = function () { pickDate(b.getAttribute('data-d')); }; });
    renderSlots();
  }

  function pickDate(d) {
    st.date = d; st.slot = -1;
    var p = prog(st.program);
    var slots = (st.days || {})[d] || [];
    var avail = [];
    slots.forEach(function (n, i) { if (Number(n) > 0) avail.push(i); });
    if (avail.length === 1 && p.slots.length === 1) st.slot = avail[0];
    clearErr('date');
    renderCal(); renderSummary();
    var s = $('slots'); if (s) s.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function renderSlots() {
    var box = $('slots');
    var p = prog(st.program);
    if (!p || !st.date || st.loading || st.err || st.date.slice(0, 7) !== st.month) { box.innerHTML = st.program && !st.date && !st.loading && !st.err ? '<p class="muted">' + esc(T.pickDay) + '</p>' : ''; return; }
    var slots = (st.days || {})[st.date] || [];
    box.innerHTML = '<p class="slot-h">' + esc(dateLabel(st.date) + T.slotFor) + '</p><div class="slot-b">' + p.slots.map(function (s, i) {
      var n = Number(slots[i]) || 0;
      return '<button type="button" class="time-slot' + (st.slot === i ? ' sel' : '') + '" data-s="' + i + '"' + (n ? '' : ' disabled') + (st.slot === i ? ' aria-pressed="true"' : '') + '>' +
        s[0] + '–' + s[1] + '<small>' + esc(n ? T.slotLeft(n) : T.legendNo) + '</small></button>';
    }).join('') + '</div>';
    [].forEach.call(box.querySelectorAll('.time-slot'), function (b) { b.onclick = function () { st.slot = Number(b.getAttribute('data-s')); clearErr('date'); renderSlots(); renderSummary(); }; });
  }

  function renderSummary() {
    var p = prog(st.program);
    var box = $('sum');
    if (!box) return;
    var rows = [];
    if (p) {
      rows.push([T.sub_prog, T['p_' + p.id] + T.par(langName(p, st.lang))]);
      if (st.date && st.slot >= 0) rows.push([T.sub_date, dateLabel(st.date) + ' ' + p.slots[st.slot].join('–')]);
      rows.push([T.people, T.pN(st.people)]);
      var q = priceOf(p, st.lang, st.people);
      if (q.extra || q.interp) {
        rows.push([T.r_base, yen(q.base)]);
        if (q.extra) rows.push([T.r_extra + T.par(T.pN(q.extraN)), yen(q.extra)]);
        if (q.interp) rows.push([T.r_interp, yen(q.interp)]);
      }
      rows.push([T.total, yen(q.total)]);
    }
    var note = p && p.interp && p.interp[st.lang] ? '<p class="warn">' + esc(T.interpNote) + '</p>' : '';
    box.innerHTML = '<h3>' + esc(T.sum) + '</h3>' + (rows.length ? '<dl>' + rows.map(function (r) { return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') + '</dl>' : '<p class="muted">—</p>') + note;
  }

  // ---------- 送信 ----------
  function setErr(id, msg) { var e = $('e_' + id); if (e) e.textContent = msg; var inp = $(id); if (inp && inp.setAttribute) inp.setAttribute('aria-invalid', 'true'); }
  function clearErr(id) { var e = $('e_' + id); if (e) e.textContent = ''; var inp = $(id); if (inp && inp.removeAttribute) inp.removeAttribute('aria-invalid'); }

  function validate() {
    var errs = [];
    function bad(id, msg) { errs.push(id); setErr(id, msg); }
    [].forEach.call(document.querySelectorAll('.err'), function (e) { e.textContent = ''; });
    var p = prog(st.program);
    if (!p) bad('program', T.e_choose);
    if (!st.date || st.slot < 0) bad('date', T.e_date);
    var parts = collectParts();
    var minor = false;
    parts.forEach(function (x, i) {
      var k = 'p' + i;
      if (!x.name) bad(k + '_name', T.e_required);
      var a = Number(x.age);
      if (!x.age || !(a >= 1 && a <= 99) || Math.floor(a) !== a) bad(k + '_age', T.e_age);
      else if (p && a < p.minAge) bad(k + '_age', T.e_minAge(p.minAge));
      if (a > 0 && a < 18) minor = true;
      if (!x.level) bad(k + '_level', T.e_choose);
      if (!x.goals.length) bad(k + '_goal', T.e_goal);
      else if (x.goals.indexOf('G7') >= 0 && !x.goalOther) bad(k + '_goal', T.e_goalOther);
    });
    var name = $('rep_name').value.trim(), em = $('rep_email').value.trim(), em2 = $('rep_email2').value.trim(), ph = $('rep_phone').value.trim();
    if (!name) bad('rep_name', T.e_required);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) bad('rep_email', em ? T.e_email : T.e_required);
    else if (em !== em2) bad('rep_email2', T.e_email2);
    if (!/^[+0-9()\-\s]{8,30}$/.test(ph)) bad('rep_phone', ph ? T.e_phone : T.e_required);
    var wa = $('rep_whatsapp').value.trim();
    if (wa && !/^[+0-9()\-\s]{8,30}$/.test(wa)) bad('rep_whatsapp', T.e_phone);
    ['agree', 'agree_cancel', 'insurance'].forEach(function (id) { if (!$(id).checked) bad(id, T.e_check); });
    if (minor && !$('guardian').checked) bad('guardian', T.e_check);
    if (p && p.guide) ['risk', 'gear'].forEach(function (id) { if (!$(id).checked) bad(id, T.e_check); });
    return { errs: errs, parts: parts, rep: { name: name, email: em, phone: ph, whatsapp: wa }, minor: minor };
  }

  function submit(e) {
    e.preventDefault();
    var v = validate();
    if (v.errs.length) {
      $('e_submit').textContent = T.e_form;
      var first = $('e_' + v.errs[0]);
      var target = $(v.errs[0]) || (first && first.parentNode);
      if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (target && target.focus && /INPUT|TEXTAREA/.test(target.tagName)) setTimeout(function () { target.focus({ preventScroll: true }); }, 350);
      return;
    }
    var p = prog(st.program);
    var body = {
      api: 'request', program: st.program, lang: st.lang, date: st.date, slot: st.slot,
      participants: v.parts.map(function (x) { return { name: x.name, age: Number(x.age), level: x.level, goals: x.goals, goalOther: x.goalOther, note: x.note }; }),
      rep: v.rep, message: $('message').value.trim(), uiLang: L,
      agree: $('agree').checked, agreeCancel: $('agree_cancel').checked, insurance: $('insurance').checked,
      guardian: v.minor ? $('guardian').checked : false, risk: p.guide ? $('risk').checked : false, gear: p.guide ? $('gear').checked : false,
      website: $('website').value, elapsed: Date.now() - loadedAt
    };
    var tsi = document.querySelector('[name="cf-turnstile-response"]');
    if (tsi) body.turnstile = tsi.value;
    var btn = $('submit');
    btn.disabled = true; btn.textContent = T.sending;
    api('POST', body).then(function (r) {
      if (r && r.ok) return done(r, v.rep.email);
      var code = (r && r.error) || 'server';
      if (code === 'taken') { cache = {}; st.slot = -1; loadMonth(st.month); }
      if (r && r.field) setErr(r.field, T.e_form);
      $('e_submit').textContent = T['e_' + code] || T.e_server;
      if (window.turnstile) try { window.turnstile.reset(); } catch (x) {}
      btn.disabled = false; btn.textContent = T.submit;
    }).catch(function () {
      $('e_submit').textContent = T.e_server;
      btn.disabled = false; btn.textContent = T.submit;
    });
  }

  function done(r, email) {
    var link = 'mybooking.html?id=' + encodeURIComponent(r.id) + '&t=' + encodeURIComponent(r.token || '');
    app.innerHTML = (DEMO ? '<p class="demo">' + esc(T.demo) + '</p>' : '') + '<div class="booking-done" tabindex="-1" id="donebox"><div class="ok-ic" aria-hidden="true">✓</div><h2>' + esc(T.okH) + '</h2>' +
      '<p>' + esc(T.okP).replace('{EMAIL}', '<b>' + esc(email) + '</b>') + '</p>' +
      '<p class="no">' + esc(T.okNo) + '：<b>' + esc(r.id) + '</b></p>' +
      '<a class="btn btn--outline" href="' + esc(link) + '" target="_top">' + esc(T.okLink) + '</a> ' +
      (EMBED ? '<button type="button" class="btn btn--outline" id="closeEmbed">' + esc(T.close) + '</button>' : '<a class="btn btn--outline" href="index.html">' + esc(T.back) + '</a>') + '</div>';
    window.scrollTo(0, 0);
    if ($('closeEmbed')) $('closeEmbed').onclick = function () { window.parent.postMessage({ type: 'booking:close' }, '*'); };
    $('donebox').focus();
  }

  // ---------- 通信 ----------
  function api(method, data) {
    if (DEMO) return demoApi(method, data);
    if (method === 'GET') {
      var q = Object.keys(data).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(data[k]); }).join('&');
      return fetch(C.api + '?' + q, { method: 'GET' }).then(function (r) { return r.json(); });
    }
    // text/plain で送る（Google Apps Script は事前確認（CORS preflight）に対応しないため）
    return fetch(C.api, { method: 'POST', body: JSON.stringify(data) }).then(function (r) { return r.json(); });
  }

  // config.js の api が未設定のときに使う見本データ
  function demoApi(method, data) {
    return new Promise(function (res) {
      setTimeout(function () {
        if (method === 'POST') return res({ ok: true, id: 'NM000000-DEMO', token: 'demo' });
        var p = prog(data.program);
        // 本番と同じく、ガイドは受付準備中として見せる
        if (p.id === 'guide') return res({ ok: true, closed: true, days: {}, window: null });
        var y = +data.month.slice(0, 4), m = +data.month.slice(5, 7);
        var n = new Date(Date.UTC(y, m, 0)).getUTCDate();
        var t = todayJst(), days = {};
        for (var d = 1; d <= n; d++) {
          var key = data.month + '-' + pad(d);
          var seed = (d * 7 + m * 3 + p.id.length) % 10;
          days[key] = p.slots.map(function (s, i) {
            if (key < t || seed === 3 || seed === 7) return 0;
            return p.guide ? 1 : Math.max(0, (seed % 4) - i);
          });
        }
        res({ ok: true, days: days, slots: p.slots, window: { first: t, last: addMonth(t.slice(0, 7), 4) + '-28' } });
      }, 250);
    });
  }

  build();
})();
