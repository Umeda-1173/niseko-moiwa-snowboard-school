// 予約システム（Google Apps Script）の接続先　※いまは制作担当の練習用（Squareはテスト環境）。本番前に差し替え、testMode を false にする
// ウェブアプリを公開したら、api を「…/exec」で終わるURLに書き換える。XXXX のままだとデモ表示になり、送信されない
window.NMSS_CONFIG = {
  api: 'https://script.google.com/macros/s/AKfycbyuO1yusKtclpYZxgjTAVWciVevgZpNO0ETs3zaBPBNqEbjBXSt9WU-WaXsypV4YvUzsg/exec',
  testMode: false, // true のあいだ、予約画面の上に「テスト中」と表示する（練習用の予約システムにつないでいるとき）
  turnstileSiteKey: '' // 迷惑送信対策に Cloudflare Turnstile を使う場合だけ入れる
};
