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
        const origin = window.__DSH_PLATFORM_AUTH_ORIGIN__
        if (origin === undefined) { if (live) setVerified(false); return }
        const response = await fetch(new URL('/platform-auth/identity', origin), {
          method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
          body: '{}', signal: AbortSignal.timeout(5000),
        })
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
    <p role="status">{props.t?.('signInRequired') ?? '请先从接入平台登录后进入智能运维控制台。'}</p>
    <a href="/platform-setup">{props.t?.('platformSetup') ?? '平台对接配置'}</a>
    {(window.__DSH_PLATFORM_LINKS__ ?? []).map(platform => <p key={platform.loginUrl}>
      <a href={new URL(platform.loginUrl).origin}>{props.t?.('platformLogin') ?? '前往平台登录'} · {platform.name}</a>
    </p>)}
  </section>
  return <AiopsConsolePage {...props} />
}
