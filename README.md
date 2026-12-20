# LINEで、メニューとよくある質問に自動で答え、予約をスプレッドシートに記録する（見本アプリ）

[![日本語](https://img.shields.io/badge/%E6%97%A5%E6%9C%AC%E8%AA%9E-0969da?style=for-the-badge)](./README.md) [![English](https://img.shields.io/badge/English-57606a?style=for-the-badge)](./README.en.md)

## これは何か

お店のLINE公式アカウントに届いたメッセージに、**メニュー・よくある質問（FAQ）を自動で答え**、**予約はボタンで日付 → 時間 → 人数と選んでもらってスプレッドシートに記録** する仕組みです（Google Apps Script ＋ LINE Messaging API）。
「同じ質問にLINEで何度も答えている」という小さなお店に向けた見本で、架空の「カフェ〇〇（架空）」で作っています。メニューとFAQはスプレッドシートで管理するので、お店の方がコードを触らずに直せます。

返事はすべて **応答メッセージ（Reply API）** なので、LINEの無料プランの通数を使いません。

| よくある質問に即答・答えられないものは折り返し | ボタンで予約（日付 → 時間 → 人数 → 確認） |
|---|---|
| <img src="docs/screenshots/1-faq.png" width="360" alt="駐車場の質問に即答し、貸切の相談は折り返しにしたトーク画面"> | <img src="docs/screenshots/2-reservation.png" width="360" alt="ボタンで日付・時間・人数を選んで予約番号が出たトーク画面"> |

「予約」シート（名前やLINEのIDは残さない）と、「要対応」シート（電話番号は `***` に伏せる）：

<img src="docs/screenshots/3-sheet.png" width="560" alt="予約シートに予約番号・日付・時間・人数が記録された画面"><br>
<img src="docs/screenshots/4-handoff.png" width="360" alt="要対応シートに電話番号を伏せた問い合わせが記録された画面">

## 誰向けか

- 営業時間・駐車場・支払い方法などの同じ質問に、LINEで毎日答えているお店
- 電話や紙で受けている予約を、スプレッドシートにまとめたいお店

## できること

1. **メニュー**：「メニュー」と送るか、下のメニューの「メニュー」を押すと、「メニュー」シートの内容をカテゴリごとに返す
2. **よくある質問**：「駐車場ありますか」のような文から、「FAQ」シートのキーワードで答えを探して返す。全角・半角や大文字・小文字の違いは気にしない
3. **予約**：日付（定休日を除く7日先まで）→ 時間（埋まった枠と、30分以内の枠は出さない）→ 人数（1〜4名）→ 確認、とボタンで選んでもらい、「予約」シートに予約番号つきで記録する
4. **答えられない質問**：「スタッフから折り返します」と返し、「要対応」シートに残す（電話番号・メールアドレスは `***` に伏せる）
5. **下のメニュー（リッチメニュー）**：メニュー・予約する・よくある質問の3つのボタン（画像は `assets/richmenu.png`）

定休日・予約の時間・1枠の上限の組数・何日先まで受けるかは「設定」シートで変えられます。

## やらないこと

- **プッシュ送信（お店から一方的に送るメッセージ）はしません。** 無料プランの通数を使うためです。
- 名前・電話番号・LINEのユーザーIDは **シートに残しません**。予約で受け取るのは日付・時間・人数だけです。
- 予約の変更・キャンセルは自動では受けず、スタッフが対応します（FAQで案内します）。
- AIでの自動回答は入れていません。アレルギーや予約の確定など、間違えると困る内容を、決めた答え以外で返さないためです（AIを使う作品は [01](https://github.com/hrn-dev-work/portfolio-ai-mail-triage-gas) にあります）。
- **データはすべて架空**です。お店の名前・メニュー・価格・FAQは実在しません。

## 仕組み

```mermaid
flowchart LR
    U[お客さんのLINE] -->|メッセージ・ボタン| L[LINEのサーバー]
    L -->|Webhook| G[Apps Script<br>Webアプリ doPost]
    S[設定・メニュー・FAQシート] --> G
    G -->|予約の途中の状態 30分| C[キャッシュ]
    G -->|予約を記録| R[予約シート]
    G -->|答えられない質問 伏せ字| Q[要対応シート]
    G -->|Reply API 応答メッセージ| L
    L --> U
```

## 料金（2026年12月にLINEヤフーの公式ページで確認）

| プラン | 月額（税別） | 無料メッセージ通数 |
|---|---|---|
| コミュニケーションプラン | 0円 | 200通 |
| ライトプラン | 5,000円 | 5,000通 |
| スタンダードプラン | 15,000円 | 30,000通（超えた分は従量課金） |

**応答メッセージ（Reply API）は通数に数えません。** このボットはお客さんへの返事だけなので、無料のコミュニケーションプランのまま使えます。お知らせの一斉配信やプッシュ送信は通数に数えます。Apps Script も無料の範囲で動きます。最新の料金は [LINE公式アカウントの料金プラン](https://www.lycbiz.com/jp/service/line-official-account/plan/) で確認してください。

## 安全のための工夫

| 工夫 | 理由 |
|---|---|
| チャネルアクセストークンはスクリプトプロパティ `LINE_CHANNEL_ACCESS_TOKEN` に置く | コード・シート・GitHubにトークンを残さない |
| WebアプリのURLは人に見せない（README・画像に載せない） | URLを知っている人しか、Webhookを送れないようにする |
| 宛先のボット（`destination`）を確かめる（スクリプトプロパティ `LINE_BOT_USER_ID` を入れたとき） | 別のボット宛てのリクエストを無視する |
| 予約で受け取るのは日付・時間・人数だけ。ユーザーIDはハッシュにして、30分だけキャッシュに置く | 個人情報をシートに残さない |
| 答えられない質問は「スタッフから折り返します」と返し、「要対応」シートへ（電話番号・メールは伏せ字） | 自動で答えられないものを、人に確実に引き継ぐ |
| ボタンから届いた日付・時間・人数を、受け取ったあとにもう一度確かめる | 定休日や上限を超える人数など、書き換えられた値で予約させない |
| 予約を書く直前に、ロックをかけて予約シートを読み直す | 同時に2人が押しても、1枠の上限を超えない |
| 同じイベント（`webhookEventId`）が2回届いたら、2回目は何もしない | LINEの再送で、返事や予約が二重にならない |
| エラーがあってもLINEには「OK」を返し、ログにだけ残す（トークンは書かない） | 再送が繰り返されないように |

**正直に書いておくこと**：Apps Script の Webアプリは、リクエストのヘッダーを読めません。そのため、LINE公式がすすめる **署名（`x-line-signature`）の検証ができません**。見本ではURLを秘密にすることと宛先の確認で補っています。お店で長く使うときは、署名を検証できる Cloud Run や Cloud Functions を間に置く構成をご提案します。

## テスト

[![test](https://github.com/hrn-dev-work/portfolio-line-bot-gas/actions/workflows/test.yml/badge.svg)](https://github.com/hrn-dev-work/portfolio-line-bot-gas/actions/workflows/test.yml) [![secret-audit](https://github.com/hrn-dev-work/portfolio-line-bot-gas/actions/workflows/secret-audit.yml/badge.svg)](https://github.com/hrn-dev-work/portfolio-line-bot-gas/actions/workflows/secret-audit.yml)

```bash
npm test
```

シート・LINE・キャッシュに触らない部分（`src/Logic.gs`）を、Node.jsで45件テストしています。LINEには送らず、受信イベントは作り物（`sample/events.json`）を使います。時刻は「2026年12月20日（日）10時」に固定しています。

- メニュー：カテゴリごとの表示、全角の「ＭＥＮＵ」、0件のとき
- FAQ：キーワードで探す、大文字・小文字、2つ当たったとき、「予約を変更したい」で予約を始めないこと、当たらないときの引き継ぎと伏せ字
- 予約の枠：定休日を除く、当日の30分後ちょうど（境界）、受付が終わった日、上限ちょうど（3組）と1組少ないとき、キャンセルは数えない、空きが無いとき
- 予約の流れ：日付 → 時間 → 人数 → 確認 → 予約番号、途中でやめる、古いボタン、確認中に埋まったとき
- 二重処理と改ざん：同じ「予約する」を2回、同じイベントが2回、定休日や9名が送られてきたとき
- LINEの決まり：ボタンの文字20文字・ボタン13個まで、プッシュ送信を使っていないこと
- 予約シートの行に名前やユーザーIDが入らないこと

## 動かし方

**準備（LINE）**

1. [LINE公式アカウント](https://entry.line.biz/start/jp/) を無料で作る（作品用のLINEアカウントで。アカウント名は架空の店名）
2. [LINE Official Account Manager](https://manager.line.biz/) の「設定」→「Messaging API」で、Messaging API を使えるようにする
3. 同じく「設定」→「応答設定」で、**応答メッセージをオフ** にする（オンのままだと、自動の返事が二重に出ます）。Webhookのオンは、URLを保存したあと（手順10）でないとできません
4. [LINE Developers](https://developers.line.biz/console/) でチャネルを開き、「Messaging API設定」で **チャネルアクセストークン（長期）** を発行する

**準備（Google）**

5. 新しいGoogleスプレッドシートを作り、「拡張機能」→「Apps Script」を開く
6. `src/Logic.gs`、`src/Main.gs`、`src/SampleData.gs` を同じ名前のファイルとして貼り付け、`appsscript.json` も置き換える（「プロジェクトの設定」で「appsscript.json をエディタで表示する」をオン）
7. スプレッドシートを再読み込みし、メニュー「LINEボット」→「① シートを作る」（初回は権限の確認が出ます）
8. Apps Script の「プロジェクトの設定」→「スクリプト プロパティ」に、`LINE_CHANNEL_ACCESS_TOKEN` として手順4のトークンを入れる。トークンはチャットやコードに書かない

**公開とWebhookの設定**

9. Apps Script の「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」、次のユーザーとして実行「自分」、アクセスできるユーザー「全員」でデプロイし、ウェブアプリのURLをコピーする
10. LINE Official Account Manager の「設定」→「Messaging API」→「Webhook URL」に貼って保存し、「応答設定」で **Webhookをオン** にする（LINE Developers の「Messaging API設定」から設定してもよい）
11. スマホでアカウントを友だち追加し、「メニュー」「駐車場ありますか」「予約」と送ってみる

**下のメニュー（リッチメニュー）**

12. LINE Official Account Manager の「リッチメニュー」→「作成」→ テンプレートで横3つ（小）を選び、画像に `assets/richmenu.png` をアップロード
13. A・B・C のアクションを「テキスト」にし、それぞれ `メニュー`、`予約`、`よくある質問` を入れて保存

**コードを直したとき**

- 「デプロイ」→「デプロイを管理」→ 鉛筆のマーク → バージョン「新バージョン」→「デプロイ」。こうするとURLが変わらないので、Webhookの設定はそのままで済みます（「新しいデプロイ」にするとURLが変わります）

**テスト**

```bash
npm ci
npm test
npm run lint
npm run format:check
```

**clasp で開発する場合**

```bash
npm install -g @google/clasp
clasp login
cp .clasp.json.example .clasp.json   # scriptId を書き換える
clasp push
```

## 上限と注意（2026年12月時点）

- 1回の返事で送れる吹き出しは5つまで、ボタン（クイックリプライ）は13個まで、ボタンの文字は20文字までです。コードでこの範囲に収めています。
- 予約の途中の状態は30分で消えます。30分以上たってからボタンを押すと、日付から選び直しになります。
- QRコードを公開すると、知らない人からもメッセージが届きます。お試しの予約は架空の内容で行ってください。

## 使った技術

Google Apps Script（V8。Webアプリ、SpreadsheetApp、UrlFetchApp、PropertiesService、CacheService、LockService）/ LINE Messaging API（Reply API、クイックリプライ、ポストバック）/ clasp / Node.js 22（テスト）/ Prettier 3・ESLint 10 / GitHub Actions

## 主なファイル

| ファイル | 役割 |
|---|---|
| `src/Logic.gs` | 返事の組み立て・FAQ検索・予約の枠と流れ（テストする部分） |
| `src/Main.gs` | Webhookの受け口・LINEへの返事・シートとキャッシュ |
| `src/SampleData.gs` | 架空のメニューとFAQ |
| `assets/richmenu.png` | 下のメニューの画像（2500×843） |
| `sample/events.json` | テスト用のLINEの受信イベント（作り物） |
| `test/run.js` | テスト |

エージェント（AI）向けのメモは英語のみです（`CONTEXT.md`、`docs/agents/`）。

---

データはすべて架空です。作成：HRN（ポートフォリオ用のサンプル）
