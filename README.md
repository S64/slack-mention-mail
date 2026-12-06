# slack-mention-mail

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/S64/slack-mention-mail)

Slack Events API のイベントを Cloudflare Queue 経由でメール通知する Cloudflare Worker です。

mention だけでなく、DM、参加 public channel の投稿、参加 private channel の投稿を設定で個別に有効化できます。人間の投稿とほかの Bot の投稿を別々に許可でき、自分自身の Bot の投稿は常に除外します。

## 構成

```text
Slack Events API
  ↓
Worker: 署名検証、trigger判定、allowlist、正規化
  ↓
Cloudflare Queue
  ├─ retry
  └─ Dead Letter Queue
          ↓
Worker: queue consumer
  ↓
Cloudflare Email Sending
```

- Worker は Slack API を呼びません。`SLACK_BOT_TOKEN` は不要です。
- メール送信は Cloudflare Email Sending の `send_email` binding を使います。
- Queue への保存が成功するまで Slack へ ack を返しません。
- メール送信は at-least-once です。重複の可能性はあります。

## ブラウザでデプロイ

エンドユーザーはローカル CLI やエディタを使わず、GitHub/GitLab と Cloudflare、Slack の Web UI だけで設定できます。

### 前提

- Cloudflare アカウント
- Cloudflare DNS で管理している送信元ドメイン
- Cloudflare Email Sending で onboard 済みの送信元ドメイン
- 検証済みの送信先メールアドレス
- Slack アプリを作成・インストールできる権限
- 公開されたこのリポジトリ、または自分の公開 fork

Cloudflare Email Sending は現行ドキュメントで Beta です。Workers Free で送れるのは、アカウントで検証済みの destination address だけです。Workers Paid と sending domain を使う場合は、任意の宛先へ送信できます。

### 1. Slack アプリを作成する

1. [Slack のアプリ一覧](https://api.slack.com/apps)で **Create New App** を選び、**From a manifest** で作成します。
2. workspace を選び、このリポジトリの `slack-app-manifest.yml` の内容を貼り付けます。
3. アプリを作成し、**Install App** から workspace にインストールします。
4. **Basic Information > App Credentials** で次を確認します。
   - `SLACK_APP_ID`: App ID
   - `SLACK_SIGNING_SECRET`: Signing Secret
5. **OAuth & Permissions** の Bot User OAuth Token を使って、公式の [`auth.test`](https://docs.slack.dev/reference/methods/auth.test) を **Call generator** から実行します。レスポンスの次を確認します。
   - `team_id` → `SLACK_TEAM_ID`
   - `bot_id` → `SLACK_BOT_ID`
   - `user_id` → `SLACK_BOT_USER_ID`

Bot User OAuth Token は ID 確認のためだけに使います。Worker、Cloudflare、このリポジトリには登録しません。

manifest は `app_mention` だけを購読する最小構成です。`request_url` には、Slack の manifest 検証を通すための仮 URL `https://replace-with-your-worker-url.test/slack/events` を入れています。`.test` はテスト用の予約 TLD です。デプロイ後に、この URL を実際の Worker URL へ置き換えてください。ほかの trigger を使う場合は、後述の scope と bot event を Slack の Web UI で追加してください。

#### Slack SDK で事前検証する

`@slack/web-api` の `apps.manifest.validate` を使うと、manifest を貼り付ける前に Slack の現行スキーマで検証できます。[Configuration Token](https://api.slack.com/authentication/config-tokens) を発行し、環境変数に設定してください。

```sh
SLACK_APP_CONFIGURATION_TOKEN=xoxe.xoxp-... pnpm validate:manifest:slack
```

PowerShell では次のように実行します。

```powershell
$env:SLACK_APP_CONFIGURATION_TOKEN="xoxe.xoxp-..."
pnpm validate:manifest:slack
```

Configuration Token は12時間で期限切れになります。token をリポジトリに保存しないでください。期限切れの場合は再発行します。CI では token を使わず、YAML 構文と配布条件だけを検査します。

### 2. Cloudflare にデプロイする

1. README 先頭の **Deploy to Cloudflare** ボタンを開きます。
2. 案内に従って、自分の GitHub/GitLab アカウントへのリポジトリ複製、Worker 名、resource 名を設定します。
3. 設定画面で、空になっているすべての variable に値を入力します。
4. secret の `SLACK_SIGNING_SECRET` に、Slack アプリの Signing Secret を入力します。
5. Queue と DLQ が binding として表示され、自動作成されることを確認してデプロイします。
6. 完了後、Worker の URL を控えます。

```text
https://slack-mention-mail.YOUR-SUBDOMAIN.workers.dev
```

Worker 名を変更した場合は、URL の Worker 名も読み替えてください。`YOUR-SUBDOMAIN` は自分の workers.dev サブドメインに置き換えます。

#### Queue / DLQ 名を変更する場合

`DEAD_LETTER_QUEUE` は、Deploy ボタンで DLQ を provisioning するための binding です。Worker のコードからは使用しません。

Deploy ボタンの設定画面で DLQ 名を変更した場合は、生成されたリポジトリの `wrangler.jsonc` で、consumer の `dead_letter_queue` も同じ名前に更新して push してください。Deploy ボタンは producer の queue 名を更新しますが、consumer の `dead_letter_queue` は自動更新しません。

```jsonc
"queues": {
  "producers": [
    { "binding": "NOTIFICATION_QUEUE", "queue": "my-notifications" },
    { "binding": "DEAD_LETTER_QUEUE", "queue": "my-dlq" }
  ],
  "consumers": [
    {
      "queue": "my-notifications",
      "dead_letter_queue": "my-dlq"
    }
  ]
}
```

同じ Cloudflare アカウントに複数のインスタンスをデプロイする場合は、Queue と DLQ の名前をインスタンスごとに変えてください。

### 3. Slack の Request URL を設定する

1. Slack アプリの **Event Subscriptions** を開きます。manifest により Events と `app_mention` の購読は有効になっています。
2. **Request URL** の仮 URL を、次の実際の Worker URL に置き換えます。

```text
https://slack-mention-mail.YOUR-SUBDOMAIN.workers.dev/slack/events
```

3. 保存し、Slack の URL verification が成功して **Verified** と表示されることを確認します。
4. `app_mention` 以外の trigger を使う場合は、必要な bot event を追加して保存します。
5. channel 系 trigger を使う channel には、Slack 上で Bot を招待します。
6. Worker 側の `ENABLED_TRIGGERS` と、Slack 側の event subscription を一致させます。

### 4. 動作を確認する

対象 channel で Bot にメンションし、`EMAIL_TO` にメールが届くことを確認します。DM、public channel、private channel を有効にした場合は、それぞれも確認します。

## 必須設定

この Worker にはデフォルト設定も fallback もありません。次の値をすべて明示してください。空文字、未設定、不正値は設定エラーです。

| 名前                     | 種別     | 内容                                         |
| ------------------------ | -------- | -------------------------------------------- |
| `SLACK_SIGNING_SECRET`   | secret   | Slack アプリの Signing Secret                |
| `SLACK_APP_ID`           | variable | Slack アプリの App ID                        |
| `SLACK_TEAM_ID`          | variable | 対象 workspace の Team ID                    |
| `SLACK_BOT_ID`           | variable | 自分自身の Bot ID                            |
| `SLACK_BOT_USER_ID`      | variable | 自分自身の Bot User ID                       |
| `ENABLED_TRIGGERS`       | variable | 有効化する trigger                           |
| `ALLOWED_CHANNEL_IDS`    | variable | channel 系 trigger の対象                    |
| `ALLOWED_USER_IDS`       | variable | 人間の送信者の対象                           |
| `ALLOWED_BOT_IDS`        | variable | ほかの Bot の対象                            |
| `EMAIL_FROM`             | variable | onboard 済みドメインの送信元アドレス         |
| `EMAIL_TO`               | variable | 送信先アドレス。複数はカンマ区切り、50件まで |
| `EMAIL_SUBJECT_TEMPLATE` | variable | Mustache 形式の件名テンプレート              |
| `EMAIL_BODY_TEMPLATE`    | variable | Mustache 形式の本文テンプレート              |

設定が不足している間、Worker は `500` を返します。Queue consumer も設定エラーでは ack しません。

### 設定例

mention のみを通知する例です。

```dotenv
SLACK_SIGNING_SECRET=...
SLACK_APP_ID=A01234567
SLACK_TEAM_ID=T01234567
SLACK_BOT_ID=B01234567
SLACK_BOT_USER_ID=U01234567
ENABLED_TRIGGERS=app_mention
ALLOWED_CHANNEL_IDS=*
ALLOWED_USER_IDS=*
ALLOWED_BOT_IDS=none
EMAIL_FROM=notify@your-domain.test
EMAIL_TO=recipient@example.test
EMAIL_SUBJECT_TEMPLATE=[Slack] {{trigger}} {{channelId}}
EMAIL_BODY_TEMPLATE="[{{trigger}}] {{channelId}}\n\n{{text}}\n{{#truncated}}[truncated to 16000 characters]{{/truncated}}"
```

ほかの Bot も通知する例です。

```dotenv
ALLOWED_BOT_IDS=*
```

特定の Bot だけを通知する例です。

```dotenv
ALLOWED_BOT_IDS=B0123AAAA,B0123BBBB
```

DM だけを通知する例です。

```dotenv
ENABLED_TRIGGERS=dm
ALLOWED_CHANNEL_IDS=none
ALLOWED_USER_IDS=*
ALLOWED_BOT_IDS=none
```

## trigger と Slack アプリの設定

`ENABLED_TRIGGERS` には、次をカンマ区切りで指定します。

| 値                        | 対象                            | scope                      | bot event          |
| ------------------------- | ------------------------------- | -------------------------- | ------------------ |
| `app_mention`             | Bot へのメンション              | `app_mentions:read`        | `app_mention`      |
| `dm`                      | Bot への DM                     | `im:history`, `chat:write` | `message.im`       |
| `public_channel_message`  | 参加 public channel の通常投稿  | `channels:history`         | `message.channels` |
| `private_channel_message` | 参加 private channel の通常投稿 | `groups:history`           | `message.groups`   |

空、未知の値、重複はエラーです。使わない trigger の scope と event は追加しないでください。

DM を使う場合は、Slack アプリの **App Home** で **Messages tab** も有効にします。Bot への DM を送れるようにし、`message.im` を購読してください。`chat:write` は Worker が Slack に投稿するためではなく、Slack の Messages tab を有効にするために追加します。

scope を追加・変更した場合は、Slack アプリの **OAuth & Permissions** で **Reinstall to Workspace** を実行してください。再インストールするまで、新しい scope は有効になりません。

ほかの Bot の投稿も、同じ message event と scope で届きます。追加の scope は不要です。この Worker の用途以外で Slack の履歴読み取りや投稿も行う場合は、そのための scope を別途設定してください。

## メールテンプレート

件名と本文は [Mustache](https://github.com/janl/mustache.js) のテンプレートで生成します。Mustache はロジックレスのテンプレートエンジンで、Worker 上で任意のコードを実行しません。

### プレースホルダー

| 名前         | 内容                                                                     |
| ------------ | ------------------------------------------------------------------------ |
| `trigger`    | `app_mention`、`dm`、`public_channel_message`、`private_channel_message` |
| `senderType` | `user` または `bot`                                                      |
| `teamId`     | Slack の Team ID                                                         |
| `channelId`  | Slack の channel ID                                                      |
| `userId`     | 人間の投稿者の user ID。ない場合は空                                     |
| `botId`      | Bot の ID。ない場合は空                                                  |
| `ts`         | Slack のメッセージ timestamp                                             |
| `threadTs`   | thread の timestamp。ない場合は空                                        |
| `eventId`    | Slack の event ID                                                        |
| `messageKey` | `teamId:channelId:ts` 形式のメッセージキー                               |
| `eventTime`  | Slack の event time                                                      |
| `text`       | Slack 本文。16,000 文字を超える場合は切り詰め済み                        |
| `truncated`  | 本文を切り詰めた場合は `true`                                            |

未定義のプレースホルダー、partial、区切り文字変更は設定エラーです。

### optional な値

`userId`、`botId`、`threadTs`、`truncated` は Mustache の section で、値がある場合だけ出力できます。

```text
{{#userId}}User: {{userId}}
{{/userId}}
{{#botId}}Bot: {{botId}}
{{/botId}}
{{#threadTs}}Thread: {{threadTs}}
{{/threadTs}}
{{#truncated}}[truncated to 16000 characters]{{/truncated}}
```

### 件名と本文

- 件名テンプレートには改行を入れられません。レンダリング後の CR/LF は空白に置き換えます。
- 本文は text/plain です。HTML エスケープは行いません。
- 本文テンプレートでは前後の改行も使えます。
- 改行は実際の改行、`\n`、`\r\n` のいずれでも指定できます。設定画面が単一行入力の場合は `\n` を使ってください。Base64 は不要です。
- リテラルの `\n` を本文に入れる場合は `\\n` と記述します。

```dotenv
EMAIL_SUBJECT_TEMPLATE=[Slack] {{trigger}} {{channelId}}
EMAIL_BODY_TEMPLATE="[{{trigger}}] {{channelId}}\n\n{{text}}\n{{#truncated}}[truncated to 16000 characters]{{/truncated}}"
```

## allowlist

3つの allowlist は、次のいずれかです。

```text
*       すべて許可
none    すべて不許可
ID,...  指定したIDのみ許可
```

空文字、`*` や `none` と ID の混在、空要素、重複 ID はエラーです。

ID は Slack の ID 形式で指定します。channel は `C...` または `G...`、user は `U...` または `W...`、Bot は `B...` です。

- `ALLOWED_USER_IDS` は人間の投稿に適用します。
- `ALLOWED_BOT_IDS` はほかの Bot の投稿に適用します。
- `ALLOWED_CHANNEL_IDS` は mention と channel 投稿に適用します。DM には適用しません。
- channel 系 trigger を有効にする場合、`ALLOWED_CHANNEL_IDS=none` は設定エラーです。
- DM のみを有効にする場合は、`ALLOWED_CHANNEL_IDS=none` を指定します。
- `ALLOWED_USER_IDS=none` と `ALLOWED_BOT_IDS=none` の組み合わせは設定エラーです。

自分自身の Bot は、allowlist の評価より先に無条件で除外します。したがって、`ALLOWED_BOT_IDS=*` でも自分自身の投稿は通知されません。

## Cloudflare Email Sending の設定

1. 送信元ドメインを Cloudflare DNS で管理します。
2. Cloudflare ダッシュボードで Email Service の Email Sending を開き、送信元ドメインを onboard します。
3. 送信先アドレスを destination address として追加し、検証メールを完了します。
4. `EMAIL_FROM` に onboard 済みドメインのアドレスを設定します。
5. `EMAIL_TO` に検証済みの送信先アドレスを設定します。

Worker の `send_email` binding には、デフォルトで送信先の制限を付けていません。コード側で `EMAIL_TO` を固定しています。手動運用でさらに制限したい場合は、Wrangler の `send_email` binding に `allowed_sender_addresses` と `allowed_destination_addresses` を設定できます。

## 通知されるもの

- 有効化した trigger に一致する投稿
- `ALLOWED_USER_IDS` で許可された人間の投稿
- `ALLOWED_BOT_IDS` で許可された、自分以外の Bot の投稿
- `ALLOWED_CHANNEL_IDS` で許可された channel の投稿

Bot 投稿には `user` がない場合があるため、メールでは `bot_id` を使って送信者を表示します。

## 通知されないもの

- 自分自身の Bot の投稿
- 無効化した trigger
- allowlist 外の送信者・channel
- `message_changed`、`message_deleted`、参加・退出などのシステムイベント
- mention と channel message の両方が有効な場合の、channel message 側の重複経路

mention の重複経路は、channel message の本文に `<@SLACK_BOT_USER_ID>` が含まれる場合に除外します。mention は `app_mention` 側で通知します。

## 本文の扱い

- メールは text/plain のみで、`EMAIL_BODY_TEMPLATE` で整形します。
- Slack 本文は 16,000 文字までです。
- 切り詰めた場合は、メール本文に `[truncated to 16000 characters]` と表示します。
- ログには Slack 本文、署名、secret を出しません。

## 信頼性と制限

- 配送は at-least-once です。Slack や Queue の retry、Worker の異常終了により、重複メールの可能性があります。
- Cloudflare Email Sending には、送信冪等化の仕組みを確認できていません。
- 初期版では D1 による重複排除を行いません。正規化イベントには将来のための `messageKey` を持たせています。
- Queue 保存に失敗した場合は `503` を返し、Slack の retry に任せます。
- Email 送信に失敗した場合は Queue で retry し、上限後に DLQ へ移します。
- DLQ に consumer がない場合、メッセージは4日で削除されます。保持期間内に確認・再処理してください。
- Slack アプリ側の event subscription と Worker 側の `ENABLED_TRIGGERS` は自動同期しません。設定漏れは staging の E2E で確認してください。

## ローカル開発

開発者向けです。エンドユーザーのデプロイには不要です。リポジトリのテキストファイルは LF です。Windows では `.editorconfig` 対応エディタを使ってください。

Linux / macOS では次を実行します。

```sh
cp local.dev.vars.example .dev.vars
```

Windows PowerShell では次を実行します。

```powershell
Copy-Item local.dev.vars.example .dev.vars
```

その後に依存関係を入れて起動します。

```sh
pnpm install
pnpm dev
```

PowerShell でも開発できます。CI と同じ Linux 環境が必要な場合は WSL2 を利用できます。

`.dev.vars` には必須設定をすべて記入します。`.dev.vars` は Git に含めません。`.dev.vars.example` は Deploy ボタン用の secret 宣言なので、ローカル開発では `local.dev.vars.example` を使います。

ローカルでは Email binding が simulation され、実メールは送信されません。実際の Slack と Cloudflare Email を使う確認は staging で行います。

## テスト

```sh
pnpm test
pnpm test:coverage
pnpm typecheck
pnpm lint
pnpm format:check
pnpm check:distribution
```

`pnpm check:distribution` は Git の追跡対象だけを検査します。Git リポジトリ内で実行してください。manifest については、YAML 構文、`.test` の置換必須 URL、`app_mention` の購読といった配布条件を検査します。Slack の現行スキーマ検証は `pnpm validate:manifest:slack` で行います。

CI ではデプロイの dry-run も実行します。

```sh
pnpm exec wrangler deploy --dry-run
```

coverage は lines、functions、branches、statements のすべてで90%以上を必須にしています。

`worker-configuration.d.ts` は Wrangler が生成する runtime/binding 型で、Git では ignore します。`pnpm typecheck` はこのファイルを生成してから型検査します。binding 変更後に型だけ更新する場合は `pnpm generate-types` を実行してください。

## ファイル構成

```text
src/
├─ index.ts          # fetch / queue
├─ config.ts         # 必須設定の検証
├─ slack.ts          # 署名検証、envelope、trigger分類
├─ notification.ts   # 自己除外、送信者判定、allowlist、正規化
├─ mail.ts           # メール生成、Email Sending
├─ template.ts       # Mustache テンプレート検証、改行正規化
├─ consumer.ts       # Queue consumer、ack / retry
├─ domain.ts         # 共有型と Zod schema
├─ env.ts            # binding 型
├─ errors.ts         # エラー情報
└─ log.ts            # 構造化ログ

test/
├─ unit/
├─ integration/
├─ fixtures/
└─ helpers/

scripts/
├─ check-distribution.mjs      # 配布物の検査
└─ validate-slack-manifest.mjs # Slack SDK による公式検証

vitest.config.ts          # Workers テスト
local.dev.vars.example    # ローカル開発用の全設定
.dev.vars.example         # Deploy ボタン用の secret 宣言
worker-configuration.d.ts # 生成された runtime/binding 型（Gitignore）
.gitattributes            # LF 固定
.editorconfig             # 文字コード・改行・インデント設定
```

## 謝辞

本プロジェクトの初期バージョンは、"[Eola](https://s64.jp/eola/)"（[Muse Spark 1.3](https://research.meta.ai/blog/introducing-muse-spark-1-3)で稼働する [Muse エージェント](https://about.fb.com/news/2026/09/introducing-muse-personal-ai-agent/)）がアイデアと設計の整理を担い、実装は [OpenCode v2](https://github.com/anomalyco/opencode/releases/tag/v2.4.4) を介して、[Amazon Ergo 1.0](https://www.aboutamazon.com/amazon-ergo)が行いました。両エージェントに感謝します。
