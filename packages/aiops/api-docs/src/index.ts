/** Public, read-only documentation routes; business authentication is unchanged. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-typert-registry'
import { gatewayEntries } from './client/catalog.ts'

export const inject = ['webServer', 'typert']

/** Register public reference routes on the main Web listener.
 * @param ctx - plugin scope owning the route registrations and runtime descriptors.
 */
export function apply(ctx: Context): void {
  for (const path of ['/api-docs', '/api-docs/catalog']) {
    ctx.effect(() => ctx.webServer.register({ kind: 'exact', path, handler: (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return }
      if (path === '/api-docs/catalog') {
        const entries = gatewayEntries('<GATEWAY_ORIGIN>')
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(req.method === 'HEAD' ? undefined : JSON.stringify({ entries }))
        return
      }
      res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'")
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(req.method === 'HEAD' ? undefined : publicPage)
    } }), `api-docs: ${path}`)
  }
}

const publicPage = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DSH 对外 API 说明</title>
<style>
:root{color-scheme:light dark;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;--page:#f9fafb;--surface:#fff;--text:#0f1115;--muted:#667085;--border:#d5d9e0;--hover:#f1f3f5;color:var(--text);background:var(--page);font-size:16px}
*{box-sizing:border-box}body{margin:0;line-height:1.65}header,main{max-width:1440px;margin:auto;padding:28px 32px}header{border-bottom:1px solid var(--border)}h1{margin:0 0 12px;font-size:1.75rem;font-weight:600}p{color:var(--muted);max-width:80ch}input,button{font:inherit;min-height:40px;padding:8px 14px;border:1px solid var(--border);border-radius:12px;background:var(--surface);color:inherit}input{flex:1;min-width:0}button{cursor:pointer}button:hover{background:var(--hover)}:focus-visible{outline:2px solid #4d6bfe;outline-offset:3px}.toolbar{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:24px}.grid{display:grid;grid-template-columns:minmax(240px,30%) minmax(0,1fr);gap:24px}nav{max-height:72dvh;overflow:auto}nav button{display:block;width:100%;text-align:left;margin-bottom:8px;overflow-wrap:anywhere;font-size:.875rem}nav button[aria-pressed=true]{background:var(--text);color:var(--surface);border-color:var(--text)}article{background:var(--surface);padding:28px;border:1px solid var(--border);border-radius:20px;min-width:0;overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--hover);border-radius:12px;padding:16px;font-size:.8125rem;line-height:1.7}h2{font-size:1.25rem}h3{font-size:.875rem;margin-top:24px}a{color:inherit;text-underline-offset:4px}#status{color:var(--muted);font-size:.8125rem}
@media(prefers-color-scheme:dark){:root{--page:#151517;--surface:#1c1c1f;--text:#f9fafb;--muted:#a2a8b4;--border:#44444b;--hover:#27272b}}
@media(max-width:760px){.grid{grid-template-columns:1fr}nav{max-height:240px}header,main{padding:20px 16px}article{padding:20px}.toolbar input{flex-basis:100%}button{min-height:48px}}
</style></head><body><header><h1>DSH 对外 API 说明</h1><p>本项目平台对接接口，以及 DSH 本地账户和平台配置管理接口参考。公开只读，无需登录；不展开 DSH 原生 Remote 接口。诊断、本地管理、审批及执行结果查询仍须身份认证与授权。</p><p>调用示例使用地址及凭据占位符，不公开部署密钥或用户信息。<a href="/">返回 DSH</a></p></header>
<main><div class="toolbar"><label for="search">搜索接口</label><input id="search" aria-label="搜索用途或路径" placeholder="搜索用途或路径"><button type="button" id="refresh">刷新接口目录</button><span id="status" role="status">加载中</span></div><div class="grid"><nav id="list" aria-label="接口列表"></nav><article id="detail"></article></div></main>
<script>
let entries=[], selected='';
const list=document.getElementById('list'), detail=document.getElementById('detail'), status=document.getElementById('status');
function show(entry){selected=entry.id;detail.replaceChildren();for(const [label,value] of [['接口',entry.method+' '+entry.path],['用途',entry.purpose],['认证与权限',entry.auth],['请求参数',entry.parameters],['响应结构',entry.response],['调用示例',entry.example],['约束',entry.notes]]){const title=document.createElement('h3');title.textContent=label;const content=document.createElement('pre');content.textContent=typeof value==='string'?value:JSON.stringify(value,null,2);detail.append(title,content)}for(const button of list.querySelectorAll('button'))button.setAttribute('aria-pressed',String(button.dataset.id===selected))}
function render(){const query=document.getElementById('search').value.toLowerCase();const filtered=entries.filter(e=>(e.path+' '+e.purpose).toLowerCase().includes(query));list.replaceChildren();for(const [group,label] of [['gateway','平台对接'],['local','本地账户与平台配置']]){const grouped=filtered.filter(e=>e.group===group);if(!grouped.length)continue;const heading=document.createElement('h2');heading.textContent=label;list.append(heading);for(const entry of grouped){const button=document.createElement('button');button.textContent=entry.method+' '+entry.path+' — '+entry.purpose;button.dataset.id=entry.id;button.onclick=()=>show(entry);list.append(button)}}const active=filtered.find(e=>e.id===selected)||filtered[0];if(active)show(active);else detail.textContent='没有匹配接口'}
async function refresh(){status.textContent='加载中';try{const response=await fetch('/api-docs/catalog',{credentials:'omit',cache:'no-store'});if(!response.ok)throw new Error('HTTP '+response.status);const catalog=await response.json();entries=catalog.entries;status.textContent='接口总数: '+entries.length;render()}catch(error){entries=[];list.replaceChildren();detail.textContent='接口目录读取失败，请刷新重试';status.textContent=String(error)}}
document.getElementById('search').oninput=render;document.getElementById('refresh').onclick=refresh;void refresh();
</script></body></html>`
