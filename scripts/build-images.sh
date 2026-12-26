#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
version="${XTHUB_VERSION:-1.9}"
platform="${XTHUB_IMAGE_PLATFORM:-linux/amd64}"
cache_version="${XTHUB_CACHE_VERSION:-1.8}"
components="${XTHUB_BUILD_COMPONENTS:-server,web,scanner,inspector}"
use_cached_runtime="${XTHUB_USE_CACHED_RUNTIME:-auto}"

has_image() {
  docker image inspect "$1" >/dev/null 2>&1
}

wants() {
  case ",${components}," in
    *",$1,"*) return 0 ;;
    *) return 1 ;;
  esac
}

assert_unique_flyway_migration_versions() {
  local migration_dir="$repo_root/server/skillhub-app/src/main/resources/db/migration"
  local duplicates
  duplicates="$(find "$migration_dir" -maxdepth 1 -type f -name 'V*__*.sql' -printf '%f\n' \
    | sed -nE 's/^V([^_]+)__.*\.sql$/\1/p' \
    | sort | uniq -d)"
  if [[ -n "$duplicates" ]]; then
    echo "Duplicate Flyway migration versions detected: ${duplicates//$'\n'/, }" >&2
    return 1
  fi
}

build_server_from_cache() {
  local cache_image="xthub:${cache_version}"
  if [[ "$use_cached_runtime" == "false" || ! -f "$repo_root/server/Dockerfile" ]] || ! has_image "$cache_image"; then
    return 1
  fi

  echo "Using cached Server runtime ${cache_image}"
  assert_unique_flyway_migration_versions
  (
    cd "$repo_root/server"
    ./mvnw -B -ntp clean package -DskipTests
  )
  local dockerfile
  dockerfile="$(mktemp)"
  trap 'rm -f "$dockerfile"' RETURN
  cat >"$dockerfile" <<EOF
FROM ${cache_image}
COPY skillhub-app/target/skillhub-app-*.jar /app/app.jar
EOF
  docker build --pull=false --platform "$platform" -t "xthub:${version}" -f "$dockerfile" "$repo_root/server"
  rm -f "$dockerfile"
  trap - RETURN
  return 0
}

build_web_from_cache() {
  local cache_image="xthub-web:${cache_version}"
  if [[ "$use_cached_runtime" == "false" ]] || ! has_image "$cache_image"; then
    return 1
  fi

  echo "Using cached Web runtime ${cache_image}"
  (
    cd "$repo_root/web"
    pnpm run build
  )
  local dockerfile
  dockerfile="$(mktemp)"
  trap 'rm -f "$dockerfile"' RETURN
  cat >"$dockerfile" <<EOF
FROM ${cache_image}
COPY web/dist/ /usr/share/nginx/html/
EOF
  docker build --pull=false --platform "$platform" -t "xthub-web:${version}" -f "$dockerfile" "$repo_root"
  rm -f "$dockerfile"
  trap - RETURN
  return 0
}

if wants server; then
  build_server_from_cache || docker build --pull=false --platform "$platform" \
    --build-arg "SERVER_BUILD_BASE=${SERVER_BUILD_BASE:-eclipse-temurin:21-jdk-alpine}" \
    --build-arg "SERVER_RUNTIME_BASE=${SERVER_RUNTIME_BASE:-eclipse-temurin:21-jre-noble}" \
    -t "xthub:${version}" -f "$repo_root/server/Dockerfile" "$repo_root/server"
fi

if wants web; then
  build_web_from_cache || docker build --pull=false --platform "$platform" \
    --build-arg "WEB_BUN_BASE=${WEB_BUN_BASE:-oven/bun:1.3.13-alpine}" \
    --build-arg "WEB_BUILD_BASE=${WEB_BUILD_BASE:-node:22-alpine}" \
    --build-arg "WEB_RUNTIME_BASE=${WEB_RUNTIME_BASE:-nginx:alpine}" \
    -t "xthub-web:${version}" -f "$repo_root/web/Dockerfile" "$repo_root"
fi

if wants scanner; then
  docker build --pull=false --platform "$platform" -t "xthub-scanner:${version}" "$repo_root/scanner"
fi

if wants inspector; then
  docker build --pull=false --platform "$platform" -t "xthub-inspector:${version}" "$repo_root/inspector"
fi
