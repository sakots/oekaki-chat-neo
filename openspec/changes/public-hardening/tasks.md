# Tasks

## 1. 上限

- [x] 1.1 接続数・入室回数・入室までの時間の制限を実装し、`test/visitors.test.ts` と `test/server.test.ts` が通ることを確かめる
- [x] 1.2 部屋の作成の制限と期限を実装し、`test/server.test.ts` と、ブラウザで合言葉の欄を確かめる
- [ ] 1.3 焼き込みの別スレッド化と計算量の制限を実装し、`test/bake.test.ts` と `test/server.test.ts` が通ること、重い操作の最中も別の部屋の応答が遅れないことを確かめる
- [ ] 1.4 メモリの上限を実装し、`test/server.test.ts` が通ることを確かめる
