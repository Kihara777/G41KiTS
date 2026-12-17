# tracker
中文 | [English](../en/tracker.md) | [日本語](../ja/tracker.md)

轻量 HTTPS BitTorrent Tracker

## 基本信息

| 项目 | 值 |
|------|-----|
| 类型 | service |
| 依赖 | hako,home,nginx |
| 容器 | wt |
| 镜像 | node + bittorrent-tracker（Dockerfile 本地构建） |

## 安装

```bash
./g41.sh kits install tracker
```

## 注意

- HTTP/WebSocket 走 k3s 的 Service `tracker:8000`（nginx upstream `wt`）
- **UDP tracker 未暴露**：k3s 下 Service 是 ClusterIP，UDP 出公网需要 hostPort/LoadBalancer，
  当前**明确不做**（compose 时代的「UDP 6969 公网开放」已不成立）
- 嵌入端点: /tracker（状态页）
- 健康检查: `wget http://127.0.0.1:8000/stats`（readiness 探针同路径）
