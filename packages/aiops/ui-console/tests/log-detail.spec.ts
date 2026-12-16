import { expect, it } from 'vitest'
import type { AiopsLogDetail } from '@deepseek-ai/dsh-aiops-log-controller/types'
import { logDetailEntries } from '../src/client/log-detail.ts'

function detail(eventType: string, data: AiopsLogDetail['data']): AiopsLogDetail {
  return {
    row: {
      id: 'session-one:1', time: 1, level: 'info', kind: 'decision', agent: '运维智能体',
      summary: '日志摘要', sessionId: 'session-one',
    },
    eventType,
    data,
  }
}

it('presents a completed turn as readable fields instead of raw JSON', () => {
  const entries = logDetailEntries(detail('turn/end', { turn: 1, reason: { kind: 'completed' } }))
  expect(entries).toEqual([
    { label: '事件', value: '诊断轮次结束' },
    { label: '诊断轮次', value: '第 1 轮' },
    { label: '结束状态', value: '正常完成' },
  ])
})

it('presents model output text and token usage', () => {
  const entries = logDetailEntries(detail('assistant/message', {
    turn: 2,
    message: { content: [{ type: 'text', text: '磁盘空间不足。' }] },
    usage: { outputTokens: 18 },
  }))
  expect(entries).toContainEqual({ label: '输出内容', value: '磁盘空间不足。', multiline: true })
  expect(entries).toContainEqual({ label: '输出 Token', value: '18' })
})

it('presents tool outcome and returned text', () => {
  const entries = logDetailEntries(detail('tool/result', {
    turn: 1,
    message: { toolCallId: 'call-one', isError: false, content: [{ type: 'text', text: 'node-a 在线' }] },
  }))
  expect(entries).toContainEqual({ label: '调用状态', value: '调用成功' })
  expect(entries).toContainEqual({ label: '返回内容', value: 'node-a 在线', multiline: true })
})
