# DSH and Nacos integration-test images

English | [中文](README.zh.md)

Build `dsh-scmms:1.7.0` from the repository's reviewed offline runtime archive and `nacos-scmms:3.3.0` from the matching Nacos server base. Images contain no deployment credentials or existing user data. DSH persists under `/var/lib/dsh`; Nacos uses standalone Derby storage under `/home/nacos/data`.

## Build and run

Create a mode-0600 shell environment file outside Git from `integration.env.example`. Set the platform, registry, user-subject and Nacos secrets explicitly. The default Nacos console password is for isolated tests only. Model and RAG credentials are optional for startup health checks but required for the corresponding business flows.

Run `DSH_DOCKER_ENV_FILE=/secure/path/integration.env ./integration-test.sh build`, then `up`, `seed`, `status`, or `down` with the same environment file. `seed` discovers the configured platform MCP tools through the sealed `SEED_MCP_LOGIN_NAME` subject (default `sysadm`) and registers their non-sensitive schema in the test Nacos; it is idempotent. `build` creates the offline runtime under `DSH_DOCKER_ARTIFACT_ROOT` (default `/tmp/dsh-scmms-docker`) before building both images. Set `DSH_DOCKER_SKIP_OFFLINE_BUILD=1` only to reuse an already reviewed archive from that directory.

The test defaults publish DSH Web on `13080`, Gateway on `13081`, Nacos Console on `18080`, Nacos AI Registry on `19080`, and Nacos Server on `18848`. Open only the required high ports in the host firewall for remote browser access. `up` uses host networking for compatibility with the Kylin Docker runtime and creates persistent volumes; `down` removes only test containers, preserving volumes.

This composition does not include the operations platform, model provider, or RAG service. Configure their reachable addresses separately. Standalone Derby and the test port mapping are for integration testing, not production deployment.
