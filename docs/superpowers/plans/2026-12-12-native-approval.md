# Native Approval Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the independent solution store, receipts, custom approval cards, and `/api/aiops/solutions*` endpoints with DSH-native tool approval and approval-event APIs.

**Architecture:** The model calls `run_script` through the MCP client. DSH `tools/pre-execute` asks through `ApprovalService`; the browser or Gateway answers the same `callId`, and the MCP tool returns its result. Session events are the only approval and execution history.

**Tech Stack:** TypeScript, Cordis, DSH Session events, MCP Streamable HTTP, Vitest, React.

## Global Constraints

- Do not modify the SCMMS container or integration images.
- Preserve `/root/scmms-artifacts/dsh/backups/20261212-native-approval-rework/` unchanged.
- Keep user ownership checks unchanged.
- Query-only MCP tools need no approval; only execution tools ask.
- Use TDD: each behavior test must fail before its implementation and pass afterward.

---

### Task 1: Native approval for `run_script`

**Files:**
- Modify: `packages/aiops/agent-controller/src/native-execution.ts`
- Modify: `packages/aiops/agent-controller/src/native-persona.ts`
- Test: `packages/aiops/agent-controller/tests/native-execution.spec.ts`

**Interfaces:**
- Consumes: `requiresSolutionApproval(name: string): boolean` and `ApprovalService.request()`.
- Produces: `run_script` appears in the model tool list and returns `{ kind: 'ask' }` from `tools/pre-execute`; all other tools delegate with `next()`.

- [ ] Change the existing direct-execution test to require a native ask, execution after `allowed-once`, and rejection without execution. Run it and confirm failure because direct calls are currently denied and hidden.
- [ ] Remove the direct-deny guard and the persona filter. Register a scoped `tools/pre-execute` waterfall that returns `{ kind: 'ask', reason: '批准在目标节点执行脚本' }` only when `requiresSolutionApproval(exec.name)` is true.
- [ ] Run `pnpm vitest run packages/aiops/agent-controller/tests/native-execution.spec.ts`; expect all tests to pass.

### Task 2: Approval event projection and API

**Files:**
- Create: `packages/gateway/src/approval-integration/event-projection.ts`
- Create: `packages/gateway/tests/approval-projection.spec.ts`
- Modify: `packages/gateway/src/session-adapter/history-projection.ts`
- Modify: `packages/gateway/src/index.ts`
- Test: `packages/gateway/tests/routes.spec.ts`

**Interfaces:**
- Consumes: `approval/asked`, `approval/decided`, `tool/call`, `tool/result`, `nativeOwners.sessions(uid)`, and `ApprovalService.respond(callId, outcome)`.
- Produces: `projectApprovalEvents(events)` returning `{ id, sessionId, toolName, call, decision?, result? }`; `readNativeEvents(ctx, peer, id)` returning the raw Session events; routes `GET /api/aiops/approvals`, `GET /api/aiops/approvals/:id`, `POST /api/aiops/approvals/:id/approve`, `POST /api/aiops/approvals/:id/reject`, and `GET /api/aiops/approvals/:id/executions`.

- [ ] Add tests for pending, approved, rejected, completed, and failed approval projections, plus foreign-user rejection. Run and confirm the projection module is missing.
- [ ] Implement the pure projection using the latest `approval/asked` for each `callId`, its matching decision, and matching tool result. Reuse the Session pagination used by native history through an exported `readNativeEvents()`.
- [ ] Add ownership-checked routes. `approve` calls `respond(callId, 'allowed-once')`; `reject` calls `respond(callId, 'rejected')`. A false response returns 409. Execution reads only the matching tool result. Do not create or read `solutions.sqlite`.
- [ ] Run projection and route tests; expect all to pass.

### Task 3: Remove the independent solution implementation

**Files:**
- Modify: `packages/gateway/src/index.ts`
- Modify: `packages/gateway/src/session-adapter/history-projection.ts`
- Modify: `packages/aiops/agent-controller/src/index.ts`
- Modify: `packages/aiops/ui-console/src/client/index.ts`
- Modify: `packages/aiops/ui-console/src/client/AiopsConsolePage.tsx`
- Delete: `packages/gateway/src/solution-integration/`
- Delete: `packages/gateway/src/solutions.ts`
- Delete: `packages/gateway/tests/native-solutions.spec.ts`
- Delete: `packages/gateway/tests/solution-service.spec.ts`
- Delete: `packages/gateway/tests/mcp-executor.spec.ts`
- Delete: `packages/aiops/ui-console/src/client/SolutionApprovalDetail.tsx`
- Delete: `packages/aiops/ui-console/tests/solution-approval-detail.spec.tsx`

**Interfaces:**
- Consumes: native approval and tool events only.
- Produces: no `NativeSolutions`, `SolutionService`, `NativeReceipts`, `exec_actions`, custom solution card, or solution SQLite dependency.

- [ ] Remove solution construction, parsing, receipts, and custom solution UI injection from runtime code. Update the operations persona to call the execution tool and wait for native approval instead of emitting `exec_actions`.
- [ ] Delete the independent implementation and its obsolete tests, retaining the backup outside the repository.
- [ ] Run `git diff --check` and all gateway, agent-controller, approval, and UI-console tests; expect no import or behavior failures.

### Task 4: Replace public API documentation and verify deployment

**Files:**
- Modify: `packages/aiops/api-docs/src/client/catalog.ts`
- Modify: `packages/aiops/api-docs/tests/reference.client.spec.tsx`
- Modify: `packages/gateway/README.md`
- Modify: `packages/gateway/README.zh.md`
- Modify: `packages/interaction/user-approval/README.md`
- Modify: `packages/interaction/user-approval/README.zh.md`

**Interfaces:**
- Produces: public documentation for the five `/api/aiops/approvals*` operations and no `/api/aiops/solutions*` operations.

- [ ] Replace solution examples and schemas with native approval `callId`, tool arguments, decision, and tool result examples. Run API documentation tests.
- [ ] Update bilingual package contracts and regenerate translation-pairing records.
- [ ] Run the standard build in `/root/scmms-artifacts/dsh/development-workspace`; expect 9/9 gates.
- [ ] Restart `dsh.service`, verify health and anonymous 401, and exercise a real `run_script` approval through both browser and API. Confirm one `approval/decided`, one tool execution, and no custom solution card.
