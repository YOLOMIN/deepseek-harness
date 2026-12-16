import type { AiopsLogDetail } from '@deepseek-ai/dsh-aiops-log-controller/types'

export interface LogDetailEntry {
  readonly label: string
  readonly value: string
  readonly multiline?: true
}

const TURN_END_LABELS: Record<string, string> = {
  completed: '正常完成',
  aborted: '已中止',
  blocked: '阻塞',
  error: '失败',
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function contentText(value: unknown): string {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  return value.flatMap((block) => {
    const item = record(block)
    return item.type === 'text' && typeof item.text === 'string' ? [item.text] : []
  }).join('')
}

function baseEntries(detail: AiopsLogDetail, event: string): LogDetailEntry[] {
  const entries: LogDetailEntry[] = [{ label: '事件', value: event }]
  const turn = record(detail.data).turn
  if (typeof turn === 'number') entries.push({ label: '诊断轮次', value: `第 ${turn} 轮` })
  return entries
}

/**
 * Project a committed log event into concise Chinese fields for the detail dialog.
 * @param detail - full log detail returned by the log controller.
 * @returns ordered fields; verbose payloads remain available in the raw-event disclosure.
 */
export function logDetailEntries(detail: AiopsLogDetail): LogDetailEntry[] {
  const data = record(detail.data)
  switch (detail.eventType) {
    case 'turn/start':
      return baseEntries(detail, '诊断轮次开始')
    case 'turn/end': {
      const entries = baseEntries(detail, '诊断轮次结束')
      const reason = record(data.reason)
      const kind = typeof reason.kind === 'string' ? reason.kind : ''
      entries.push({ label: '结束状态', value: TURN_END_LABELS[kind] ?? (kind === '' ? '未知' : kind) })
      const error = record(reason.error)
      if (typeof error.message === 'string' && error.message !== '') {
        entries.push({ label: '失败原因', value: error.message, multiline: true })
      }
      return entries
    }
    case 'assistant/message': {
      const entries = baseEntries(detail, '模型输出')
      const text = contentText(record(data.message).content).trim()
      if (text !== '') entries.push({ label: '输出内容', value: text, multiline: true })
      const outputTokens = record(data.usage).outputTokens
      if (typeof outputTokens === 'number') entries.push({ label: '输出 Token', value: String(outputTokens) })
      return entries
    }
    case 'assistant/attempt': {
      const entries = baseEntries(detail, '模型调用')
      entries.push({ label: '调用状态', value: '未完成（失败、重试或取消）' })
      return entries
    }
    case 'tool/result': {
      const entries = baseEntries(detail, '工具调用结果')
      const message = record(data.message)
      entries.push({ label: '调用状态', value: message.isError === true ? '调用失败' : '调用成功' })
      const text = contentText(message.content).trim()
      if (text !== '') entries.push({ label: '返回内容', value: text, multiline: true })
      return entries
    }
    default: {
      const entries = baseEntries(detail, detail.eventType)
      entries.push({ label: '事件数据', value: JSON.stringify(detail.data, null, 2), multiline: true })
      return entries
    }
  }
}
