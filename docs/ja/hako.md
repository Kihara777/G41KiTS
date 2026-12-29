# hako
[中文](../zh/hako.md) | [English](../en/hako.md) | 日本語

Web ファイルマネージャ（公開 WebDAV 共有付き）

## 基本情報

| 項目 | 値 |
|------|-----|
| 種類 | service |
| 依存 | tile_apps,nginx |
| コンテナ | fb |
| イメージ | filebrowser/filebrowser |

## インストール

```bash
./g41.sh kits install hako
```

## 注意

- File Browser ベース
- WebDAV 共有
- アップロード権限：コンテナは uid 1000 で動作し、k3s マニフェストの initContainer が起動時に `chown -R 1000:1000 /srv/hako`（`Public` も作成）を実行する。ホスト側が root 所有のままだと 403 になる
- ダウンロード権限：filebrowser は既定で 0640 のファイルを作り、nginx の worker（非 root）は `/share` で 403 になる。マニフェストの initContainer が db の fileMode/dirMode を 0644/0755 に設定し、既存ファイルに `chmod o+rX` を実行する
- ヘルスチェック: wget http://127.0.0.1:80/
