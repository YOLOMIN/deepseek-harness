---
description: "Read-only DSH external API reference browser plugin."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-api-docs

English | [中文](README.zh.md)

## Use this package

Mount the plugin through `aiops.patch.yml`. The More menu and public `/api-docs` page share the project HTTP catalog, divided into platform integration and local-account/platform-configuration sections. Entries include authentication, parameters, response descriptions and placeholder examples. Native DSH Remote methods are not enumerated. `/api-docs/catalog` is public and does not invoke business operations or grant permissions. The public page follows the DSH neutral theme and supports narrow screens and keyboard focus.

## Model Experience

None: no model tools, prompts, token usage, or KV-cache changes.

## Known Limitations and Deferred Work

Gateway descriptions must follow the deployed implementation. Unsupported operations explicitly document their 409 response. Examples use placeholders and do not execute online requests.
