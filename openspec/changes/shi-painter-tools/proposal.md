# Proposal

## Why

今のペンと消しゴムだけでは、しぃペインターで描いていた人が同じように描けない。[ShiPainterNEO](https://github.com/sakots/shiPainterNEO) と同じツールを、複数人で同時に使えるようにする。

## What Changes

- **BREAKING** 丸ペンと白い消しゴムを、ShiPainterNEOの19種のツール、9種の描画方法、マスク、テクスチャ、保管ペンに置き換える
- 部屋で共有するレイヤーを追加する（結合・コピー・消しゴムの透明化に必要）
- ShiPainterNEOと同じツールバー、カラー、テクスチャ、フォント、レイヤーのウインドウと、拡大・縮小を追加する
- 古い操作をサーバーで絵に焼き込み、部屋に描ける量の上限をなくす

## Capabilities

### New Capabilities

- `layers`: 部屋で共有するレイヤーの構成、合成、結合

### Modified Capabilities

- `drawing`: ツールをShiPainterNEOと同じものにし、確定の単位を1回の操作にする

## Impact

- ShiPainterNEO（MIT、1.0.0-beta.16）の描画と画面の部品を `src/neo/` に取り込む
- 通信の形式、サーバーの部屋、画面のキャンバスを作り直す。実行時の依存は増えない
