#!/bin/sh
set -eu

for name in DSH_PLATFORM_ORIGIN DSH_CONSOLE_ORIGIN DSH_PLATFORM_SERVICE_TOKEN DSH_GATEWAY_AUTH_TOKENS DSH_REGISTRY_ORIGIN DSH_REGISTRY_TOKEN DSH_NACOS_CONSOLE_ORIGIN DSH_NACOS_USERNAME DSH_NACOS_PASSWORD DSH_USER_SUBJECT_KEY; do
  eval "value=\${$name:-}"
  if [ -z "$value" ]; then
    printf 'Missing required environment variable: %s\n' "$name" >&2
    exit 1
  fi
done

export DSH_DIAGNOSIS_WORKSPACE="${DSH_DIAGNOSIS_WORKSPACE:-$DSH_HOME/workspace}"
export DSH_AGENTS_HOME="${DSH_AGENTS_HOME:-$DSH_HOME/agents}"
mkdir -p "$DSH_HOME" "$DSH_DIAGNOSIS_WORKSPACE" "$DSH_AGENTS_HOME"
exec /opt/dsh/current/bin/dsh
