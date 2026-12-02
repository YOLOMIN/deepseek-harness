/** `aiops` namespace dictionaries. */

/** Dictionary namespace owned by this plugin. */
export const NS = 'aiops'

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'signInRequired': '请先完成平台对接配置，并从接入平台登录后使用智能运维控制台。',
  'platformSetup': '平台对接配置',
  'platformLogin': '前往平台登录',
  'archive.title': '评价诊断并归档',
  'archive.description': '请根据实际故障处理效果评价诊断准确性。评价记录保存在 DSH，用于诊断总览；归档后会话从默认列表隐藏，不会删除历史记录。正在执行的诊断请先停止后再归档。',
  'archive.cancel': '取消',
  'archive.accurate': '准确，归档',
  'archive.inaccurate': '不准确，归档',
  'archive.pending': '正在保存评价并归档…',
  'panel': '智能运维控制台',
  'title': '智能运维控制台',
} as const

/** English dictionary. */
export const en: Record<keyof typeof zh, string> = {
  'signInRequired': 'Configure a platform integration and sign in through that platform to use the console.',
  'platformSetup': 'Platform integrations',
  'platformLogin': 'Sign in through platform',
  'archive.title': 'Evaluate and archive diagnosis',
  'archive.description': 'Rate the diagnosis against the actual outcome. DSH stores this evaluation for its overview. Archiving hides the conversation from the default list without deleting its history. Stop active work before archiving.',
  'archive.cancel': 'Cancel',
  'archive.accurate': 'Accurate, archive',
  'archive.inaccurate': 'Inaccurate, archive',
  'archive.pending': 'Saving evaluation and archiving…',
  'panel': 'AI Ops Console',
  'title': 'AI Ops Console',
}

export type AiopsLocaleKey = keyof typeof zh
