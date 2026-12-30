// 予約システム（スクールのGoogle Apps Script）の接続先。変更は制作担当が行います
window.NMSS_CONFIG = {
  api: 'https://script.google.com/macros/s/AKfycbyuO1yusKtclpYZxgjTAVWciVevgZpNO0ETs3zaBPBNqEbjBXSt9WU-WaXsypV4YvUzsg/exec',
  testMode: false, // true のあいだ、予約画面の上に「テスト中」と表示する（練習用の予約システムにつないでいるとき）
  turnstileSiteKey: '' // 迷惑送信対策に Cloudflare Turnstile を使う場合だけ入れる
};
