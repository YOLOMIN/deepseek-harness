/** Platform identity gate: unmount management data after logout or verification failure. */
import { useEffect, useState, type ComponentProps } from 'react'
import { AiopsConsolePage } from './AiopsConsolePage.tsx'

declare global {
  interface Window { __DSH_PLATFORM_LINKS__?: Array<{ name: string; loginUrl: string }> }
}

/** @param props - injected console data callbacks and server access hooks. @returns authenticated console or sign-in notice. */
export function AuthenticatedConsole(props: ComponentProps<typeof AiopsConsolePage>) {
  const [verified, setVerified] = useState(false)
  useEffect(() => {
    let live = true
    let pending = false
    const check = async () => {
      if (pending) return
      pending = true
      try {
        const localResponse = await fetch(new URL('/api/auth/local-identity', window.location.origin), {
          method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
          body: '{}', signal: AbortSignal.timeout(5000),
        })
        const response = localResponse.ok ? localResponse : await fetch(
          new URL('/platform-auth/identity', window.__DSH_PLATFORM_AUTH_ORIGIN__ ?? window.location.origin),
          {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: '{}', signal: AbortSignal.timeout(5000),
          },
        )
        const body = response.ok ? await response.json() as { result?: { ok?: boolean } } : undefined
        if (live) setVerified(body?.result?.ok === true)
      } catch { if (live) setVerified(false) }
      finally { pending = false }
    }
    void check()
    const timer = setInterval(() => { void check() }, 5000)
    function checkOnFocus(): void { void check() }
    window.addEventListener('focus', checkOnFocus)
    return () => { live = false; clearInterval(timer); window.removeEventListener('focus', checkOnFocus) }
  }, [])
  if (!verified) return <section style={{ padding: 24 }}>
    <p role="status">{props.t?.('signInRequired') ?? '请先登录 DSH 账户后进入智能运维控制台。'}</p>
  </section>
  return <AiopsConsolePage {...props} />
}
