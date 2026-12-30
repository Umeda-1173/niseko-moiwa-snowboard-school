/**
 * NISEKO MOIWA SNOWBOARD SCHOOL
 * 自作の予約システム（Google Apps Script）
 *
 * 流れ
 *  1. お客様がホームページの予約ページで、空いている日時を選んでリクエストを送る
 *     （プログラム・言語・人数・日時・参加者ごとの年齢／滑走レベル／目標・連絡先）
 *  2. 校長の LINE に通知が届く。ボタンから「承認」か「お断り」を選ぶ
 *  3. 承認すると、Square の決済リンクを自動で作り、お客様にメールで送る
 *  4. お客様が支払うと予約確定。お客様に確定メール、校長の LINE に通知
 *  5. 前日の夕方、翌日のサイン用名簿（PDF）を LINE に送り、お客様にリマインドメールを送る
 *  お客様はメールのリンクから自分でキャンセルできる（キャンセル料は利用規約のとおり自動計算）
 *
 * データの置き場所
 *  - 予約：このスプレッドシートのシート「予約」
 *  - 講師：シート「講師」（講師ごとの Google カレンダーと担当できるプログラム）
 *  - 講師の休み：講師ごとの Google カレンダーに予定を入れる（終日なら1日休み、時間指定ならその時間だけ）
 *  - 予約が入ると、担当講師のカレンダーにも自動で予定を書き込む（説明欄に #NMSS が付いた予定）
 *
 * 鍵や設定は［プロジェクトの設定］>［スクリプト プロパティ］に入れます（コードには書かない）。
 *  必須
 *   LINE_CHANNEL_TOKEN   LINE Messaging API のチャネルアクセストークン
 *   LINE_TO              通知先のユーザーIDまたはグループID（カンマ区切りで複数可）
 *   WEBAPP_URL           このスクリプトのウェブアプリURL（…/exec）。LINEのボタンのリンクに使う
 *   SITE_URL             ホームページのURL（例：https://niseko-moiwa.jp/snowboard-school/）
 *   SQUARE_LOCATION_ID   Square の店舗ID
 *   SQUARE_ACCESS_TOKEN  または SQUARE_APP_ID / SQUARE_APP_SECRET（OAuth 連携）
 *   SQUARE_ENV           sandbox にすると Square のテスト環境を使う（支払いリンクの「Test Payment」で支払いを試せる。本番では入れない）
 *  任意（かっこ内は既定値）
 *   SCHOOL_EMAIL         お客様からの返信先（nisekomoiwa.ss@gmail.com）
 *   SCHOOL_PHONE         メールに書く電話番号（070-2019-1173）
 *   SEASON_START / SEASON_END  予約を受け付ける期間 yyyy-MM-dd（未設定なら 2026-12-28〜2027-04-04）
 *   CLOSED_DATES         休校日 yyyy-MM-dd をカンマ区切り
 *   BOOK_LEAD_MINUTES    レッスン開始の何分前までリクエストを受け付けるか（0＝開始直前まで。当日予約もできる）
 *   MAX_AHEAD_DAYS       何日先まで予約できるか（150）
 *   PAY_HOURS            承認から支払い期限までの時間（12）
 *   PENDING_REMIND_HOURS 承認待ちを再通知するまでの時間（12）
 *   PAY_FEE_RATE         天候中止のとき差し引く決済手数料の率（0.036）
 *   PAID_NOTICE          支払い完了を LINE で知らせるか（on）
 *   DAILY_DIGEST         毎朝7時に今日の予定を LINE で送るか（off）
 *   ROSTER_HOUR          翌日の名簿とお客様へのリマインドを送る時刻（18）
 *   ROSTER_VIEWERS       名簿PDFを見られる Google アカウント（カンマ区切り）
 *   MAIL_BCC             お客様へのメールの控えを送るアドレス（なし）
 *   TURNSTILE_SECRET     Cloudflare Turnstile（迷惑送信対策）のシークレット。入れたときだけ確認する
 *   CAPTURE_IDS          LINE の ID 取得モード（off）
 *   SCHOOL_WHATSAPP      お客様へのメールに載せるスクールのWhatsApp（初期値 +81 90-9756-6061）
 *   CAL_MODE             work（初期値）＝講師カレンダーの「勤務」「午前」「午後」の日だけ空き／off＝休みを入れた時間以外は空き
 *   CLOSED_PROGRAMS      まだ受付しないプログラム（初期値 guide）。全部受け付けるときは none
 *   CLOSED_EN            英語ではまだ受付しないプログラム（初期値 none＝すべて受付）。止めるときは std3,std6 のように書く
 *   TEST_PRICE           on のあいだだけ ¥100 の動作確認用テストを受け付ける（予約ページを book.html?test=1 で開く）。確認が終わったら消す
 */

// ===== 設定（通常は変更不要） =====
var CONFIG = {
  TZ: 'Asia/Tokyo',
  SQUARE_VERSION: '2026-09-16',
  LINE_PUSH_URL: 'https://api.line.me/v2/bot/message/push',
  LINE_QUOTA_URL: 'https://api.line.me/v2/bot/message/quota/consumption',
  SHEET_BOOK: '予約',
  SHEET_STAFF: '講師',
  SHEET_IDS: 'LINE_ID',
  SHEET_LEDGER: '売上台帳',
  SHEET_MONTHLY: '月次集計',
  SHEET_ERR: 'エラー記録',
  TAG: '#NMSS',
  SEASON_START: '2026-12-28', SEASON_END: '2027-04-04', // 2026-27シーズン（プロパティで上書きできる）
  SCHOOL_NAME: 'NISEKO MOIWA SNOWBOARD SCHOOL',
  MEETING: { ja: 'モイワセンターハウス チケット売り場横', en: 'Next to the ticket office in the Moiwa Center House', zh: 'Moiwa中心大楼 售票处旁' }
};

// ===== プログラム（料金は税込・1名あたり。ホームページの料金表と同じにすること） =====
var AM = ['09:00', '12:00'], PM = ['12:30', '15:30'];
/* 料金の決め方
 *  price：1グループの料金（base 名まで含む）。extra：base を超えた1名ごとの追加料金。max：受け付ける最大人数
 *  per：true のプログラムは「1名あたりの料金」（人数分かかる）
 *  interp：通訳オプションの料金。ハイレベルレッスンは日本語で行い、lang が en のときは「日本語＋通訳オプション」の意味になる。
 *  通訳が付くので、講師は英語ができなくてもよい。5名以上は、校長が承認するときに追加する（approve_add） */
var PER_SIZE = { base: { ja: 1, en: 1 }, max: { ja: 2, en: 2 }, extra: { ja: 0, en: 0 } }; // 1名あたりの料金のプログラム（2名まで）
var STD_SIZE = { base: { ja: 4, en: 2 }, max: { ja: 4, en: 2 }, extra: { ja: 16500, en: 0 } };
var HIGH_SIZE = { base: { ja: 4, en: 4 }, max: { ja: 4, en: 4 }, extra: { ja: 16500, en: 16500 } };
var ADD_MAX = 6; // 承認するときに追加できる人数の上限
var PROGRAMS = {
  std3: { name: { ja: 'スタンダードレッスン 3時間', en: 'Standard Lesson 3 hours', zh: '标准课程 3小时' },
    slots: [AM, PM], price: { ja: 44000, en: 66000 }, size: STD_SIZE, minAge: 7, need: ['std'] },
  std6: { name: { ja: 'スタンダードレッスン 6時間', en: 'Standard Lesson 6 hours', zh: '标准课程 6小时' },
    slots: [['09:00', '15:00']], price: { ja: 66000, en: 88000 }, size: STD_SIZE, minAge: 7, need: ['std'] },
  std3h: { name: { ja: 'スタンダード ハイレベルレッスン 3時間', en: 'Standard High-Level Lesson 3 hours', zh: '标准 高阶课程 3小时' },
    slots: [AM, PM], price: { ja: 44000, en: 44000 }, size: HIGH_SIZE, interp: { en: 44000 }, minAge: 7, need: ['high'] },
  std6h: { name: { ja: 'スタンダード ハイレベルレッスン 6時間', en: 'Standard High-Level Lesson 6 hours', zh: '标准 高阶课程 6小时' },
    slots: [['09:00', '15:00']], price: { ja: 66000, en: 66000 }, size: HIGH_SIZE, interp: { en: 44000 }, minAge: 7, need: ['high'] },
  pre3: { name: { ja: 'プレミアム オリンピアンレッスン 3時間', en: 'Premium Olympian Lesson 3 hours', zh: '高级 奥运选手课程 3小时' },
    slots: [AM, PM], price: { ja: 77000, en: 88000 }, per: true, size: PER_SIZE, minAge: 7, need: ['pre'] },
  pre5: { name: { ja: 'プレミアム オリンピアンレッスン 5時間', en: 'Premium Olympian Lesson 5 hours', zh: '高级 奥运选手课程 5小时' },
    slots: [['09:00', '14:00']], price: { ja: 99000, en: 110000 }, per: true, size: PER_SIZE, minAge: 7, need: ['pre'] },
  guide: { name: { ja: 'リゾートガイド＋撮影 3時間', en: 'Resort Guide + Shooting 3 hours', zh: '雪场向导＋拍摄 3小时' },
    slots: [AM], price: { ja: 132000, en: 132000 }, per: true, size: PER_SIZE, minAge: 12, need: ['guide_lead', 'guide_tail'], guide: true },
  // 動作確認用（スクリプトプロパティ TEST_PRICE=on のときだけ受け付ける。予約ページは ?test=1 で開いたときだけ表示）
  test: { name: { ja: '動作確認用テスト', en: 'System test', zh: '系统测试' },
    slots: [AM, PM], price: { ja: 100, en: 100 }, size: { base: { ja: 2, en: 2 }, max: { ja: 2, en: 2 }, extra: { ja: 0, en: 0 } }, minAge: 0, need: ['std'], test: true }
};

var LEVELS = {
  L1: { ja: '初心者（はじめて）', en: 'First-timer', zh: '初次体验' },
  L2: { ja: '初級（緩斜面で連続2ターン・リフトの乗り降りが自分でできる）', en: 'Beginner (links 2 turns on gentle slopes, uses lifts alone)', zh: '初级（能在缓坡连续转弯两次、能独立上下缆车）' },
  L3: { ja: '中級（カービングはまだできない）', en: 'Intermediate (not carving yet)', zh: '中级（还不会刻滑）' },
  L4: { ja: '上級（カービングができる）', en: 'Advanced (can carve)', zh: '高级（会刻滑）' }
};
var GOALS = {
  G1: { ja: 'カービングがしたい', en: 'Learn to carve', zh: '学会刻滑' },
  G2: { ja: '一人で滑れるようになりたい', en: 'Ride on my own', zh: '能独立滑行' },
  G3: { ja: '級別を取りたい', en: 'Pass a JSBA grade test', zh: '通过JSBA级别考试' },
  G4: { ja: 'tech合格を目指す', en: 'Pass the JSBA Technical test', zh: '通过JSBA技术考试' },
  G5: { ja: 'JSBA A合格', en: 'Pass JSBA A', zh: '通过JSBA A' },
  G6: { ja: 'JSBA B合格', en: 'Pass JSBA B', zh: '通过JSBA B' },
  G7: { ja: 'その他', en: 'Other', zh: '其他' }
};

var STATUS = {
  PENDING: '承認待ち', APPROVED: '承認済み・支払い待ち', PAID: '確定（支払い済み）', DECLINED: 'お断り',
  CANCELLED_CUSTOMER: 'お客様がキャンセル', CANCELLED_SCHOOL: 'スクールがキャンセル', EXPIRED: '期限切れ'
};
var HOLDING = { PENDING: 1, APPROVED: 1, PAID: 1 }; // 講師の枠を押さえる状態

// シート「予約」の列（順番を変えないこと。見出しは日本語）
var COLS = [
  ['id', '予約番号'], ['status', '状態コード'], ['status_ja', '状態'], ['created', '受付日時'],
  ['date', 'レッスン日'], ['start', '開始'], ['end', '終了'], ['program', 'プログラムID'], ['program_name', 'プログラム'],
  ['lang', 'レッスン言語'], ['people', '人数'], ['unit', '単価'], ['total', '合計'], ['staff', '担当'],
  ['rep_name', '代表者'], ['email', 'メール'], ['phone', '電話'], ['participants_text', '参加者'],
  ['message', 'メッセージ'], ['ui_lang', '表示言語'], ['participants', '参加者データ'],
  ['token', 'お客様用キー'], ['atoken', '管理用キー'],
  ['pay_link_id', '決済リンクID'], ['pay_url', '決済URL'], ['order_id', '注文ID'], ['payment_id', '支払いID'],
  ['pay_deadline', '支払い期限'], ['approved_at', '承認日時'], ['paid_at', '支払日時'], ['cancelled_at', 'キャンセル日時'],
  ['cancel_fee', 'キャンセル料'], ['refund', '返金額'], ['refunded_at', '返金日時'], ['decline_reason', 'お断り理由'],
  ['reminded', '再通知済み'], ['pay_reminded', '支払い催促済み'], ['overdue', '期限切れ通知済み'], ['day_reminded', '前日メール済み'],
  ['cal_events', 'カレンダー予定'], ['note', '内部メモ'], ['whatsapp', 'WhatsApp'], ['consent', '同意の記録'],
  ['interp', '通訳オプション'], ['add_people', '承認時に追加した人数']
];

// ============================================================
//  ウェブアプリの入口
// ============================================================
function doGet(e) {
  var q = (e && e.parameter) || {};
  try {
    if (q.api === 'avail') return json_(apiAvail_(q));
    if (q.api === 'booking') return json_(apiBooking_(q));
    if (q.p === 'a') return adminPage_(q);
    if (q.p === 'list') return adminListPage_(q);
    if (q.code && q.state) return squareOAuthCallback_(q);
  } catch (err) {
    handleError_(err);
    if (q.api) return json_({ ok: false, error: 'server' });
    return html_('<p>エラーが発生しました。少し待ってから開き直してください。</p>');
  }
  return html_('<p>このページは使われていません。</p>');
}

function doPost(e) {
  var body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (x) { return json_({ ok: false, error: 'bad_request' }); }
  if (body.events) return lineWebhook_(body); // LINE の Webhook（ID取得モードのときだけ使う）
  try {
    if (body.api === 'request') return json_(apiRequest_(body));
    if (body.api === 'cancel') return json_(apiCancel_(body));
  } catch (err) {
    handleError_(err);
    return json_({ ok: false, error: 'server' });
  }
  return json_({ ok: false, error: 'bad_request' });
}

// ============================================================
//  API：空き状況
// ============================================================
function apiAvail_(q) {
  var prog = programOk_(q.program);
  var month = String(q.month || '');
  if (!prog || !/^\d{4}-\d{2}$/.test(month)) return { ok: false, error: 'bad_request' };
  var lang = q.lang === 'en' ? 'en' : 'ja';
  if (isClosed_(q.program, lang)) return { ok: true, closed: true, program: q.program, month: month, slots: prog.slots, days: {}, window: bookingWindow_() };
  var key = 'av_' + q.program + '_' + lang + '_' + month;
  var cache = CacheService.getScriptCache();
  var hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  var from = month + '-01';
  var to = addDays_(from, daysInMonth_(month) - 1);
  var av = availability_(q.program, from, to, lang, null, true);
  var days = {};
  Object.keys(av).forEach(function (d) { days[d] = av[d].map(function (n) { return n || 0; }); });
  var res = { ok: true, program: q.program, month: month, slots: prog.slots, days: days, window: bookingWindow_() };
  cache.put(key, JSON.stringify(res), 60);
  return res;
}

/** 予約できる期間（お客様の画面でカレンダーの範囲に使う） */
function bookingWindow_() {
  var p = props0_();
  var today = ymd_(new Date());
  var first = today;
  var last = addDays_(today, Number(p.MAX_AHEAD_DAYS || 150));
  var ss = p.SEASON_START || CONFIG.SEASON_START, se = p.SEASON_END || CONFIG.SEASON_END;
  if (ss && ss > first) first = ss;
  if (se && se < last) last = se;
  return { first: first, last: last };
}

/**
 * 日ごと・時間帯ごとの空き。lang が 'en' のときは、1人目（担当・リーダー）に英語対応の講師を割り当てる。
 * withCount が true なら、講師の組み合わせではなく「あと何件予約できるか」を返す（お客様のカレンダー表示用）
 */
function availability_(programId, fromYmd, toYmd, lang, ignoreId, withCount) {
  var prog = PROGRAMS[programId];
  var p = props0_();
  var staff = staffList_();
  var win = bookingWindow_();
  var closed = {};
  String(p.CLOSED_DATES || '').split(',').forEach(function (s) { s = s.trim(); if (s) closed[s] = true; });
  var lead = Number(p.BOOK_LEAD_MINUTES || 0) * 60000;
  var now = new Date();

  var rangeStart = toDate_(fromYmd, '00:00');
  var rangeEnd = toDate_(addDays_(toYmd, 1), '00:00');
  var busy = busyMap_(staff, rangeStart, rangeEnd, ignoreId);

  var out = {};
  for (var d = fromYmd; d <= toYmd; d = addDays_(d, 1)) {
    var open = d >= win.first && d <= win.last && !closed[d];
    out[d] = prog.slots.map(function (slot) {
      if (!open) return null;
      var s = toDate_(d, slot[0]), e = toDate_(d, slot[1]);
      if (now.getTime() + lead >= s.getTime()) return null; // 始まっている・締め切りを過ぎた時間帯
      var english = lang === 'en' && !(prog.interp && prog.interp.en); // 通訳が付くなら講師の英語は問わない
      return withCount ? capacity_(prog.need, staff, busy, s, e, english) : assign_(prog.need, staff, busy, s, e, english);
    });
  }
  return out;
}

/** 同じ時間帯に、あと何件の予約を受けられるか（割り当てた講師を埋めながら数える） */
function capacity_(need, staff, busy, s, e, english) {
  var work = {};
  Object.keys(busy).forEach(function (id) { work[id] = busy[id].slice(); });
  var count = 0;
  for (;;) {
    var team = assign_(need, staff, work, s, e, english);
    if (!team) return count;
    count++;
    team.forEach(function (id) { work[id].push([s, e]); });
  }
}

/** 必要な役割（例：['guide_lead','guide_tail']）を、空いている別々の講師に割り当てる */
function assign_(need, staff, busy, s, e, english) {
  var free = staff.filter(function (st) {
    return !(busy[st.id] || []).some(function (b) { return b[0] < e && s < b[1]; });
  });
  // 英語ができる講師・担当できるレッスンが多い講師は後回しにして、あとの予約のために残す
  free.sort(function (a, b) { return spare_(a) - spare_(b); });
  var chosen = [];
  function rec(i) {
    if (i === need.length) return true;
    for (var k = 0; k < free.length; k++) {
      var st = free[k];
      if (st.roles[need[i]] && chosen.indexOf(st.id) < 0 && (!english || i > 0 || st.english)) {
        chosen.push(st.id);
        if (rec(i + 1)) return true;
        chosen.pop();
      }
    }
    return false;
  }
  return rec(0) ? chosen.slice() : null;
}

function spare_(st) {
  return (st.english ? 10 : 0) + ROLE_COLS.filter(function (r) { return st.roles[r]; }).length;
}

/** 講師ごとの「埋まっている時間」：カレンダーから作る分 + この予約システムの予約
 *  CAL_MODE=work（初期値）：カレンダーに入れた「勤務」「午前」「午後」の予定がある時間だけ空き。何も入れていない日は空きなし
 *  CAL_MODE=off ：カレンダーに入れた予定（休み）の時間だけ埋まり、それ以外は空き（以前のやり方） */
function busyMap_(staff, start, end, ignoreId) {
  var busy = {};
  var workMode = String(props0_().CAL_MODE || 'work').toLowerCase() !== 'off';
  staff.forEach(function (st) {
    busy[st.id] = [];
    if (!st.calendarId) {
      if (workMode) busy[st.id].push([start, end]); // カレンダーがない講師は勤務日が分からないので空きにしない
      return;
    }
    var cal = CalendarApp.getCalendarById(st.calendarId);
    if (!cal) {
      // 1人のカレンダーが開けなくても、ほかの講師の空きは出す（その講師は空きなしとして扱う）
      busy[st.id].push([start, end]);
      handleError_(new Error('講師「' + st.name + '」のカレンダーを開けません。講師シートのカレンダーIDが正しいか、このカレンダーがスクールのアカウントに共有されているか確認してください（この講師は空きなしとして表示しています）。ID：' + st.calendarId));
      return;
    }
    var work = [];
    cal.getEvents(start, end).forEach(function (ev) {
      if (String(ev.getDescription() || '').indexOf(CONFIG.TAG) >= 0) return; // 予約システムが書いた予定は下で数える
      var kind = workMode ? workKind_(ev.getTitle()) : '';
      if (kind) work.push({ ev: ev, kind: kind });
      else busy[st.id].push([ev.getStartTime(), ev.getEndTime()]);
    });
    if (workMode) busy[st.id] = busy[st.id].concat(offTimes_(work, start, end));
  });
  dbAll_().forEach(function (b) {
    if (!HOLDING[b.status] || b.id === ignoreId) return;
    var s = toDate_(b.date, b.start), e = toDate_(b.date, b.end);
    if (e <= start || s >= end) return;
    String(b.staff || '').split(',').forEach(function (id) {
      id = id.trim();
      if (busy[id]) busy[id].push([s, e]);
    });
  });
  return busy;
}

/** 予定のタイトルから勤務の種類を読む：「勤務」＝終日、「午前」＝午前の部だけ、「午後」＝午後の部だけ */
function workKind_(title) {
  var t = String(title || '');
  if (/休|なし|無し|off/i.test(t)) return ''; // 「午前休み」「勤務なし」などは勤務ではない（埋まっている扱い）
  if (/勤務|終日/.test(t)) return 'all';
  if (/午前/.test(t)) return 'am';
  if (/午後/.test(t)) return 'pm';
  return '';
}

/** 勤務の予定から、勤務していない時間（＝埋まっている時間）を日ごとに作る */
function offTimes_(work, start, end) {
  var out = [];
  for (var d = ymd_(start); toDate_(d, '00:00') < end; d = addDays_(d, 1)) {
    var day0 = toDate_(d, '00:00'), day1 = toDate_(addDays_(d, 1), '00:00');
    var on = [];
    work.forEach(function (w) {
      var s0 = w.ev.getStartTime(), e0 = w.ev.getEndTime();
      if (e0 <= day0 || s0 >= day1) return;
      if (w.kind === 'am') on.push([day0, toDate_(d, '12:15')]);
      else if (w.kind === 'pm') on.push([toDate_(d, '12:15'), day1]);
      else if (w.ev.isAllDayEvent()) on.push([day0, day1]);
      else on.push([s0 < day0 ? day0 : s0, e0 > day1 ? day1 : e0]); // 時間を決めた「勤務」はその時間だけ
    });
    on.sort(function (a, b) { return a[0] - b[0]; });
    var cur = day0;
    on.forEach(function (w) {
      if (w[0] > cur) out.push([cur, w[0]]);
      if (w[1] > cur) cur = w[1];
    });
    if (cur < day1) out.push([cur, day1]);
  }
  return out;
}

// ============================================================
//  API：予約リクエストを受け付ける
// ============================================================
function apiRequest_(r) {
  var p = props0_();
  if (r.website) return { ok: true, id: 'X' }; // 迷惑送信（人には見えない欄に入力がある）
  if (Number(r.elapsed || 0) < 4000) return { ok: false, error: 'too_fast' };
  if (p.TURNSTILE_SECRET && !turnstileOk_(p.TURNSTILE_SECRET, r.turnstile)) return { ok: false, error: 'captcha' };

  var v = validateRequest_(r);
  if (v.error) return { ok: false, error: v.error, field: v.field };

  var cache = CacheService.getScriptCache();
  var rk = 'rq_' + v.email.toLowerCase();
  var n = Number(cache.get(rk) || 0);
  if (n >= 3) return { ok: false, error: 'too_many' };
  var gk = 'rq_all';
  var g = Number(cache.get(gk) || 0);
  if (g >= 20) return { ok: false, error: 'too_many' };

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy' };
  var b;
  try {
    var av = availability_(v.program, v.date, v.date, v.lang);
    var team = av[v.date] && av[v.date][v.slot];
    if (!team) return { ok: false, error: 'taken' };
    var prog = PROGRAMS[v.program];
    var q = priceOf_(prog, v.lang, v.participants.length);
    b = {
      id: newId_(v.date), status: 'PENDING', created: stamp_(new Date()),
      date: v.date, start: prog.slots[v.slot][0], end: prog.slots[v.slot][1],
      program: v.program, program_name: prog.name.ja, lang: v.lang, people: v.participants.length,
      unit: q.unit, total: q.total, interp: q.interp || '', staff: team.join(','),
      rep_name: v.rep.name, email: v.email, phone: v.rep.phone,
      participants: JSON.stringify(v.participants), participants_text: participantsText_(v.participants),
      message: v.message, ui_lang: v.uiLang, whatsapp: v.rep.whatsapp,
      consent: JSON.stringify({ at: stamp_(new Date()), items: v.consent }),
      token: randomKey_(), atoken: randomKey_()
    };
    dbInsert_(b);
    SpreadsheetApp.flush && SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  cache.put(rk, String(n + 1), 600);
  cache.put(gk, String(g + 1), 3600);
  clearAvailCache_(b.date);

  safe_(function () { syncCalendar_(b); dbSet_(b, ['cal_events']); });
  safe_(function () { mailCustomer_(b, 'received'); });
  safe_(function () {
    if (b.date === ymd_(new Date())) notifyRequest_(b, '【本日のレッスン・新しい予約リクエスト】', 'レッスンは今日の ' + b.start + ' からです。お早めに承認・お断りをお願いします。');
    else notifyRequest_(b, '【新しい予約リクエスト】');
  });
  return { ok: true, id: b.id, token: b.token };
}

/** 料金：基本料金・追加人数の料金・通訳オプションと、合計 */
function priceOf_(prog, lang, people) {
  var size = prog.size;
  var unit = prog.price[lang];
  var base = prog.per ? unit * people : unit;
  var extraN = prog.per ? 0 : Math.max(0, people - size.base[lang]);
  var extra = extraN * (size.extra[lang] || 0);
  var interp = prog.interp && prog.interp[lang] ? prog.interp[lang] : 0;
  return { unit: unit, base: base, extraN: extraN, extra: extra, interp: interp, total: base + extra + interp };
}

/** 料金の内訳（メール・LINE・名簿に書く） */
function priceText_(b, L) {
  var prog = PROGRAMS[b.program];
  var q = priceOf_(prog, b.lang, Number(b.people));
  if (q.total !== Number(b.total)) return ''; // 料金を変える前の予約は、内訳を出さない（合計だけ）
  var ja = L !== 'en' && L !== 'zh';
  var t = [];
  t.push((ja ? '基本料金 ' : L === 'zh' ? '基本费用 ' : 'Lesson ') + yen_(q.base) + (prog.per ? (ja ? '（' + b.people + '名分）' : L === 'zh' ? '（' + b.people + '人）' : ' (' + b.people + ' people)') : ''));
  var from = prog.size.base[b.lang] + 1;
  if (q.extra) t.push((ja ? from + '名目からの追加 ' + q.extraN + '名 ' : L === 'zh' ? '第' + from + '人起追加 ' + q.extraN + '人 ' : 'Extra from person ' + from + ': ' + q.extraN + ' ') + yen_(q.extra));
  if (q.interp) t.push((ja ? '通訳オプション ' : L === 'zh' ? '翻译选项 ' : 'Interpreter ') + yen_(q.interp));
  return t.join(ja || L === 'zh' ? '　' : ' / ');
}

/** レッスンの言語の表示。ハイレベルの en は「日本語＋通訳オプション」 */
function langLabel_(b, L) {
  var prog = PROGRAMS[b.program];
  var hi = prog && prog.interp && prog.interp[b.lang];
  var T = { ja: { ja: '日本語', en: '英語', hi: '日本語＋通訳オプション' },
    en: { ja: 'Japanese', en: 'English', hi: 'Japanese with interpreter option' },
    zh: { ja: '日语', en: '英语', hi: '日语＋翻译选项' } }[L === 'en' || L === 'zh' ? L : 'ja'];
  return hi ? T.hi : T[b.lang] || b.lang;
}

/** まだ受付していないプログラム（CLOSED_PROGRAMS）と、英語ではまだ受付していないプログラム（CLOSED_EN） */
var CLOSED_DEFAULTS = { CLOSED_PROGRAMS: 'guide', CLOSED_EN: 'none' };
function closedList_(key) {
  var p = props0_();
  var v = p[key] === undefined ? CLOSED_DEFAULTS[key] : p[key];
  if (/^(none|なし|-)?$/i.test(String(v).trim())) return [];
  return String(v).split(',').map(function (x) { return x.trim(); }).filter(String);
}
function isClosed_(programId, lang) {
  return closedList_('CLOSED_PROGRAMS').indexOf(programId) >= 0 || (lang === 'en' && closedList_('CLOSED_EN').indexOf(programId) >= 0);
}

/** テスト用のプログラムは TEST_PRICE=on のときだけ使える */
function programOk_(id) {
  var prog = PROGRAMS[id];
  if (prog && prog.test && String(props0_().TEST_PRICE || '').toLowerCase() !== 'on') return null;
  return prog || null;
}

function validateRequest_(r) {
  var prog = programOk_(r.program);
  if (!prog) return { error: 'program', field: 'program' };
  var lang = r.lang === 'en' ? 'en' : (r.lang === 'ja' ? 'ja' : '');
  if (!lang) return { error: 'lang', field: 'lang' };
  if (isClosed_(r.program, lang)) return { error: 'closed', field: 'program' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.date || ''))) return { error: 'date', field: 'date' };
  var slot = Number(r.slot);
  if (!(slot >= 0 && slot < prog.slots.length)) return { error: 'slot', field: 'date' };
  var list = Array.isArray(r.participants) ? r.participants : [];
  if (list.length < 1 || list.length > prog.size.max[lang]) return { error: 'people', field: 'people' };
  var parts = [];
  var anyMinor = false;
  for (var i = 0; i < list.length; i++) {
    var x = list[i] || {};
    var name = clean_(x.name, 60);
    var age = Number(x.age);
    if (!name) return { error: 'name', field: 'p' + i + '_name' };
    if (!(age >= 1 && age <= 99 && Math.floor(age) === age)) return { error: 'age', field: 'p' + i + '_age' };
    if (age < prog.minAge) return { error: 'min_age', field: 'p' + i + '_age' };
    if (age < 18) anyMinor = true;
    if (!LEVELS[x.level]) return { error: 'level', field: 'p' + i + '_level' };
    var goals = (Array.isArray(x.goals) ? x.goals : []).filter(function (gk) { return GOALS[gk]; });
    if (goals.length === 0) return { error: 'goal', field: 'p' + i + '_goal' };
    var other = clean_(x.goalOther, 100);
    if (goals.indexOf('G7') >= 0 && !other) return { error: 'goal_other', field: 'p' + i + '_goal' };
    parts.push({ name: name, age: age, level: x.level, goals: goals, goalOther: goals.indexOf('G7') >= 0 ? other : '', note: clean_(x.note, 300) });
  }
  var rep = r.rep || {};
  var email = clean_(rep.email, 120);
  if (!clean_(rep.name, 60)) return { error: 'rep_name', field: 'rep_name' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'email', field: 'rep_email' };
  var phone = clean_(rep.phone, 30);
  if (!/^[+0-9()\-\s]{8,30}$/.test(phone)) return { error: 'phone', field: 'rep_phone' };
  if (r.agree !== true) return { error: 'agree', field: 'agree' };
  if (anyMinor && r.guardian !== true) return { error: 'guardian', field: 'guardian' };
  if (r.agreeCancel !== true) return { error: 'agree', field: 'agree_cancel' };
  if (r.insurance !== true) return { error: 'agree', field: 'insurance' };
  if (prog.guide && r.risk !== true) return { error: 'agree', field: 'risk' };
  if (prog.guide && r.gear !== true) return { error: 'agree', field: 'gear' };
  var whatsapp = clean_(rep.whatsapp, 30);
  if (whatsapp && !/^[+0-9()\-\s]{8,30}$/.test(whatsapp)) return { error: 'phone', field: 'rep_whatsapp' };
  return {
    program: r.program, lang: lang, date: r.date, slot: slot, participants: parts,
    rep: { name: clean_(rep.name, 60), phone: phone, whatsapp: whatsapp }, email: email,
    consent: consentItems_(prog, anyMinor),
    message: clean_(r.message, 1000), uiLang: ({ ja: 1, en: 1, zh: 1 })[r.uiLang] ? r.uiLang : 'ja'
  };
}

/** お客様が同意した項目（予約時に記録し、確定メールに「電子同意書」として載せる） */
var CONSENT = {
  terms: { ja: '利用規約と免責事項に同意', en: 'Agreed to the Terms of Use and Disclaimer', zh: '同意使用条款与免责声明' },
  cancel: { ja: 'キャンセルポリシーに同意', en: 'Agreed to the cancellation policy', zh: '同意取消政策' },
  insurance: { ja: '参加者全員が傷害保険・賠償責任保険に加入', en: 'All participants have accident and liability insurance', zh: '所有参加者均已投保人身意外险和责任险' },
  guardian: { ja: '18歳未満の参加者について保護者が同意', en: 'A parent or guardian agreed for participants under 18', zh: '未满18岁的参加者已获监护人同意' },
  risk: { ja: 'サイドカントリーなど非圧雪エリアの滑走リスクを理解し同意', en: 'Understood and accepted the risks of riding side-country and ungroomed areas', zh: '理解并同意侧野等未压雪区域的滑行风险' },
  gear: { ja: '参加者全員がビーコン・シャベル・プローブを持参', en: 'All participants will bring a beacon, shovel and probe', zh: '所有参加者自带雪崩信标、雪铲和探杆' }
};

function consentItems_(prog, minor) {
  var items = ['terms', 'cancel', 'insurance'];
  if (minor) items.push('guardian');
  if (prog.guide) items.push('risk', 'gear');
  return items;
}

function consentText_(b, L) {
  var c = {};
  try { c = JSON.parse(b.consent || '{}'); } catch (e) {}
  if (!c.items) return '';
  var H = { ja: ['■ 電子同意書（同意内容の控え）', '同意日時', '同意者', '参加者'],
    en: ['■ Electronic consent (your copy)', 'Agreed at (Japan time)', 'Agreed by', 'Participants'],
    zh: ['■ 电子同意书（同意内容副本）', '同意时间（日本时间）', '同意人', '参加者'] }[L];
  var parts = [];
  try { parts = JSON.parse(b.participants || '[]'); } catch (e) {}
  var sep = L === 'en' ? ': ' : '：';
  return [H[0], H[1] + sep + c.at, H[2] + sep + b.rep_name, H[3] + sep + parts.map(function (x) { return x.name; }).join(L === 'en' ? ', ' : '、')]
    .concat(c.items.map(function (k) { return (L === 'en' ? '- ' : '・') + CONSENT[k][L]; }))
    .concat([siteUrl_(L) + 'terms.html']).join('\n');
}

function turnstileOk_(secret, token) {
  if (!token) return false;
  var res = UrlFetchApp.fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'post', payload: { secret: secret, response: String(token) }, muteHttpExceptions: true
  });
  try { return JSON.parse(res.getContentText()).success === true; } catch (e) { return false; }
}

// ============================================================
//  API：お客様の予約確認・キャンセル（メールのリンクから）
// ============================================================
function apiBooking_(q) {
  var b = dbFind_(q.id);
  if (!b || !q.t || q.t !== b.token) return { ok: false, error: 'not_found' };
  if (b.status === 'APPROVED') b = checkPaidNow_(b);
  var L = b.ui_lang || 'ja';
  var c = cancelQuote_(b);
  return {
    ok: true, id: b.id, status: b.status, program: PROGRAMS[b.program].name[L], lang: b.lang, langLabel: langLabel_(b, L),
    date: b.date, start: b.start, end: b.end, people: Number(b.people), total: Number(b.total),
    rep: b.rep_name, payUrl: b.status === 'APPROVED' ? b.pay_url : '', payDeadline: b.status === 'APPROVED' ? b.pay_deadline : '',
    cancellable: c.allowed, fee: c.fee, refund: c.refund, rate: c.rate, uiLang: L
  };
}

/** お客様が決済後に戻ってきたとき、すぐに支払いを確認する（10分おきの確認を待たない） */
function checkPaidNow_(b) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return b;
  var paid = false;
  try {
    b = dbFind_(b.id);
    if (b.status !== 'APPROVED' || !b.order_id) return b;
    var info = squarePaidInfo_(b.order_id);
    if (!info) return b;
    b.status = 'PAID'; b.paid_at = stamp_(new Date()); b.payment_id = info.payment_id;
    dbUpdate_(b);
    paid = true;
  } catch (e) {
    handleError_(e, true);
  } finally {
    lock.releaseLock();
  }
  if (paid) afterPaid_(b, 'カード');
  return b;
}

/** 支払いが済んだあと：カレンダー・確定メール・LINE・売上台帳・（直前なら）名簿の送り直し */
function afterPaid_(b, method) {
  safe_(function () { syncCalendar_(b); dbSet_(b, ['cal_events']); });
  safe_(function () { mailCustomer_(b, 'confirmed'); });
  safe_(function () { ledgerAdd_(b, 'sale', method); });
  if (String(props0_().PAID_NOTICE || 'on').toLowerCase() !== 'off') safe_(function () { notifyBooking_(b, '【支払いが完了しました・予約確定】', ''); });
  safe_(function () { resendRosterIfLate_(b); });
}

/** 名簿をもう送ったあとに確定した予約（今日の分、または18時以降の明日の分）があれば、最新の名簿を送り直す */
function resendRosterIfLate_(b) {
  var today = ymd_(new Date());
  var rh = Number(props0_().ROSTER_HOUR || 18);
  var late = b.date === today || (b.date === addDays_(today, 1) && Number(Utilities.formatDate(new Date(), CONFIG.TZ, 'H')) >= rh);
  if (!late) return;
  var list = lessonsOn_(b.date);
  if (!list.length) return;
  notify_('【名簿を更新しました】' + jpDate_(b.date) + '\n' + b.start + '〜 ' + b.rep_name + ' 様の予約が確定したので、最新の名簿をお送りします。\n' + makeRosterPdf_(b.date, list));
}

function apiCancel_(r) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy' };
  var b, prev, q;
  try {
    b = dbFind_(r.id);
    if (!b || !r.t || r.t !== b.token) return { ok: false, error: 'not_found' };
    q = cancelQuote_(b);
    if (!q.allowed) return { ok: false, error: 'not_cancellable' };
    prev = b.status;
    b.status = 'CANCELLED_CUSTOMER';
    b.cancelled_at = stamp_(new Date());
    b.cancel_fee = q.fee;
    b.refund = q.refund;
    dbUpdate_(b);
  } finally {
    lock.releaseLock();
  }
  clearAvailCache_(b.date);
  if (prev === 'APPROVED' && b.pay_link_id) safe_(function () { squareDeletePaymentLink_(b.pay_link_id); });
  safe_(function () { syncCalendar_(b); dbSet_(b, ['cal_events']); });
  safe_(function () { mailCustomer_(b, 'cancelled'); });
  safe_(function () {
    var extra = prev === 'PAID'
      ? (q.refund > 0 ? '支払い済みです。キャンセル料 ' + yen_(q.fee) + '（' + Math.round(q.rate * 100) + '%）を差し引き、' + yen_(q.refund) + ' を返金します。\n下のボタンから返金してください。'
        : '支払い済みです。キャンセル料が100%のため、返金はありません。')
      : '支払い前のキャンセルです（キャンセル料なし）。対応は不要です。';
    notifyBooking_(b, '【お客様が予約をキャンセルしました】', extra,
      prev === 'PAID' && q.refund > 0 ? [{ label: '返金する ' + yen_(q.refund), act: 'refund' }] : []);
  });
  return { ok: true, fee: q.fee, refund: q.refund };
}

/** キャンセル料の計算（利用規約 6：支払い後5%、3日前から30%、前日70%、当日・ノーショー100%） */
function cancelQuote_(b) {
  if (!HOLDING[b.status]) return { allowed: false, fee: 0, refund: 0, rate: 0 };
  var start = toDate_(b.date, b.start);
  if (new Date() >= start) return { allowed: false, fee: 0, refund: 0, rate: 0 };
  if (b.status !== 'PAID') return { allowed: true, fee: 0, refund: 0, rate: 0 };
  var daysBefore = Math.round((toDate_(b.date, '00:00') - toDate_(ymd_(new Date()), '00:00')) / 86400000);
  var rate = daysBefore >= 4 ? 0.05 : daysBefore >= 2 ? 0.3 : daysBefore === 1 ? 0.7 : 1;
  var total = Number(b.total);
  var fee = Math.round(total * rate);
  return { allowed: true, fee: fee, refund: total - fee, rate: rate };
}

// ============================================================
//  校長用の画面（LINEのボタンから開く）
// ============================================================
function adminPage_(q) {
  var b = dbFind_(q.id);
  if (!b || !q.k || q.k !== b.atoken) return html_('<p>この予約は見つかりません。</p>');
  var L = [];
  L.push('<h1>' + esc_(STATUS[b.status] || b.status) + '</h1>');
  L.push('<div class="card">' + esc_(bookingSummary_(b)).replace(/\n/g, '<br>') + '</div>');
  if (waUrl_(b.whatsapp)) L.push('<p><a style="display:block;text-align:center;font-size:19px;font-weight:700;padding:16px;border-radius:14px;margin:8px 0 2px;color:#fff;background:#1fa855;text-decoration:none" href="' + esc_(waUrl_(b.whatsapp)) + '">WhatsAppで ' + esc_(b.rep_name) + ' 様に連絡</a></p>');
  var acts = [];
  if (b.status === 'PENDING') {
    acts.push(btn_('approve', '承認する', '決済リンクをお客様にメールで送ります', 'ok'));
    var pr = PROGRAMS[b.program];
    var fee = pr && !pr.per && pr.size.extra[b.lang];
    if (fee) {
      var opts = [];
      for (var n = 1; n <= ADD_MAX; n++) {
        var np = Number(b.people) + n;
        opts.push('<option value="' + n + '">' + n + '名追加（合計' + np + '名）→ ' + esc_(yen_(priceOf_(pr, b.lang, np).total)) + '</option>');
      }
      acts.push('<div class="box"><b>人数を追加して承認する</b><p class="hint">5名以上のご相談があったときに使います。' + pr.size.base[b.lang] + '名を超えた分を1名につき ' + esc_(yen_(fee)) + ' 足した金額で、決済リンクを送ります。</p>' +
        '<select id="addn">' + opts.join('') + '</select>' +
        btn_('approve_add', '追加した人数で承認する', '追加分を含めた決済リンクをお客様にメールで送ります', 'ok') + '</div>');
    }
    acts.push('<div class="box"><b>お断りする</b><select id="reason">' +
      '<option value="full">講師の予定が合わない・満員</option>' +
      '<option value="condition">天候・雪のコンディション</option>' +
      '<option value="level">レベルや年齢がプログラムに合わない</option>' +
      '<option value="other">その他（あとで個別に連絡する）</option></select>' +
      btn_('decline', 'お断りのメールを送る', 'お客様にお断りのメールを送り、枠を空けます', 'ng') + '</div>');
  }
  if (b.status === 'APPROVED') {
    acts.push(btn_('resend', '決済リンクをもう一度送る', 'お客様にメールを再送します', 'ok'));
    acts.push(btn_('mark_paid', '支払い済みにする（現金など）', 'Square以外で受け取ったときだけ', 'sub'));
    acts.push(btn_('cancel_school', 'この予約を取り消す', 'お客様に取り消しのメールを送り、枠を空けます', 'ng'));
  }
  if (b.status === 'PAID') {
    acts.push(btn_('cancel_weather', '天候で中止（決済手数料を引いて返金）', 'リフト運休などのとき', 'ng'));
    acts.push(btn_('cancel_school', 'スクールの都合で中止（全額返金）', '講師のけがなどのとき', 'ng'));
  }
  if (Number(b.refund) > 0 && !b.refunded_at && b.payment_id &&
      (b.status === 'CANCELLED_CUSTOMER' || b.status === 'CANCELLED_SCHOOL')) {
    acts.push(btn_('refund', '返金する ' + yen_(b.refund), 'Squareで返金します', 'ok'));
  }
  if (b.refunded_at) L.push('<p class="done">返金済み：' + esc_(yen_(b.refund)) + '（' + esc_(b.refunded_at) + '）</p>');
  if (!acts.length) L.push('<p>この予約で必要な操作はありません。</p>');
  L.push(acts.join(''));
  L.push('<p class="small"><a href="' + esc_(adminListUrl_()) + '" target="_top">予約の一覧を見る</a></p>');
  return html_(L.join(''), b.id, q.k);
}

function adminListPage_(q) {
  var p = props0_();
  if (!p.ADMIN_KEY || q.k !== p.ADMIN_KEY) return html_('<p>このページは開けません。</p>');
  var today = ymd_(new Date());
  var list = dbAll_().filter(function (b) { return HOLDING[b.status] && b.date >= today; })
    .sort(function (a, c) { return (a.date + a.start) < (c.date + c.start) ? -1 : 1; });
  var L = ['<h1>これからの予約</h1>'];
  if (!list.length) L.push('<p>これからの予約はありません。</p>');
  list.forEach(function (b) {
    L.push('<a class="row" target="_top" href="' + esc_(adminUrl_(b)) + '"><b>' + esc_(jpDate_(b.date) + ' ' + b.start + '〜' + b.end) + '</b>' +
      '<span>' + esc_(PROGRAMS[b.program].name.ja + '（' + langLabel_(b, 'ja') + '）' + b.people + '名') + '</span>' +
      '<span>' + esc_(b.rep_name + ' 様 / 担当 ' + staffNames_(b.staff)) + '</span>' +
      '<em class="st-' + b.status + '">' + esc_(STATUS[b.status]) + '</em></a>');
  });
  return html_(L.join(''));
}

/** 校長の画面のボタンから呼ばれる（google.script.run）。キーが合わなければ何もしない */
function adminAction(id, key, action, reason) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return 'ほかの処理中です。少し待ってからもう一度押してください。';
  var b, after = [];
  try {
    b = dbFind_(id);
    if (!b || !key || key !== b.atoken) return 'この予約は見つかりません。';
    var now = stamp_(new Date());
    if (action === 'approve' || action === 'approve_add') {
      if (b.status !== 'PENDING') return 'すでに「' + STATUS[b.status] + '」になっています。';
      if (action === 'approve_add') {
        var prog = PROGRAMS[b.program], n = Number(reason);
        if (!prog || prog.per || !prog.size.extra[b.lang]) return 'このレッスンは人数を追加できません。';
        if (!(n >= 1 && n <= ADD_MAX && Math.floor(n) === n)) return '追加する人数を選んでください。';
        b.people = Number(b.people) + n;
        b.add_people = n;
        b.total = priceOf_(prog, b.lang, b.people).total;
      }
      var link = squareCreatePaymentLink_(b);
      b.pay_link_id = link.id; b.pay_url = link.url; b.order_id = link.order_id;
      b.status = 'APPROVED'; b.approved_at = now; b.pay_deadline = stamp_(payDeadline_(b));
      after.push(function () { mailCustomer_(b, 'approved'); });
    } else if (action === 'decline') {
      if (b.status !== 'PENDING') return 'すでに「' + STATUS[b.status] + '」になっています。';
      b.status = 'DECLINED'; b.decline_reason = reason || 'other'; b.cancelled_at = now;
      after.push(function () { mailCustomer_(b, 'declined'); });
    } else if (action === 'resend') {
      if (b.status !== 'APPROVED') return 'この予約は支払い待ちではありません。';
      after.push(function () { mailCustomer_(b, 'approved'); });
    } else if (action === 'mark_paid') {
      if (b.status !== 'APPROVED') return 'この予約は支払い待ちではありません。';
      b.status = 'PAID'; b.paid_at = now; b.note = appendNote_(b.note, '手動で支払い済みにした');
      if (b.pay_link_id) after.push(function () { squareDeletePaymentLink_(b.pay_link_id); });
      after.push(function () { mailCustomer_(b, 'confirmed'); });
      after.push(function () { ledgerAdd_(b, 'sale', '現金など'); });
      after.push(function () { resendRosterIfLate_(b); });
    } else if (action === 'cancel_school' || action === 'cancel_weather') {
      if (!HOLDING[b.status]) return 'この予約はすでに終わっています。';
      var paid = b.status === 'PAID';
      var prevApproved = b.status === 'APPROVED';
      b.status = 'CANCELLED_SCHOOL'; b.cancelled_at = now;
      b.decline_reason = action === 'cancel_weather' ? 'weather' : 'school';
      var total = Number(b.total);
      var fee = paid && action === 'cancel_weather' ? Math.round(total * Number(props0_().PAY_FEE_RATE || 0.036)) : 0;
      b.cancel_fee = fee; b.refund = paid ? total - fee : 0;
      if (prevApproved && b.pay_link_id) after.push(function () { squareDeletePaymentLink_(b.pay_link_id); });
      if (paid && b.refund > 0 && b.payment_id) {
        squareRefund_(b, b.refund);
        b.refunded_at = now;
        after.push(function () { ledgerAdd_(b, 'refund'); });
      }
      after.push(function () { mailCustomer_(b, 'school_cancel'); });
    } else if (action === 'refund') {
      if (b.refunded_at) return 'すでに返金済みです。';
      if (!(Number(b.refund) > 0) || !b.payment_id) return '返金するものがありません。';
      squareRefund_(b, Number(b.refund));
      b.refunded_at = now;
      after.push(function () { ledgerAdd_(b, 'refund'); });
    } else {
      return '不明な操作です。';
    }
    dbUpdate_(b);
  } catch (err) {
    handleError_(err, true);
    return '失敗しました。もう一度押しても直らない場合は制作担当に連絡してください。\n（' + String(err.message || err).slice(0, 120) + '）';
  } finally {
    lock.releaseLock();
  }
  clearAvailCache_(b.date);
  safe_(function () { syncCalendar_(b); dbSet_(b, ['cal_events']); });
  after.forEach(function (f) { safe_(f); });
  var done = {
    approve: '承認しました。お客様に決済リンクを送りました。支払いが終わるとLINEでお知らせします。',
    approve_add: '人数を追加して承認しました（' + b.people + '名・' + yen_(b.total) + '）。お客様に決済リンクを送りました。',
    decline: 'お断りのメールを送りました。',
    resend: '決済リンクをもう一度送りました。',
    mark_paid: '支払い済みにしました。お客様に確定のメールを送りました。',
    cancel_school: '取り消しました。お客様にメールを送りました。' + (Number(b.refund) > 0 && b.refunded_at ? '返金も手続きしました（' + yen_(b.refund) + '）。' : ''),
    cancel_weather: '天候による中止にしました。お客様にメールを送りました。' + (b.refunded_at ? '返金も手続きしました（' + yen_(b.refund) + '）。' : ''),
    refund: '返金を手続きしました（' + yen_(b.refund) + '）。お客様のカードに戻るまで数日かかります。'
  };
  return done[action];
}

/** 支払い期限：承認から PAY_HOURS 時間後。ただしレッスン開始より後にはしない（当日予約は開始時刻まで） */
function payDeadline_(b) {
  var hours = Number(props0_().PAY_HOURS || 12);
  var d = new Date(Date.now() + hours * 3600000);
  var start = toDate_(b.date, b.start);
  return start < d ? start : d;
}

// ============================================================
//  定期実行：10分おき（支払いの確認・再通知・期限切れ）
// ============================================================
function tick() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  var later = [];
  try {
    var p = props0_();
    var now = new Date();
    var remindH = Number(p.PENDING_REMIND_HOURS || 12);
    dbAll_().forEach(function (b) {
      // 1件でエラーが出ても、ほかの予約の確認は続ける
      try { tickOne_(b, p, now, remindH, later); } catch (e) { handleError_(new Error('予約 ' + b.id + ' の確認中：' + (e && e.message ? e.message : e))); }
    });
  } catch (e) {
    handleError_(e);
  } finally {
    lock.releaseLock();
  }
  later.forEach(function (f) { safe_(f); });
}

function tickOne_(b, p, now, remindH, later) {
  if (b.status === 'PENDING') {
    if (now >= toDate_(b.date, b.start)) {
      b.status = 'EXPIRED'; b.cancelled_at = stamp_(now); dbUpdate_(b);
      later.push(function () { syncCalendar_(b); dbSet_(b, ['cal_events']); mailCustomer_(b, 'expired'); });
      return;
    }
    var waitH = b.date === ymd_(now) ? Math.min(remindH, 0.5) : remindH; // 今日のレッスンは30分で知らせ直す
    if (waitH > 0 && !truthy_(b.reminded) && (now - parseStamp_(b.created)) / 3600000 >= waitH) {
      b.reminded = 'TRUE'; dbUpdate_(b);
      var waited = waitH < 1 ? Math.round(waitH * 60) + '分' : waitH + '時間';
      later.push(function () { notifyRequest_(b, '【まだ承認・お断りしていない予約があります】', 'リクエストから' + waited + '以上たっています。お客様が返事を待っています。'); });
    }
  }
  if (b.status === 'APPROVED') {
    var paidInfo = b.order_id ? squarePaidInfo_(b.order_id) : null;
    if (paidInfo) {
      b.status = 'PAID'; b.paid_at = stamp_(now); b.payment_id = paidInfo.payment_id; dbUpdate_(b);
      later.push(function () { afterPaid_(b, 'カード'); });
      return;
    }
    var deadline = parseStamp_(b.pay_deadline);
    var approved = parseStamp_(b.approved_at);
    if (!truthy_(b.pay_reminded) && now < deadline && (now - approved) >= (deadline - approved) / 2) {
      b.pay_reminded = 'TRUE'; dbUpdate_(b);
      later.push(function () { mailCustomer_(b, 'pay_reminder'); });
    }
    if (!truthy_(b.overdue) && now >= deadline) {
      b.overdue = 'TRUE'; dbUpdate_(b);
      later.push(function () {
        notifyBooking_(b, '【支払い期限を過ぎました】', 'お客様がまだ支払っていません。連絡を待つか、取り消す場合は下のボタンを押してください。',
          [{ label: '予約を取り消す', act: 'open' }]);
      });
    }
  }
}

// ============================================================
//  定期実行：毎日（翌日の名簿・お客様へのリマインド）
// ============================================================
function eveningRoster() {
  try {
    var tomorrow = addDays_(ymd_(new Date()), 1);
    cleanupRosters_(30);
    safe_(checkMailQuota_);
    safe_(backupSheet_);
    var list = lessonsOn_(tomorrow);
    list.forEach(function (b) {
      if (b.status === 'PAID' && !truthy_(b.day_reminded)) {
        safe_(function () { mailCustomer_(b, 'day_before'); b.day_reminded = 'TRUE'; dbSet_(b, ['day_reminded']); });
      }
    });
    var pending = dbAll_().filter(function (b) { return b.status === 'PENDING'; }).length;
    if (!list.length && !pending) return;
    var lines = ['【明日の予定】' + jpDate_(tomorrow)];
    if (!list.length) lines.push('明日のレッスンはありません。');
    var people = 0;
    list.forEach(function (b) {
      people += Number(b.people);
      lines.push('・' + b.start + '〜' + b.end + ' ' + PROGRAMS[b.program].name.ja + '（' + langLabel_(b, 'ja') + '）' +
        b.people + '名 / ' + b.rep_name + ' 様 / 担当 ' + staffNames_(b.staff) + (Number(b.interp) > 0 ? ' ※通訳あり' : '') + (b.status === 'APPROVED' ? ' ※未払い' : ''));
    });
    if (list.length) {
      var url = makeRosterPdf_(tomorrow, list);
      lines.push('レッスン ' + list.length + ' 件・生徒 ' + people + ' 名');
      lines.push('');
      lines.push('サイン用名簿（印刷してお持ちください）：' + url);
    }
    if (pending) { lines.push(''); lines.push('承認待ちの予約が ' + pending + ' 件あります。'); }
    lines.push('');
    lines.push('予約の一覧：' + adminListUrl_());
    notify_(lines.join('\n'));
  } catch (e) {
    handleError_(e);
  }
}

function dailyDigest() {
  try {
    var d0 = new Date();
    if (d0.getDate() === 1) safe_(function () { sendMonthlyReport_(Utilities.formatDate(new Date(d0.getFullYear(), d0.getMonth() - 1, 1), CONFIG.TZ, 'yyyy-MM')); });
    if (String(props0_().DAILY_DIGEST || 'off').toLowerCase() !== 'on') return;
    var today = ymd_(new Date());
    var list = lessonsOn_(today);
    var lines = ['【今日の予定】' + jpDate_(today)];
    if (!list.length) lines.push('今日のレッスンはありません。');
    list.forEach(function (b) {
      lines.push('・' + b.start + '〜' + b.end + ' ' + PROGRAMS[b.program].name.ja + ' ' + b.people + '名 / ' + b.rep_name + ' 様 / 担当 ' + staffNames_(b.staff));
    });
    if (list.length) { lines.push(''); lines.push('サイン用名簿（最新）：' + makeRosterPdf_(today, list)); }
    notify_(lines.join('\n'));
  } catch (e) {
    handleError_(e);
  }
}

function lessonsOn_(ymd) {
  return dbAll_().filter(function (b) { return b.date === ymd && (b.status === 'PAID' || b.status === 'APPROVED'); })
    .sort(function (a, c) { return a.start < c.start ? -1 : 1; });
}

// ============================================================
//  LINE
// ============================================================
function notifyRequest_(b, title, extra) {
  notifyBooking_(b, title, extra || '', [{ label: '承認する', act: 'open' }, { label: 'お断りする', act: 'open' }]);
}

/** 予約の内容＋ボタン（校長の画面を開く）を LINE に送る */
function notifyBooking_(b, title, extra, buttons) {
  var text = title + '\n' + bookingSummary_(b) + (extra ? '\n\n' + extra : '');
  var msgs = [{ type: 'text', text: text.slice(0, 4900) }];
  var url = adminUrl_(b);
  var acts = (buttons && buttons.length ? buttons : [{ label: '予約を開く', act: 'open' }]).slice(0, 4).map(function (x) {
    return { type: 'uri', label: x.label.slice(0, 20), uri: url };
  });
  // WhatsApp を書いてくれたお客様には、トーク画面をワンタッチで開くボタンを足す
  var wa = waUrl_(b.whatsapp);
  if (wa && acts.length < 4) acts.push({ type: 'uri', label: 'WhatsAppで連絡', uri: wa });
  msgs.push({ type: 'template', altText: title.slice(0, 380), template: { type: 'buttons', text: (b.id + ' ' + jpDate_(b.date) + ' ' + b.start).slice(0, 160), actions: acts } });
  push_(msgs);
}

function notify_(text) {
  push_([{ type: 'text', text: String(text).slice(0, 4900) }]);
}

function push_(messages) {
  var p = props0_();
  if (!p.LINE_CHANNEL_TOKEN) throw new Error('LINE_CHANNEL_TOKEN が設定されていません');
  var to = String(p.LINE_TO || '').split(',').map(function (s) { return s.trim(); }).filter(String);
  if (!to.length) throw new Error('LINE_TO（通知先）が設定されていません');
  to.forEach(function (id) {
    var res = UrlFetchApp.fetch(CONFIG.LINE_PUSH_URL, {
      method: 'post', contentType: 'application/json',
      headers: { 'Authorization': 'Bearer ' + p.LINE_CHANNEL_TOKEN, 'X-Line-Retry-Key': Utilities.getUuid() },
      payload: JSON.stringify({ to: id, messages: messages }), muteHttpExceptions: true
    });
    if (res.getResponseCode() >= 300) throw new Error('LINE送信エラー ' + res.getResponseCode() + '：' + res.getContentText().slice(0, 300));
  });
}

/** WhatsApp の番号から、トーク画面を開くリンクを作る（国番号なしで 0 から始まる番号は日本の番号とみなす） */
function waUrl_(raw) {
  raw = String(raw || '').trim();
  if (!raw) return '';
  var d = raw.replace(/\D/g, '');
  if (!d) return '';
  if (/^\+/.test(raw)) { /* そのまま */ } else if (/^00/.test(d)) d = d.slice(2); else if (/^0/.test(d)) d = '81' + d.slice(1);
  return d.length >= 8 && d.length <= 15 ? 'https://wa.me/' + d : '';
}

function bookingSummary_(b) {
  var parts = [];
  try { parts = JSON.parse(b.participants || '[]'); } catch (e) {}
  var lines = [
    '予約番号 ' + b.id,
    PROGRAMS[b.program].name.ja + '（' + langLabel_(b, 'ja') + '）',
    jpDate_(b.date) + ' ' + b.start + '〜' + b.end,
    b.people + '名・合計 ' + yen_(b.total) + '（税込）',
    '担当：' + staffNames_(b.staff),
    '代表：' + b.rep_name + ' 様 / ' + b.phone + ' / ' + b.email + (b.whatsapp ? ' / WhatsApp ' + b.whatsapp : '')
  ];
  var pt = priceText_(b, 'ja');
  if (pt) lines.splice(4, 0, '内訳：' + pt);
  if (Number(b.interp) > 0) lines.splice(2, 0, '★ 通訳オプション付き：承認する前に、通訳の手配ができるか確認してください');
  if (Number(b.add_people) > 0) lines.push('（うち ' + b.add_people + '名は承認するときに追加。参加者の情報はありません）');
  parts.forEach(function (x, i) {
    lines.push('');
    lines.push('①②③④⑤⑥⑦⑧⑨⑩'.charAt(i) + ' ' + x.name + '（' + x.age + '歳）');
    lines.push('　レベル：' + LEVELS[x.level].ja);
    lines.push('　目標：' + goalsText_(x, 'ja'));
    if (x.note) lines.push('　注意事項：' + x.note);
  });
  if (b.message) { lines.push(''); lines.push('メッセージ：' + b.message); }
  if (b.status === 'APPROVED' && b.pay_deadline) { lines.push(''); lines.push('支払い期限：' + b.pay_deadline); }
  return lines.join('\n');
}

function participantsText_(parts) {
  return parts.map(function (x, i) {
    return (i + 1) + '. ' + x.name + '（' + x.age + '歳）' + LEVELS[x.level].ja.replace(/（.*$/, '') + ' / ' + goalsText_(x, 'ja') + (x.note ? ' / ' + x.note : '');
  }).join('\n');
}

function goalsText_(x, L) {
  return x.goals.map(function (g) { return g === 'G7' && x.goalOther ? GOALS[g][L] + '：' + x.goalOther : GOALS[g][L]; }).join('、');
}

/** LINE の Webhook（ID取得モード）。署名を確かめられないため、使うときだけ on にする */
function lineWebhook_(body) {
  try {
    if (String(props0_().CAPTURE_IDS || '').toLowerCase() === 'on') {
      var sh = getSheet_(CONFIG.SHEET_IDS, ['日時', 'イベント', '種類', 'ユーザーID', 'グループID']);
      (body.events || []).forEach(function (ev) {
        var s = ev.source || {};
        sh.appendRow([new Date(), ev.type, s.type || '', s.userId || '', s.groupId || s.roomId || '']);
      });
    }
  } catch (err) { console.error(err); }
  return ContentService.createTextOutput('ok');
}

// ============================================================
//  Square（決済リンク・支払いの確認・返金）
// ============================================================
function squareCreatePaymentLink_(b) {
  var p = props0_();
  if (!p.SQUARE_LOCATION_ID) throw new Error('SQUARE_LOCATION_ID が設定されていません');
  var L = b.lang === 'en' ? 'en' : 'ja';
  var name = PROGRAMS[b.program].name[L] + ' / ' + b.date + ' ' + b.start + '-' + b.end + ' / ' + b.people + (L === 'en' ? (b.people > 1 ? ' people' : ' person') : L === 'zh' ? '人' : '名') + ' / ' + b.id;
  var res = squareFetch_('post', '/online-checkout/payment-links', {
    idempotency_key: 'pl-' + b.id,
    quick_pay: { name: name, price_money: { amount: Number(b.total), currency: 'JPY' }, location_id: p.SQUARE_LOCATION_ID },
    checkout_options: { redirect_url: customerUrl_(b), ask_for_shipping_address: false },
    pre_populated_data: { buyer_email: b.email },
    payment_note: b.id
  });
  var link = res.payment_link || {};
  if (!link.url || !link.order_id) throw new Error('決済リンクを作れませんでした');
  return link;
}

/** 支払い済みなら { payment_id } を返す。未払いなら null */
function squarePaidInfo_(orderId) {
  var res = squareFetch_('get', '/orders/' + encodeURIComponent(orderId));
  var o = res.order || {};
  var t = (o.tenders || [])[0];
  if (!t) return null;
  return { payment_id: t.payment_id || t.id };
}

function squareDeletePaymentLink_(id) {
  squareFetch_('delete', '/online-checkout/payment-links/' + encodeURIComponent(id));
}

function squareRefund_(b, amount) {
  var res = squareFetch_('post', '/refunds', {
    idempotency_key: 'rf-' + b.id,
    payment_id: b.payment_id,
    amount_money: { amount: Number(amount), currency: 'JPY' },
    reason: 'Cancellation ' + b.id
  });
  if (!res.refund) throw new Error('返金できませんでした');
  return res.refund;
}

/** SQUARE_ENV=sandbox のときはテスト環境に接続する */
function squareHost_() {
  return String(props0_().SQUARE_ENV || '').toLowerCase() === 'sandbox' ? 'https://connect.squareupsandbox.com' : 'https://connect.squareup.com';
}

function squareFetch_(method, path, body) {
  var opt = {
    method: method,
    headers: { 'Authorization': 'Bearer ' + squareToken_(), 'Square-Version': CONFIG.SQUARE_VERSION, 'Accept': 'application/json' },
    muteHttpExceptions: true
  };
  if (body) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
  var res = UrlFetchApp.fetch(squareHost_() + '/v2' + path, opt);
  var code = res.getResponseCode();
  var text = res.getContentText();
  if (code >= 300) throw new Error('Square API エラー ' + code + '：' + text.slice(0, 300));
  return JSON.parse(text || '{}');
}

// Square OAuth（リモート作業向け：校長は送られたリンクで「許可」を押すだけ）
var SQUARE_SCOPES = ['ORDERS_READ', 'ORDERS_WRITE', 'PAYMENTS_READ', 'PAYMENTS_WRITE', 'MERCHANT_PROFILE_READ'];

function squareAuthUrl() {
  var p = props0_();
  if (!p.SQUARE_APP_ID) throw new Error('SQUARE_APP_ID を設定してください');
  var state = Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperty('SQUARE_OAUTH_STATE', state);
  var url = squareHost_() + '/oauth2/authorize?client_id=' + encodeURIComponent(p.SQUARE_APP_ID) +
    '&scope=' + encodeURIComponent(SQUARE_SCOPES.join(' ')) + '&session=false&state=' + state;
  console.log('校長に送るリンク：' + url);
  return url;
}

function squareOAuthCallback_(q) {
  var p = props0_();
  if (q.state !== p.SQUARE_OAUTH_STATE) return html_('<p>このページは使われていません。</p>');
  var tok = squareTokenRequest_({ grant_type: 'authorization_code', code: q.code });
  saveOAuth_(tok);
  PropertiesService.getScriptProperties().deleteProperty('SQUARE_OAUTH_STATE');
  return html_('<h1>Squareとの連携が完了しました</h1><p>この画面は閉じてください。</p>');
}

function squareTokenRequest_(extra) {
  var p = props0_();
  var payload = { client_id: p.SQUARE_APP_ID, client_secret: p.SQUARE_APP_SECRET };
  Object.keys(extra).forEach(function (k) { payload[k] = extra[k]; });
  var res = UrlFetchApp.fetch(squareHost_() + '/oauth2/token', {
    method: 'post', contentType: 'application/json', headers: { 'Square-Version': CONFIG.SQUARE_VERSION },
    payload: JSON.stringify(payload), muteHttpExceptions: true
  });
  if (res.getResponseCode() >= 300) throw new Error('Square OAuth エラー ' + res.getResponseCode() + '：' + res.getContentText().slice(0, 300));
  return JSON.parse(res.getContentText());
}

function saveOAuth_(tok) {
  var sp = PropertiesService.getScriptProperties();
  sp.setProperty('SQUARE_OAUTH_ACCESS', tok.access_token);
  if (tok.refresh_token) sp.setProperty('SQUARE_OAUTH_REFRESH', tok.refresh_token);
  sp.setProperty('SQUARE_OAUTH_EXPIRES', String(new Date(tok.expires_at).getTime()));
}

function squareToken_() {
  var p = props0_();
  if (p.SQUARE_ACCESS_TOKEN) return p.SQUARE_ACCESS_TOKEN;
  if (!p.SQUARE_OAUTH_REFRESH) throw new Error('Square と連携されていません（SQUARE_ACCESS_TOKEN を入れるか、squareAuthUrl で連携してください）');
  var exp = Number(p.SQUARE_OAUTH_EXPIRES || 0);
  if (!p.SQUARE_OAUTH_ACCESS || exp - Date.now() < 7 * 86400000) {
    var tok = squareTokenRequest_({ grant_type: 'refresh_token', refresh_token: p.SQUARE_OAUTH_REFRESH });
    saveOAuth_(tok);
    return tok.access_token;
  }
  return p.SQUARE_OAUTH_ACCESS;
}

// ============================================================
//  お客様へのメール（日本語・英語・中国語）
// ============================================================
var MAIL = {
  ja: {
    received: ['【仮受付】レッスンのご予約リクエストを受け付けました', 'ご予約リクエストをいただき、ありがとうございます。\nまだ予約は確定していません。スクールで講師の予定を確認し、あらためてメールでご連絡します。\n承認後にお送りする決済リンクでお支払いいただくと、予約が確定します。'],
    approved: ['【お支払いのお願い】ご予約を承認しました', 'ご予約リクエストを承認しました。\n下のリンクから、期限までにお支払いをお願いします。お支払いが完了した時点で予約が確定し、利用規約に同意いただいたものとみなします。\n\nお支払いはこちら：{PAY}\nお支払い期限：{DEADLINE}\n\n期限を過ぎると、ご予約を取り消す場合があります。\n\nカードが通らない場合は、別のカードをお試しいただくか、このメールにご返信ください。'],
    pay_reminder: ['【お支払いのお願い】お支払い期限が近づいています', 'ご予約のお支払いがまだ確認できていません。\nお支払いはこちら：{PAY}\nお支払い期限：{DEADLINE}\n\nすでにお支払いいただいた場合は、このメールと行き違いになっています。'],
    confirmed: ['【予約確定】レッスンのご予約が確定しました', 'お支払いを確認し、ご予約が確定しました。当日お会いできるのを楽しみにしています。\n\n集合場所：{MEET}\n開始時刻までに集合場所へお越しください。\nリフト券はレッスン料金に含まれていません。購入の際は、担当インストラクターに確認してください（先に購入すると、レッスン参加者の割引を受けられない場合があります）。\n傷害保険・賠償責任保険へのご加入を、レッスンの前日までにご確認ください。'],
    declined: ['ご予約リクエストについて', 'ご予約リクエストをいただき、ありがとうございました。\n誠に申し訳ありませんが、{REASON}、今回のご予約はお受けできませんでした。お支払いは発生していません。\nほかの日程でのご予約や、ご相談はお気軽にどうぞ。'],
    expired: ['ご予約リクエストについて', 'ご予約リクエストをいただき、ありがとうございました。\n誠に申し訳ありませんが、レッスン日までにご案内ができず、リクエストは取り消しとなりました。お支払いは発生していません。'],
    cancelled: ['【キャンセル受付】ご予約をキャンセルしました', 'ご予約のキャンセルを受け付けました。このメールをもってキャンセル成立のご連絡とします。\n{MONEY}'],
    school_cancel: ['【重要】レッスン中止のお知らせ', '誠に申し訳ありませんが、{REASON}、ご予約のレッスンを中止させていただきます。\n{MONEY}'],
    day_before: ['【明日のレッスン】ご案内', '明日のレッスンのご案内です。\n\n集合場所：{MEET}\n開始時刻までに集合場所へお越しください。\nリフト券はレッスン料金に含まれていません。購入の際は、担当インストラクターに確認してください。\n傷害保険・賠償責任保険に加入しているか、今日のうちにご確認ください。\n当日、受付でサイン（18歳未満の方は保護者のサイン）をいただきます。'],
    reason: { full: '講師の予定が合わず', condition: '天候や雪のコンディションにより', level: 'ご希望のプログラムがレベルやご年齢に合わないため', other: '都合により', weather: '天候によるリフト運休などのため', school: 'スクールの都合により' },
    money_free: 'お支払い前のため、キャンセル料はかかりません。',
    money_refund: 'キャンセル料：{FEE}\n返金額：{REFUND}\n返金はカード会社を通じて行われ、反映まで数日かかる場合があります。',
    money_none: 'キャンセル料が100%のため、返金はありません。',
    money_full: 'お支払いいただいた {REFUND} を返金します。反映まで数日かかる場合があります。',
    money_school_free: 'お支払い前のため、料金は発生しません。',
    details: 'ご予約内容', no: '予約番号', prog: 'プログラム', lang: 'レッスンの言語', date: '日時', people: '人数', total: '合計（税込）',
    unitP: '名',
    manage: 'ご予約の確認・キャンセル', footer: 'ご不明な点は、このメールに返信するか、お電話（{PHONE}・日本語のみ）またはWhatsApp（{WA}）でお問い合わせください。受付時間は8:00〜21:00です。'
  },
  en: {
    received: ['Booking request received (not yet confirmed)', 'Thank you for your booking request.\nYour booking is not confirmed yet. We will check our instructors\' schedule and email you again.\nAfter we approve your request, we will send you a payment link. Your booking is confirmed once you pay.'],
    approved: ['Payment request: your booking has been approved', 'We have approved your booking request.\nPlease pay by the deadline using the link below. Your booking is confirmed when payment is complete, and completing payment means you agree to our Terms of Use.\n\nPay here: {PAY}\nPayment deadline: {DEADLINE} (Japan time)\n\nIf payment is not made by the deadline, we may cancel your booking.\n\nIf your card is declined (this can happen with cards issued outside Japan), please try another card or reply to this email.'],
    pay_reminder: ['Reminder: your payment deadline is approaching', 'We have not yet received payment for your booking.\nPay here: {PAY}\nPayment deadline: {DEADLINE} (Japan time)\n\nIf you have already paid, please ignore this email.'],
    confirmed: ['Booking confirmed', 'We have received your payment and your booking is confirmed. We look forward to seeing you!\n\nMeeting point: {MEET}\nPlease arrive at the meeting point by the start time.\nLift tickets are not included in the lesson fee. Before buying one, please check with your instructor (if you buy it in advance, you may not get the lesson participant discount).\nPlease make sure you have accident and liability insurance by the day before your lesson.'],
    declined: ['About your booking request', 'Thank you for your booking request.\nWe are very sorry, but we are unable to accept this booking {REASON}. You have not been charged.\nPlease feel free to request another date or contact us.'],
    expired: ['About your booking request', 'Thank you for your booking request.\nWe are very sorry, but we could not reply before the lesson date, so your request has been cancelled. You have not been charged.'],
    cancelled: ['Cancellation confirmed', 'We have received your cancellation. This email confirms that your booking is cancelled.\n{MONEY}'],
    school_cancel: ['Important: your lesson has been cancelled', 'We are very sorry, but we have to cancel your lesson {REASON}.\n{MONEY}'],
    day_before: ['Your lesson tomorrow', 'Here are the details for your lesson tomorrow.\n\nMeeting point: {MEET}\nPlease arrive at the meeting point by the start time.\nLift tickets are not included in the lesson fee. Before buying one, please check with your instructor.\nPlease make sure today that you have accident and liability insurance.\nAt check-in, we will ask you to sign the registration form (a parent or guardian signs for participants under 18).'],
    reason: { full: 'because no instructor is available at that time', condition: 'because of the weather or snow conditions', level: 'because the program does not match the participant\'s level or age', other: 'for operational reasons', weather: 'because of lift closures or other weather conditions', school: 'for operational reasons' },
    money_free: 'As you had not paid yet, there is no cancellation fee.',
    money_refund: 'Cancellation fee: {FEE}\nRefund: {REFUND}\nThe refund is made through your card company and may take several days to appear.',
    money_none: 'The cancellation fee is 100%, so there is no refund.',
    money_full: 'We will refund {REFUND}. It may take several days to appear on your card.',
    money_school_free: 'As you had not paid yet, you have not been charged.',
    details: 'Your booking', no: 'Booking number', prog: 'Program', lang: 'Lesson language', date: 'Date and time', people: 'People', total: 'Total (tax incl.)',
    unitP: '',
    manage: 'View or cancel your booking', footer: 'If you have any questions, please reply to this email or message us on WhatsApp ({WA}), 8:00–21:00 Japan time.'
  },
  zh: {
    received: ['已收到您的课程预约申请（尚未确定）', '感谢您的预约申请。\n预约尚未确定。我们确认教练的日程后，会再次通过邮件与您联系。\n申请获批后，我们会发送付款链接，完成付款即确定预约。'],
    approved: ['请付款：您的预约已获批准', '您的预约申请已获批准。\n请在期限前通过以下链接付款。完成付款即确定预约，并视为您同意本校的使用条款。\n\n付款链接：{PAY}\n付款期限：{DEADLINE}（日本时间）\n\n超过期限未付款，我们可能会取消预约。\n\n如果银行卡无法付款（日本境外发行的卡有时会被拒绝），请换一张卡，或直接回复本邮件。'],
    pay_reminder: ['提醒：付款期限即将到来', '我们尚未确认到您的付款。\n付款链接：{PAY}\n付款期限：{DEADLINE}（日本时间）\n\n如您已付款，请忽略此邮件。'],
    confirmed: ['预约已确定', '我们已确认您的付款，预约已确定。期待与您见面！\n\n集合地点：{MEET}\n请在开始时间前到达集合地点。\n课程费用不含缆车票。购买前请先向负责教练确认（提前购买可能无法享受课程参加者优惠）。\n请在课程前一天之前确认已投保人身意外险和责任险。'],
    declined: ['关于您的预约申请', '感谢您的预约申请。\n非常抱歉，{REASON}，我们无法接受本次预约。您没有被扣款。\n欢迎预约其他日期或与我们联系。'],
    expired: ['关于您的预约申请', '感谢您的预约申请。\n非常抱歉，我们未能在课程日之前回复，申请已被取消。您没有被扣款。'],
    cancelled: ['已受理取消', '我们已受理您的取消。此邮件即为取消成立的通知。\n{MONEY}'],
    school_cancel: ['重要：课程取消通知', '非常抱歉，{REASON}，您预约的课程将被取消。\n{MONEY}'],
    day_before: ['明天的课程', '以下是明天课程的信息。\n\n集合地点：{MEET}\n请在开始时间前到达集合地点。\n课程费用不含缆车票。购买前请先向负责教练确认。\n请在今天确认已投保人身意外险和责任险。\n报到时需要签署登记表（未满18岁者需由监护人签名）。'],
    reason: { full: '由于该时段没有可安排的教练', condition: '由于天气或雪况', level: '由于该课程与参加者的水平或年龄不符', other: '由于本校的安排', weather: '由于天气导致缆车停运等原因', school: '由于本校的安排' },
    money_free: '由于尚未付款，不收取取消费。',
    money_refund: '取消费：{FEE}\n退款金额：{REFUND}\n退款将通过信用卡公司办理，到账可能需要数天。',
    money_none: '取消费为100%，因此没有退款。',
    money_full: '我们将退还 {REFUND}。到账可能需要数天。',
    money_school_free: '由于尚未付款，不产生任何费用。',
    details: '预约内容', no: '预约编号', prog: '课程', lang: '授课语言', date: '日期和时间', people: '人数', total: '合计（含税）',
    unitP: '人',
    manage: '查看或取消预约', footer: '如有疑问，请直接回复此邮件，或通过WhatsApp（{WA}）联系我们（日本时间 8:00〜21:00）。'
  }
};

/** 本文を1文ずつ改行する（メールソフトが途中で折り返しても読みやすいように） */
function lines_(text, L) {
  if (L === 'en') return text.replace(/([.!?]) (?=[A-Z(])/g, '$1\n');
  return text.replace(/([。！？])(?=[^\n」）)])/g, '$1\n');
}

/** HTMLメール：段落と改行をそのまま見せ、URLはリンクにする（勝手な位置で折り返さない） */
function mailHtml_(text) {
  var html = esc_(text).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>').replace(/\n/g, '<br>');
  return '<div style="font-family:-apple-system,BlinkMacSystemFont,\'Hiragino Sans\',\'Noto Sans JP\',\'Microsoft YaHei\',sans-serif;font-size:15px;line-height:1.8;color:#1f2d4d;word-break:break-word">' + html + '</div>';
}

function mailCustomer_(b, kind) {
  var p = props0_();
  var L = MAIL[b.ui_lang] ? b.ui_lang : 'ja';
  var M = MAIL[L];
  var t = M[kind];
  var reason = M.reason[b.decline_reason] || M.reason.other;
  var money = '';
  if (kind === 'cancelled') money = Number(b.refund) > 0 ? M.money_refund : (Number(b.cancel_fee) > 0 ? M.money_none : M.money_free);
  if (kind === 'school_cancel') money = Number(b.refund) > 0 ? M.money_full : M.money_school_free;
  var phone = p.SCHOOL_PHONE || '070-2019-1173';
  var bodyText = lines_(t[1].replace('{MONEY}', money), L);
  bodyText = bodyText.replace(/\{PAY\}/g, b.pay_url || '').replace(/\{DEADLINE\}/g, b.pay_deadline || '')
    .replace(/\{MEET\}/g, CONFIG.MEETING[L]).replace(/\{REASON\}/g, reason)
    .replace(/\{FEE\}/g, yen_(b.cancel_fee)).replace(/\{REFUND\}/g, yen_(b.refund));
  var prog = PROGRAMS[b.program];
  var sep = L === 'en' ? ': ' : '：';
  var details = [
    '■ ' + M.details,
    M.no + sep + b.id,
    M.prog + sep + prog.name[L],
    M.lang + sep + langLabel_(b, L),
    M.date + sep + b.date + ' ' + b.start + '–' + b.end,
    M.people + sep + b.people + M.unitP,
    M.total + sep + yen_(b.total)
  ];
  var q = priceOf_(prog, b.lang, Number(b.people));
  if ((q.extra || q.interp) && priceText_(b, L)) details.push((L === 'en' ? 'Breakdown' : L === 'zh' ? '明细' : '内訳') + sep + priceText_(b, L));
  if (Number(b.add_people) > 0) details.push(L === 'en' ? 'As discussed, we added ' + b.add_people + ' ' + (b.add_people > 1 ? 'people' : 'person') + ' to your booking.'
    : L === 'zh' ? '已按照咨询内容追加 ' + b.add_people + ' 人。' : 'ご相談の内容に合わせて、' + b.add_people + '名を追加しました。');
  if (q.interp) details.push(L === 'en' ? 'An interpreter will be arranged by the school for this lesson. If we cannot arrange one, we may have to decline your request.'
    : L === 'zh' ? '本课程由学校安排专业翻译。如无法安排，可能会婉拒您的预约。' : 'このレッスンには、スクールが通訳を手配します。手配できない場合は、お断りすることがあります。');
  details = details.join('\n');
  var manage = HOLDING[b.status] ? '\n\n' + M.manage + sep.trim() + '\n' + customerUrl_(b) : '';
  if (kind === 'confirmed') manage += '\n\n' + consentText_(b, L);
  var greet = L === 'en' ? 'Dear ' + b.rep_name + ',' : L === 'zh' ? b.rep_name + ' 您好：' : b.rep_name + ' 様';
  var text = greet + '\n\n' + bodyText + '\n\n' + details + manage + '\n\n' +
    M.footer.replace('{PHONE}', phone).replace('{WA}', p.SCHOOL_WHATSAPP || '+81 90-9756-6061') + '\n\n' + CONFIG.SCHOOL_NAME + '\n' + (p.SCHOOL_EMAIL || 'nisekomoiwa.ss@gmail.com') + '\n' + siteUrl_(L);
  var subj = '[' + CONFIG.SCHOOL_NAME + '] ' + t[0] + (L === 'en' ? ' (' + b.id + ')' : '（' + b.id + '）');
  var opt = { to: b.email, subject: subj, body: text, htmlBody: mailHtml_(text),
    name: CONFIG.SCHOOL_NAME, replyTo: p.SCHOOL_EMAIL || 'nisekomoiwa.ss@gmail.com' };
  if (p.MAIL_BCC) opt.bcc = p.MAIL_BCC;
  MailApp.sendEmail(opt);
}

// ============================================================
//  講師のカレンダーに予約を書き込む（校長がカレンダーで予定を見られるように）
// ============================================================
function syncCalendar_(b) {
  var staff = staffList_();
  var byId = {};
  staff.forEach(function (s) { byId[s.id] = s; });
  var existing = String(b.cal_events || '').split(',').filter(String); // "講師ID|予定ID"
  var keep = HOLDING[b.status];
  var title = (b.status === 'PENDING' ? '【承認待ち】' : b.status === 'APPROVED' ? '【支払い待ち】' : '【確定】') +
    PROGRAMS[b.program].name.ja.replace('レッスン', '') + ' ' + b.people + '名 ' + b.rep_name + '様' + (Number(b.interp) > 0 ? '（通訳あり）' : '');
  var desc = CONFIG.TAG + ' ' + b.id + '\n' + bookingSummary_(b);
  var out = [];
  var done = {};
  existing.forEach(function (pair) {
    var sid = pair.split('|')[0], eid = pair.split('|')[1];
    var st = byId[sid];
    if (!st || !st.calendarId) return;
    var cal = CalendarApp.getCalendarById(st.calendarId);
    var ev = cal && cal.getEventById(eid);
    if (!ev) return;
    if (!keep) { ev.deleteEvent(); return; }
    ev.setTitle(title); ev.setDescription(desc);
    out.push(pair); done[sid] = true;
  });
  if (keep) {
    String(b.staff || '').split(',').forEach(function (sid) {
      sid = sid.trim();
      var st = byId[sid];
      if (!st || !st.calendarId || done[sid]) return;
      var cal = CalendarApp.getCalendarById(st.calendarId);
      if (!cal) return;
      var ev = cal.createEvent(title, toDate_(b.date, b.start), toDate_(b.date, b.end), { description: desc, location: CONFIG.MEETING.ja });
      out.push(sid + '|' + ev.getId());
    });
  }
  b.cal_events = out.join(',');
}

// ============================================================
//  サイン用名簿（PDF）
// ============================================================
function makeRosterPdf_(ymd, list) {
  var p = props0_();
  var title = 'サイン用名簿 ' + ymd;
  var doc = DocumentApp.create(title);
  var body = doc.getBody();
  body.setPageWidth(841.89).setPageHeight(595.28); // A4 横
  body.setMarginTop(28).setMarginBottom(28).setMarginLeft(30).setMarginRight(30);
  var h = body.getParagraphs()[0];
  h.setText(CONFIG.SCHOOL_NAME + '　レッスン受付・同意書 / Lesson Check-in & Consent　' + jpDate_(ymd));
  h.editAsText().setFontSize(13).setBold(true);
  var c = body.appendParagraph('私は、' + CONFIG.SCHOOL_NAME + 'の利用規約と免責事項を確認し、同意のうえレッスンに参加します。18歳未満の方は保護者の署名が必要です。\n' +
    'I have read and agree to the Terms of Use and Disclaimer of ' + CONFIG.SCHOOL_NAME + '. Participants under 18 require a parent or guardian signature.\n' +
    '利用規約 / Terms: ' + siteUrl_('ja') + 'terms.html');
  c.editAsText().setFontSize(8.5).setBold(false);

  var rows = [['時間・コース・担当\nTime / Course / Instructor', 'No', '生徒名\nName', '年齢\nAge', 'レベル・目標・注意事項\nLevel / Goal / Notes', '本人サイン\nSignature', '保護者サイン（18歳未満）\nGuardian (under 18)']];
  var no = 1;
  list.forEach(function (b) {
    var parts = [];
    try { parts = JSON.parse(b.participants || '[]'); } catch (e) {}
    parts.forEach(function (x, i) {
      var notes = ['レベル：' + LEVELS[x.level].ja, '目標：' + goalsText_(x, 'ja')];
      if (x.note) notes.push('注意：' + x.note.slice(0, 80));
      if (i === 0) notes.push('代表：' + b.rep_name + ' ' + b.phone + (b.whatsapp ? '（WhatsApp ' + b.whatsapp + '）' : ''));
      if (i === 0 && b.status === 'APPROVED') notes.push('※未払い');
      rows.push([
        i === 0 ? b.start + '〜' + b.end + '\n' + PROGRAMS[b.program].name.ja + '（' + (b.lang === 'en' ? 'EN' : 'JP') + '）\n担当 ' + staffNames_(b.staff) + '\n' + b.id : '（同上）',
        String(no++), x.name, String(x.age), notes.join('\n'), '', x.age < 18 ? '' : '—'
      ]);
    });
  });
  var table = body.appendTable(rows);
  var widths = [160, 22, 110, 30, 200, 105, 115];
  table.setBorderWidth(0.8);
  for (var r = 0; r < table.getNumRows(); r++) {
    var row = table.getRow(r);
    for (var k = 0; k < row.getNumCells(); k++) {
      var cell = row.getCell(k);
      cell.setPaddingTop(r === 0 ? 3 : 8).setPaddingBottom(r === 0 ? 3 : 8).setPaddingLeft(4).setPaddingRight(4);
      if (r === 0) { cell.setBackgroundColor('#e8f2ff'); cell.editAsText().setBold(true).setFontSize(8); table.setColumnWidth(k, widths[k]); }
      else { cell.editAsText().setFontSize(8.5); }
    }
  }
  body.appendParagraph('作成日時：' + stamp_(new Date()) + '　※この名簿は予約システムから自動作成しています。').editAsText().setFontSize(7.5);
  doc.saveAndClose();
  var folder = rosterFolder_();
  var pdf = folder.createFile(DriveApp.getFileById(doc.getId()).getAs('application/pdf')).setName(title + '.pdf');
  DriveApp.getFileById(doc.getId()).setTrashed(true);
  String(p.ROSTER_VIEWERS || '').split(',').map(function (x) { return x.trim(); }).filter(String).forEach(function (email) {
    try { pdf.addViewer(email); } catch (e) { console.error('共有できませんでした：' + email); }
  });
  return pdf.getUrl();
}

function rosterFolder_() {
  var name = 'サイン用名簿（自動作成）';
  var it = DriveApp.getFoldersByName(name);
  return it.hasNext() ? it.next() : DriveApp.createFolder(name);
}

function cleanupRosters_(days) {
  var limit = Date.now() - days * 86400000;
  var files = rosterFolder_().getFiles();
  while (files.hasNext()) {
    var f = files.next();
    if (f.getDateCreated().getTime() < limit) f.setTrashed(true);
  }
}

// ============================================================
//  シート（予約・講師）
// ============================================================
function bookSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(CONFIG.SHEET_BOOK);
  if (!sh) {
    sh = ss.insertSheet(CONFIG.SHEET_BOOK);
    sh.getRange(1, 1, 1, COLS.length).setNumberFormat('@');
    sh.getRange(2, 1, 999, COLS.length).setNumberFormat('@'); // 日付が勝手に変換されないよう文字列で保存
    sh.appendRow(COLS.map(function (c) { return c[1]; }));
    sh.setFrozenRows(1);
  } else if (sh.getLastColumn() < COLS.length) {
    // あとから増えた列の見出しを足す（運用中のシートもそのまま使える）
    var have = sh.getLastColumn();
    sh.getRange(1, have + 1, 1, COLS.length - have).setValues([COLS.slice(have).map(function (c) { return c[1]; })]);
  }
  return sh;
}

function dbAll_() {
  var values = bookSheet_().getDataRange().getValues();
  var out = [];
  for (var i = 1; i < values.length; i++) {
    if (!values[i][0]) continue;
    var o = { _row: i + 1 };
    COLS.forEach(function (c, j) { o[c[0]] = values[i][j] === undefined || values[i][j] === null ? '' : String(values[i][j]); });
    out.push(o);
  }
  return out;
}

function dbFind_(id) {
  if (!id) return null;
  var all = dbAll_();
  for (var i = 0; i < all.length; i++) if (all[i].id === String(id)) return all[i];
  return null;
}

function rowOf_(b) {
  b.status_ja = STATUS[b.status] || b.status;
  return COLS.map(function (c) { var v = b[c[0]]; return cell_(v === undefined || v === null ? '' : String(v)); });
}

function dbInsert_(b) {
  var sh = bookSheet_();
  var r = sh.getLastRow() + 1;
  sh.getRange(r, 1, 1, COLS.length).setNumberFormat('@');
  sh.getRange(r, 1, 1, COLS.length).setValues([rowOf_(b)]);
  b._row = r;
}

/** 指定した列だけを書き換える（ロックの外で使う。ほかの処理が変えた列を上書きしない） */
function dbSet_(b, keys) {
  var sh = bookSheet_();
  keys.forEach(function (k) {
    for (var j = 0; j < COLS.length; j++) {
      if (COLS[j][0] === k) { sh.getRange(b._row, j + 1).setValue(cell_(String(b[k] === undefined || b[k] === null ? '' : b[k]))); return; }
    }
  });
}

function dbUpdate_(b) {
  if (!b._row) { dbInsert_(b); return; }
  bookSheet_().getRange(b._row, 1, 1, COLS.length).setValues([rowOf_(b)]);
}

// ============================================================
//  講師カレンダー：作る・講師と共有する
// ============================================================
/** 「講師」シートに、あとから増えた列（共有するGmail・ハイレベル）の見出しを足す */
function staffHeader_(sh) {
  var have = sh.getLastColumn();
  if (have < STAFF_HEADER.length) sh.getRange(1, have + 1, 1, STAFF_HEADER.length - have).setValues([STAFF_HEADER.slice(have)]);
}

/** 「講師」シートで GoogleカレンダーID が空欄の講師に、カレンダー「講師：名前」を作ってIDを書き込む */
function setupCalendars() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SHEET_STAFF);
  if (!sh) throw new Error('シート「講師」がありません。setup を実行してください');
  staffHeader_(sh);
  var v = sh.getDataRange().getValues();
  for (var i = 1; i < v.length; i++) {
    var id = String(v[i][0] || '').trim();
    if (!id || String(v[i][2] || '').trim()) continue;
    var cal = CalendarApp.createCalendar('講師：' + String(v[i][1] || id), { timeZone: 'Asia/Tokyo' });
    sh.getRange(i + 1, 3).setValue(cal.getId());
    console.log('カレンダー「講師：' + (v[i][1] || id) + '」を作りました。');
  }
  console.log('できました。各講師のGmailを「カレンダーを共有するGmail」の列に入れて、shareCalendars を実行してください。');
}

/** 「カレンダーを共有するGmail」に入れた人に、その講師のカレンダーを「予定の変更」ができる権限で共有する（招待メールが届く） */
function shareCalendars() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SHEET_STAFF);
  var v = sh.getDataRange().getValues();
  var done = 0;
  for (var i = 1; i < v.length; i++) {
    var calId = String(v[i][2] || '').trim();
    var mails = String(v[i][9] || '').split(/[,、\s]+/).map(function (x) { return x.trim(); }).filter(function (x) { return /@/.test(x); });
    if (!calId || !mails.length) continue;
    // すでに共有済みの人には、招待メールを送り直さない
    var shared = (Calendar.Acl.list(calId).items || []).map(function (x) { return String(x.scope && x.scope.value || '').toLowerCase(); });
    mails.forEach(function (m) {
      if (shared.indexOf(m.toLowerCase()) >= 0) { console.log('「' + v[i][1] + '」のカレンダーは ' + m + ' と共有済みです。'); return; }
      Calendar.Acl.insert({ role: 'writer', scope: { type: 'user', value: m } }, calId, { sendNotifications: true });
      console.log('「' + v[i][1] + '」のカレンダーを ' + m + ' と共有しました。');
      done++;
    });
  }
  console.log(done ? '共有が終わりました。講師のGoogleカレンダーアプリに表示されます（招待メールのリンクを開くと確実です）。' : '共有するGmailが入っていません。「講師」シートの右端の列に入れてください。');
}

/** シート「講師」：講師ID・名前・カレンダーID・担当できるプログラム（○） */
var STAFF_HEADER = ['講師ID', '名前', 'GoogleカレンダーID', 'スタンダード', 'プレミアム', 'ガイド（リーダー）', 'ガイド（テール）', '英語', '受付中', 'カレンダーを共有するGmail', 'ハイレベル'];
var ROLE_COLS = ['std', 'pre', 'guide_lead', 'guide_tail'];

/** 講師の一覧。all が true なら「受付中」でない講師も含める（名前の表示や集計に使う） */
function staffList_(all) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(CONFIG.SHEET_STAFF);
  if (!sh) throw new Error('シート「講師」がありません。setup を実行してください');
  var v = sh.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < v.length; i++) {
    var id = String(v[i][0] || '').trim();
    if (!id || (!all && !isMark_(v[i][8]))) continue;
    var roles = {};
    ROLE_COLS.forEach(function (r, j) { roles[r] = isMark_(v[i][3 + j]); });
    roles.high = isMark_(v[i][10]); // ハイレベル（あとから足した列なので右端）
    out.push({ id: id, name: String(v[i][1] || id), calendarId: String(v[i][2] || '').trim(), roles: roles, english: isMark_(v[i][7]) });
  }
  return out;
}

function isMark_(x) { return /^(○|〇|◯|o|O|yes|y|true|1)$/i.test(String(x === true ? 'true' : x || '').trim()); }

function staffNames_(csv) {
  var m = {};
  try { staffList_(true).forEach(function (s) { m[s.id] = s.name; }); } catch (e) {}
  return String(csv || '').split(',').filter(String).map(function (id) { return m[id.trim()] || id; }).join('・') || '未定';
}

function getSheet_(name, header) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.appendRow(header); sh.setFrozenRows(1); }
  return sh;
}

// ============================================================
//  売上台帳と月次集計（確定申告・講師への報酬計算に使う）
// ============================================================
var LEDGER_HEADER = ['記録日時', '区分', '日付', 'レッスン日', '予約番号', 'お客様', 'プログラム', '人数', '支払い方法', '金額', '決済手数料', 'Square支払いID', '担当講師', 'メモ'];

/** 売上台帳を開く（なければ作る。手で書き換えようとすると警告が出る） */
function ledgerSheet_() {
  var sh = getSheet_(CONFIG.SHEET_LEDGER, LEDGER_HEADER);
  if (!sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).length) {
    sh.protect().setDescription('売上の記録です。書き換えないでください（7年間保存）').setWarningOnly(true);
  }
  return sh;
}

/** 台帳の1行：kind は 'sale'（売上）か 'refund'（返金） */
function ledgerRow_(b, kind, method) {
  var sale = kind === 'sale';
  var memo = '';
  if (!sale) {
    var kept = Number(b.total) - Number(b.refund || 0);
    memo = (b.decline_reason === 'weather' ? '天候による中止' : b.status === 'CANCELLED_SCHOOL' ? 'スクールの都合で中止' : 'お客様のキャンセル') +
      (kept > 0 ? '。キャンセル料など ' + yen_(kept) + ' は売上に残る' : '');
  }
  return [stamp_(new Date()), sale ? '売上' : '返金', sale ? b.paid_at : b.refunded_at, b.date, b.id, b.rep_name,
    PROGRAMS[b.program] ? PROGRAMS[b.program].name.ja : b.program, Number(b.people),
    sale ? (method || (b.payment_id ? 'カード' : '現金など')) : (b.payment_id ? 'カード' : '現金など'),
    sale ? Number(b.total) : -Number(b.refund || 0), '', b.payment_id || '', staffNames_(b.staff), memo].map(function (v) {
    return typeof v === 'number' ? v : cell_(String(v === undefined || v === null ? '' : v));
  });
}

/** 売上・返金が起きたときに1行足す（同じ予約の同じ区分は2回書かない） */
function ledgerAdd_(b, kind, method) {
  var sh = ledgerSheet_();
  var label = kind === 'sale' ? '売上' : '返金';
  var v = sh.getDataRange().getValues();
  for (var i = 1; i < v.length; i++) if (String(v[i][4]) === b.id && v[i][1] === label) return;
  sh.appendRow(ledgerRow_(b, kind, method));
}

/** 予約シートから売上台帳を作り直す（運用前の予約を取り込むとき・台帳がおかしくなったとき） */
function rebuildLedger() {
  var sh = ledgerSheet_();
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, LEDGER_HEADER.length).clearContent();
  var rows = [];
  dbAll_().forEach(function (b) {
    if (b.paid_at) rows.push(ledgerRow_(b, 'sale', b.payment_id ? 'カード' : '現金など'));
    if (b.refunded_at && Number(b.refund) > 0) rows.push(ledgerRow_(b, 'refund'));
  });
  rows.sort(function (a, c) { return String(a[2]) < String(c[2]) ? -1 : 1; });
  if (rows.length) sh.getRange(2, 1, rows.length, LEDGER_HEADER.length).setValues(rows);
  console.log('売上台帳を作り直しました（' + rows.length + ' 行）。');
}

/** Square から決済手数料を読んで、台帳の空欄を埋める（手数料は支払いの少しあとに決まる） */
function fillLedgerFees_(month) {
  var sh = ledgerSheet_();
  var v = sh.getDataRange().getValues();
  for (var i = 1; i < v.length; i++) {
    if (v[i][1] !== '売上' || v[i][10] !== '' || !v[i][11] || String(v[i][2]).slice(0, 7) !== month) continue;
    try {
      var pay = squareFetch_('get', '/payments/' + encodeURIComponent(v[i][11])).payment || {};
      var fee = (pay.processing_fee || []).reduce(function (t, f) { return t + Number(f.amount_money && f.amount_money.amount || 0); }, 0);
      if (fee > 0) sh.getRange(i + 1, 11).setValue(fee);
    } catch (e) {
      console.log('手数料を読めませんでした：' + v[i][4]);
    }
  }
}

/** 月の集計：売上・返金・手数料と、講師ごとの担当件数・売上。month は yyyy-MM */
function monthlyReport_(month) {
  fillLedgerFees_(month);
  var v = ledgerSheet_().getDataRange().getValues().slice(1).filter(function (r) { return String(r[2]).slice(0, 7) === month; });
  var sales = 0, refunds = 0, fees = 0, cash = 0;
  v.forEach(function (r) {
    if (r[1] === '売上') { sales += Number(r[9]); fees += Number(r[10] || 0); if (r[8] !== 'カード') cash += Number(r[9]); }
    else refunds += -Number(r[9]);
  });
  // 講師ごと：その月にレッスンをした確定済みの予約（2人で担当したガイドは件数1ずつ、売上は半分ずつ）
  var per = {};
  dbAll_().forEach(function (b) {
    if (b.status !== 'PAID' || String(b.date).slice(0, 7) !== month) return;
    var ids = String(b.staff || '').split(',').map(function (x) { return x.trim(); }).filter(String);
    ids.forEach(function (id) {
      per[id] = per[id] || { count: 0, people: 0, sales: 0 };
      per[id].count++; per[id].people += Number(b.people); per[id].sales += Number(b.total) / ids.length;
    });
  });
  var names = {};
  staffList_(true).forEach(function (st) { names[st.id] = st.name; });
  var staffRows = Object.keys(per).sort().map(function (id) {
    return [names[id] || id, per[id].count, per[id].people, Math.round(per[id].sales)];
  });
  return { month: month, sales: sales, refunds: refunds, net: sales - refunds, fees: fees, cash: cash, staff: staffRows };
}

/** 集計を「月次集計」シートに書き、LINEで知らせる */
function sendMonthlyReport_(month) {
  var r = monthlyReport_(month);
  var sh = getSheet_(CONFIG.SHEET_MONTHLY, ['集計日時', '月', '売上', '返金', '差し引き', '決済手数料（分かった分）', 'うち現金など', '講師', '担当件数', '生徒数', '担当した予約の売上']);
  var t = stamp_(new Date());
  sh.appendRow([t, month, r.sales, r.refunds, r.net, r.fees, r.cash, '', '', '', '']);
  r.staff.forEach(function (x) { sh.appendRow([t, month, '', '', '', '', '', x[0], x[1], x[2], x[3]]); });
  var lines = ['【' + month.replace('-', '年') + '月の集計】',
    '売上 ' + yen_(r.sales) + '（うち現金など ' + yen_(r.cash) + '）',
    '返金 ' + yen_(r.refunds),
    '差し引き ' + yen_(r.net),
    '決済手数料 ' + yen_(r.fees) + '（Squareで分かった分）', ''];
  lines.push(r.staff.length ? '講師ごと（レッスンをした件数・生徒数・担当した予約の売上）' : 'この月のレッスンはありませんでした。');
  r.staff.forEach(function (x) { lines.push('・' + x[0] + '：' + x[1] + '件・' + x[2] + '名・' + yen_(x[3])); });
  lines.push('');
  lines.push('明細はスプレッドシートの「売上台帳」と「月次集計」にあります。');
  notify_(lines.join('\n'));
}

/** メニューから：月を指定して集計をLINEに送る */
function menuMonthly() {
  var ui = SpreadsheetApp.getUi();
  var last = Utilities.formatDate(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1), CONFIG.TZ, 'yyyy-MM');
  var res = ui.prompt('月の集計', '集計する月を入力してください（例：' + last + '）\n空欄のまま OK を押すと、先月の集計を送ります。', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  var m = res.getResponseText().trim().replace(/\//g, '-') || last;
  if (!/^\d{4}-\d{2}$/.test(m)) { ui.alert('月は 2027-01 のように入力してください。'); return; }
  sendMonthlyReport_(m);
  ui.alert(m + ' の集計をLINEに送り、「月次集計」シートに書きました。');
}

// ============================================================
//  設定の日に使う関数
// ============================================================
/** ① 最初に1回：シートを作り、管理用キーと自動実行（10分おき・毎日）を設定する */
/** 最初に1回実行して、メール・カレンダー・ドライブ・外部接続の権限を許可する */
function authorize() {
  MailApp.getRemainingDailyQuota();
  CalendarApp.getDefaultCalendar();
  DriveApp.createFolder('予約システム_権限テスト').setTrashed(true); // ドライブに書き込めるかまで確かめる
  DocumentApp.getActiveDocument && DocumentApp;
  UrlFetchApp;
  console.log('権限の許可ができました。今日あと ' + MailApp.getRemainingDailyQuota() + ' 通メールを送れます。');
}

function setup() {
  authorize();
  var bs = bookSheet_();
  if (!bs.getProtections(SpreadsheetApp.ProtectionType.SHEET).length) {
    bs.protect().setDescription('予約システムが使うシートです。列の追加・並べ替えはしないでください').setWarningOnly(true);
  }
  getSheet_(CONFIG.SHEET_ERR, ['日時', '内容']);
  ledgerSheet_();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName(CONFIG.SHEET_STAFF)) {
    var sh = ss.insertSheet(CONFIG.SHEET_STAFF);
    sh.appendRow(STAFF_HEADER);
    // 担当できるレッスンに ○。ガイドは、スクリプトプロパティ CLOSED_PROGRAMS で受付を止めている
    sh.appendRow(['tanaka', '田中', '', '○', '', '', '○', '', '○', '', '○']);
    sh.appendRow(['watanabe', '渡辺', '', '', '○', '○', '', '○', '○', '', '']);
    sh.appendRow(['kikuta', '菊田', '', '○', '', '', '', '', '○', '', '']);
    sh.appendRow(['sano', '佐野', '', '○', '', '', '', '', '○', '', '']);
    sh.setFrozenRows(1);
    console.log('シート「講師」を作りました。続けて setupCalendars を実行すると、講師ごとのカレンダーを作ります。');
  }
  staffHeader_(ss.getSheetByName(CONFIG.SHEET_STAFF));

  var sp = PropertiesService.getScriptProperties();
  if (!sp.getProperty('ADMIN_KEY')) sp.setProperty('ADMIN_KEY', randomKey_());
  // 以前の初期値（英語のスタンダードを停止）のままなら、英語のスタンダードの受付を始める
  if (String(sp.getProperty('CLOSED_EN') || '').replace(/\s/g, '') === 'std3,std6') {
    sp.setProperty('CLOSED_EN', 'none');
    console.log('英語のスタンダードレッスンの受付を始めました（CLOSED_EN を none にしました）。');
  }
  Object.keys(CLOSED_DEFAULTS).forEach(function (k) { if (sp.getProperty(k) === null) sp.setProperty(k, CLOSED_DEFAULTS[k]); });
  if (sp.getProperty('CAL_MODE') === null) sp.setProperty('CAL_MODE', 'work');
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(10).create();
  var rh = Number(props0_().ROSTER_HOUR || 18);
  ScriptApp.newTrigger('eveningRoster').timeBased().atHour(rh).everyDays(1).inTimezone(CONFIG.TZ).create();
  ScriptApp.newTrigger('dailyDigest').timeBased().atHour(7).everyDays(1).inTimezone(CONFIG.TZ).create();
  console.log('設定が完了しました。自動実行：10分おき（tick）、毎日' + rh + '時（eveningRoster）、毎朝7時（dailyDigest・DAILY_DIGEST=on のときだけ送信）');
  console.log('この自動実行とメール送信は「' + Session.getEffectiveUser().getEmail() + '」の権限で動きます。スクールのアカウントになっているか確認してください。');
  checkConfig();
}

/** 設定の確認：足りない設定・カレンダー・講師の役割を表示 */
function checkConfig() {
  var p = props0_();
  var miss = ['LINE_CHANNEL_TOKEN', 'LINE_TO', 'WEBAPP_URL', 'SITE_URL', 'SQUARE_LOCATION_ID'].filter(function (k) { return !p[k]; });
  if (!p.SQUARE_ACCESS_TOKEN && !p.SQUARE_OAUTH_REFRESH) miss.push('SQUARE_ACCESS_TOKEN または Square OAuth 連携');
  console.log(miss.length ? '未設定：' + miss.join('、') : '必須の設定はそろっています。');
  console.log(String(p.CAL_MODE || 'work').toLowerCase() !== 'off'
    ? 'カレンダー：講師が「勤務」「午前」「午後」の予定を入れた日だけ予約できます。'
    : 'カレンダー：講師が予定（休み）を入れた時間以外は予約できます。');
  var cl = closedList_('CLOSED_PROGRAMS'), ce = closedList_('CLOSED_EN');
  if (cl.length || ce.length) console.log('受付を止めているもの：' + cl.concat(ce.map(function (x) { return x + '（英語）'; })).join('、'));
  var staff = staffList_();
  staff.forEach(function (s) {
    var cal = s.calendarId ? CalendarApp.getCalendarById(s.calendarId) : null;
    console.log('講師 ' + s.name + '：カレンダー ' + (cal ? '「' + cal.getName() + '」OK' : s.calendarId ? '見つからない（共有と編集権限を確認）' : '未設定（いつでも空きとして扱う）') +
      ' / 担当：' + ROLE_COLS.filter(function (r) { return s.roles[r]; }).join(',') + (s.english ? ' / 英語OK' : ''));
  });
  Object.keys(PROGRAMS).forEach(function (id) {
    PROGRAMS[id].need.forEach(function (role) {
      if (!staff.some(function (s) { return s.roles[role]; })) console.log('注意：' + PROGRAMS[id].name.ja + ' の「' + role + '」を担当できる講師がいません');
    });
  });
  console.log('予約一覧（校長用）：' + adminListUrl_());
}

function testLine() {
  notify_('【テスト】予約システムからのテストです。このメッセージが届いていれば、LINEの設定は完了です。');
  console.log('LINEにテストメッセージを送りました');
}

function testSquare() {
  var p = props0_();
  console.log('接続先：' + (squareHost_().indexOf('sandbox') > 0 ? 'テスト環境（sandbox）' : '本番'));
  var loc = squareFetch_('get', '/locations/' + encodeURIComponent(p.SQUARE_LOCATION_ID));
  console.log('Square 店舗：' + (loc.location && loc.location.name) + '（通貨 ' + (loc.location && loc.location.currency) + '）');
}

function showLocations() {
  var r = squareFetch_('get', '/locations');
  (r.locations || []).forEach(function (l) { console.log(l.name + '：' + l.id + '（' + l.status + '）'); });
}

/** 指定日の空き状況をログに表示（例：showAvailability('std3', '2027-01-15')） */
function showAvailability(programId, ymd) {
  programId = typeof programId === 'string' ? programId : 'std3';
  ymd = typeof ymd === 'string' ? ymd : addDays_(ymd_(new Date()), 2);
  var av = availability_(programId, ymd, ymd, 'ja');
  PROGRAMS[programId].slots.forEach(function (s, i) {
    console.log(ymd + ' ' + s.join('〜') + '：' + (av[ymd][i] ? '空き（' + staffNames_(av[ymd][i].join(',')) + '）' : '×'));
  });
}

/** 今日送れるメールの残りが少ないとき、LINEで知らせる */
function checkMailQuota_() {
  var left = MailApp.getRemainingDailyQuota();
  if (left < 20) notify_('【注意】今日送れるメールの残りが ' + left + ' 通です。残りが0になると、お客様へのメールが明日まで送れません。制作担当に連絡してください。');
}

/** 予約台帳のコピーを毎晩1つ作り、14日分を残す（コピーも本人だけが見られる設定のまま） */
function backupSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var name = '予約システム_バックアップ';
  var it = DriveApp.getFoldersByName(name);
  var folder = it.hasNext() ? it.next() : DriveApp.createFolder(name);
  DriveApp.getFileById(ss.getId()).makeCopy(ss.getName() + '_' + ymd_(new Date()), folder);
  var files = [];
  var fi = folder.getFiles();
  while (fi.hasNext()) files.push(fi.next());
  files.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  files.slice(14).forEach(function (x) { x.setTrashed(true); });
}

function sendRosterFor(ymd) {
  if (typeof ymd !== 'string') ymd = ymd_(new Date());
  var list = lessonsOn_(ymd);
  if (!list.length) { console.log('その日のレッスンはありません'); return; }
  var url = makeRosterPdf_(ymd, list);
  notify_('【サイン用名簿】' + jpDate_(ymd) + '\n' + url);
}

/** メニューから：日にちを聞いて、その日の名簿をLINEに送る（結果を画面に出す） */
function menuRoster() {
  var ui = SpreadsheetApp.getUi();
  var tomorrow = ymd_(new Date(Date.now() + 86400000));
  var r = ui.prompt('名簿をLINEに送る', 'レッスンの日にちを入力してください（例：' + tomorrow + '）\n空欄のまま OK を押すと、明日の名簿を送ります。', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var ymd = r.getResponseText().trim().replace(/\//g, '-') || tomorrow;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) { ui.alert('日にちは 2027-01-15 のように入力してください。'); return; }
  var n = lessonsOn_(ymd).length;
  if (!n) { ui.alert(ymd + ' のレッスン（承認済み・確定）はありません。名簿は送っていません。'); return; }
  sendRosterFor(ymd);
  ui.alert(ymd + ' の名簿（' + n + '件）をLINEに送りました。');
}

function showLineQuota() {
  var res = UrlFetchApp.fetch(CONFIG.LINE_QUOTA_URL, { headers: { 'Authorization': 'Bearer ' + props0_().LINE_CHANNEL_TOKEN }, muteHttpExceptions: true });
  console.log('今月の送信数：' + res.getContentText());
}

function stopAll() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  console.log('自動実行をすべて停止しました。再開するときは setup を実行してください。');
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('予約システム')
    .addItem('LINEにテストを送る', 'testLine')
    .addItem('名簿をLINEに送る（日にちを指定）', 'menuRoster')
    .addItem('月の集計をLINEに送る（月を指定）', 'menuMonthly')
    .addItem('設定を確認する', 'checkConfig')
    .addSeparator()
    .addItem('自動実行を設定し直す（初期設定）', 'setup')
    .addItem('自動実行を止める（シーズンオフ）', 'stopAll')
    .addItem('売上台帳を作り直す', 'rebuildLedger')
    .addToUi();
}

// ============================================================
//  共通
// ============================================================
function handleError_(e, quiet) {
  var msg = (e && e.message) ? e.message : String(e);
  console.error(msg);
  try { getSheet_(CONFIG.SHEET_ERR, ['日時', '内容']).appendRow([new Date(), msg]); } catch (ignore) {}
  if (quiet) return;
  var sp = PropertiesService.getScriptProperties();
  var today = ymd_(new Date());
  if (sp.getProperty('LAST_ERROR_NOTICE') === today) return;
  sp.setProperty('LAST_ERROR_NOTICE', today);
  try { notify_('【予約システムのエラー】\n自動の処理が止まっている可能性があります。制作担当に連絡してください。\n\n内容：' + msg.slice(0, 300)); } catch (ignore) {}
}

function safe_(f) { try { f(); } catch (e) { handleError_(e); } }

function html_(inner, id, key) {
  var script = id ? '<div id="ask" class="box" hidden><b id="askt"></b><button id="yes">はい、実行する</button><button class="sub" id="no">やめる</button></div>' +
    '<script>var A=null;function go(a,label){A=a;document.getElementById("askt").textContent=label+"。よろしいですか？";var k=document.getElementById("ask");k.hidden=false;k.scrollIntoView({behavior:"smooth"});}' +
    'document.getElementById("no").onclick=function(){document.getElementById("ask").hidden=true;};' +
    'document.getElementById("yes").onclick=function(){var r=document.getElementById(A==="approve_add"?"addn":"reason");document.getElementById("ask").hidden=true;' +
    'document.querySelectorAll("button").forEach(function(b){b.disabled=true});document.getElementById("out").textContent="処理しています…";' +
    'google.script.run.withSuccessHandler(function(t){document.getElementById("out").textContent=t;document.getElementById("again").hidden=false})' +
    '.withFailureHandler(function(e){document.getElementById("out").textContent="失敗しました："+e.message;document.querySelectorAll("button").forEach(function(b){b.disabled=false})})' +
    '.adminAction(' + JSON.stringify(id) + ',' + JSON.stringify(key) + ',A,r?r.value:"")};</script>' : '';
  var css = '<style>body{font-family:-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;margin:0;padding:16px;background:#f4f9ff;color:#1c2a4a;font-size:17px;line-height:1.6}' +
    'h1{font-size:22px;margin:4px 0 12px}.card,.box,.row{background:#fff;border:1px solid #d9e6f5;border-radius:14px;padding:14px;margin:0 0 14px;display:block}' +
    'button{display:block;width:100%;font-size:19px;font-weight:700;padding:16px;border-radius:14px;border:0;margin:8px 0 2px;color:#fff;background:#1f5fd6}' +
    'button.ng{background:#d9480f}button.sub{background:#5b6b8c}button:disabled{opacity:.5}select{font-size:17px;width:100%;padding:10px;margin:8px 0;border-radius:10px}' +
    '.hint{font-size:14px;color:#4f5d7a;margin:0 0 12px}#out{font-weight:700;white-space:pre-wrap;color:#0b7a3b}.small{font-size:15px}#ask{border:2px solid #d9480f}' +
    '[hidden]{display:none!important}.row{text-decoration:none;color:inherit}.row span{display:block;font-size:15px}.row em{font-style:normal;font-size:14px;font-weight:700;color:#1f5fd6}.row em.st-PENDING{color:#d9480f}.done{color:#0b7a3b;font-weight:700}</style>';
  var out = HtmlService.createHtmlOutput('<!DOCTYPE html><html><head><meta charset="utf-8">' + css + '</head><body>' + inner +
    (id ? '<p id="out" aria-live="polite"></p><p id="again" hidden><a href="' + esc_(adminUrlRaw_(id, key)) + '" target="_top">画面を更新する</a></p>' : '') + script + '</body></html>');
  if (out.setTitle) out.setTitle('予約の管理｜' + CONFIG.SCHOOL_NAME);
  if (out.addMetaTag) out.addMetaTag('viewport', 'width=device-width, initial-scale=1');
  return out;
}

function btn_(action, label, hint, cls) {
  return '<button class="' + cls + '" onclick="go(\'' + action + '\',' + esc_(JSON.stringify(label)) + ')">' + esc_(label) + '</button><p class="hint">' + esc_(hint) + '</p>';
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function adminUrl_(b) { return adminUrlRaw_(b.id, b.atoken); }
function adminUrlRaw_(id, key) { return (props0_().WEBAPP_URL || '') + '?p=a&id=' + encodeURIComponent(id) + '&k=' + encodeURIComponent(key); }
function adminListUrl_() { var p = props0_(); return (p.WEBAPP_URL || '') + '?p=list&k=' + encodeURIComponent(p.ADMIN_KEY || ''); }
function siteUrl_(L) {
  var base = props0_().SITE_URL || 'https://niseko-moiwa.jp/snowboard-school/';
  if (base.slice(-1) !== '/') base += '/';
  return base + ({ en: '', ja: 'ja/', zh: 'zh/' }[L] || '');
}
function customerUrl_(b) { return siteUrl_(b.ui_lang || 'ja') + 'mybooking.html?id=' + encodeURIComponent(b.id) + '&t=' + encodeURIComponent(b.token); }

function clearAvailCache_(ymd) {
  var c = CacheService.getScriptCache();
  var month = String(ymd).slice(0, 7);
  var keys = [];
  Object.keys(PROGRAMS).forEach(function (id) { ['ja', 'en'].forEach(function (l) { keys.push('av_' + id + '_' + l + '_' + month); }); });
  c.removeAll(keys);
}

function props0_() { var p = PropertiesService.getScriptProperties().getProperties(); Object.keys(p).forEach(function (k) { p[k] = String(p[k]).trim(); }); return p; }
function newId_(ymd) {
  var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var u = Utilities.getUuid().replace(/-/g, '');
  var s = '';
  for (var i = 0; i < 4; i++) s += chars[parseInt(u.substr(i * 2, 2), 16) % chars.length];
  return 'NM' + ymd.slice(2).replace(/-/g, '') + '-' + s;
}
function randomKey_() { return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''); }
function clean_(s, max) { return String(s === undefined || s === null ? '' : s).replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').trim().slice(0, max); }
/** = + - @ で始まる入力が、シートで数式として動かないようにする */
function cell_(v) { return /^[=+\-@]/.test(v) ? "'" + v : v; }
function esc_(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function yen_(n) { return '¥' + Number(n || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
function truthy_(x) { return x === true || String(x).toUpperCase() === 'TRUE'; }
function appendNote_(a, b) { return (a ? a + ' / ' : '') + stamp_(new Date()) + ' ' + b; }
function ymd_(d) { return Utilities.formatDate(d, CONFIG.TZ, 'yyyy-MM-dd'); }
function stamp_(d) { return Utilities.formatDate(d, CONFIG.TZ, 'yyyy-MM-dd HH:mm'); }
function parseStamp_(s) { return new Date(String(s).replace(' ', 'T') + ':00+09:00'); }
function toDate_(ymd, hm) { return new Date(ymd + 'T' + hm + ':00+09:00'); }
function addDays_(ymd, n) { var d = new Date(ymd + 'T12:00:00+09:00'); d = new Date(d.getTime() + n * 86400000); return ymd_(d); }
function daysInMonth_(ym) { var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)); return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function jpDate_(ymd) {
  var d = toDate_(ymd, '12:00');
  var wd = ['日', '月', '火', '水', '木', '金', '土'][new Date(d.getTime() + 9 * 3600000).getUTCDay()];
  return Number(ymd.slice(5, 7)) + '月' + Number(ymd.slice(8, 10)) + '日（' + wd + '）';
}
