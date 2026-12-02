/** Owner-authenticated platform configuration independent from platform sign-in. */
import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { operationsPlatformsFromJson } from './operations-platform.ts'

async function readSetupBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    bytes += chunk.byteLength
    if (bytes > 65536) throw new Error('配置内容超过 64 KiB')
    chunks.push(chunk)
  }
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('请求必须为 JSON 对象')
  return value as Record<string, unknown>
}

function reply(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value))
}

/** Register the public entry and owner-only configuration operations.
 * @param ctx - account plugin scope with connection, settings and Web server available.
 */
export function installPlatformSetup(ctx: Context): void {
  async function handleSetup(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    const url = new URL(req.url ?? '/', 'http://dsh.invalid')
    if (url.pathname === '/platform-setup' && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(303, { Location: '/platform-setup.html' })
      res.end()
      return
    }
    const expectedOrigin = `${ctx.webServer.protocol}//${req.headers.host ?? ''}`
    if (req.method !== 'GET' && req.headers.origin !== expectedOrigin) {
      reply(res, 403, { message: '配置操作必须从本服务页面发起' })
      return
    }
    if (url.pathname === '/platform-setup/auth' && req.method === 'POST') {
      const body = await readSetupBody(req)
      if (typeof body.token !== 'string' || body.token.length > 1024) {
        reply(res, 400, { message: '请输入 DSH 部署管理员启动令牌' })
        return
      }
      ctx.connection.authorizeOwnerIndex({
        headers: req.headers, method: 'GET', url: `/?token=${encodeURIComponent(body.token)}`,
      }, {
        writeHead(status, headers) {
          res.writeHead(status, { ...headers, ...(status === 303 ? { location: '/platform-setup' } : {}) })
        },
        end(body) { res.end(body) },
      })
      return
    }
    if (!ctx.connection.isOwnerAuthenticated(req)) {
      reply(res, 401, { message: '需要 DSH 部署管理员认证；平台用户不能修改接入配置' })
      return
    }
    const descriptor = ctx.settings.describe().find(row => row.ns === 'ui-settings-account')
    if (descriptor === undefined || typeof descriptor.value !== 'object' || descriptor.value === null) {
      reply(res, 503, { message: '平台配置尚未准备好，请稍后重试' })
      return
    }
    if (url.pathname !== '/platform-setup/config') {
      reply(res, 404, { message: 'not found' })
      return
    }
    if (req.method === 'POST') {
      const body = await readSetupBody(req)
      if (typeof body.operationsPlatformsJson !== 'string' || typeof body.defaultPlatformId !== 'string'
        || typeof body.revision !== 'number' || !Number.isSafeInteger(body.revision)) {
        reply(res, 400, { message: '配置字段或版本无效' })
        return
      }
      const config = operationsPlatformsFromJson(body.operationsPlatformsJson, body.defaultPlatformId)
      await ctx.settings.update('ui-settings-account', {
        operationsPlatformsJson: JSON.stringify(config.operationsPlatforms), defaultPlatformId: config.defaultPlatformId,
      }, body.revision)
      reply(res, 200, { saved: true })
      return
    }
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET, POST')
      reply(res, 405, { message: 'method not allowed' })
      return
    }
    const operationsPlatformsJson: unknown = Reflect.get(descriptor.value, 'operationsPlatformsJson')
    const defaultPlatformId: unknown = Reflect.get(descriptor.value, 'defaultPlatformId')
    if (typeof operationsPlatformsJson !== 'string' || typeof defaultPlatformId !== 'string') {
      throw new Error('平台配置字段不可用')
    }
    reply(res, 200, { revision: descriptor.revision, operationsPlatformsJson, defaultPlatformId })
  }
  function dispatchSetup(req: IncomingMessage, res: ServerResponse): void {
    void handleSetup(req, res).catch((error: unknown) => {
      if (!res.writableEnded) reply(res, 400, { message: error instanceof Error ? error.message : '配置操作失败' })
    })
  }
  for (const path of ['/platform-setup', '/platform-setup/auth', '/platform-setup/config']) {
    ctx.effect(() => ctx.webServer.register({ kind: 'exact', path, handler: dispatchSetup }), `platform setup: ${path}`)
  }
}
