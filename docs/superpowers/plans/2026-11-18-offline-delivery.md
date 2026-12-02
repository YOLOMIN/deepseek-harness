# Shared Runtime and Offline Delivery Implementation Plan

> **For agentic workers:** Execute inline with superpowers:executing-plans, task by task. No subagents or Git commits are authorized.

**Goal:** Produce a relocatable Linux offline deployment archive containing the DSH Web application, Gateway, operations plugins, Node.js and runtime dependencies.

**Architecture:** A plain Node build driver copies reviewed working-tree source into build/workspace, installs locked dependencies offline and runs the standard build there. A dedicated dependency-only deploy root selects the runtime closure. The shared staging directory supplies both independent launch verification and the tar.gz deliverable; no container or RPM is included.

**Tech Stack:** Existing Node.js 24, pnpm 11, TypeScript, Vitest, GNU tar, systemd templates.

## Global Constraints

- All generated workspace, dependencies and delivery files live beneath ignored /build/.
- Preserve current uncommitted changes. Do not copy deployment credentials, .env, sessions, user state or Git metadata.
- Initial artifact targets the build host Linux architecture and libc, not unverified cross-platform compatibility.
- Configuration and persistent state are external to the release. No dependency install or compilation occurs on the target.
- Keep the existing running service untouched until independent artifact acceptance succeeds.
- No container image, RPM, repository-wide output-path rewrite or automatic data-format rollback.

## Task 1: Compiled ACP entry

Files: packages/gateway/src/acp-copilot.ts; packages/gateway/tests/acp-copilot.spec.ts (existing tests); packages/gateway/src/acp-launch.ts; packages/gateway/tests/acp-launch.spec.ts.

- [x] Test compiled installation resolution using a temporary node_modules/@deepseek-ai/dsh/lib/bin.js, absence failure, and development checkout fallback.
- [x] Implement a launch argument resolver preferring the installed compiled CLI, falling back to the existing source plus tsx only in a checkout, and throwing when neither is present.
- [x] Run corepack pnpm exec vitest run packages/gateway/tests/acp-launch.spec.ts packages/gateway/tests/acp-copilot.spec.ts --maxWorkers=2.

## Task 2: Isolated build and runtime closure

Files: deploy/runtime/package.json; scripts/offline/build.mjs; scripts/offline/layout.mjs; scripts/offline/layout.test.mjs; package.json; pnpm-workspace.yaml; pnpm-lock.yaml; .gitignore.

- [x] Add deploy/runtime as an explicit workspace with a production dependency manifest based on the existing Python closure plus Web/Gateway operations packages and required framework peers.
- [x] Test source selection excludes build outputs, credentials, local deployment overlays and user data while retaining tracked and untracked source additions.
- [x] Implement the driver invoked with node scripts/offline/build.mjs. Snapshot source, perform pnpm install --offline --frozen-lockfile, run pnpm build, and deploy the dedicated closure using established legacy hoisted deployment options entirely inside build/workspace.
- [x] Reuse restoreLegacyHoists, materializeStagedLinks and deduplicateStagedWorkspacePackages from existing packaging utilities; reject any external symlink remaining in the shared runtime.
- [x] Include the build interpreter executable and license, CLI launcher, configuration examples, version/architecture manifest, dependency inventory and integrity hashes.
- [x] Run focused tests, then execute the standard build within the isolated workspace.

## Task 3: Offline delivery and independent acceptance

Files: deploy/offline/bin/dsh; deploy/offline/install.sh; deploy/offline/dsh.service; deploy/offline/README.md; deploy/offline/README.zh.md; scripts/offline/verify.mjs.

- [x] Provide an explicit external configuration and state directory; launcher invokes bundled Node and the installed compiled dsh CLI without tsx, pnpm, or source paths.
- [x] Package shared staging into build/deliverables with SHA256SUMS and release metadata. Installation refuses overwrite of an existing release and preserves existing configuration/state.
- [x] Verify archive hashes, extract into a separate path, run --version with a minimal environment and exercise Web/Gateway with sanitized external test configuration.
- [x] Verify unauthenticated management requests are rejected and run Gateway native composition tests. Full model diagnosis, approval and execution against the live platform is a separate operational acceptance and has not been exercised by the synthetic delivery smoke. Do not issue real production commands while testing delivery.
- [x] Run git diff --check and inspect git status for generated residue. Report any unavailable model/platform end-to-end validation explicitly.

## Acceptance and remaining migration

A generated archive is not accepted merely because tar succeeds. The extracted release must resolve its own dependencies without source checkout paths and start with its bundled interpreter. Current production service migration and deletion of old source-tree lib/node_modules require separate successful operational acceptance, with existing data and configuration preserved.
