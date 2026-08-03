# PEAR Presentation Agent

PEAR Runtime の **Plan → Execute → Assess → Replan** を、プレゼンテーション制作で確認するリファレンスアプリです。

目的・対象者・発表時間からアウトラインと制作 DAG を作り、スライド編集、進捗更新、再計画、発表までを一つの durable Execution Session で扱います。観客画面と発表者画面は分離され、発表者ノートや PEAR の内部状態は観客画面へ表示されません。

## 現在の範囲

- プレゼンテーション一覧と新規作成
- 目的、対象者、発表時間、補足、任意のスライド枚数
- Gemini によるアウトライン生成と、構成確認後の本文・ノート生成
- API key がない場合の手動作成
- スライドの追加、削除と Undo、ドラッグ・ボタン・キーボードでの並べ替え
- タイトル、箇条書き本文、発表者ノートの編集と D1 自動保存
- PEAR 制作ステップの開始、完了確認、進捗表示
- 制約・構成変更からの confirm-mode 部分再計画
- 独立した観客画面と発表者画面、タブ間のスライド同期

Gemini Live によるリアルタイム発表支援は次のマイルストーンです。

## 必要なもの

- Node.js 22 以上
- pnpm
- Cloudflare アカウントと Wrangler（リモートへデプロイする場合）
- Gemini API key（AI 生成・再計画を使う場合のみ）

このプロジェクトは `@pear-agent/*` の `0.1.0-beta.1` を固定して使用します。

## ローカル起動

```bash
pnpm install
cp .env.example .env
cp .dev.vars.example .dev.vars
```

`.dev.vars` を編集します。

```dotenv
# ローカル開発専用。デプロイ先では使用しないでください。
PEAR_INSECURE_ALLOW_ALL=true

# AI生成と再計画を使う場合に設定します。
GEMINI_API_KEY=
```

起動します。

```bash
pnpm dev
```

- Web: `http://localhost:5173`
- Worker: `http://localhost:8787`

初回起動時に Wrangler がローカル D1 migration の適用確認を表示します。AI key が空でも「手動で作成」から編集・保存・発表を確認できます。

## デモ手順

1. 一覧で「新規作成」を選ぶ
2. 目的、対象者、発表時間、補足を入力する
3. Gemini key がある場合は「AIでアウトラインを作成」、ない場合は「手動で作成」を選ぶ
4. アウトラインを編集し、必要ならスライドを追加・並べ替える
5. 「本文ドラフトを生成」または「構成を確定して制作へ」を選ぶ
6. 中央の 16:9 キャンバスでタイトル、本文、発表者ノートを編集する
7. 右側の制作ステップを開始し、確認後に完了する
8. 制約を変更した場合は保存完了後に「再計画を提案」を選び、差分を確認して適用する
9. 「観客画面を開く」で観客用タブを開き、「発表へ進む」で発表者画面へ移動する
10. 発表者画面の「次へ」または矢印キーで進み、観客画面との同期を確認する

発表ショートカット:

- 次へ: `Space` / `→` / `PageDown`
- 前へ: `←` / `PageUp`
- 最初・最後: `Home` / `End`
- 終了: `Escape`

## 構成

```text
src/
├── app/                    # Library、Brief、Outline、Editor、Audience、Presenter
├── domain/                 # Presentation schema、Domain instructions、制作 DAG
├── worker/                 # PEAR Worker、Gemini draft generator、Replan runtime
└── pear.config.ts          # アプリ識別子、locale、API origin、demo actor
migrations/                 # PEAR Runtime の D1 baseline
wrangler.jsonc              # D1、R2、Durable Object、Workflow bindings
```

永続化の流れ:

- draft のアウトライン: Plan Artifact の `normalizedInput`
- 制作開始後のデッキ: Execution Session の normalized input
- 制作進捗・制約変更・アウトライン変更: typed Runtime/Domain events
- raw source bytes: R2
- durable state と event log: D1

Presentation 固有の状態テーブルは追加せず、PEAR Runtime の Plan Artifact と Execution Session を利用します。

## 検証

```bash
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm build
```

## Cloudflare へデプロイ

`wrangler.jsonc` の D1 `database_id` と R2 bucket を実際のリモートリソースへ置き換えてください。`local-pear-presentation-agent` はローカル開発用の placeholder です。

デプロイ先では `PEAR_INSECURE_ALLOW_ALL` を設定しないでください。現在の Worker は認証未設定時に deny-all となるため、公開前に host 側の authorization policy を実装してください。

```bash
pnpm db:migrate:remote
pnpm deploy
```

## ライセンス

MIT
