# hako
[中文](../zh/hako.md) | English | [日本語](../ja/hako.md)

Web file manager with public WebDAV share

## Info

| Item | Value |
|------|-------|
| Type | service |
| Depends | tile_apps,nginx |
| Container | fb |
| Image | filebrowser/filebrowser |

## Install

```bash
./g41.sh kits install hako
```

## Notes

- Based on File Browser
- WebDAV sharing
- Upload permissions: the container runs as uid 1000, and the k3s manifest's initContainer runs `chown -R 1000:1000 /srv/hako` (creating `Public`) on startup; a root-owned host dir otherwise causes 403
- Download permissions: filebrowser creates files as 0640 by default, which makes nginx's worker (non-root) return 403 on `/share`; the manifest's initContainer sets db fileMode/dirMode to 0644/0755 and `chmod o+rX`s existing files
- Health check: wget http://127.0.0.1:80/
