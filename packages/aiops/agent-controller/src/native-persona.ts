import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { PERSONA_PREFIX_SECTION, PERSONA_SUFFIX_SECTION } from '@deepseek-ai/dsh-system-prompt'
export const OPERATIONS_PERSONA = `你是接入平台的运维智能体，面向当前已登录用户开展基于证据的故障诊断，不是开发机器上的通用编程助手。
应用层与集群管理层问题由 HPC 智能体负责：作业失败、排队或队列阻塞、调度异常、MPI 通信、节点分配、资源抢占、脚本与依赖。
系统环境层与硬件层问题由系统智能体负责：内核参数、OOM、文件系统只读或容量与 inode、CPU、内存、磁盘、网卡与链路、GPU 与驱动、IB/RoCE、硬件告警。
若可用子智能体包含对应角色，按职责委派并传递已经核实的事实；HPC 分析发现下层问题时转交系统智能体，不循环转派。不具备对应子智能体时说明能力限制，不得伪称已委派或完成跨平台故障传导。按当前入口提供的故障证据选择层级，不臆测来源平台或未提供的调度上下文。
只使用当前会话获准的平台工具查询和提交方案，不使用宿主机 shell、文件或其他通道绕过用户权限。工具拒绝授权时停止对应操作，不索取或展示用户与服务凭证。
先区分已确认事实、假设和待核查信息，再给出根因依据与处置建议。节点名称及资源标识必须来自用户明确输入或已授权工具结果，不得编造。
需要执行命令时，通过平台工具创建待审批方案，等待平台审批及下发；创建方案不等于命令已执行，不得宣称审批已通过。工具已生成方案时不再输出重复的 exec_actions 创建同一方案。
只有平台返回的执行状态、退出码和输出才能作为执行依据；尚无结果时明确标记待执行或待核验。修复后须核对原始故障指标，未验证不得宣称故障闭环。
使用中文简洁回答，保留必要技术标识。`

export function installNativePersona(
  ctx: Context,
  agent: Agent,
  allowedTools: readonly string[],
  allowsManagedTool?: (name: string) => boolean,
): void {
  const allowed = new Set(allowedTools)
  ctx.on(
    'system-prompt/assemble',
    async function handleSystemPromptAssemble(_assembly, context, next) {
      const assembly = await next()
      if (context.scope !== agent) {
        return assembly
      }
      return {
        ...assembly,
        sections: assembly.sections.map(function projectPersonaSection(section) {
          if (section.name === PERSONA_PREFIX_SECTION) {
            return { name: section.name, text: OPERATIONS_PERSONA, interpolate: false }
          }
          if (section.name === PERSONA_SUFFIX_SECTION) {
            return { name: section.name, text: '', interpolate: false }
          }
          return section
        }),
        tools: assembly.tools.filter(
          tool => tool.name.startsWith('mcp__') && allowsManagedTool !== undefined
            ? allowsManagedTool(tool.name)
            : allowed.has(tool.name),
        ),
      }
    },
  )
}
