# TechnoTUT Wiki

wiki.technotut.net を MediaWiki 1.44 (PHP + MariaDB) から置き換える、Cloudflare Workers 上の wiki です。

- `src/` React フロントエンド
- `worker/` API と HTML 配信 (Hono)。記事・履歴・利用者は D1、画像は R2
- `shared/wikitext.ts` wikitext → HTML (許可リスト方式のサニタイズ込み)。テンプレート `{{ }}` は未対応
- `migrations/` D1 スキーマ

## 開発

    npm install
    npm run db:local
    npm run dev
    npm test

## 設定

`ALLOW_SIGNUP` を `"false"` にするとアカウント作成を停止できます。

## 自動デプロイ

`main` に push すると GitHub Actions がテスト、D1 マイグレーション、デプロイを順に行います。
リポジトリの Secret に `CLOUDFLARE_API_TOKEN` が必要です (権限: Workers Scripts 編集、D1 編集、Workers R2 Storage 編集)。
マイグレーションはデプロイより先に適用されるため、稼働中の版でも動く後方互換な変更にしてください。
