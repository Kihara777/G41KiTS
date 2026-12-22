# Running k3s stably on 1GB RAM (research conclusion)

[中文](../zh/1gb-stability.md) | English | [日本語](../ja/1gb-stability.md) | [偽中国語](../pcn/1gb-stability.md)

> Historical measurements, not current instructions. See the [playbook](deploy-playbook.md).

> Measured platform: Conoha 958MB (2 vCPU) + Ubuntu 25.10 + k3s v1.36.3.
> Conclusion: **feasible and measured** — the 8-Pod topology runs stably on 958MB (site 200, all probes green),
> but there is one mandatory **operating discipline** (cert-manager normally scaled to 0); break it and the memory wall hits.

## 1. Core contradiction and the way through

**Contradiction**: k3s control plane (~350MB) + 8 workload Pods (~600MB) + kernel (~200MB) ≈ 1.15GB > 958MB.

**The fix is not "save another 100MB" — it is three things**:
1. Push the working set near RAM (8-Pod consolidation, -350MB);
2. Move the control-plane state store off the slow disk (tmpfs kine), let workload overflow use swap **without affecting the apiserver**;
3. Remove every "hidden killer" (journald freeze, systemd units, churn).

## 2. Measured memory budget

| Part | Estimate |
|---|---|
| k3s (including embedded containerd/coredns) | ~350MB |
| 8 workload Pods (nginx/redis+api+tracker/download/dns/hy2/hako/blc) | ~450-550MB |
| kernel + page cache | ~200MB |
| **Total** | **~1.0-1.1GB** |
| Supply | RAM 958MB + zram ~720MB (~1.2GB effective after compression) + 2GB disk swap fallback |

Key: **kine (sqlite) lives in tmpfs**; swapping workload pages does not block the apiserver — that is the foundation of 1GB stability.

## 3. Full recipe (all scripted under k3s/host/)

1. **8-Pod consolidation** (12→8): hexo staticization (Job on demand), tracker merged into the api process, api merged into the redis Pod, aria2+bt one Pod.
2. **tmpfs kine**: `datastore-endpoint: sqlite:///dev/shm/k3s-db/state.db?...` + `k3s-state-backup.timer` (30min) + `k3s-state-prep.service` (boot restore).
3. **k3s-standalone unit**: `StandardOutput=file:` decoupled from journald, `MemoryMin=400M`, `OOMScoreAdjust=-900`, `Restart=always`. Disable stock `k3s.service` (its watchdog+freeze combination exits every 2-4 minutes).
4. **Host tuning**: `journald volatile` (disk logs block the k3s pipe — the culprit of "process alive, apiserver stuck"), zram 720MB, `swappiness=60`, stop snapd, fail2ban allowlist, `disable: [traefik,metrics-server,servicelb,local-storage]`.
5. **Lower resource requests**: total requests must be < node allocatable (otherwise scheduling deadlock).
6. **cert-manager normally scaled to 0** (see discipline), renewed in a 2-hour window on the 1st of each month.

## 4. Key root causes (all fixed, do not regress)

| Symptom | Root cause | Fix |
|---|---|---|
| Process alive, apiserver stuck repeatedly | **journald disk logs blocking the k3s write pipe** | journald volatile + k3s file logs |
| k3s "cleanly exits" every 2-4 minutes | k3s.service unit (watchdog+freeze) | k3s-standalone replaces it |
| Slow SQL for seconds (on tmpfs) | time elapsed during process freeze | same as above |
| Pods all Pending | requests oversold | lower requests |
| Rolling update deadlock | old Pod holds hostPort/requests | delete old Pod |
| bittorrent-tracker require fails | package is ESM-only | dynamic `import()` |
| api cannot reach redis | server.js hard-codes `rd` | `REDIS_HOST` env var |

## 5. Operating discipline (mandatory at 1GB)

1. **cert-manager normally scaled to 0** — it is the only component that periodically pushes memory into the wall. When issuing/renewing, temporarily `kubectl scale --replicas=1`, then **scale back to 0 immediately**. Any "temporarily up, forgot to scale down" hits the memory wall again on the next restart/Pod storm.
2. **Build images in a short docker window**: `systemctl start docker → build → save -o /tmp/x.tar → systemctl stop docker → k3s ctr images import` — docker and k3s are **never online together**.
3. **Deploy with `k3s stage`** (scale all to 0 → bring up one by one in dependency order), not `apply --all` which starts all Pods at once.
4. The first 5 minutes after restart is the fragile window (k3s starting + Pods recovering) — do not stack operations.

## 6. When to upgrade memory

The 1GB plan **works, but hugs the wall**: every restart/storm/temporary component needs manual intervention, with high ops cost. Use ≥2GB when:
- you need cert-manager resident (auto renewal), frequent deploys, or several temporary Jobs at once;
- you no longer want to maintain "window + scale to 0" discipline.

Production ended up on 2GB; the 1GB recipe is kept as a **low-spec/edge fallback** (scripts `k3s/host/install-1gb.sh` + `host-tune.sh`, entry `./g41.sh init k3s`).
