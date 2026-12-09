#!/usr/bin/env bash
# 生成验收夹具的 .local 文件。
#
# 为什么需要它：.gitignore 的 `.*/` 会忽略 kits/*/.local/，clone 后 test_both 的
# 基线就是 MissingLocal，5.3 的「正常安装 → 坏样本删除」跑不出来。这里负责把
# 基线补回来；不需要时 `rm` 掉即可（它不在版本库里）。
#
# 用法：bash develop/setup-fixtures.sh
set -euo pipefail
cd "$(dirname "$0")/.."

mkdir -p kits/test_both/.local
printf 'hello from test_both\n' > kits/test_both/.local/hello.txt
echo "fixtures: kits/test_both/.local/hello.txt"
