#!/bin/sh
set -eu

NACOS_HOME="${NACOS_HOME:-/home/nacos}"
CONF="$NACOS_HOME/conf/application.properties"
MARKER="$NACOS_HOME/conf/.dsh-integration-configured"

if [ "${NACOS_AUTH_ENABLE:-true}" = "true" ]; then
  : "${NACOS_AUTH_TOKEN:?Set NACOS_AUTH_TOKEN}"
  : "${NACOS_AUTH_IDENTITY_KEY:?Set NACOS_AUTH_IDENTITY_KEY}"
  : "${NACOS_AUTH_IDENTITY_VALUE:?Set NACOS_AUTH_IDENTITY_VALUE}"
fi

if [ ! -f "$MARKER" ]; then
  {
    printf '
# DSH integration runtime settings
'
    printf 'nacos.server.main.port=%s
' "${NACOS_SERVER_PORT:-18848}"
    printf 'nacos.console.port=%s
' "${NACOS_CONSOLE_PORT:-18080}"
    printf 'nacos.ai.registry.port=%s
' "${NACOS_AI_REGISTRY_PORT:-19080}"
    printf 'nacos.ai.mcp.registry.enabled=true
'
    printf 'nacos.ai.skill.registry.enabled=true
'
    printf 'nacos.core.auth.enabled=%s
' "${NACOS_AUTH_ENABLE:-true}"
    if [ "${NACOS_AUTH_ENABLE:-true}" = "true" ]; then
      printf 'nacos.core.auth.plugin.nacos.token.secret.key=%s
' "$NACOS_AUTH_TOKEN"
      printf 'nacos.core.auth.server.identity.key=%s
' "$NACOS_AUTH_IDENTITY_KEY"
      printf 'nacos.core.auth.server.identity.value=%s
' "$NACOS_AUTH_IDENTITY_VALUE"
    fi
  } >> "$CONF"
  touch "$MARKER"
fi

exec "$NACOS_HOME/bin/docker-startup.sh"
