# Native Chat Title Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Emit native session titles through chat SSE and return the same title from DSH history.

**Architecture:** Add a request-scoped title observer beside the unchanged turn observer. The persisted `session/title` event is authoritative; the first prompt is only a bounded fallback.

**Tech Stack:** TypeScript ESM, Cordis, Vitest, Node HTTP SSE, pnpm.

## Global Constraints

- Modify DSH only; do not change SCMMS, replay, tools, approval, errors, heartbeat or identity.
- Preserve plaintext `user`, ownership and existing events.
- Add no model call, dependency, title database or global state.
- Configure the fallback wait as `titleFallbackTimeoutMs`, default 15000 ms.
- Test, build, deploy on 192.168.60.124 and verify through the SCMMS page.

### Task 1: History title projection

**Files:** Modify `packages/gateway/src/session-adapter/history-projection.ts`; test `packages/gateway/tests/native-history.spec.ts`.

- [ ] Add a test containing a first user prompt `original prompt`, a fallback title and a later provider title `Generated title`; assert `projectNativeHistory(...).title === 'Generated title'`.
- [ ] Run `pnpm exec vitest run packages/gateway/tests/native-history.spec.ts`; expect failure with current value `original prompt`.
- [ ] While scanning events, fold the latest non-empty `session/title` `data.title`; compute `title = durableTitle || normalizedFirstUser || '新诊断'`.
- [ ] Re-run the focused test; expect PASS.

### Task 2: Title SSE observer

**Files:** Create `packages/gateway/src/session-adapter/title-observer.ts`; modify `chat-handler.ts`, `index.ts`; test `native-title.spec.ts` and `fixtures/native-gateway-probe.ts`.

**Interface:** `observeNativeTitle(ctx, sessionId, fallbackTitle, timeoutMs, emit)` returns `{ done: Promise<void>, finish(): Promise<void>, dispose(): void }`. `runNativeChat` accepts required `titleFallbackTimeoutMs: number`.

- [ ] Add failing tests proving provider/user titles emit immediately, duplicate titles emit once, fallback durable titles wait, a late provider title wins, timeout emits the normalized first prompt, disposal resolves waiters without output, and another session cannot emit.
- [ ] Run `pnpm exec vitest run packages/gateway/tests/native-title.spec.ts`; expect failure because the module is absent.
- [ ] Implement one closure owning the session listener, fallback timer, deduplication and completion promise. `finish()` starts the bounded wait; `dispose()` clears resources and resolves the wait.
- [ ] Normalize fallback with `fallbackTitle.replace(/\s+/gu, ' ').trim().slice(0, 80) || '新诊断'`.
- [ ] In `runNativeChat`, create one observer, dispose it on abort/finally, and await `finish()` after existing answer/solution output.
- [ ] Add Gateway `titleFallbackTimeoutMs` with default 15000 and pass it from `index.ts`; set test fixture waits explicitly.
- [ ] Run `pnpm exec vitest run packages/gateway/tests/native-title.spec.ts packages/gateway/tests/native-history.spec.ts packages/gateway/tests/native-stream.spec.ts packages/gateway/tests/native-gateway-composition.spec.ts`; expect PASS including real SSE title and session isolation.
- [ ] Update Gateway English/Chinese README and the external interface document with the additive `title` frame.

### Task 3: Build, deploy, commit and acceptance

- [ ] Run Gateway type checks, focused tests and the standard repository build.
- [ ] Back up the running artifact, deploy and restart the actual Gateway service; verify process, logs and health.
- [ ] Call real chat as `sysadm`; verify `session`, `title`, `delta`, `final` and both history APIs.
- [ ] Log into `http://10.10.2.155:9091/#/login`, create a new Xiao An session, refresh and reopen history, and record the displayed title.
- [ ] If DSH emits title but SCMMS remains blank, preserve the evidence and report the SCMMS consumer blocker without modifying SCMMS or claiming full acceptance.
- [ ] Review `git diff`, run `git diff --check`, and commit only source/tests/docs as `feat: stream native session titles`.
