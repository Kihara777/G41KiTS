# HANDOFF-UPDATE — 2026-12-09 傍晚

补在 `HANDOFF.md` 之后。**只写新的发现，以及我动过而 `HANDOFF.md` 没记的东西。**

---

## 一、先说结论

`ajar` 的页面 404，被**至少三层**压着，其中第三层是**模块体系的问题**，不是我的用法：

| # | 层 | 状态 |
|---|---|---|
| 1 | pod 崩（QUIC `ENOENT`） | **未修** |
| 2 | `proxy_pass` 曾指向 `relay` | **代码已修**（`60192bb`），**没装进去** |
| 3 | **`site/` 没进 nginx 的配置树** | **未查完** —— 见第二节 |

第 3 层是我这轮的主要发现，也是「先修体系」这个判断的依据。

---

## 二、`site/` 那条断链

### 2.1 帮助文本和实现不一致

```
$ ./g41.sh kits --help
Usage: $0 kits [check|add|del|reload|--help] [module]
```

**`install` 不在列表里。** 但实现里它是合法的：

```bash
# g41.sh:2645
install) shift 2; kits_install "$@";;
```

后果：第一次跑 `kits install ajar` 时，我是在一个**帮助文本说「没有」**的命令上跑。
它成功了，所以实现是对的、帮助是旧的。**这种不一致会让人不敢用，或者以为用错了。**

**修法**：`kits_help`（`g41.sh:176` 附近）里补上 `install` / `uninstall` / `status`，并把
`add` 那几行标注成「compose 后端用」。

### 2.2 `kits add` 与 `kits install` 的语义已经分叉，而帮助里没写

README 有一处 2026-11-12 的更正（`README.md` 部署一节下面）：

> 在 k3s 后端下 `kits add` 走的是**宿主内容装配**，而内容已改由 `g41-content`
> ConfigMap 供给（`kits content`）、api 源码由 `g41-api-src` 供给——铺出去的文件
> **没有消费者**。装模块请用 `kits install`；`kits add` 现在会打印提示但不阻断。

也就是说 `kits add` 现在铺出去的东西**没人读**。这条只写在 README 的一段引用里，
**`kits --help` 里一个字都没有**。

### 2.3 我查到哪里、下一步怎么查

`kits_install` 在 `g41.sh` 里，开头一大段是**依赖递归**（`depends[]`、深度上限 5、
环检测）。我只读到那里就被余额打断了，**没读到它处理 `site/` 的那一段**。

**要回答的问题只有一个**：

> `site/*.conf` 被编进 `g41-content` 的**哪个键**，而 nginx 又从**哪个键**读？

两个键对不上，就是断点。查法：

```bash
# ① 看 install 后半段怎么收 site/
sed -n "$(grep -n '^kits_install()' g41.sh | cut -d: -f1),+200p" g41.sh | grep -n 'site\|content\|conf'

# ② 看 g41-content 里实际有什么键
kubectl get cm g41-content -n g41 -o json | jq -r '.data | keys[]'

# ③ 看 nginx 从哪读 locations
kubectl exec -n g41 deploy/nginx -- ls /etc/nginx/conf.d/locations/

# ④ 两者的交集：某个模块（例如 blc）的 site 在 ② 里叫什么、在 ③ 里叫什么
```

**一个可对照的成功样本**：`kits/blc/site/{upstream.conf,server.conf}` 是**在线上生效**的
（`blc` 的页面能开）。所以拿 `blc` 走一遍 ②③，看它的 `site/` 是怎么落进 nginx 的，
就能反推 `ajar` 缺了什么。

### 2.4 `unchanged` 这个输出会骗人

`kits install` 最后打印的是：

```
configmap/g41-content unchanged
deployment.apps/ajar unchanged
service/ajar unchanged
```

在 `deployment`/`service` 上 `unchanged` 说得通（那两份确实一样）。但**在
`configmap` 上配上「nginx 里根本找不到 ajar」就是矛盾的**——而那三条我一起读过去，
没有追问。

**建议**：`kits install` 在收 `site/` 之后，**显式打印它写了哪个键、值有多长**，
而不是靠 `kubectl apply` 的 `unchanged`。`unchanged` 只说「对象没变」，
**不说「我根本没碰它」**。

---

## 三、我动过而 `HANDOFF.md` 没记的

| 时间 | 动作 | 后果 |
|---|---|---|
| 傍晚 | `scp kits/ajar/site/server.conf` 到 `/root/G41KiTS/kits/ajar/site/server.conf` | 修好的 `proxy_pass` 上了 VPS **文件**，但 `kits install` 之后 `g41-content` 仍是 `unchanged` —— 说明那个文件**没被收进去** |
| 傍晚 | `kubectl rollout restart deploy/nginx -n g41` | **见第四节，我造成了短暂故障** |

---

## 四、我造成的故障（必须记）

```
$ kubectl rollout restart deploy/nginx -n g41
deployment.apps/nginx restarted
```

重启期间 `https://dsh.g41.moe/...` 返回 **521**，旧的 nginx pod
（`nginx-547c676667-66ncn`，12 天）变成 `Error`，新 pod `nginx-cd8d69c59-4qgds`
起来后恢复 `1/1 Running`，页面回到 404（那是 pod 那两层的问题，不是 nginx）。

**我动的是这台机器上唯一的入口，而我在动手前没有先想清楚「nginx 重启会不会
影响别的模块」。** 结果上别的模块没事（nginx 的配置是声明式的，restart 只是换 pod），
但这是运气，不是判断。

---

## 五、给维修者的三个具体问题

1. **`site/` 到 nginx 的那个键叫什么？**（第二节 2.3 的 ②③ 对一下就有答案）
2. **`kits install` 的 `unchanged` 能不能换成「我写了哪个键」？** 没有这个，
   下一次还会有人（包括我）把「没碰」读成「没变」。
3. **`kits --help` 与实现对齐**，并把 `add` / `install` 的分别写进去。

**这三条修完之前，往这个体系里加新模块只能靠运气。** 我不建议在它们修好之前再动
`ajar` 的部署——不是因为难，是因为**失败时你看不到失败在哪一层**。

---

## 六、代码侧的现状（给接手的人）

- `~/G41KiTS` `main` 在 `60192bb`，工作树干净。
- `kits/ajar/` 五个文件在，`proxy_pass` 已指向 `ajar`。
- `HANDOFF.md` 与 `HANDOFF-PROMPT.md` 在 `37ef8c2`。
- **VPS `/root/G41KiTS` 仍不是 git 仓** —— 这是最初那条，也是所有不同步的源头。
