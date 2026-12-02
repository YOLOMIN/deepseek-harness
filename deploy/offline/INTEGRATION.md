# DSH external-platform integration reference

## Scope

The archive contains DSH Web, Gateway and operations plugins, not model, platform, Nacos or RAG services. Existing centralized-operations integration uses the AIOps APIs. Scheduling integration requires a compatible adapter; changing the URL alone does not implement it. Each instance supports one platformOrigin and platform-local numeric uid. Use separate instances, ports, configuration and DSH_HOME for different platforms. MCP names and workspace titles are deployment configuration; existing deployments may retain their original names. APIs are pre-stable; record archive SHA256, manifest and adapter version.

## Platform frontend/backend to Gateway

Use Gateway port 3081, not Web port 3080. Centralized-operations callers use Authorization: Bearer <gateway token>; chat additionally requires a sealed user body field. Platform browsers call their own authenticated backend, which forwards the Gateway Bearer token and user subject; service tokens never reach the browser. The deployment targets one centralized operations platform. Browser-session credentials and server-side service credentials serve different steps of that same integration and do not represent two platforms. OPTIONS is unauthenticated.

| Method | Path | Input and result |
| --- | --- | --- |
| GET | /health | Public upstream probe; 200 or 502; not business readiness |
| POST | /api/aiops/browser-session | X-SCMMS-User and optional tab body; returns data.url, a one-use Web entry URL valid for 60 seconds |
| POST | /api/aiops/chat | message, optional sessionId/sandboxMode; SSE |
| POST | /api/aiops/permission | requestId, allow:boolean; ACP tool permission, not approval; unused by native execution |
| POST | /api/aiops/cancel | sessionId; cancel own diagnosis |
| GET | /api/aiops/sessions | Own history |
| GET | /api/aiops/overview | Real statistics and latest 10 diagnoses |
| GET | /api/aiops/session | id query; report details |
| DELETE | /api/aiops/session | id query; ACP only; native returns 409 |
| GET | /api/aiops/mode | sandboxMode; native mutable=false |
| POST | /api/aiops/mode | sandboxMode; native policy changes return 409 |
| POST | /api/aiops/solutions/{id}/approve | Optional reason; platform approval/dispatch; never automatically retry |
| POST | /api/aiops/solutions/{id}/reject | Optional reason; reject; never automatically retry |
| GET | /api/aiops/solutions/{id}/executions | Actual platform execution records |

JSON generally uses {status:0,msg:"",data:...}; nonzero status is failure even with HTTP 200. Invalid identity returns 401; ownership rejection may return 403; policy conflicts return 409. Check both HTTP and business status. Request bodies are limited to 64 KiB. Proxy solution IDs accept 8-64 letters, digits or hyphens.

## DSH browser to Web

| Method | Path | Input / success value |
| --- | --- | --- |
| POST | /platform-auth/identity | Empty object; {name,role,providerId} |
| POST | /platform-auth/logout | Empty object; null |
| POST | /platform-auth/diagnosis | sessionId, action, optional solutionId/reason; platform result |

Replies use {result:{ok:true,value:...}} or result.ok=false. These endpoints belong to Web port 3080, not Gateway port 3081. Send the HttpOnly browser cookie with credentials:include and the configured console Origin. Cross-site requests are rejected. Web and Gateway must share a hostname; HTTPS deployments must proxy Gateway over HTTPS too. Diagnosis actions are list/detail/executions/approve/reject; all except list require a solutionId belonging to that session. Cookies are HttpOnly, SameSite=Lax, use gatewayUserIdleTimeoutMs (8 hours by default) as an absolute browser lifetime, and are Secure under HTTPS. The platform can revoke the underlying identity sooner. Identity is rechecked every 5 seconds; logout, invalidation or account replacement revokes authorization. Restart requires platform login again.

## Inbound Gateway token

Set `DSH_GATEWAY_AUTH_TOKENS` as a comma-separated list. Missing or invalid external Authorization returns HTTP 401, `WWW-Authenticate: Bearer` and `{status:-1,msg:"unauthorized"}`. This token only authorizes Gateway access; it is not a platform user identity. The `user` field remains separate for chat; other endpoints require X-SCMMS-User. The current centralized-operations backend reuses its MCP service credential for Gateway calls, so the Gateway accepted-token list must include that server-side credential. Never include real credentials in an archive. An empty list is invalid; there is no unauthenticated fallback.

## Gateway to platform: the receiving team implements these APIs

| Method | Platform path | Input / successful response |
| --- | --- | --- |
| GET | /api/aiops/health | Public; HTTP 2xx |
| GET | /api/aiops/identity | Bearer service token and X-SCMMS-User; {status:0,data:{uid:positive safe integer,username:string,role:number,manageConsole:boolean}} |
| POST | /api/aiops/solutions | Both credentials; plan; {status:0,data:{id:string,page?:string}} |
| GET | /api/aiops/solutions/{id} | Both credentials; {status:0,data:details} |
| POST | /api/aiops/solutions/{id}/approve | Both credentials; optional reason; {status:0,data:result} |
| POST | /api/aiops/solutions/{id}/reject | Both credentials; optional reason; {status:0,data:result} |
| GET | /api/aiops/solutions/{id}/executions | Both credentials; {status:0,data:actual execution records} |
| MCP HTTP | /mcp | Both credentials; initialization, discovery and calls |

Both credentials means Authorization: Bearer service token plus X-SCMMS-User carrying an opaque platform-issued user subject. healthPath, solutionsPath and identityPath are configurable; the default identityPath is /api/aiops/identity. The platform validates login state, account status and current permissions on each identity/MCP request. The current adapter uses a random opaque grant verified by the platform, not a cryptographically encrypted identity payload. Gateway does not accept a client-supplied username as proof of identity. Keep uid stable and never reuse it. Only strict manageConsole=true grants management, not a particular username. The platform enforces ownership, resource filtering, approval deduplication, dispatch and audit.

Plan JSON is {title,question,plan,tools:[{node,cmd,reason?}],source:"dsh-copilot",sessionId}. At most 20 executable actions are extracted from fenced JSON; plain answers are not automatically pushed. Platform details/execution data must match the frontend adapter. Approval success does not mean execution completion; query status after an uncertain dispatch rather than repeating approval.

## DSH to MCP and SSE

Default tools are node-list, host-list, metric-query, alarm-list, node-cmd-exec and solution-status, prefixed mcp__<mcpServerName>__. Parameters come from MCP tools/list inputSchema. Keep service credentials server-side; pass user delegation through child agents and tools. The platform checks user validity, roles, resource scope and operation permission on every call. Shared service tokens must not elevate restricted or audit-only accounts; command execution requires platform approval.

Use streaming fetch or curl -N, not native EventSource without custom headers. Disable proxy buffering. Native events are session({sessionId}), delta({kind:"text"|"thinking",text}), tool({phase:"call"|"result",name,callId,isError?}), final({text}), solution({pushed,id?,actions?,reason?}), status({cancelled?,message?}) and error({message}). ACP additionally uses permission interaction. Retain the initial session ID for later messages. A solution event may follow final; read the complete stream. Disconnection is not success.

## Acceptance and troubleshooting

1. Install using README.md and run bin/check-config. It validates static environment/local directories only, not networking or credentials. The full profile needs registry/RAG/model configuration; Nacos management writes need console credentials.
2. Verify health and unauthenticated Web/history rejection. Request /api/aiops/browser-session from the authenticated platform backend and redeem its one-use Web URL; no long-lived token may remain in the URL. Test management and restricted accounts separately.
3. Test two users for history isolation, resource filtering and logout invalidation. On authorized test nodes verify real-model diagnosis, explicit approval, dispatch, receipts and fault recheck.
4. Test expired delegation, denied permission, upstream/model failures and repeated approvals. Record sanitized requests, timestamps, sessionId, solutionId, checksums and logs without credentials or one-use entry URLs.
5. For health 502 check upstream/network; for 401 check delegation/identity; for management denial check manageConsole; for loading failures check registry/RAG; for missing receipts check platform solutions/executions. API reference is under Web More > External API documentation.

Archive checks cover isolated startup, health and unauthenticated rejection, not real-model business acceptance. Receiving teams complete workflow acceptance on authorized resources.

Before authenticated integration, open `/platform-setup`, authenticate with the current DSH deployment-owner startup token, and configure the platform login endpoint to match `DSH_PLATFORM_ORIGIN`. The public homepage, API reference and setup entry are readable without platform sign-in; private configuration and sessions remain protected. The owner setup entry reuses the platform editor from Settings.
