# Docker Image Delivery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and export a runnable Docker image for the current DSH revision and produce a credential-free delivery bundle.

**Architecture:** Reuse the reviewed `scripts/offline/build.mjs` runtime archive and the existing Debian/tini/non-root image layout. Store the Dockerfile and entrypoint in `deploy/docker`, build from the generic `dsh-runtime.tar.gz` copied from the current offline deliverable, and verify the image in an isolated container with test credentials.

**Tech Stack:** DSH offline runtime, Node.js 24, Debian bookworm-slim, Docker 24, SHA-256, Markdown delivery documents.

## Global Constraints

- Build only the current reviewed source; do not overwrite the existing `dsh-scmms:1.7.0` image.
- Never bake runtime credentials, environment files, user history or workspace data into the image or delivery archive.
- Keep `/var/lib/dsh` persistent and run the process as uid/gid 10001.
- Export the image with a unique version/revision tag and an adjacent SHA-256 checksum.
- Actual container health, authentication rejection, native session detail and approval route retirement must be verified before completion.

### Task 1: Reproducible image sources

**Files:** Create `deploy/docker/Dockerfile` and `deploy/docker/entrypoint.sh`; store this plan.

- [ ] Add the Debian/tini build, offline runtime installation, uid 10001 user, `/var/lib/dsh` volume, 3080/3081 exposure, health check and OCI version/revision labels.
- [ ] Add the entrypoint that validates required integration variables, derives workspace/agent directories and executes `/opt/dsh/current/bin/dsh`.
- [ ] Verify shell syntax and Git diff; commit as `build: add DSH Docker image packaging` so the offline manifest records a clean source revision.

### Task 2: Runtime archive and image

- [ ] Run `node scripts/offline/build.mjs` in `/root/code/deepseek-harness`; expect offline smoke and archive verification to pass.
- [ ] Copy the generated archive as `dsh-runtime.tar.gz` into an isolated Docker build context under `/root/scmms-artifacts/deepseek-harness`.
- [ ] Build `dsh-scmms:0.2.1-rc.2-<revision>` with OCI labels; inspect entrypoint, user, ports and labels without dumping environment values.
- [ ] Export and gzip the image, write SHA-256, then load it into an isolated Docker namespace for import verification if supported; otherwise record the export checksum and image inspect evidence.

### Task 3: Container acceptance

- [ ] Start an isolated container using test-only integration values, unused host ports and a temporary data volume; never use production runtime credentials.
- [ ] Verify `/health`, anonymous API rejection, standard native-session behavior covered by the packaged tests, and `/api/aiops/approvals` returning 404.
- [ ] Stop and remove only the test container and temporary resources created by this task; keep the existing DSH services untouched.
- [ ] Record any unavailable external business integration as unverified rather than claiming model/MCP acceptance from health alone.

### Task 4: Delivery materials

- [ ] Produce the compressed image, checksum, Dockerfile, entrypoint, credential-free environment example, manifest and deployment/integration/verification documents in a uniquely named delivery directory.
- [ ] Include exact load/run/upgrade/rollback commands, persistent-data instructions, current source revision, image ID, test results and remaining external acceptance boundaries.
- [ ] Scan text and filenames for accidental real credentials; verify archive contents and checksums.
- [ ] Copy the final bundle to the workspace `交付包` directory and report its absolute path and files.
