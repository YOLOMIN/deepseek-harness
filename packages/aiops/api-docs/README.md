---
description: "Read-only DSH external API reference browser plugin."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-api-docs

English | [中文](README.zh.md)

## Use this package

Mount the plugin through `aiops.patch.yml`. The More menu and public `/api-docs` page list only APIs between the operations platform and DSH, excluding local account management, documentation self-references and native DSH Remote methods. Examples derive Web and Gateway addresses from the runtime environment while credentials remain placeholders. `/api-docs/catalog` is public and does not invoke business operations or grant permissions. The public page follows the DSH neutral theme and supports narrow screens and keyboard focus.

## Model Experience

None: no model tools, prompts, token usage, or KV-cache changes.

## Known Limitations and Deferred Work

Gateway descriptions must follow the deployed implementation. Unsupported operations explicitly document their 409 response. Examples use placeholders and do not execute online requests.
