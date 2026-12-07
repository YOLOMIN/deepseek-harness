/** Browser client for the common operations authentication adapter protocol. */
import type { OperationsPlatformConfig } from '../operations-platform.ts'

declare global {
  interface Window { __DSH_PLATFORM_AUTH_ORIGIN__?: string }
}

/** Locally displayed operations account and its owning provider. */
export interface OperationsAccount {
  name: string
  role: number
  providerId?: string
}

/** Safe fields accepted from an adapter response. */
export interface OperationsReply {
  status: number | undefined
  msg: string | undefined
  username: string | undefined
  role: number | undefined
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

async function readReply(response: Response): Promise<OperationsReply> {
  const body = recordOf(await response.json())
  const data = recordOf(body?.data)
  return {
    status: typeof body?.status === 'number' ? body.status : undefined,
    msg: typeof body?.msg === 'string' ? body.msg : undefined,
    username: typeof data?.username === 'string' ? data.username : undefined,
    role: typeof data?.role === 'number' ? data.role : undefined,
  }
}

/**
 * Authenticate with username and password through one configured adapter.
 * @param platform - adapter connection settings.
 * @param username - platform username.
 * @param password - platform password sent only to the configured adapter.
 * @returns parsed adapter result without the password.
 */
export async function operationsLogin(platform: OperationsPlatformConfig, username: string, password: string): Promise<OperationsReply> {
  const loginUrl = platform.loginUrl.includes('/api/aiops/login')
    ? platform.loginUrl
    : `${platform.loginUrl.replace(/\/$/, '')}/api/aiops/login`
  const response = await fetch(loginUrl, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  return readReply(response)
}

/**
 * Redeem a one-time sign-in ticket through the same adapter protocol.
 * @param platform - adapter connection settings.
 * @param ticket - single-use ticket issued by the operations platform.
 * @returns parsed ticket result.
 */
export async function operationsTicketLogin(platform: OperationsPlatformConfig, ticket: string): Promise<OperationsReply> {
  const response = await fetch(platform.ticketLoginUrl, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket }),
  })
  return readReply(response)
}

/**
 * Check an adapter's configured health endpoint.
 * @param platform - adapter connection settings.
 * @returns whether the health endpoint responds with a successful HTTP status.
 */
export async function operationsHealth(platform: OperationsPlatformConfig): Promise<boolean> {
  if (!platform.healthUrl) return false
  const response = await fetch(platform.healthUrl)
  return response.ok
}

/** Read or revoke the server-owned platform identity over the authenticated Host channel.
 * @param action - account operation, never a username supplied by the browser.
 * @returns verified display account, or null after logout or when no platform session exists.
 */
export async function platformBrowserAccount(action: 'identity' | 'logout'): Promise<OperationsAccount | null> {
  const stored = localStorage.getItem(PLATFORM_ACCOUNT_KEY)
  let local = false
  try { local = (JSON.parse(stored ?? 'null') as { providerId?: string } | null)?.providerId === 'dsh-local' }
  catch { localStorage.removeItem(PLATFORM_ACCOUNT_KEY) }
  if (action === 'logout') {
    const origin = local ? window.location.origin : window.__DSH_PLATFORM_AUTH_ORIGIN__ ?? window.location.origin
    const path = local ? '/api/auth/local-logout' : '/platform-auth/logout'
    const response = await fetch(new URL(path, origin), { method: 'POST', credentials: 'include' })
    if (!response.ok) throw new Error('Sign-out failed')
    return null
  }
  const localAccount = await readAccount('/api/auth/local-identity', window.location.origin)
  if (localAccount !== null) return localAccount
  const origin = window.__DSH_PLATFORM_AUTH_ORIGIN__ ?? window.location.origin
  return readAccount('/platform-auth/identity', origin)
}

const PLATFORM_ACCOUNT_KEY = 'aiops.account'

async function readAccount(path: string, origin: string): Promise<OperationsAccount | null> {
  const response = await fetch(new URL(path, origin), {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}',
  })
  if (!response.ok) return null
  const body = recordOf(await response.json())
  const result = recordOf(body?.result)
  if (result?.ok !== true) return null
  const value = recordOf(result.value)
  if (typeof value?.name !== 'string' || typeof value.role !== 'number') return null
  return { name: value.name, role: value.role, providerId: typeof value.providerId === 'string' ? value.providerId : 'scmms' }
}
