# k3s facility assessment: resource optimisation room and full migration to k3s

[中文](../zh/k3s-facility-assessment.md) | English | [日本語](../ja/k3s-facility-assessment.md) | [偽中国語](../pcn/k3s-facility-assessment.md)

> Historical assessment only. `kits add` is retired; `kits assemble` and `Kit` were proposals. Recheck references before deleting anything. See the [playbook](deploy-playbook.md).

Subject: G41KiTS's k3s deployment on the self-hosted VPS (`homete`).
Bottom line first: **there is clear room for resource savings (~200–300MB resident memory + ~3GB disk);
but "move all operations into k3s" is architecturally the wrong direction** — only part of it should move.

---

## 1. Baseline (measured, not estimated)

Host: 1.6GB RAM / 2GB swap + 1.4GB zram, 99GB disk (32GB used).

### Memory

| Component | Measured | Share |
|---|---|---|
| **k3s control plane** (k3s server + containerd) | **457 MB** | largest single item |
| redis Pod (redis + api + tracker) | 121 MB | |
| blc Pod | 73 MB | |
| hako Pod | 42 MB | |
| hy2 Pod | 39 MB | |
| nginx Pod | 19 MB | |
| dns Pod | 17 MB | |
| download Pod | 16 MB | |
| **workload Pods total** | **327 MB** | |
| cert-manager (controller+cainjector+webhook) | ~64 MB | 3 Pods |
| coredns | 24 MB | |
| host-level (ntpd/fail2ban/init/sshd etc.) | ~90 MB | |

`free -m`: used 1049MB / available 591MB. Swap used 398MB, zram 481MB
— **swap is in use, meaning memory is tight**; that is the most important signal.

### Disk

| Item | Measured |
|---|---|
| containerd image store | 8.6 GB |
| (overlayfs snapshot layers) | 5.7 GB |
| tmpfs kine state DB | 17 MB |

The image store holds **78 references**, including many historical layers and images of removed modules.

---

## 2. Resource optimisation room (by payoff)

### A. Clean the image store — ~750MB explicit + more historical layers (zero risk, do now)

Images confirmed **unreferenced by any Pod** (checked against `status.containerStatuses[].imageID`):

| Image | Size | Why removable |
|---|---|---|
| `g41k3s/tracker:local` | 440.2 MB | tracker merged into the api process, no Deployment references it |
| `rancher/local-path-provisioner` | 85.2 MB | k3s runs `--disable local-storage`, no PVCs |
| `ghcr.io/zhaofengli/attic:latest` | 82.9 MB | attic module removed |
| `g41k3s/hexo:local` | 78.7 MB | hexo module removed |
| `g41k3s/acme:local` | 35.6 MB | acme retired under k3s (cert-manager replaces it) |
| `ghcr.io/stakater/reloader` | 14.6 MB | **this deployment never installed the controller** (nginx uses its own sidecar) |
| `cert-manager-startupapicheck` | 13.7 MB | used once by helm install |
| **explicit total** | **~751 MB** | |

Also **multiple digests stacked under the same tag** (old layers left after floating tags pulled new ones):

| repo | digests present |
|---|---|
| `library/redis` | 5 |
| `library/nginx` | 3 |
| `adguard/dnsproxy` | 2 |

`k3s ctr images prune` reclaims these historical layers; actual savings depend on layer sharing —
image store is 8.6GB, `prune` usually reclaims a fair part.

> ⚠️ **Note**: `prune` also removes the "current version" references those tags point at (e.g.
> `dnsproxy:latest`, `nginx:alpine`), re-pulled on next schedule. Fine with bandwidth,
> but to be safe do a `--dry-run` first or `k3s ctr images rm` one by one.

Countermeasure: add the deletion of the chosen images to the tail of `g41-image-update.timer` (weekly reclaim).

> Side benefit: fewer image layers → containerd metadata memory drops too.

### B. Trim cert-manager — ~40MB (medium payoff, evaluate)

Currently 3 Pods (controller / cainjector / webhook) ~64MB.

- `cainjector` (21MB): only injects CA into webhook configs, **used once every 19 days**.
  Can be scaled to 0 and brought up only when needed.
- `webhook` (13MB): validates Certificate/Issuer. If issuance is stable,
  a simplified path beyond `--enable-certificate-owner-ref` is possible, or accept its presence.
- **More fundamental option**: a single domain + stable renewal could use something lighter
  (host-level acme.sh signing once + manually delivered Secret), removing the whole cert-manager stack
  (~64MB + 3 Pods of scheduling). But it loses auto-renewal — the split with the existing
  `g41-cert-reload.timer` would need redesign.

**Trade-off**: certificate automation is worth more than 64MB → **keep controller**,
consider scaling cainjector down (little savings but no risk).

### C. tmpfs-kine memory cost (**don't touch**)

kine state DB lives in `/dev/shm` (17MB actual, tmpfs cap 817MB).
It is the **foundation** of 1GB stability (journald/disk IO blocking freezes apiserver);
it costs physical memory but keeps the control plane from being dragged down by disk IO. **Correct design, keep.**

### D. swappiness=60 is high (tunable, low risk)

Current `vm.swappiness=60`, 398MB already swapped out. In unified memory/zram setups,
a high value pushes inactive pages into swap too early, and latency-sensitive services like k3s get slower after being swapped.
Could drop to 10–20 so the kernel keeps anonymous pages and drops page cache first.

### E. Single-replica architecture is already optimal

7 workload Pods are single-replica, no HPA, no PDB, no Service Mesh.
The only "waste" in the control plane is **k3s built-in components that cannot be turned off on demand**:
coredns (24MB) is only cluster DNS but nginx upstream depends on it — cannot go.
`local-path-provisioner` is already disabled (no PVCs). **No room here.**

### F. Switch k3s distribution? (No, payoff unclear)

For extreme memory savings, k0s / microk3s / plain kubelet+static Pods are options,
but they lose k3s's single-binary self-contained advantage, and migration risk > payoff (expected only 50–100MB).

### Optimisation summary

| Item | Payoff | Risk | Verdict |
|---|---|---|---|
| A. clean images | ~750MB explicit + prune more | none | **do now** |
| B. trim cert-manager | ~20–40MB | low | after evaluation |
| C. tmpfs-kine | (negative) | — | **keep** |
| D. lower swappiness | indirect latency gain | low | can do |
| F. switch distro | ~50–100MB | high | **no** |

**Expected total**: ~750MB–2GB disk + 20–40MB resident memory, plus latency stability improvement.

---

## 3. Can all deployment and maintenance operations move into k3s?

### Short answer: not all; but **a large part can and should move**.

Your envisioned end state (sh only bootstraps k3s, module install/uninstall all inside k3s) matches
Kubernetes idiom. But it hits a hard constraint:

### Hard constraint: content assembly depends on the host filesystem

The essence of `g41.sh kits add` is not "deploy containers", it is **assembling content on the host and hard-linking**:

```
kits/<m>/tile.json   --ln-->  .rd/data/tiles/<m>.json
kits/<m>/i18n/*.json --ln-->  .rd/data/i18n/<m>/*.json
kits/<m>/site/*.conf --ln-->  .gx/conf.d/{zones,upstreams,servers,locations}/
kits/<m>/webroot/*   --ln-->  .wr/
```

`ln -f` hard links mean **one inode shared by two paths**, the core design of this project
(AGENTS.md "hard links, not symlinks"). Containers read those files via
`hostPath` mounting `/opt/g41/...`.

**Three structural facts follow**:

1. **A Pod cannot do the assembly itself**. Processes inside see no `kits/` (only mounted subdirs),
   and should not modify the host filesystem — that gives containers host write access, a security regression.
2. **Hard links cannot be expressed with native k3s resources**. ConfigMap copies files instead of linking;
   CSI/Projected volumes do not produce inode sharing either. Switching to ConfigMap kills
   "edit source, effective immediately" zero-copy, and configMap has a 1MB cap (`.wr` and image layers are far bigger).
3. **k3s's declarative model assumes "desired state is derivable inside the cluster"**, while here the source of truth
   is **repo source + host assembly result**, invisible inside the cluster.

So the "module installation" assembly half **naturally belongs on the host**.

### But the real opportunity: `g41.sh` mixes three responsibilities

| Responsibility | Example | Can it move to k3s |
|---|---|---|
| **① host assembly** | hard-link tile/i18n/site, `.local` injection | ❌ must stay on host |
| **② cluster resource orchestration** | `k3s apply`, ConfigMap rendering, rollout | ✅ should move (Operator/CRD) |
| **③ ops automation** | cert distribution, image updates, health checks | ✅ timers exist, can move further |

Today ①②③ are all crammed into the 1342-line `g41.sh`. **A feasible migration puts ②③ in the cluster,
keeps ① as a very thin host layer.**

### Concrete migration route (by value)

#### Step 1: make "module" a CRD (biggest payoff, also the core of your vision)

Define a `Kit` CRD:

```yaml
apiVersion: g41.moe/v1
kind: Kit
metadata: { name: hy2 }
spec:
  source: { ref: "kits/hy2" }     # host path (visible via hostPath)
  compose: hub
  depends: [nginx]
status:
  phase: Ready
  assembledHash: "sha256:..."     # assembled content fingerprint
```

With a **`kit-operator`** (Go/Rust or Python, running in the cluster) that reconciles:

- reads `info.json` / `k3s/*.yaml` under `spec.source`
- `kubectl apply` the module's Deployment/Service (**② moves in**)
- renders nginx ConfigMaps (turning `k3s_nginx_conf_apply` into controller logic)
- maintains `depends` topo order and finalizers (on uninstall delete resources before cleaning assembly)

**Payoff**: `k3s apply` / `k3s conf` / dependency ordering / cascade uninstall all become in-cluster declarative logic,
the corresponding `g41.sh` functions can be deleted.

**Cost (key)**: it still needs a **host-side agent** for ①'s hard-link assembly.
Two designs:

- **(a) privileged DaemonSet**: mounts host `/opt/g41`, operator sends assembly commands through it.
  Cost: containers get host write access (security), though **only the `/opt/g41` subtree**,
  a smaller and more auditable surface than the current ssh + bash.
- **(b) keep sh assembly + CRD orchestration**: assembly still done by a very thin `./g41.sh kits add`,
  which then creates the `Kit` CR; the operator handles cluster side only.
  **Recommended (b)** — matches "sh only does necessary infrastructure", no privileged containers.

#### Step 2: move ops timers into the cluster

`g41-cert-reload` / `g41-image-update` are host systemd timers — but their work
(kubectl, digest compare, rollout) **is entirely cluster semantics**. Can become **CronJobs**:

| Now | After |
|---|---|
| `g41-cert-reload.timer` | CronJob `cert-reload` (every 15 min) + ServiceAccount RBAC |
| `g41-image-update.timer` | CronJob `image-update` (weekly, Sunday) |
| `g41-image-build.sh` | stays on host (needs containerd socket + build cache) |

**Payoff**: no host kubectl, no `/var/lib/g41` state dir, logs unified in `kubectl logs`, permissions narrowed to RBAC ServiceAccount.
**Cost**: CronJobs need the cluster up (host timers still diagnose when apiserver is down) —
**keep a host-side watchdog** to monitor the cluster itself.

#### Step 3: health checks and self-healing

Currently Pod livenessProbe (enough). Could add:
- Prometheus Operator is too heavy; a light option: a CronJob probing endpoints and writing Events
  (`kubectl get events` visible) or triggering notifications.

### What remains in `g41.sh` after migration (what should be kept)

```
./g41.sh init k3s        # install k3s + tmpfs-kine + host tuning + Apply base
./g41.sh kits assemble   # ① host assembly (hard links) + create/update Kit CR
./g41.sh k3s build       # local image build (needs containerd + buildkit socket)
./g41.sh kits pack       # archive (pure host file ops)
./g41.sh kits verify     # L1–L4 validation (reads info.json + checks assembly result)
```

Expected: `g41.sh` shrinks from 1342 lines to ~400. **That meets your goal.**

### What not to migrate

- ❌ **assembly hard links** (structurally host; see the hard constraint)
- ❌ **image build** (needs containerd/buildkit socket and host kernel/GPU)
- ❌ **host tuning** (journald/zram/swappiness are host scope)
- ❌ **k3s bootstrap itself** (exactly what you want sh to keep)

---

## 4. Conclusion and recommended order

### Resource optimisation

1. **Immediately**: clean the image store (~3GB, zero risk)
2. **This week**: `vm.swappiness` 60 → 10–20
3. **After evaluation**: scale cert-manager cainjector down (~20MB)

### Architecture migration

Your direction is right, but **split "module management" into assembly and orchestration**:

| Phase | Content | Expected |
|---|---|---|
| P1 | Define `Kit` CRD + operator, take over `k3s apply/conf` logic | `g41.sh` -~300 lines |
| P2 | `cert-reload`/`image-update` to CronJob + RBAC | another ~200 lines |
| P3 | keep host watchdog + very thin assembly layer | final ~400 lines |

**End state**: `sh` does ① bootstrap k3s, ② host content assembly, ③ local image build;
**the rest (module orchestration, cascade uninstall, cert distribution, image inspection, health inspection) all declarative in-cluster.**

That is k3s idiom and keeps the project's "hard links + hostPath + source-as-truth" advantage
— no need to sacrifice zero-copy assembly for "full k3s".

### Two decisions for you

1. **Introduce a privileged DaemonSet for assembly?** I recommend **no** (keep option (b)),
   trade the purity of "everything in the cluster" for least privilege.
2. **Keep cert-manager?** I recommend keeping controller, scaling cainjector down.
   For extreme savings replace with host acme.sh, but that loses auto-renewal.
