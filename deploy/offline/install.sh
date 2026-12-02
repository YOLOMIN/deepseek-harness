#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
DEST=${1:?Usage: ./install.sh /absolute/install-root /absolute/config-dir /absolute/data-dir}
CONFIG=${2:?External config directory required}
DATA=${3:?External data directory required}
for path in "$DEST" "$CONFIG" "$DATA"; do
  case "$path" in /*) ;; *) echo 'All paths must be absolute' >&2; exit 1;; esac
done
DEST=$(realpath -m "$DEST")
CONFIG=$(realpath -m "$CONFIG")
DATA=$(realpath -m "$DATA")
case "$DEST/" in "$ROOT/"*) echo 'Installation paths overlap extracted payload' >&2; exit 1;; esac
case "$ROOT/" in "$DEST/"*) echo 'Installation paths overlap extracted payload' >&2; exit 1;; esac
for path in "$CONFIG" "$DATA"; do
  case "$path/" in "$DEST/"*|"$ROOT/"*) echo 'Configuration/data paths overlap release files' >&2; exit 1;; esac
done
cd "$ROOT"
sha256sum --quiet -c SHA256SUMS
VERSION=$("$ROOT/runtime/bin/node" -p 'JSON.parse(require("fs").readFileSync("manifest.json")).version')
RELEASE="$DEST/releases/$VERSION"
test ! -e "$RELEASE" || { echo "Release exists: $RELEASE" >&2; exit 1; }
mkdir -p "$RELEASE" "$CONFIG" "$DATA"
cp -a "$ROOT/." "$RELEASE/"
for file in "$ROOT"/config/*; do
  name=$(basename "$file")
  if [ ! -e "$CONFIG/$name" ]; then cp "$file" "$CONFIG/$name"; chmod 600 "$CONFIG/$name"; fi
done
printf 'Installed: %s
Configuration: %s
Data: %s
' "$RELEASE" "$CONFIG" "$DATA"
printf 'Configure the files, then run: DSH_CONFIG_DIR="%s" DSH_HOME="%s" "%s/bin/dsh"
' "$CONFIG" "$DATA" "$RELEASE"
