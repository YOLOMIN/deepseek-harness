# DSH Linux offline deployment

This archive contains DSH Web, Gateway, operations plugins, Node.js and installed runtime dependencies. The target does not need pnpm or a compiler. The supported target matches the build host Linux architecture and compatible glibc. Model, platform, Nacos and RAG services remain external.

## Installation

Verify the archive using its adjacent SHA-256 file, extract it, and run `./install.sh /opt/dsh /etc/dsh /var/lib/dsh`. Installation checks file hashes, refuses an existing version and preserves existing configuration and data. It does not register or replace system services.

Set DSH_PLATFORM_ORIGIN, DSH_CONSOLE_ORIGIN and DSH_PLATFORM_SERVICE_TOKEN for the integrated platform. Supply model credentials through the configured provider. Review the three external patch files. Start with `DSH_CONFIG_DIR=/etc/dsh DSH_HOME=/var/lib/dsh /opt/dsh/releases/<version>/bin/dsh`. Both directory paths must be absolute. Web defaults to 127.0.0.1:3080 and Gateway to 127.0.0.1:3081.

DSH_HOST/DSH_PORT and DSH_GATEWAY_HOST/DSH_GATEWAY_PORT select listeners. DSH_DIAGNOSIS_WORKSPACE defaults to DSH_HOME/workspace. Registry uses DSH_REGISTRY_ORIGIN/DSH_REGISTRY_TOKEN; Nacos console uses DSH_NACOS_CONSOLE_ORIGIN/DSH_NACOS_USERNAME/DSH_NACOS_PASSWORD; RAG uses DSH_RAG_ORIGIN/DSH_RAG_AUTH_ORIGIN/DSH_RAG_USERNAME/DSH_RAG_PASSWORD. Keep credentials out of source control and delivery archives.

## Service and upgrades

The included dsh.service is a template. An administrator creates the dsh user, grants required directory permissions, selects /opt/dsh/current and prepares the restricted /etc/dsh/service.conf before registering it. Installation never changes an existing service.

Stop the service and back up configuration and the complete DSH_HOME before upgrading. Install a separate release and switch current only after acceptance. Keeping old binaries does not guarantee data-format downgrade support; consult version compatibility rules before restoring a backup and preserve newly written data.

## Verification

Run bin/dsh --version, then verify Gateway health, unauthenticated rejection, login, diagnosis, approval, dispatch and result receipts. Listening ports alone do not establish business acceptance when external services are unavailable. Foreground output or journalctl -u dsh contains startup errors; do not log credentials or the complete environment.

manifest.json records build identity; app/dependencies.json lists top-level runtime dependencies and declared licenses. Dependency license files remain alongside their packages. Third-party packages may carry their own source assets. Project workspace source, development dependencies and historical user data are excluded.

Build from the reviewed source tree with `node scripts/offline/build.mjs`; generated files stay in `build/`. To retry the same snapshot after a failed build use `--reuse-workspace`; this does not refresh source. Verify the archive with `node scripts/offline/verify.mjs <archive.tar.gz>`.

## External-team configuration and integration

See the [integration reference](INTEGRATION.md) for directions, authentication and acceptance. This delivery targets the centralized operations platform and its integration copy; scheduling-platform business integration is outside the current scope.

Fill empty values in /etc/dsh/service.conf and restrict permissions. systemd loads EnvironmentFile; the foreground launcher and preflight do not. Export trusted administrator configuration in a dedicated shell, quote shell-special characters correctly, and never source untrusted files.

```sh
set -a
. /etc/dsh/service.conf
set +a
/opt/dsh/releases/<version>/bin/check-config
/opt/dsh/releases/<version>/bin/dsh
```

Preflight does not access the network, approve plans or execute remote commands, and never prints credentials. It validates the full shipped profile, requiring registry, RAG and model settings rather than silently disabling plugins. Custom patch compositions require a separate review of preflight requirements and dependencies.
