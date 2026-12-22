# KITS reconciler 镜像。构建上下文是仓库根：
#   docker build -f k3s/reconciler/Dockerfile -t g41k3s/reconciler:local .
# 或由部署机的 k3s/host/g41-image-build.sh 扩展支持（目前它只遍历 kits/）。
FROM node:24-alpine
# --apply 需要 kubectl；alpine 的 community 仓库里有。
RUN apk add --no-cache kubectl
WORKDIR /app
# 只提供运行时；Job 使用与发布内容同版的只读挂载脚本。
WORKDIR /opt/g41
CMD ["node", "develop/reconcile.mjs", "--apply"]
