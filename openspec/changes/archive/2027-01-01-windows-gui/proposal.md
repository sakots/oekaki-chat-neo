# Proposal

## Why

Windowsで動かすには、コマンドで部品を入れ、`.env` を手で書き、端末で起動する必要がある。コマンドに慣れない人は、自分のサーバーを立てられない。

## What Changes

- ダブルクリックで開く `start-windows.cmd` と、起動・停止・設定・公開URL・記録を扱う管理ウィンドウを加える
- 部品を入れることとビルドは、起動のときに自動で行う
- サーバーは、別のプロセスから指示されても、保存してから終わる

## Capabilities

### New Capabilities

- `launcher`: 管理ウィンドウ

### Modified Capabilities

なし

## Impact

- `build` は、pnpmが入っていなくても動くように、`node --run` で呼び合う
- 含めないもの: インストーラー、Node.jsの同梱、PCの起動時の自動起動
