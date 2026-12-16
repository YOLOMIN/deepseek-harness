/** Runtime metadata for the in-app API reference; no public documentation routes. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'

export const inject = ['webServer']

function deploymentGatewayOrigin(): string {
  const configured = process.env.DSH_GATEWAY_PUBLIC_ORIGIN
  if (configured !== undefined && configured !== '') return new URL(configured).origin
  const host = process.env.DSH_GATEWAY_HOST ?? '127.0.0.1'
  const port = Number(process.env.DSH_GATEWAY_PORT ?? '3081')
  const visibleHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host
  const hostname = visibleHost.includes(':') && !visibleHost.startsWith('[') ? `[${visibleHost}]` : visibleHost
  return new URL(`http://${hostname}:${String(port)}`).origin
}

/** Publish the Gateway origin used by the in-app reference panel.
 * @param ctx - plugin scope owning the runtime metadata contribution.
 */
export function apply(ctx: Context): void {
  const gatewayOrigin = deploymentGatewayOrigin()
  ctx.on('webserver/index-inject', (table) => {
    table.push({ kind: 'global', name: '__DSH_GATEWAY_ORIGIN__', value: gatewayOrigin })
  })
}
