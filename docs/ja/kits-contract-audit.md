# モジュール系統の契約監査 — 日本語要約

> 中国語版が正本で、36 行の全表を持つ：[kits-contract-audit.md](../zh/kits-contract-audit.md)。

## 方法

`docs/zh/kits-spec-v2.md` と `docs/zh/kits-reconciler-v2.md` の各約束を実装と突き合わせる。
各行は「約束・実装位置・状態（適合 / 不適合 / 未実装）」を持ち、空欄は許さない。

## 結果（2026-12-10）

| 状態 | 件数 |
|---|---|
| 適合 | 31 |
| 不適合 | 0 |
| 部分適合 | 1（#18：init の六つの ready 判定の集約が無い — その後 `kits core-ready` として実装） |
| 未実装（仕様に明記） | 0 |

2026-12-10 の回で 15 行を文書側の整合で解消し、三つの設計約束（requires、コンテナ衝突
検査、hostPath 追跡）を悪性サンプル付きで実装した。どの行が「文書整合」でどの行が
「実装変更」かは中国語版の履歴に残している。

## 再実行の手順

1. 仕様の二文書を章ごとに読む。
2. 各約束の実装位置を探す（`g41.sh`、`develop/reconcile.mjs`、`kits/types.json`）。
3. 表に状態を記入する。空欄を残さない。
4. `node develop/check-types.mjs` と `./g41.sh kits validate` が 0 のままであること。
