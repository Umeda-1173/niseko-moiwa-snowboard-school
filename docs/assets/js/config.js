// 予約システム（Google Apps Script）の接続先　※いまは制作担当の練習用（Squareはテスト環境）。本番前に差し替える
// ウェブアプリを公開したら、api を「…/exec」で終わるURLに書き換える。XXXX のままだとデモ表示になり、送信されない
window.NMSS_CONFIG = {
  api: 'https://script.google.com/macros/s/AKfycbzvLNa8laLCL__yGqX3C88RTpvHMMi_Ve3PKxkibQNQGhVk-AzXB38jjawX4rX-YbZ0/exec',
  turnstileSiteKey: '' // 迷惑送信対策に Cloudflare Turnstile を使う場合だけ入れる
};
