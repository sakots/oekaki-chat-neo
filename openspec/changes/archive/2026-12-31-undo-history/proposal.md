# Proposal

## Why

描き直しができないと、試しに線を引きにくい。ShiPainterNEOと同じ「戻る」「進む」を、他の人の絵を壊さずに使えるようにする。

## What Changes

- 自分の操作を89回まで取り消し・やり直しできる「戻る」「進む」ボタンと、同じショートカットを追加する

## Capabilities

### New Capabilities

- `undo`: 自分の操作の取り消しとやり直し

### Modified Capabilities

なし

## Impact

- 通信に取り消し・やり直しの操作を追加し、クライアントとサーバーの操作の一覧に有効・無効を持たせる
