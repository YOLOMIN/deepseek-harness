/**
 * MCP 接口管理的浏览器数据面：经 ctx.remote.aiopsMcp 查询 Nacos MCP 注册中心清单、
 * 查看详情、连接/断开 MCP Server，并读写只读注册中心与调用开关设置。
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the ctx.remote merge into this program.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-aiops-mcp-controller/remote'
import type {
  AiopsMcpConnectionTest, AiopsMcpQuery, AiopsMcpServerDetail, AiopsMcpServerPage, AiopsMcpSettings,
} from '@deepseek-ai/dsh-aiops-mcp-controller/types'

/** MCP tab data and action surface injected by the plugin apply closure. */
export interface AiopsMcpFace {
  listServers: (input: AiopsMcpQuery) => Promise<AiopsMcpServerPage>
  getServerDetail: (name: string) => Promise<AiopsMcpServerDetail>
  connectServer: (name: string) => Promise<number>
  disconnectServer: (name: string) => Promise<void>
  getSettings: () => Promise<AiopsMcpSettings>
  saveSettings: (input: AiopsMcpSettings) => Promise<AiopsMcpSettings>
  testSettings: (input: AiopsMcpSettings) => Promise<AiopsMcpConnectionTest>
}

function unwrap<T>(result: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { message: string } }): T {
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

/** Bind the aiopsMcp namespace into one plain-callback face. */
export function createAiopsMcpFace(ctx: ClientContext): AiopsMcpFace {
  return {
    listServers: async input => unwrap(await ctx.remote.aiopsMcp.list(input)),
    getServerDetail: async name => unwrap(await ctx.remote.aiopsMcp.detail({ name })),
    connectServer: async name => unwrap(await ctx.remote.aiopsMcp.connect({ name })).toolCount,
    disconnectServer: async (name) => { unwrap(await ctx.remote.aiopsMcp.disconnect({ name })) },
    getSettings: async () => unwrap(await ctx.remote.aiopsMcp.getSettings()),
    saveSettings: async input => unwrap(await ctx.remote.aiopsMcp.saveSettings(input)),
    testSettings: async input => unwrap(await ctx.remote.aiopsMcp.testSettings(input)),
  }
}
