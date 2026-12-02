---
description: "Platform operations console Web plugin with agent, RAG, skills, logs, memory, and MCP management tabs."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-aiops

English | [中文](README.zh.md)

## Summary

Add the operations console to the DSH Web sidebar and main panel. The console contains six management tabs for agents, RAG, skills, logs, memory, and MCP, follows the active theme, and enters Sessions through the existing account and Session surfaces.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

<a id="use-this-package"></a>
## Use this package

Mount `@deepseek-ai/dsh-client-ui-aiops` through `aiops.patch.yml`. The plugin contributes the sidebar entry, console panel, localized dictionaries, and account-aware views. The Agents tab is live data: it reads and mutates the roster through the `aiopsAgents` Remote namespace served by `@deepseek-ai/dsh-aiops-agent-controller`, and its open-session action starts a Session bound to the chosen preset through Workspace navigation.

Auxiliary descriptions use a compact **说明** marker with a standard cursor. Their full text appears in a themed tooltip on pointer hover or keyboard focus; resource state, errors, business descriptions, and actions remain visible. The Skills discovery/invocation and MCP invocation cards place their title, help marker, and switch on one line, wrapping only when space is limited. MCP settings show the registry origin, namespace, and endpoint token by default. The Nacos console origin and credentials are collapsed under advanced settings because they are used only to register or unregister MCP Servers.

The DSH sidebar archive action opens a human evaluation dialog for owned diagnosis sessions. Accurate and inaccurate judgments are stored by `aiopsLogs.archive` in DSH before success is reported. Cancellation writes nothing; persistence failures keep the dialog open. The overview reads DSH session events, not platform-side scores.

## Model Experience

None, as the console adds no model-visible content; operations agent identity and tool composition are supplied by `aiops.patch.yml` or `aiops-headless.patch.yml`.

#### KV Cache effect

No model request prefix changes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Management tabs follow the server-issued global Remote access snapshot, not browser-local account data. Each call remains subject to Host authorization. A readable tab does not grant its mutation or credential settings endpoints; those require separate server authorization. Platform diagnostic access does not imply console management access.

<a id="dev-note"></a>
### Dev Note

The package is private to the Platform deployment and is mounted by the repository-owned `aiops.patch.yml`.

Platform-authenticated sessions contribute an operations approval panel to `conversation.input.dock`, directly above the composer. It polls the server-owned `/platform-auth/diagnosis` bridge for the selected session, lists distinct approvals, renders plan and commands as text, and reads execution output without exposing credentials. Approve/reject requires an explicit click and is never automatically retried. Scope unmount clears polling; stale detail reads are ignored after selection changes. Missing authorization clears the panel. This UI is covered by component tests; deployed browser and two-account acceptance are still pending.

Console data callbacks remain stable for the plugin lifetime so state updates do not restart list-loading effects.

The platform deployment requires a verified server-owned platform identity before mounting management content. Verification repeats every five seconds and on focus; failure unmounts the console and clears its local data. Old DSH owner browser cookies do not substitute for platform login.

## Ownership and setup

The access entry owns public sign-in presentation and console management actions. Anonymous visitors see configured platform login links, administrator setup and public API documentation; no business data is included.

The public entry follows the DSH neutral theme and typography, separates platform sign-in from setup and API documentation, and stacks actions on narrow screens. It supports system dark mode and keyboard focus without scripts or private resources.
