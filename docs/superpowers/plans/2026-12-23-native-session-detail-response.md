# Native Session Detail Response Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Return the approved top-level JSON schema from native `GET /api/aiops/session`, including ordered user/assistant/tool messages.

**Architecture:** Add a pure session-detail projector beside the unchanged history-list projector. Extend the existing authorized event read to retain `snapshot.header`; only the native HTTP success branch changes. Existing legacy history, chat, title SSE and ownership rules remain unchanged.

**Tech Stack:** TypeScript ESM, Vitest, Node HTTP, Cordis, pnpm.

## Global Constraints

- Native success uses top-level `status/sessionId/title/header/live/resumable/messages/eventCount/continueHint`; no `msg/data` wrapper.
- `live` defaults to `true`; `resumable` reflects whether the native history is inactive.
- `continueHint.body.user` is the verified plaintext external user, never a sealed subject or client-selected identity.
- `header.origin` is `native` for ordinary native sessions and preserves `subagent` when present.
- Only real RPC user inputs appear; reasoning, tool arguments/results, raw event sequence and timestamps are preserved.
- `includeEvents=1` retains the existing sanitized `tool/final/status` projection; raw internal logs stay private.
- Legacy ACP responses and all non-native routes remain unchanged.
- Test first, then standard build, deployment on 192.168.60.124, real DSH/SCMMS verification and Git commit.

### Task 1: Pure standard-detail projection

**Files:** Create `packages/gateway/src/session-adapter/session-detail-projection.ts`; test `packages/gateway/tests/native-session-detail.spec.ts`.

**Interface:** `projectNativeSessionDetail({ header, events, resumable, user })` returns the approved response object.

- [ ] Write a failing fixture containing a real user RPC message, injected context, assistant text/reasoning, tool call/result and turn end. Assert exact top-level keys, `live:true`, native header, plaintext continuation hint, chronological roles, `thinking`, `seq`, `arguments`, `isError`, `eventCount`, and exclusion of injected context.
- [ ] Run `pnpm exec vitest run packages/gateway/tests/native-session-detail.spec.ts`; expect failure because the module is absent.
- [ ] Implement small record/content helpers and one event loop producing `user`, `assistant`, `tool_call`, and `tool_result` records. Use `event.seq` and `event.time`; do not truncate durable content or expose non-RPC input.
- [ ] Re-run the focused test; expect PASS.

### Task 2: Authorized HTTP integration

**Files:** Modify `history-projection.ts`, `packages/gateway/src/index.ts`; test `routes.spec.ts` and the real native composition fixture as needed.

- [ ] Add failing route/composition assertions that native success has the new top-level schema and no `msg/data`, while legacy responses and `/api/aiops/sessions` remain unchanged.
- [ ] Run the focused tests and confirm failure on the old wrapped response.
- [ ] Change `readNativeEvents` to also return `snapshot.header`; keep `createdAt/events` for existing readers.
- [ ] In the native route, project history active state, call `projectNativeSessionDetail` with `resumable: !history.active` and `user: current().externalUser`, append sanitized events only when requested, and return the object directly.
- [ ] Run focused route, detail, history, title and real composition tests; expect PASS including anonymous and cross-user denial.

### Task 3: Documentation, build, deployment and acceptance

- [ ] Update Gateway English/Chinese README and the implementation-plan checkboxes with the exact response and plaintext continuation semantics.
- [ ] Run all Gateway tests and `pnpm run build`; expect all tests and 9/9 build gates to pass.
- [ ] Back up the current Git revision, restart `dsh.service`, verify new PID, startup logs and `/health`.
- [ ] Read `session-ded6a8b0-8d56-4ebb-9e45-3223576de96f` through DSH; verify 2 user/assistant messages plus tool records, 63 events, `live:true`, `resumable:true`, correct header and plaintext hint; verify anonymous and cross-user denial.
- [ ] Open SCMMS session `332`, verify its backend returns non-empty standard messages and the Xiao An page renders the original question/answer/tools; refresh and repeat.
- [ ] If SCMMS still returns empty after DSH matches the approved schema, preserve both responses and report the remaining SCMMS consumer defect without changing its code.
- [ ] Review `git diff`, run `git diff --check`, and commit only source/tests/docs as `feat: standardize native session detail response`.
