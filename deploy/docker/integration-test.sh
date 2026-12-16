#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
ENV_FILE="${DSH_DOCKER_ENV_FILE:-/etc/dsh-docker/integration.env}"
ARTIFACT_ROOT="${DSH_DOCKER_ARTIFACT_ROOT:-${TMPDIR:-/tmp}/dsh-scmms-docker}"
DSH_IMAGE="${DSH_IMAGE:-dsh-scmms:1.7.0}"
NACOS_IMAGE="${NACOS_IMAGE:-nacos-scmms:3.3.0}"
PROJECT="${DSH_DOCKER_PROJECT:-dsh-scmms-integration}"
DSH_CONTAINER="$PROJECT-dsh"
NACOS_CONTAINER="$PROJECT-nacos"

load_env() {
  if [ -f "$ENV_FILE" ]; then
    set -a
    . "$ENV_FILE"
    set +a
  fi
}

require_env() {
  for name in "$@"; do
    eval "value=\${$name:-}"
    if [ -z "$value" ]; then
      printf 'Missing %s in %s\n' "$name" "$ENV_FILE" >&2
      exit 1
    fi
  done
}

build_images() {
  OFFLINE_DIR="$ARTIFACT_ROOT/offline"
  if [ "${DSH_DOCKER_SKIP_OFFLINE_BUILD:-0}" != "1" ]; then
    if [ -e "$ROOT/build" ]; then
      printf 'Move or remove the existing build path before building: %s/build\n' "$ROOT" >&2
      exit 1
    fi
    mkdir -p "$OFFLINE_DIR"
    ln -s "$OFFLINE_DIR" "$ROOT/build"
    trap 'unlink "$ROOT/build" 2>/dev/null || true' EXIT HUP INT TERM
    node "$ROOT/scripts/offline/build.mjs"
    unlink "$ROOT/build"
    trap - EXIT HUP INT TERM
  fi
  set -- "$OFFLINE_DIR"/deliverables/dsh-*-linux-*.tar.gz
  if [ ! -f "$1" ]; then
    printf 'No DSH offline runtime archive found under %s/deliverables\n' "$OFFLINE_DIR" >&2
    exit 1
  fi
  STAGING="$ARTIFACT_ROOT/dsh-image"
  rm -rf "$STAGING"
  mkdir -p "$STAGING"
  cp "$ROOT/deploy/docker/dsh/Dockerfile" "$ROOT/deploy/docker/dsh/entrypoint.sh" "$STAGING/"
  cp "$1" "$STAGING/dsh-runtime.tar.gz"
  docker build --network=host -t "$DSH_IMAGE" -f "$STAGING/Dockerfile" "$STAGING"
  docker build --network=host -t "$NACOS_IMAGE" -f "$ROOT/deploy/docker/nacos/Dockerfile" "$ROOT/deploy/docker/nacos"
}

container_exists() {
  docker container inspect "$1" >/dev/null 2>&1
}

start_nacos() {
  if container_exists "$NACOS_CONTAINER"; then
    printf 'Container already exists: %s\n' "$NACOS_CONTAINER"
    return
  fi
  docker run -d --name "$NACOS_CONTAINER" --network host \
    --restart unless-stopped \
    -e MODE=standalone \
    -e NACOS_AUTH_ENABLE=true \
    -e NACOS_AUTH_TOKEN \
    -e NACOS_AUTH_IDENTITY_KEY \
    -e NACOS_AUTH_IDENTITY_VALUE \
    -e "NACOS_SERVER_PORT=${NACOS_SERVER_HOST_PORT:-18848}" \
    -e "NACOS_CONSOLE_PORT=${NACOS_CONSOLE_HOST_PORT:-18080}" \
    -e "NACOS_AI_REGISTRY_PORT=${NACOS_REGISTRY_HOST_PORT:-19080}" \
    -v "$PROJECT-nacos-data:/home/nacos/data" \
    -v "$PROJECT-nacos-logs:/home/nacos/logs" \
    "$NACOS_IMAGE" >/dev/null
}

wait_nacos() {
  i=0
  while [ "$i" -lt 90 ]; do
    code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 3 \
      -H 'Content-Type: application/x-www-form-urlencoded' \
      --data-urlencode "username=${NACOS_USERNAME}" \
      --data-urlencode "password=${NACOS_PASSWORD}" \
      "http://127.0.0.1:${NACOS_CONSOLE_HOST_PORT:-18080}/v1/auth/login" 2>/dev/null || true)
    if [ "$code" = "200" ]; then return; fi
    if [ "$code" = "403" ]; then
      payload=$(node -p 'JSON.stringify({ password: process.env.NACOS_PASSWORD })')
      curl -sS -o /dev/null --max-time 3 -H 'Content-Type: application/json'         --data "$payload" "http://127.0.0.1:${NACOS_CONSOLE_HOST_PORT:-18080}/v3/auth/user/admin" 2>/dev/null || true
    fi
    i=$((i + 1))
    sleep 2
  done
  printf 'Nacos did not become ready on port %s\n' "${NACOS_CONSOLE_HOST_PORT:-18080}" >&2
  return 1
}

start_dsh() {
  if container_exists "$DSH_CONTAINER"; then
    printf 'Container already exists: %s\n' "$DSH_CONTAINER"
    return
  fi
  PUBLIC_ORIGIN="http://${DSH_PUBLIC_HOST}:${DSH_WEB_HOST_PORT:-13080}"
  GATEWAY_ORIGIN="http://${DSH_PUBLIC_HOST}:${DSH_GATEWAY_HOST_PORT:-13081}"
  docker run -d --name "$DSH_CONTAINER" --network host \
    --restart unless-stopped \
    -e "DSH_HOST=$DSH_PUBLIC_HOST" \
    -e "DSH_PORT=${DSH_WEB_HOST_PORT:-13080}" \
    -e "DSH_GATEWAY_HOST=$DSH_PUBLIC_HOST" \
    -e "DSH_GATEWAY_PORT=${DSH_GATEWAY_HOST_PORT:-13081}" \
    -e DSH_PLATFORM_ORIGIN \
    -e "DSH_CONSOLE_ORIGIN=$PUBLIC_ORIGIN/" \
    -e "DSH_GATEWAY_PUBLIC_ORIGIN=$GATEWAY_ORIGIN" \
    -e "DSH_PLATFORM_NAME=${DSH_PLATFORM_NAME:-集中运维管控系统}" \
    -e "DSH_PLATFORM_MCP_NAME=${DSH_PLATFORM_MCP_NAME:-ks-scmms-ops}" \
    -e DSH_PLATFORM_SERVICE_TOKEN \
    -e DSH_GATEWAY_AUTH_TOKENS \
    -e "DSH_CONSOLE_ADMIN_USERS=${DSH_CONSOLE_ADMIN_USERS:-sysadm}" \
    -e "DSH_IDENTITY_MODE=mcp" \
    -e DSH_USER_SUBJECT_KEY \
    -e "DSH_REGISTRY_ORIGIN=http://127.0.0.1:${NACOS_REGISTRY_HOST_PORT:-19080}" \
    -e DSH_REGISTRY_TOKEN \
    -e "DSH_NACOS_CONSOLE_ORIGIN=http://127.0.0.1:${NACOS_CONSOLE_HOST_PORT:-18080}" \
    -e "DSH_NACOS_USERNAME=$NACOS_USERNAME" \
    -e "DSH_NACOS_PASSWORD=$NACOS_PASSWORD" \
    -e "DSH_LOCAL_ADMIN_USERNAME=${DSH_LOCAL_ADMIN_USERNAME:-admin}" \
    -e "DSH_LOCAL_ADMIN_PASSWORD=${DSH_LOCAL_ADMIN_PASSWORD:-Dsh@2026}" \
    -e "DEEPSEEK_API_KEY=${DEEPSEEK_API_KEY:-}" \
    -e "DSH_RAG_ORIGIN=${DSH_RAG_ORIGIN:-}" \
    -e "DSH_RAG_AUTH_ORIGIN=${DSH_RAG_AUTH_ORIGIN:-}" \
    -e "DSH_RAG_USERNAME=${DSH_RAG_USERNAME:-}" \
    -e "DSH_RAG_PASSWORD=${DSH_RAG_PASSWORD:-}" \
    -v "$PROJECT-dsh-home:/var/lib/dsh" \
    "$DSH_IMAGE" >/dev/null
}

wait_dsh() {
  i=0
  while [ "$i" -lt 90 ]; do
    if curl -fsS --max-time 3 "http://${DSH_PUBLIC_HOST}:${DSH_GATEWAY_HOST_PORT:-13081}/health" >/dev/null 2>&1; then
      printf 'DSH Web: http://%s:%s/\n' "$DSH_PUBLIC_HOST" "${DSH_WEB_HOST_PORT:-13080}"
      printf 'DSH Gateway: http://%s:%s/health\n' "$DSH_PUBLIC_HOST" "${DSH_GATEWAY_HOST_PORT:-13081}"
      printf 'Nacos console: http://127.0.0.1:%s/\n' "${NACOS_CONSOLE_HOST_PORT:-18080}"
      printf 'Nacos registry: http://127.0.0.1:%s/\n' "${NACOS_REGISTRY_HOST_PORT:-19080}"
      return
    fi
    i=$((i + 1))
    sleep 2
  done
  printf 'DSH did not become ready on port %s\n' "${DSH_GATEWAY_HOST_PORT:-13081}" >&2
  return 1
}

up() {
  require_env DSH_PUBLIC_HOST DSH_PLATFORM_ORIGIN DSH_PLATFORM_SERVICE_TOKEN DSH_GATEWAY_AUTH_TOKENS DSH_REGISTRY_TOKEN DSH_USER_SUBJECT_KEY NACOS_USERNAME NACOS_PASSWORD NACOS_AUTH_TOKEN NACOS_AUTH_IDENTITY_KEY NACOS_AUTH_IDENTITY_VALUE
  docker image inspect "$DSH_IMAGE" >/dev/null
  docker image inspect "$NACOS_IMAGE" >/dev/null
  docker volume create "$PROJECT-nacos-data" >/dev/null
  docker volume create "$PROJECT-nacos-logs" >/dev/null
  docker volume create "$PROJECT-dsh-home" >/dev/null
  start_nacos
  wait_nacos
  start_dsh
  wait_dsh
}

seed() {
  require_env DSH_PLATFORM_ORIGIN DSH_PLATFORM_SERVICE_TOKEN DSH_REGISTRY_TOKEN DSH_USER_SUBJECT_KEY NACOS_USERNAME NACOS_PASSWORD
  node "$ROOT/deploy/docker/seed-mcp.mjs"
}

down() {
  docker rm -f "$DSH_CONTAINER" "$NACOS_CONTAINER" >/dev/null 2>&1 || true
  printf 'Removed test containers; volumes preserved.\n'
}

status() {
  docker ps -a --filter "name=$PROJECT" --format '{{.Names}}|{{.Image}}|{{.Status}}|{{.Ports}}'
  curl -sS -o /dev/null -w 'DSH gateway HTTP %{http_code}\n' --max-time 5 "http://${DSH_PUBLIC_HOST}:${DSH_GATEWAY_HOST_PORT:-13081}/health" || true
  curl -sS -o /dev/null -w 'Nacos console HTTP %{http_code}\n' --max-time 5 "http://127.0.0.1:${NACOS_CONSOLE_HOST_PORT:-18080}/" || true
}

load_env
case "${1:-}" in
  build) build_images ;;
  up) up ;;
  seed) seed ;;
  down) down ;;
  status) status ;;
  *) printf 'Usage: %s build|up|seed|status|down\n' "$0" >&2; exit 2 ;;
esac
