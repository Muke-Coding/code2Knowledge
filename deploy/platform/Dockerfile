# 平台发布镜像：Web、后端与设备分发独立交付；不携带本机配置或模型身份。
ARG NODE_IMAGE=node:22-bookworm-slim
ARG MAVEN_IMAGE=maven:3.9.11-eclipse-temurin-21
ARG JAVA_IMAGE=eclipse-temurin:21-jre-jammy
ARG NGINX_IMAGE=nginx:1.28-alpine
FROM ${NODE_IMAGE} AS nodebase
FROM nodebase AS javascript
WORKDIR /source
RUN apt-get update && apt-get install -y --no-install-recommends curl unzip zip ca-certificates && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10.28.2 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/runtime/package.json ./apps/runtime/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY packages/contracts/package.json ./packages/contracts/package.json
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY scripts ./scripts
COPY verification/web-bundle-budget.json ./verification/web-bundle-budget.json
COPY packages ./packages
COPY apps/runtime ./apps/runtime
COPY apps/web ./apps/web
# 应用构建不生成设备分发归档；后端仍保留产物校验所需生产依赖。
RUN --mount=type=cache,target=/source/.local/runtime-node-cache --mount=type=cache,target=/root/.local/share/pnpm/store pnpm --filter @c2k/runtime deploy --legacy --prod /tmp/runtime-deps && rm -rf /tmp/runtime-deps && pnpm --filter @c2k/contracts build && pnpm --filter @c2k/runtime build && pnpm --filter @c2k/web build && rm -rf apps/web/dist/downloads
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm --filter @c2k/runtime deploy --legacy --prod --offline /validator

FROM javascript AS runtime-assets
RUN --mount=type=cache,target=/source/.local/runtime-node-cache --mount=type=cache,target=/root/.local/share/pnpm/store node scripts/package-runtime.mjs

FROM ${NGINX_IMAGE} AS runtime
COPY deploy/platform/runtime-nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=runtime-assets /source/apps/web/public/downloads /usr/share/nginx/html/downloads
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --retries=5 CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1

FROM ${MAVEN_IMAGE} AS java
# 后端单测含真实Node校验进程；构建阶段保留该运行依赖，不能跳过测试掩盖镜像缺依赖。
COPY --from=nodebase /usr/local/bin/node /usr/local/bin/node
WORKDIR /source
COPY backend ./backend
COPY deploy/platform/maven-settings.xml /tmp/maven-settings.xml
RUN --mount=type=cache,target=/root/.m2 mvn -B -s /tmp/maven-settings.xml -f backend/pom.xml verify

FROM ${JAVA_IMAGE} AS backend
WORKDIR /app
RUN groupadd -g 10001 c2k && useradd -u 10001 -g c2k -m c2k && mkdir -p /data/objects /data/embedding && chown -R c2k:c2k /data
COPY --from=javascript /usr/local/bin/node /usr/local/bin/node
COPY --from=javascript /validator /app/validator
COPY --from=java /source/backend/target/platform-backend-0.1.0-SNAPSHOT.jar /app/platform.jar
USER 10001:10001
ENV SERVER_ADDRESS=0.0.0.0 SERVER_PORT=18080 SPRING_PROFILES_ACTIVE=platform \
    C2K_CANDIDATE_NODE=/usr/local/bin/node C2K_CANDIDATE_VALIDATOR=/app/validator/dist/skill-inspect.js \
    C2K_CANDIDATE_OBJECTS=/data/objects C2K_EMBEDDING_SETTINGS_DIRECTORY=/data/embedding
EXPOSE 18080
# Java可用并不等于业务就绪，健康检查必须通过platform profile完成数据库迁移后的端点。
HEALTHCHECK --interval=15s --timeout=5s --start-period=90s --retries=8 CMD node -e "fetch('http://127.0.0.1:18080/actuator/health').then(async r=>{if(!r.ok||(await r.json()).status!=='UP')process.exit(1)}).catch(()=>process.exit(1))"
ENTRYPOINT ["java", "-jar", "/app/platform.jar"]

FROM ${NGINX_IMAGE} AS web
COPY deploy/platform/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=javascript /source/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --retries=5 CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
