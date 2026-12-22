# NISEKO MOIWA SNOWBOARD SCHOOL

更新日：2026年12月23日（予約ページを練習用の予約システムに接続）

ニセコモイワスキーリゾートで営業する、JSBA公認スノーボードスクールのウェブサイトと予約システムです。

**デモ:** https://umeda-1173.github.io/niseko-moiwa-snowboard-school/
（予約ページは予約システムにつないでいないデモ表示です。送信しても予約にはなりません）

| PC | スマホ | 予約ページ |
|---|---|---|
| ![PC](screenshots/desktop.jpg) | ![スマホ](screenshots/mobile.jpg) | ![予約ページ](screenshots/booking.jpg) |

## 概要

- 英語（`/`）・日本語（`/ja/`）・中国語（`/zh/`）の3言語。言語ごとに静的なHTMLを用意し、ページ同士は hreflang でつないでいます
- スキー場の公式サイト（WordPress）のサブディレクトリに置けるよう、外部のビルドやサーバーに依存しない構成
- 予約は「空き状況を見てリクエスト → スクールが承認 → 決済リンクで支払い → 確定」の承認制
- 予約画面はページを移動せずにダイアログで開き、3ステップ（コース・日程 → 参加者情報 → 同意）で入力

## 予約システム

Google Apps Script を予約の受付・管理に使っています。

- 予約ページ（`docs/book.html`）から空き状況の取得とリクエストの送信
- カレンダーには日ごとに「あと何件予約できるか」を表示（空いている講師の数から計算。英語のレッスンは英語対応の講師で数える）
- 講師ごとの Google カレンダーで休みを管理し、予約が入った枠は自動で埋まる
- 新しいリクエストは LINE（Messaging API）で校長に通知。LINE のボタンから承認・お断り
- 承認すると Square の決済リンクを作り、お客様にメールで送付。支払いを確認すると予約確定
- お客様はメールのリンクから予約の確認・キャンセルができ、キャンセル料は規約に沿って自動計算
- 予約時の同意（規約・キャンセルポリシー・保険加入など）を記録し、確定メールに電子同意書として添付
- 前日の夕方に、翌日の受付用名簿（PDF）を自動で作って LINE に送信

鍵やトークンはコードに含めず、Apps Script のスクリプトプロパティで管理しています。

## 構成

```
docs/                 公開するサイト（GitHub Pages）
  index.html          トップ（英語）
  terms.html          利用規約
  book.html           予約ページ
  mybooking.html      予約の確認・キャンセル
  ja/  zh/            日本語・中国語
  guide/              予約が入ってからの流れ（校長向けの説明ページ）
  assets/css/         style.css（サイト全体） / booking.css（予約ページ）
  assets/js/          site.js / booking.js / mybooking.js / booking-strings.js / config.js
gas/                  予約システム（Google Apps Script）
screenshots/
```

## 使用技術

HTML / CSS / JavaScript（ライブラリなし）、Google Apps Script、Google カレンダー・スプレッドシート、LINE Messaging API、Square API

## 備考

このリポジトリのサイトは確認・紹介用のため、検索エンジンに表示されない設定にしています。
