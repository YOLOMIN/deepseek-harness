---
description: "Read-only DSH external API reference browser plugin."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-api-docs

English | [中文](README.zh.md)

## Use this package

Mount the plugin through `aiops.patch.yml`. The More menu lists integration APIs between external platforms and DSH, with Web and Gateway addresses derived from the runtime environment and credentials represented by placeholders. No public documentation routes are registered. Examples use the generic `user` subject header and identify GET sources for session and solution ids. Endpoint details lead with purpose, method and path; authentication requirements use labelled items, while code identifiers, paths, parameters, responses and examples use code formatting.

## Model Experience

None: no model tools, prompts, token usage, or KV-cache changes.

## Known Limitations and Deferred Work

Gateway descriptions must follow the deployed implementation. Unsupported operations explicitly document their 409 response. Examples use placeholders and do not execute online requests.
