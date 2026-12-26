# The frontend output is static and architecture-neutral. Build it on the
# Buildx host so linux/riscv64 does not depend on a target-architecture Node.js
# image; only the multi-architecture Nginx runtime is target-specific.
ARG WEB_BUN_BASE=oven/bun:1.3.13-alpine
FROM --platform=$BUILDPLATFORM ${WEB_BUN_BASE} AS bun

ARG WEB_BUILD_BASE=node:22-alpine
FROM --platform=$BUILDPLATFORM ${WEB_BUILD_BASE} AS build
ARG BUILDARCH
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN corepack enable
WORKDIR /app/cli
COPY cli/package.json cli/bun.lock cli/bunfig.toml ./
RUN --mount=type=cache,id=skillhub-bun-${BUILDARCH},target=/root/.bun/install/cache,sharing=locked \
    bun install --frozen-lockfile
WORKDIR /app/web
COPY web/package.json ./
RUN corepack install
COPY web/pnpm-lock.yaml ./
RUN --mount=type=cache,id=skillhub-pnpm-${BUILDARCH},target=/var/cache/pnpm,sharing=locked \
    pnpm install --frozen-lockfile --prefer-offline --store-dir /var/cache/pnpm
COPY cli/ /app/cli/
COPY web/ ./
ARG VITE_BASE_PATH=/__SKILLHUB_WEB_BASE_PATH__/
ENV VITE_BASE_PATH=$VITE_BASE_PATH
RUN pnpm build

ARG WEB_RUNTIME_BASE=nginx:alpine
FROM ${WEB_RUNTIME_BASE} AS runtime
ENV SKILLHUB_TRUST_FORWARDED_PROTO=false
ENV NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1
# Record a fixed build-time base so the entrypoint defaults SKILLHUB_WEB_BASE_PATH
# to it and generates matching Nginx routing without repeating the value at runtime.
# Placeholder builds (the default) intentionally write no file and default to '/'.
ARG VITE_BASE_PATH=/__SKILLHUB_WEB_BASE_PATH__/
RUN if [ "$VITE_BASE_PATH" != "/__SKILLHUB_WEB_BASE_PATH__/" ]; then \
      mkdir -p /etc/skillhub && printf '%s' "$VITE_BASE_PATH" > /etc/skillhub/baked-base-path; \
    fi
COPY --from=build /app/web/dist /usr/share/nginx/html
# Keep startup inputs intact when replacing the frontend static files.
COPY --from=build /app/web/src/docs/skill.md.template /etc/skillhub/skill.md.template
COPY web/runtime-config.js.template /etc/skillhub/runtime-config.js.template
COPY web/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY web/docker-entrypoint.d/20-base-path.sh /docker-entrypoint.d/20-base-path.sh
COPY web/docker-entrypoint.d/30-runtime-config.sh /docker-entrypoint.d/30-runtime-config.sh
RUN chmod +x /docker-entrypoint.d/20-base-path.sh /docker-entrypoint.d/30-runtime-config.sh
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s \
  CMD wget -qO- http://127.0.0.1/nginx-health || exit 1

FROM runtime
# Exercise the real entrypoint after the final COPY. Temporary mounts discard
# the generated config and rewritten assets so deployments can render their own.
RUN --mount=type=bind,from=runtime,source=/etc/nginx,target=/etc/nginx,rw \
    --mount=type=bind,from=runtime,source=/usr/share/nginx/html,target=/usr/share/nginx/html,rw \
    SKILLHUB_API_UPSTREAM=http://127.0.0.1:9 \
    SKILLHUB_PUBLIC_BASE_URL=https://web-build-check.invalid \
    /docker-entrypoint.sh nginx -t \
    && test -s /usr/share/nginx/html/index.html \
    && grep -Fq 'appBaseUrl: "https://web-build-check.invalid"' /usr/share/nginx/html/runtime-config.js \
    && cmp -s /etc/skillhub/skill.md.template /usr/share/nginx/html/registry/skill.md
