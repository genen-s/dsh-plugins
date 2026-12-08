/**
 * crossbot-tool：跨 bot 协作工具（纯 JS，无需编译）。
 *
 * 让一个 agent 能看见并唤醒本机 dsh-im-connect 管理的**其它** bot 会话，
 * 而不需要用户在 IM 里人工转述。三个工具：
 *   crossbot_channels  列出所有 IM 账号 + 可派活会话（含 agentPreset / cwd / 最后活跃）
 *   crossbot_send       向目标会话注入一条用户消息，真唤醒对方的 agent
 *   crossbot_read       读目标会话最近若干条 user/assistant 消息
 *
 * 实现依据（2026-10-06 实测 dsh-im-connect@0.1.62 + DSH 0.2.0-rc.2 源码）：
 *   - `sessionController.prompt()` 是公开 API（dsh-api-session-controller），
 *     可向进程内**任意** sessionId 注入消息并唤醒其 agent，不限于调用者自己。
 *   - 对方 agent 的回复会照常投递回 IM：gateway.ts 的 assistant/message 分支
 *     调用 deliver() 时**不**要求 deferred 日志存在对应条目（skip 仅在
 *     blocked / 渠道降级时为真），因此注入消息产生的回复不会被丢弃。
 *
 * 权限模型（三重，全部在配置里可调）：
 *   1. 调用者身份：运行时校验发起 agent 的 session header agentPreset 是否在
 *      allowPresets 内。本插件是 profile 级 insert，工具本身对所有预设可见，
 *      所以这一层是必须的（否则小能也能用它）。
 *   2. 派活目标：目标会话的预设必须在 allowTargets 内。
 *   3. 账号范围：allowChannels 非空时，仅允许这些 IM 账号被寻址。
 */

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import Schema from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'crossbot-tool'
export const inject = ['tools', 'agents', 'sessionController']

const DEFAULTS = {
  stateDir: '',
  // 谁**能看见工具**。只有这些 preset 的 agent 拿得到 crossbot_*。
  allowPresets: ['xiaoa', 'xiaoxin', 'xiaoxin-ptc'],
  // 谁**能派活**（crossbot_send）。刻意与 allowPresets 分开：
  // 2026-10-09 用户指令：xiaoxin（小芯）加入派活方。
  // 2026-10-12 用户指令：xiaoxin-ptc（小芯_PTC）也加入派活方。
  // 仍保留只读方：opencode-omo（微信1）不在此列，三个 bot 全互派活会成环烧配额。
  allowSendPresets: ['xiaoa', 'xiaoxin', 'xiaoxin-ptc'],
  // 与 cordis.patch.yml 的 allowTargets 保持一致；两边必须同值，
  // 否则「用默认配置直接构造」与「按 profile 加载」会得到不同的可派活名单。
  allowTargets: ['xiaoa', 'xiaoxin', 'xiaoxin-ptc', 'opencode-omo'],
  allowChannels: [],
  maxTextChars: 1800,
  readMaxMessages: 20,
}

export const Config = Schema.object({
  stateDir: Schema.string().default(''),
  allowPresets: Schema.array(Schema.string()).default(DEFAULTS.allowPresets),
  allowSendPresets: Schema.array(Schema.string()).default(DEFAULTS.allowSendPresets),
  allowTargets: Schema.array(Schema.string()).default(DEFAULTS.allowTargets),
  allowChannels: Schema.array(Schema.string()).default(DEFAULTS.allowChannels),
  maxTextChars: Schema.number().default(DEFAULTS.maxTextChars),
  readMaxMessages: Schema.number().default(DEFAULTS.readMaxMessages),
})

/** 读取 im-connect 的状态文件；任一失败都不抛，返回空结构让工具报「未取得」。 */
function readState(stateDir) {
  const sessions = []
  let channels = {}
  try {
    const raw = JSON.parse(readFileSync(join(stateDir, 'sessions.json'), 'utf8'))
    for (const [key, value] of Object.entries(raw)) {
      if (!value || typeof value !== 'object') continue
      if (key.startsWith('history:')) continue // 归档索引，不是活动绑定
      const v = value
      const sessionId = v.sessionId
      if (typeof sessionId !== 'string' || !sessionId.startsWith('im:')) continue
      sessions.push({
        sessionId,
        channel: typeof v.channel === 'string' && v.channel ? v.channel : key.split(':')[0] || '',
        kind: v.kind === 'group' ? 'group' : 'dm',
        chatId: typeof v.chatId === 'string' && v.chatId ? v.chatId : chatIdOf(sessionId),
        title: typeof v.title === 'string' ? v.title : undefined,
        updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : undefined,
        agentPreset: typeof v.agentPreset === 'string' ? v.agentPreset : undefined,
        cwd: typeof v.cwd === 'string' ? v.cwd : undefined,
      })
    }
  } catch { /* sessions.json 不可读时按 0 个会话处理 */ }
  try {
    const parsed = JSON.parse(readFileSync(join(stateDir, 'channels.json'), 'utf8'))
    channels = parsed.channels || {}
  } catch { channels = {} }
  return { sessions, channels }
}

/** 从 im:<channel>:<kind>:<stamp>:<chatId> 解出 chatId，去掉 13 位以上的时间戳段。 */
function chatIdOf(sessionId) {
  const rest = sessionId.slice('im:'.length)
  const first = rest.indexOf(':')
  const second = rest.indexOf(':', first + 1)
  if (first <= 0 || second <= first) return ''
  let chatId = rest.slice(second + 1)
  const third = chatId.indexOf(':')
  if (third > 0 && /^\d{13,}$/.test(chatId.slice(0, third))) chatId = chatId.slice(third + 1)
  return chatId
}

/** 列出可派活会话；only 非空时只保留匹配的 label / sessionId。 */
function resolveTargets(stateDir, config, only) {
  const { sessions, channels } = readState(stateDir)
  const out = []
  for (const s of sessions) {
    const account = channels[s.channel]
    const preset = s.agentPreset || (account && account.agentPreset) || 'standard'
    if (!config.allowTargets.includes(preset)) continue
    if (config.allowChannels.length > 0 && !config.allowChannels.includes(s.channel)) continue
    if (!s.chatId) continue
    const label = `${(account && account.name) || s.channel}/${s.kind}:${s.chatId}`
    if (only && only !== label && only !== s.sessionId) continue
    out.push({
      sessionId: s.sessionId,
      label,
      channel: s.channel,
      kind: s.kind,
      agentPreset: preset,
      cwd: s.cwd || (account && account.cwd) || '',
      updatedAt: s.updatedAt || '',
    })
  }
  return out
}

function controllerOf(scope) {
  const bag = scope
  return typeof bag.get === 'function' ? bag.get('sessionController') : undefined
}

/**
 * 取本次调用的发起 agent。
 * 首选 ToolExecution.agent（由 agent loop 按次注入，是权威身份）；
 * 次选 ctx.agents.currentInitiator()（同步 driver 路径的 initiator 边界）。
 * 刻意**不**用 agents.list()[0]：同进程常有多个 IM 会话存活，
 * 按注册序取第一个会把工具错授给别的 bot。
 */
function initiatorAgent(exec, scope) {
  if (exec && exec.agent) return exec.agent
  const agents = scope && scope.agents
  return agents && typeof agents.currentInitiator === 'function' ? agents.currentInitiator() : undefined
}

function presetOf(agent) {
  return agent && agent.session && agent.session.header ? agent.session.header.agentPreset : undefined
}

/** 从事件里抽纯文本；非文本块（image/file/tool-call）不参与。 */
function textOf(content) {
  if (!Array.isArray(content)) return ''
  return content
    .filter(b => b && typeof b === 'object' && b.type === 'text')
    .map(b => String(b.text == null ? '' : b.text))
    .join('\n')
    .trim()
}

// 输出 schema 用的是 value schema DSL，required 由编译器从属性上的
// `required: true` 自动汇总（dsh-tools lib/index.js:602-612）：
//   - 顶层**不能**写 `required` 数组（assertAuthorKeys 会拒绝）；
//   - 只有根对象的直接属性允许 `required: true`，嵌套进 items 后会被拒绝。
// 所以嵌套项只声明类型与说明，必填性只在根层属性上表达。
const CHANNELS_RESULT = {
  type: 'object',
  additionalProperties: false,
  properties: {
    channels: {
      type: 'array',
      description: '本机配置的全部 IM 账号（来源 channels.json）。',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          channel: { type: 'string', required: true, description: '账号 id，例如 qq_4023d96bf1c9。' },
          name: { type: 'string', description: '账号显示名。' },
          platform: { type: 'string', required: true, description: '平台：qq / weixin / feishu 等。' },
          agentPreset: { type: 'string', required: true, description: '该账号默认使用的 agent 预设。' },
          cwd: { type: 'string', description: '该账号的工作目录。' },
          enabled: { type: 'boolean', description: '是否启用。' },
        },
      },
    },
    targets: {
      type: 'array',
      description: '当前允许派活的目标会话（已按配置过滤）。',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          label: { type: 'string', required: true, description: '寻址用标签，传给 crossbot_send 的 target。' },
          sessionId: { type: 'string', required: true, description: '底层会话 id（im: 前缀）。' },
          agentPreset: { type: 'string', required: true, description: '目标会话的 agent 预设。' },
          kind: { type: 'string', description: 'dm 或 group。' },
          cwd: { type: 'string', description: '目标工作目录。' },
          updatedAt: { type: 'string', description: '目标会话最后更新时间。' },
        },
      },
    },
  },
}

const SEND_RESULT = {
  type: 'object',
  additionalProperties: false,
  properties: {
    accepted: { type: 'boolean', required: true, description: '消息是否已进入目标 agent 的 inbox。' },
    label: { type: 'string', description: '实际投递到的会话标签。' },
    sessionId: { type: 'string', description: '目标会话 id。' },
    requestId: { type: 'string', description: '客户端生成的请求 id，用于在目标会话里定位这条消息。' },
    chars: { type: 'number', description: '实际注入的字符数。' },
    note: { type: 'string', description: '提示：accepted 只表示进入 inbox，不表示对方已读完。' },
  },
}

const READ_RESULT = {
  type: 'object',
  additionalProperties: false,
  properties: {
    label: { type: 'string', required: true, description: '读取的会话标签。' },
    sessionId: { type: 'string', required: true, description: '会话 id。' },
    messages: {
      type: 'array',
      description: '按时间正序的最近消息。',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          role: { type: 'string', required: true, description: 'user 或 assistant。' },
          text: { type: 'string', required: true, description: '消息纯文本。' },
          turn: { type: 'number', description: '该消息所在回合序号（会话事件缺省时整键不发）。' },
          time: { type: 'number', description: '事件时间戳（毫秒）。' },
        },
      },
    },
    truncated: { type: 'boolean', description: '是否因长度上限截断。' },
    note: { type: 'string', description: '空会话时的提示；有消息时整键不发。' },
  },
}

export function apply(ctx, config) {
  const stateDir = config.stateDir !== ''
    ? config.stateDir
    : join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'dsh-im-connect')

  /** 运行时身份闸门：发起 agent 的 preset 必须在 allowPresets 内。 */
  function assertAllowed(exec) {
    const preset = presetOf(initiatorAgent(exec, ctx))
    if (!preset) throw new Error('crossbot: 无法确认调用者 agent 预设，拒绝执行')
    if (!config.allowPresets.includes(preset)) {
      throw new Error(`crossbot: 预设 ${preset} 无权使用跨 bot 工具`)
    }
    return preset
  }

  /**
   * 派活闸门：与读取闸门分开。小汇被允许**读**小乐和小能（allowPresets），
   * 但默认不在 allowSendPresets 里，所以它不能反过来给小乐派活——
   * 这是刻意的：三个 bot 互相派活会形成消息环并放大 quota 消耗。
   */
  function assertSendAllowed(exec) {
    const preset = assertAllowed(exec)
    if (!config.allowSendPresets.includes(preset)) {
      throw new Error(`crossbot: 预设 ${preset} 只有读取权，无派活权（allowSendPresets 未包含它）`)
    }
    return preset
  }

  ctx.effect(() => {
    ctx.tools.register(defineTool({
      name: 'crossbot_channels',
      description: 'List the IM accounts on this machine and the cross-bot sessions you are allowed to hand work to. Call this first to learn the exact target labels accepted by crossbot_send. Sessions whose agent preset is not allowed never appear.',
      parameters: {},
      output: { schema: CHANNELS_RESULT, render: (_a, v) => [{ type: 'text', text: JSON.stringify(v, null, 2) }] },
      async execute(_args, exec) {
        assertAllowed(exec)
        const { channels } = readState(stateDir)
        const targets = resolveTargets(stateDir, config)
        return {
          channels: Object.entries(channels).map(([channel, c]) => ({
            channel,
            name: c.name,
            platform: (c && c.platform) || '',
            agentPreset: (c && c.agentPreset) || 'standard',
            cwd: c && c.cwd,
            enabled: !c || c.enabled !== false,
          })),
          targets: targets.map(t => ({
            label: t.label,
            sessionId: t.sessionId,
            agentPreset: t.agentPreset,
            kind: t.kind,
            cwd: t.cwd,
            updatedAt: t.updatedAt,
          })),
        }
      },
    }))

    ctx.tools.register(defineTool({
      name: 'crossbot_send',
      description: "Send a task to another bot running on this machine over IM. The text is injected into that bot's live IM session, waking its agent exactly as if a person had typed it, and its reply is delivered back to that IM chat automatically. Use this instead of asking the user to relay work by hand.",
      parameters: {
        target: {
          type: 'string',
          required: true,
          description: 'Target label from crossbot_channels, or the full im: session id.',
        },
        text: {
          type: 'string',
          required: true,
          description: "The task text, written for the receiving bot. State the goal, the angle, and the constraints. Plain text only.",
        },
      },
      timeoutMs: 30_000,
      output: { schema: SEND_RESULT, render: (_a, v) => [{ type: 'text', text: JSON.stringify(v, null, 2) }] },
      async execute(args, exec) {
        assertSendAllowed(exec)
        const body = String(args.text || '').trim()
        if (!body) throw new Error('crossbot_send: text 不能为空')
        if (body.length > config.maxTextChars) {
          throw new Error(`crossbot_send: text 超长（${body.length} > ${config.maxTextChars}），请精简后再发`)
        }
        const matches = resolveTargets(stateDir, config, args.target)
        if (matches.length === 0) {
          throw new Error(`crossbot_send: 找不到可派活目标 ${args.target}。先调用 crossbot_channels 看可用 label。`)
        }
        const chosen = matches[0]
        const controller = controllerOf(ctx)
        if (!controller || typeof controller.prompt !== 'function') {
          throw new Error('crossbot_send: 宿主未暴露 sessionController.prompt，无法注入')
        }
        exec.signal.throwIfAborted()
        const requestId = crypto.randomUUID()
        await controller.prompt(
          { requestId, sessionId: chosen.sessionId, mode: 'queue', content: [{ type: 'text', text: body }] },
          exec.signal,
        )
        return {
          accepted: true,
          label: chosen.label,
          sessionId: chosen.sessionId,
          requestId,
          chars: body.length,
          note: '已进入对方 inbox。是否已读、是否回完，用 crossbot_read 确认。',
        }
      },
    }))

    ctx.tools.register(defineTool({
      name: 'crossbot_read',
      description: 'Read the most recent user and assistant messages of a cross-bot IM session, to confirm whether the other bot received your task and what it answered.',
      parameters: {
        target: {
          type: 'string',
          required: true,
          description: 'Target label from crossbot_channels, or the full im: session id.',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of messages to return, 1 to 50. Defaults to 20.',
        },
      },
      timeoutMs: 20_000,
      output: { schema: READ_RESULT, render: (_a, v) => [{ type: 'text', text: JSON.stringify(v, null, 2) }] },
      async execute(args, exec) {
        assertAllowed(exec)
        const limit = Math.min(Math.max(Math.trunc(args.limit == null ? config.readMaxMessages : args.limit), 1), 50)
        const matches = resolveTargets(stateDir, config, args.target)
        if (matches.length === 0) {
          throw new Error(`crossbot_read: 找不到会话 ${args.target}。先调用 crossbot_channels。`)
        }
        const chosen = matches[0]
        const controller = controllerOf(ctx)
        if (!controller || typeof controller.follow !== 'function') {
          throw new Error('crossbot_read: 宿主未暴露 sessionController.follow')
        }
        // follow 的首个 snapshot 帧自带最近历史，比伪造 throughSeq 调 page 更可靠。
        // frame.records 每项是 { type: 'event', event } —— 事件本体在 .event 上，
        // 直接读 record.type 会永远拿不到 user/message。
        const messages = []
        const stream = controller.follow({
          address: { kind: 'session', sessionId: chosen.sessionId },
          maxMessages: 200,
        }, exec.signal)
        for await (const frame of stream) {
          const records = frame && Array.isArray(frame.records) ? frame.records : []
          for (const record of records) {
            const event = record && record.event ? record.event : record
            if (!event || (event.type !== 'user/message' && event.type !== 'assistant/message')) continue
            if (event.surfaceOp && event.surfaceOp !== 'append') continue
            // 正文位置两种形状（2026-10-07 实测 session.v4.jsonl）：
            //   assistant/message → data.message.content；
            //   user/message      → data.content（没有 message 层！）。
            // 旧代码只读 data.message.content，user 消息全被吞
            // —— 即验收三步法"拉到但内容缺失"分支的根因。
            const data = event.data
            let content
            if (event.type === 'user/message') {
              // 只认 source.kind='user'：真实用户消息与 crossbot/巡检注入都是它；
              // time-context / dsh-mnemon / skill-catalog 等 harness 噪声整条排除。
              const kind = data && data.source && data.source.kind
              if (kind !== 'user') continue
              content = data && data.content
            } else {
              content = data && data.message && data.message.content
            }
            const text = textOf(content)
            if (!text) continue
            // lossless JSON 校验拒收嵌套 undefined（"value is not lossless JSON"），
            // 缺省字段只能**不建键**，不能赋 undefined —— 2026-10-07 修复点。
            const entry = { role: event.type === 'user/message' ? 'user' : 'assistant', text }
            if (data && typeof data.turn === 'number') entry.turn = data.turn
            if (typeof event.time === 'number') entry.time = event.time
            messages.push(entry)
          }
          break
        }
        const kept = messages.slice(-limit)
        const result = {
          label: chosen.label,
          sessionId: chosen.sessionId,
          messages: kept,
          truncated: messages.length > kept.length,
        }
        if (messages.length === 0) {
          result.note = '该会话暂无消息：可能从未通过 IM 发过消息，或对方已归档会话。'
        }
        return result
      },
    }))

    return () => { /* 工具随 scope 卸载自动注销 */ }
  }, 'crossbot-tool.serve')
}
