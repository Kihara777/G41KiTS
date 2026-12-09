# KITS reconciler 镜像。构建上下文是仓库根：
#   docker build -f k3s/reconciler/Dockerfile -t g41k3s/reconciler:local .
# 或由部署机的 k3s/host/g41-image-build.sh 扩展支持（目前它只遍历 kits/）。
FROM node:24-alpine
WORKDIR /app
COPY develop/reconcile.mjs /app/reconcile.mjs
CMD ["node", "/app/reconcile.mjs", "--render"]
