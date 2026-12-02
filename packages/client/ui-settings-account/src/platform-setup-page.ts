/** Public entry loads the shared platform editor without booting the authenticated application. */
export const setupPage = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>DSH 平台对接配置</title><style>html,body{margin:0;height:100%;color-scheme:light dark}iframe{display:block;width:100%;height:100dvh;border:0}</style></head>
<body><iframe src="/platform-setup.html" title="平台对接配置"></iframe></body></html>`
