# Tomosche セットアップ・公開手順

## フォルダ構成

```
public/            … 公開するファイル（HTML / CSS / JS / 画像）。Firebase Hosting はここだけを公開する
  js/api.js        … Firebase の初期化と Firestore の読み書き（設定はここ1か所）
  js/auth-guard.js … LINE ログイン → Firebase サインイン（サインイン済みなら Cloud Functions を省略）
  js/config.js     … バージョン、LIFF ID（ドメインごとに切り替え）
functions/         … Cloud Functions（ログイン用の verifyLineToken だけ。東京リージョン）
firestore.rules    … セキュリティルール
firestore.indexes.json … 検索用インデックス
firebase.json      … Firebase の設定（Hosting / Functions / Firestore）
```

## データ設計

| コレクション | 内容 | 読める人 |
|---|---|---|
| users/{uid} | 名前・アイコン（ログイン時に Cloud Functions が保存） | 本人と友達 |
| invites/{招待コード} | QR / 招待リンク用。持ち主の名前・アイコン | コードを知っている人 |
| friendRequests/{送信者_受信者} | 友達申請。pending → approved / rejected | 当事者 |
| friendships/{小さいUID_大きいUID} | 友達関係（2人で1件） | 当事者 |
| friendEvents/{自動ID} | 2人の約束の記録。pending → approved / rejected、approved → cancelled | 当事者 |
| events/{自動ID} | 自分だけの予定 | 本人 |
| feedback/{uid_年-月-日} | フィードバック（1日1件） | 管理者のみ（コンソール） |

## 1. 準備（最初の1回だけ）

1. Node.js（LTS 版）をインストールする：https://nodejs.org/
2. PowerShell で Firebase CLI をインストールしてログインする
   ```
   npm install -g firebase-tools
   firebase login
   ```
3. Cloud Functions の部品をインストールする
   ```
   cd C:\development\claudeProject1\functions
   npm install
   ```
4. `functions\.env` というファイルを作り、LINE ログインチャネルのチャネルIDを書く
   （LINE Developers → 該当チャネル →「チャネル基本設定」の「チャネルID」。Git には含まれません）
   ```
   LINE_CHANNEL_ID=1234567890
   ```

## 2. テスト用 LIFF アプリを作る

1. LINE Developers で、本番と**同じ LINE ログインチャネル**に LIFF アプリを追加する
   - エンドポイントURL：`https://tomoche.web.app/`（最後の `/` まで。サイトの一番上を指定する）
   - Scope：`openid` と `profile` にチェック
   - 「shareTargetPicker」を ON（友達への招待送信で使う）
2. できた LIFF ID を `public/js/config.js` の `TEST_LIFF_ID` に入れる

## 3. 公開（テスト環境 = tomoche.web.app）

```
cd C:\development\claudeProject1
firebase deploy --only firestore:rules,firestore:indexes
firebase deploy --only functions:verifyLineToken
firebase deploy --only hosting
```

- PowerShell では `firebase` が実行ポリシーで止まるため `firebase.cmd` と打つ
- us-central1 に古い関数が残っている間は、`--only functions` だと削除確認で止まるので
  `--only functions:verifyLineToken` と関数名まで指定する
- インデックスの作成には数分かかります（その間は一部の画面でエラーになります）
- テストデータは移行しません。Firebase コンソールの Firestore から、古い
  friendships / friendRequests / friendEvents / events / calendarShares を削除してください

## 4. 本番切り替え

1. Firebase コンソール → Hosting →「カスタムドメインを追加」で `tomosche.com` を追加し、表示される DNS 設定をドメイン管理会社で行う
2. LINE Developers で本番 LIFF アプリのエンドポイントURLを `https://tomosche.com/` に変更
3. 動作確認ができたら Render を停止
4. 古い関数（us-central1 の verifyLineTokenV2 / addFriendV2 / sendFriendEvent / saveMySchedule / submitFeedback / healthCheck）を削除する
   （Firebase コンソール → Functions で各関数の「︙」→ 削除、または `firebase.cmd functions:delete 関数名 --region us-central1`）
