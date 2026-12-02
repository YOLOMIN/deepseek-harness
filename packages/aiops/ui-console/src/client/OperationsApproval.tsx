import { useEffect, useRef, useState } from 'react'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'

export interface ApprovalApi {
  request: (action: string, solutionId?: string) => Promise<unknown>
}
interface Solution { id: string; pushed: boolean }
interface Detail { id: string; title: string; status: string; plan: string; tools?: Array<{ node: string; cmd: string }> }
interface Execution { seq: number; node: string; cmd: string; status: string; output?: string }
const labels: Record<string, string> = { 'pending-approval': '待审批', approved: '已批准', executing: '执行中', done: '执行结束', failed: '执行失败', rejected: '已驳回' }

export function OperationsApproval({ request }: ApprovalApi) {
  const [solutions, setSolutions] = useState<Solution[]>([])
  const [selected, setSelected] = useState('')
  const [detail, setDetail] = useState<Detail>()
  const [executions, setExecutions] = useState<Execution[]>([])
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const busy = useRef(false)
  const generation = useRef(0)
  const readVersion = useRef(0)
  useEffect(() => {
    let live = true
    const load = async () => {
      try {
        const value = await request('list') as Solution[]
        if (live && Array.isArray(value)) {
          const unique = [...new Map(value.filter(item => item.pushed && typeof item.id === 'string').map(item => [item.id, item])).values()]
          setSolutions(unique)
          setSelected(current => current || unique[0]?.id || '')
        }
      } catch {
        if (live) { setSolutions([]); setSelected(''); setDetail(undefined) }
      }
    }
    void load()
    const timer = setInterval(() => { void load() }, 5000)
    return () => { live = false; clearInterval(timer); generation.current++ }
  }, [request])
  useEffect(() => {
    if (!selected) return
    const version = ++generation.current
    let live = true
    setDetail(undefined)
    setExecutions([])
    setError('')
    const load = async () => {
      const read = ++readVersion.current
      try {
        const [next, results] = await Promise.all([request('detail', selected), request('executions', selected)])
        if (!live || generation.current !== version || readVersion.current !== read) return
        setDetail(next as Detail)
        setExecutions(Array.isArray(results) ? results as Execution[] : [])
        setError('')
      } catch { if (live && generation.current === version && readVersion.current === read) setError('方案读取失败或无访问权限，请返回接入平台检查授权。') }
    }
    void load()
    const timer = setInterval(() => { if (!busy.current) void load() }, 5000)
    return () => { live = false; clearInterval(timer) }
  }, [selected, request])
  const decide = async (action: 'approve' | 'reject') => {
    if (busy.current || !detail || detail.status !== 'pending-approval') return
    busy.current = true
    readVersion.current++
    setPending(true)
    setError('')
    const version = generation.current
    try {
      await request(action, selected)
      const next = await request('detail', selected) as Detail
      if (version === generation.current) setDetail(next)
    } catch { if (version === generation.current) setError('审批未确认成功，请刷新方案状态后重试；不会自动重复提交。') }
    finally { busy.current = false; setPending(false) }
  }
  if (!solutions.length) return null
  return <section aria-label="处置方案审批" style={{ border: '1px solid var(--border-color, #d4d4d4)', borderRadius: 10, padding: 12, marginBottom: 8, maxHeight: '45vh', overflow: 'auto' }}>
    <header style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <strong>处置方案审批</strong>
      {solutions.map((solution, index) => <button type="button" key={solution.id} disabled={pending} aria-pressed={solution.id === selected} onClick={() => setSelected(solution.id)}>方案 {index + 1}</button>)}
      <span>{detail ? labels[detail.status] ?? detail.status : '正在读取…'}</span>
    </header>
    {error && <p role="alert">{error}</p>}
    {detail && <>
      <p>{detail.title}</p>
      <details><summary>诊断依据及完整方案</summary><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{detail.plan}</pre></details>
      {(detail.tools ?? []).map((tool, index) => <details key={index}><summary>{tool.node} · 动作 {index + 1}</summary><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{tool.cmd}</pre></details>)}
      {detail.status === 'pending-approval' && <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <button type="button" disabled={pending} onClick={() => { void decide('reject') }}>驳回</button>
        <button type="button" disabled={pending} onClick={() => { void decide('approve') }}>批准并下发</button>
      </div>}
      {executions.map(item => <details key={item.seq}><summary>{item.node} · {item.status}</summary><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{item.cmd}{String.fromCharCode(10)}{item.output || '尚无执行输出'}</pre></details>)}
      <small>方案创建不等于执行成功；执行结果以平台回传为准，故障闭环仍需核验。</small>
    </>}
  </section>
}

export function OperationsApprovalDock(props: PropsRuntime<'conversation.input.dock'> & InjectFace<ApprovalApi>) {
  return <OperationsApproval request={props.request} />
}
