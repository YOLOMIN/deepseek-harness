/** Console presentation and management actions; no transport or credential storage. */
export const CONSOLE_MANAGEMENT_ACTIONS = [
  'aiopsAgents/list',
  'aiopsAgents/create',
  'aiopsAgents/update',
  'aiopsAgents/destroy',
  'aiopsSkills/list',
  'aiopsSkills/detail',
  'aiopsSkills/installSkill',
  'aiopsSkills/uninstallSkill',
  'aiopsSkills/getSettings',
  'aiopsSkills/saveSettings',
  'aiopsSkills/testSettings',
  'aiopsMcp/list',
  'aiopsMcp/detail',
  'aiopsMcp/connect',
  'aiopsMcp/disconnect',
  'aiopsMcp/register',
  'aiopsMcp/unregister',
  'aiopsMcp/getSettings',
  'aiopsMcp/saveSettings',
  'aiopsMcp/testSettings',
  'aiopsLogs/query',
  'aiopsLogs/detail',
  'aiopsLogs/overview',
  'aiopsLogs/evaluate',
  'aiopsLogs/archive',
  'aiopsMemory/list',
  'aiopsMemory/detail',
  'aiopsMemory/promote',
  'aiopsMemory/forget',
  'aiopsMemory/getRecallConfig',
  'aiopsMemory/saveRecallConfig',
  'aiopsRag/listBases',
  'aiopsRag/createBase',
  'aiopsRag/deleteBase',
  'aiopsRag/pageDocuments',
  'aiopsRag/uploadDocument',
  'aiopsRag/deleteDocuments',
  'aiopsRag/pageChunks',
  'aiopsRag/searchKb',
  'aiopsRag/getPlatformInfo',
  'aiopsRag/updateBase',
  'aiopsRag/updateChunk',
  'aiopsRag/getSettings',
  'aiopsRag/saveSettings',
  'aiopsRag/testSettings',
  'aiopsRag/listEmbeddingModels',
] as const

/** Render a public sign-in page without exposing management or conversation data.
 * @param platformUrl - trusted deployment fallback for existing integrations.
 * @param platforms - configured login endpoints and names, projected without credentials.
 * @returns public HTML with escaped links and a separate administrator setup entry.
 */
export function publicConsolePage(
  platformUrl: string,
  platforms?: ReadonlyArray<{ readonly name: string; readonly loginUrl: string }>,
): string {
  function escapeHtml(value: string): string {
    return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
      .replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll("'", '&#39;')
  }
  const configured = platforms ?? [{ name: '对接平台', loginUrl: platformUrl }]
  const links = configured.flatMap(function platformLink(platform) {
    const url = new URL(platform.loginUrl)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return []
    }
    return [`<a class="button primary" href="${escapeHtml(url.origin)}/">前往${escapeHtml(platform.name)}登录</a>`]
  }).join('')
  const notice = configured.length === 0
    ? '尚未配置接入平台，请由部署管理员先完成平台对接配置。'
    : '请登录已对接的平台，再从平台的智能运维入口进入控制台。'
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>DSH 智能运维控制台</title>
<style>
:root {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  color-scheme: light dark;
  --page: #f9fafb;
  --surface: #fff;
  --text: #0f1115;
  --muted: #667085;
  --border: #ebeef2;
  --hover: #f5f6f7;
  --primary: #0f1115;
  --foreground: #fff;
  --focus: #4d6bfe;
  color: var(--text);
  background: var(--page);
  font-size: 14px;
}
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; min-height: 100svh; display: flex; flex-direction: column; }
header { padding: 24px 32px; font-size: 16px; font-weight: 600; letter-spacing: .04em; }
main { flex: 1; display: grid; place-items: center; padding: 24px 24px 80px; }
.welcome { width: 100%; max-width: 640px; }
h1 { margin: 0; font-size: 28px; line-height: 1.4; font-weight: 600; letter-spacing: -.02em; }
.subtitle { color: var(--muted); margin: 12px 0 32px; line-height: 1.7; }
.panel { padding: 28px; border: 1px solid var(--border); border-radius: 20px; background: var(--surface); }
h2 { margin: 0; font-size: 16px; line-height: 24px; font-weight: 600; }
.notice { margin: 10px 0 20px; line-height: 1.8; color: var(--muted); }
.login-actions, .setup-actions { display: flex; flex-wrap: wrap; gap: 12px; }
.button { display: inline-flex; align-items: center; justify-content: center; min-height: 36px; padding: 7px 14px;
  border: 1px solid var(--border); border-radius: 12px; color: var(--text); text-decoration: none;
  line-height: 22px; overflow-wrap: anywhere; text-align: center; max-width: 100%; }
.button:hover { background: var(--hover); }
.button.primary { background: var(--primary); color: var(--foreground); border-color: var(--primary); }
.button.primary:hover { opacity: .85; }
a:focus-visible { outline: 2px solid var(--focus); outline-offset: 4px; }
.setup { margin-top: 24px; padding-top: 24px; border-top: 1px solid var(--border); }
.setup h2 { margin-bottom: 14px; }
.hint { margin: 16px 0 0; color: var(--muted); font-size: 12px; line-height: 1.8; }
footer { padding: 0 24px 24px; text-align: center; color: var(--muted); font-size: 12px; line-height: 1.8; }
@media (prefers-color-scheme: dark) {
  :root { --page: #151517; --surface: #1c1c1f; --text: #f9fafb; --muted: #a2a8b4;
    --border: #303035; --hover: #27272b; --primary: #f9fafb; --foreground: #0f1115; }
}
@media (max-width: 520px) {
  header { padding: 20px; }
  main { padding: 20px 16px 40px; }
  h1 { font-size: 24px; }
  .panel { padding: 20px; }
  .login-actions, .setup-actions { flex-direction: column; }
  .button { width: 100%; }
}
</style>
</head>
<body>
<header aria-label="DSH">DSH</header>
<main>
<section class="welcome" aria-labelledby="welcome-title">
<h1 id="welcome-title">DSH 智能运维控制台</h1>
<p class="subtitle">统一的故障诊断与运维协作入口。</p>
<div class="panel">
<h2>登录控制台</h2>
<p class="notice">当前未登录或登录已失效。${notice}</p>
<nav class="login-actions" aria-label="对接平台登录">${links}</nav>
<section class="setup" aria-labelledby="setup-title">
<h2 id="setup-title">接入与开发</h2>
<nav class="setup-actions" aria-label="接入与开发">
<a class="button" href="/platform-setup">平台对接配置</a>
<a class="button" href="/api-docs">对外 API 说明</a>
</nav>
<p class="hint">首次接入不依赖平台登录；配置修改需要 DSH 部署管理员认证。</p>
</section>
</div>
</section>
</main>
<footer>登录后可访问本人会话，管理及工具调用按权限授权。</footer>
</body>
</html>`
}
