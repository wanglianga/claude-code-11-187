# 阳工屋顶太阳能配置台 — 一键静态发布镜像
# 多阶段构建：Node 构建纯静态产物，nginx 仅托管静态文件（无自建应用服务）。
FROM node:22-alpine AS build
WORKDIR /app

# 验证工具（Playwright）仅在开发/验证时使用，镜像构建不需要下载浏览器。
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    npm_config_registry=https://registry.npmmirror.com

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then \
      npm ci --no-audit --no-fund; \
    else \
      npm install --no-audit --no-fund; \
    fi

COPY . .
# 重新生成两版目录与 12 份方案，再做类型检查与生产构建。
RUN npm run build

FROM nginx:1.27-alpine AS runtime
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s \
  CMD wget -qO- http://127.0.0.1/healthz >/dev/null 2>&1 || exit 1
CMD ["nginx", "-g", "daemon off;"]
