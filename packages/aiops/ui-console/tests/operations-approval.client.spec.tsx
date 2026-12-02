// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { OperationsApproval } from '../src/client/OperationsApproval.tsx'

afterEach(() => { cleanup(); vi.useRealTimers() })

it('shows approvals above the composer, explicitly approves once, and displays returned output', async () => {
  let approved = false
  const request = vi.fn(async (action: string) => {
    if (action === 'list') return [{ pushed: true, id: 'one' }, { pushed: true, id: 'two' }]
    if (action === 'approve') { approved = true; return {} }
    if (action === 'executions') return [{ seq: 1, node: 'node-a', cmd: 'uptime', status: 'done', output: 'verified output' }]
    return { id: 'one', title: 'Node diagnosis', plan: '<script>not executable</script>', status: approved ? 'approved' : 'pending-approval', tools: [{ node: 'node-a', cmd: 'uptime' }] }
  })
  render(<OperationsApproval request={request} />)
  const approve = await screen.findByRole('button', { name: '批准并下发' })
  expect(screen.getByRole('button', { name: '方案 2' })).toBeTruthy()
  expect(screen.getByText('verified output', { exact: false })).toBeTruthy()
  expect(document.querySelector('script')).toBeNull()
  fireEvent.click(approve)
  fireEvent.click(approve)
  await waitFor(() => expect(screen.getByText('已批准')).toBeTruthy())
  expect(request.mock.calls.filter(([action]) => action === 'approve')).toHaveLength(1)
})

it('does not offer approval for an unauthorized or failed list request', async () => {
  const request = vi.fn(async () => { throw new Error('unauthorized') })
  render(<OperationsApproval request={request} />)
  await waitFor(() => expect(request).toHaveBeenCalled())
  expect(screen.queryByRole('button', { name: '批准并下发' })).toBeNull()
})

it('reports failed submission without automatically retrying the mutation', async () => {
  const request = vi.fn(async (action: string) => {
    if (action === 'list') return [{ pushed: true, id: 'one' }]
    if (action === 'approve') throw new Error('denied')
    if (action === 'executions') return []
    return { id: 'one', title: 'Node diagnosis', plan: 'plan', status: 'pending-approval' }
  })
  render(<OperationsApproval request={request} />)
  fireEvent.click(await screen.findByRole('button', { name: '批准并下发' }))
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(request.mock.calls.filter(([action]) => action === 'approve')).toHaveLength(1)
})


it('does not restore pending approval when an older poll completes after approval', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  let approved = false
  let detailCalls = 0
  let finishPoll: ((value: unknown) => void) | undefined
  const pending = { id: 'one', title: 'Node diagnosis', plan: 'plan', status: 'pending-approval' }
  const request = vi.fn(async (action: string) => {
    if (action === 'list') return [{ pushed: true, id: 'one' }]
    if (action === 'executions') return []
    if (action === 'approve') { approved = true; return {} }
    detailCalls++
    if (detailCalls === 2) return new Promise(resolve => { finishPoll = resolve })
    return { ...pending, status: approved ? 'approved' : pending.status }
  })
  render(<OperationsApproval request={request} />)
  await screen.findByRole('button', { name: '批准并下发' })
  await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
  expect(finishPoll).toBeDefined()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '批准并下发' })) })
  expect(screen.getByText('已批准')).toBeTruthy()
  await act(async () => { finishPoll!(pending) })
  expect(screen.getByText('已批准')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '批准并下发' })).toBeNull()
})
