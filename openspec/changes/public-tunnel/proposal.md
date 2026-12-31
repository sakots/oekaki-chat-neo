# Proposal

## Why

自宅のPCで動かす人が、独自ドメイン・ルーターの設定・証明書なしで、インターネットに安全に公開できるようにする。

## What Changes

- 設定 `TUNNEL` を追加する。`tailscale` か `cloudflare` を指定すると、サーバーと一緒にトンネルを開き、公開URLを表示する
- トンネルを使うときは、接続元のIPを読むヘッダーを自動で決め、危険な設定では起動しない

## Capabilities

### New Capabilities

- `publishing`: トンネルによるインターネットへの公開

### Modified Capabilities

なし

## Impact

- `tailscale` か `cloudflared` を、使う人が別に入れる
- 含めないもの: トンネルのソフトの同梱と自動ダウンロード、OSの起動時の自動起動
