# AGENTS.md — AIエージェント向けガイド

このリポジトリで作業するAIエージェント向けの指示書です。
一般的な開発の進め方は `doc/DEVELOPMENT.md` を参照してください。
このファイルには「Cloudflareへ構築して」と頼まれたときの手順を置きます。

## 構成（Cloudflare版）

- フロントエンド: リポジトリ直下の Vite + React SPA（ビルド成果物 `dist` を Cloudflare Pages へ）
- API: `workers/` の Hono アプリ（Cloudflare Workers）。設定は `workers/wrangler.toml`
  - D1 データベース: binding `DB`（マイグレーションは `workers/migrations/`）
  - R2 バケット: binding `UPLOADS`（アップロード画像の保存先）
  - `[vars]`: `GOOGLE_CLIENT_ID` / `SYSTEM_ADMIN_EMAILS` / `ADMIN_ENABLED` / `SIMPLE_AUTH_MODE`
  - シークレット: `SIMPLE_AUTH_ADMIN_PASSWORD`（簡易認証モード用。`wrangler secret` で登録）

## 「Cloudflareへ構築して」と頼まれたら

いきなり構築を始めず、まず下記のヒアリングを行ってから手順に進むこと。

### 1. ヒアリング（対話で進める）

質問は一度に全部を並べず、1〜2問ずつ対話で聞き、答えを確認しながら進めること。

1. **Cloudflareアカウントの有無** — 持っていない場合はアカウント作成から案内する。
2. **公開URL** — `workers.dev`（および `pages.dev`）のままでよいか、独自ドメインを使うか。
   独自ドメインの場合は、そのドメインのDNSがCloudflareで管理されていることが前提。
3. **管理者のGoogleメールアドレス** — `SYSTEM_ADMIN_EMAILS` に登録するアドレス。
4. **認証方式** — Google認証（通常モード）か、簡易認証モードか。
   - 通常モード: Google Cloud側でOAuthクライアントを作成する手順が要る（下記ステップ参照）。
   - 簡易認証モード: 管理者パスワード方式。設定は簡単だが**一般開放向けではない**（「簡易認証モードについて」参照）。
     一般開放する予定がある場合は通常モードを勧めること。
5. **デザインのカスタマイズ** — 見た目を変えたい希望があるか。
   - このリポジトリはフォークして使うことができ、フォークした側はデザインを自由に変更できる。
     構築の案内の際にも、その利点をユーザーに伝えること。
   - デザイン変更の希望がある場合は、カスタマイズ方法をまとめた `doc/CSS.md` を案内し、
     ユーザーの希望に沿って変更を手伝うこと。

### 2. 秘密情報の扱い（厳守）

- **パスワード・APIトークン・クライアントシークレットを、チャットに書かせない・書かない。**
- Cloudflareへのログインは `wrangler login` のブラウザ承認フローを使う（ユーザーが自分のブラウザで承認する）。
- シークレットは `wrangler secret put <名前>` の対話入力で渡す。コマンドライン引数やファイル、チャットに値を書かない。
- `wrangler.toml` の `[vars]` に秘密情報を書かない。公開してよい値（クライアントID等）だけを置く。

### 3. 構築ステップ

`workers/` ディレクトリで作業する。

1. **ログイン確認**: `npx wrangler login`（未ログイン時）→ `npx wrangler whoami` でアカウントを確認。
2. **D1データベース作成**: `npx wrangler d1 create airapj-spike`
   → 発行された `database_id` を `wrangler.toml` の `[[d1_databases]]` に反映する。
3. **R2バケット作成**: `npx wrangler r2 bucket create airapj-spike-uploads`
   （`wrangler.toml` の `bucket_name` と一致させる）。
4. **設定値の実値化**（下記「仮値の置き換え」参照）:
   - `GOOGLE_CLIENT_ID`: 通常モードでは実値に置き換える。
   - `SYSTEM_ADMIN_EMAILS`: ヒアリングで聞いた管理者メールアドレスに置き換える。
   - `ADMIN_ENABLED`: 通常は `"true"`。
   - 簡易認証モードの場合: `SIMPLE_AUTH_MODE` を `"true"` にし、
     `npx wrangler secret put SIMPLE_AUTH_ADMIN_PASSWORD` で管理者パスワードを登録する。
5. **マイグレーション適用**: `npx wrangler d1 migrations apply airapj-spike --remote`
6. **Workerのデプロイ**: `npx wrangler deploy`
7. **フロントエンドのビルドとデプロイ**:
   - リポジトリ直下で `npm install` → `npm run build`（`dist` が生成される）。
   - `dist` を Cloudflare Pages へデプロイする（Pagesプロジェクト作成／Git連携、または `npx wrangler pages deploy dist`）。
   - フロントからAPI（Worker）へ届くよう、公開URLの割り当てを確認する。
8. **ヘルスチェック**:
   - `GET /api/background` が 200 を返すこと（一覧取得は認証不要）。
   - 通常モード: 管理者アカウントのGoogle IDトークンで `POST /api/auth/verify` が `role: "system_admin"` を返すこと。
   - 簡易認証モード: 管理者パスワードで `POST /api/auth/verify` が `role: "system_admin"` を返すこと。
   - 管理系エンドポイントが、認証なしでは 401、権限なしでは 403 になること。

### 仮値の置き換え（重要）

`workers/wrangler.toml` には検証用の仮値が入っている。本番構築では**必ず実値に置き換える**こと。

- `database_id = "00000000-0000-0000-0000-000000000000"` — 仮値。手順2で作成したD1の実IDに置き換える。
- `GOOGLE_CLIENT_ID = "spike-test-client-id"` — テスト用。通常モードではGoogle Cloudで発行した実クライアントIDに置き換える。
- `SYSTEM_ADMIN_EMAILS = "Admin@Example.com"` — 検証用。ヒアリングで聞いた実際の管理者アドレスに置き換える。

## 簡易認証モードについて

簡易認証モードは、Google認証の設定が重いライトユーザー向けに用意した**簡易管理者アクセス**です。

- 有効化条件: `SIMPLE_AUTH_MODE = "true"` かつ secret `SIMPLE_AUTH_ADMIN_PASSWORD` が登録されていること。
  どちらか欠けると簡易経路は開かない（フェイルクローズ）。
- 仕組み: Bearerトークンとして管理者パスワードを提示すると `system_admin` として扱う
  （実装は `workers/src/auth.ts` の簡易認証モードセクション）。
- **前提条件: 簡易認証モードは「本番で一般開放するときに機能制御をクローズする前提」のモードであり、一般開放向けではありません。**
  一般開放時は `SIMPLE_AUTH_MODE` を無効化（未設定または `"false"`）し、管理系機能はGoogle認証でのみ開く状態に戻すこと。
- パスワードは推測されにくいものをユーザー自身に決めてもらい、`wrangler secret put` の対話入力で登録する。
  チャットや `wrangler.toml` に書かせない・書かない。
