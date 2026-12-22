// 予約システム（Google Apps Script）の接続先
// ウェブアプリを公開したら、api を「…/exec」で終わるURLに書き換える。XXXX のままだとデモ表示になり、送信されない
window.NMSS_CONFIG = {
  api: 'https://script.google.com/macros/s/XXXX/exec',
  turnstileSiteKey: '' // 迷惑送信対策に Cloudflare Turnstile を使う場合だけ入れる
};
