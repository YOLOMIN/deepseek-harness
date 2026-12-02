---
kind: upgrade-guide
description: Platform gateway business requests require user delegation, and console entry no longer supplies an owner launch token.
---

# Platform user delegation

English | [中文](guide.zh.md)

## Change

The platform gateway requires `X-AIOps-Delegation` on Copilot, history, statistics, and solution routes. A shared service bearer does not identify a user. `/console` redeems a one-time platform ticket server-side and creates an HttpOnly non-owner browser session instead of returning the Host owner launch token. Missing, invalid, and reused tickets are rejected.

History is loaded from `users/<uid>.json` beside `historyPath`. The legacy shared history file is retained but is not automatically assigned to any user. Platform browser sessions permit owned history reads; native prompting and global management are not granted by this integration.

## Migration

1. Deploy the matching platform delegation, identity, ticket redemption, and MCP authorization endpoints before activating the gateway.
2. Update platform callers to request a delegation credential from their authenticated platform session and send `X-AIOps-Delegation` on gateway business calls. Do not put credentials in model prompts, Session logs, or URLs.
3. Enter `/console?ticket=...` with a fresh platform-issued ticket. Use the separate administrator-owned launch mechanism for Host administration, not the platform entry.
4. Retain legacy history until an administrator can establish ownership; do not copy all shared history into every user's file.
5. Confirm that anonymous and reused-ticket entry is rejected, the redirect contains no owner token, and one user cannot read another user's history or invoke tools outside their platform permissions.

Delegated ACP diagnosis installs `@deepseek-ai/dsh-gateway/tool-policy` through the mandatory package-owned `delegation-policy.patch.yml`, appended after the deployment persona patch on every child launch. Its process-wide monotonic executor guard admits only the configured exact platform MCP and coordination tool names, including child agents; local shell, filesystem, network, arbitrary MCP, and code-execution tools are denied before their bodies run. This is not an operating-system sandbox: trusted plugins and process administrators remain privileged. Platform MCP authorization still checks the initiating user on each request.

The mandatory overlay replaces the required `acp` entry with `delegated-acp`; the guard installs before ACP handlers, and invalid policy configuration fails startup rather than leaving unguarded diagnosis available.

## Browser identity requirement

Reopen DSH from the authenticated operations platform after upgrading. Old owner browser cookies no longer admit a browser without a valid platform session. Machine API Authorization continues through the existing verifier. The operations console verifies identity before loading data and removes its contents after verification fails. The independent External API Reference sidebar panel documents gateway integration and mounted Client Remote contracts; it does not add permissions or an interactive mutation runner.

## Gateway deployment naming

The Gateway package is `@deepseek-ai/dsh-gateway`. Rename deployment overlays from `platform.patch.yml` to `gateway.patch.yml` and update service startup arguments before restarting. Web and Gateway remain in the same `dsh.service`; the service description is `DeepSeek Harness Web and AIOps Gateway`. Platform endpoint and identity field names remain unchanged.
