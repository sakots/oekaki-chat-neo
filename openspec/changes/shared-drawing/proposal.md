# Proposal

## Why

自分で立てたサーバーのURLを共有し、同じ部屋に集まった人がブラウザで同じ絵を描けるようにする。まず描画の同期を固め、会話はその上に載せる（`room-chat`）。

## What Changes

- 部屋ごとのURLを作り、表示名を入れて入室する画面を追加
- 色と太さを選べるペンと消しゴムで、同じキャンバスに同時に描く機能を追加
- 途中入室・リロード・再接続のときに、現在の絵へ同期する機能を追加
- 画面とWebSocketを同じオリジンから配信するサーバーを追加

## Capabilities

### New Capabilities

- `room`: 部屋のURL、入室、接続状態、部屋の寿命と人数の上限
- `drawing`: ペンと消しゴム、線の同期、途中参加と再接続での復元

### Modified Capabilities

なし

## Impact

- 新規のTypeScriptプロジェクト（`src/shared`・`src/server`・`src/client`・`test`）
- 実行時の依存は `ws` のみ。開発時の依存は `esbuild`・`typescript` と型定義
