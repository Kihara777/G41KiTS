# hako
中文 | [English](../en/hako.md) | [日本語](../ja/hako.md)

Web 文件管理器，含公开 WebDAV 共享

## 基本信息

| 项目 | 值 |
|------|-----|
| 类型 | service |
| 依赖 | tile_apps,nginx |
| 容器 | fb |
| 镜像 | filebrowser/filebrowser |

## 安装

```bash
./g41.sh kits install hako
```

## 注意

- 基于 File Browser
- WebDAV 共享
- 上传权限：容器以 uid 1000 运行，k3s 清单的 initContainer 启动时执行 `chown -R 1000:1000 /srv/hako`（并建出 `Public`）；宿主目录若由 root 建出，不修会 403
- 下载权限：filebrowser 新建文件默认 0640，`/share` 由 nginx worker（非 root）读会 403；清单的 initContainer 把 db 的 fileMode/dirMode 设为 0644/0755 并 `chmod o+rX` 已有文件
- 健康检查: wget http://127.0.0.1:80/
