// 离线自检（2026-10-08 按本机环境改写自分享包 selftest.mjs）：
//   不启动 DSH，只验证插件能被 node 解析、配置 Schema 能过、
//   目标解析在本机真实状态文件上产出预期结果。**绝不发任何消息。**
//
// 与原版差异（仅环境适配，不弱化断言）：
//   1. preset 名是 xiaoa / xiaoxin / opencode-omo，不是 xiaole/xiaohui/xiaoneng；
//   2. 夹具 session id 不硬编码 —— 一律从 sessions.json 现役值取
//      （原版 10-06 硬编码旧 id，重连后失效，曾让 read 回归死在意料之外的地方）；
//   3. 新增「外人 preset 被拒」与「label 寻址」两条用例。
import { readFileSync } from 'node:fs'

const SELF = { read: 'xiaoxin', send: 'xiaoa', third: 'opencode-omo', readOnly: 'opencode-omo' }

const mod = await import('./index.js')

console.log('exports:', Object.keys(mod).sort().join(', '))
if (mod.name !== 'crossbot-tool') throw new Error(`name 不对: ${mod.name}`)
if (typeof mod.apply !== 'function') throw new Error('缺少 apply')
if (!mod.Config) throw new Error('缺少 Config')

// —— Schema 校验：默认值必须自洽 ——
const defaults = new mod.Config({})
console.log('schema defaults:', JSON.stringify(defaults))
for (const key of ['allowPresets', 'allowTargets', 'allowChannels', 'maxTextChars', 'readMaxMessages', 'stateDir']) {
  if (!(key in defaults)) throw new Error(`Schema 缺少默认键 ${key}`)
}
if (!Array.isArray(defaults.allowPresets) || !defaults.allowPresets.includes(SELF.send)) {
  throw new Error(`allowPresets 默认值应含 ${SELF.send}`)
}
if (!Array.isArray(defaults.allowSendPresets) || !defaults.allowSendPresets.includes(SELF.send)) {
  throw new Error(`allowSendPresets 默认值应含 ${SELF.send}`)
}

// —— 配置层与代码默认值必须同值（作者在 DEFAULTS 里写死的约束）——
const stateDir = process.env.DSH_HOME ? `${process.env.DSH_HOME}/dsh-im-connect` : `${process.env.HOME}/.dsh/dsh-im-connect`
const patch = readFileSync(new URL('./cordis.patch.yml', import.meta.url), 'utf8')
for (const preset of [...defaults.allowPresets, ...defaults.allowSendPresets, ...defaults.allowTargets]) {
  if (!patch.includes(preset)) throw new Error(`cordis.patch.yml 缺 preset ${preset}，与 index.js 默认值不一致`)
}
console.log('OK: cordis.patch.yml 与 index.js DEFAULTS 的 preset 名单一致')

// —— 真实状态文件：目标解析必须命中本机现役会话 ——
const sessions = JSON.parse(readFileSync(`${stateDir}/sessions.json`, 'utf8'))
const targets = []
for (const [key, value] of Object.entries(sessions)) {
  if (!value || typeof value !== 'object') continue
  if (key.startsWith('history:')) continue
  const v = value
  if (typeof v.sessionId !== 'string' || !v.sessionId.startsWith('im:')) continue
  const rest = v.sessionId.slice('im:'.length)
  const first = rest.indexOf(':')
  const second = rest.indexOf(':', first + 1)
  let chatId = rest.slice(second + 1)
  const third = chatId.indexOf(':')
  if (third > 0 && /^\d{13,}$/.test(chatId.slice(0, third))) chatId = chatId.slice(third + 1)
  if (!defaults.allowTargets.includes(v.agentPreset)) continue
  targets.push({ key, sessionId: v.sessionId, kind: v.kind, chatId, agentPreset: v.agentPreset })
}
console.log('现役可寻址目标:', targets.length)
for (const t of targets) console.log('  -', t.agentPreset, t.sessionId, '|', t.kind, '|', t.chatId)
if (targets.length === 0) {
  console.log('WARN: 状态文件里当前没有可寻址会话（bot 还没在该 IM 里发过言）。这不阻塞插件加载，但阻塞 read 回归。')
}
for (const t of targets) {
  if (!t.chatId) throw new Error(`chatId 解析失败: ${t.sessionId}`)
}

console.log('OK: 插件解析与目标解析自检通过')

// —— 权限闸门实测：伪造不同 preset 的 agent ——
const registered = []
const fakeCtx = {
  agents: { currentInitiator: () => ({ session: { header: { agentPreset: SELF.read } } }) },
  tools: { register: (t) => registered.push(t) },
  effect: (fn) => { fn(); return () => {} },
}
mod.apply(fakeCtx, new mod.Config({}))
console.log('registered tools:', registered.map(t => t.name).sort().join(', '))
if (registered.length !== 3) throw new Error(`应注册 3 个工具，实际 ${registered.length}`)

const chan = registered.find(t => t.name === 'crossbot_channels')
const noSignal = { signal: new AbortController().signal }

// 1) 不在 allowPresets 的 preset → 必须被拒
const outsider = 'opencode-palette'
let rejected = false
try {
  await chan.execute({}, { ...noSignal, agent: { session: { header: { agentPreset: outsider } } } })
} catch (e) { rejected = /无权/.test(e.message); console.log(`${outsider} 调用被拒:`, e.message) }
if (!rejected) throw new Error(`权限闸门失效：${outsider} 竟然能调用 crossbot 工具`)

// 2) 小芯可读 → 放行
const xinOut = await chan.execute({}, { ...noSignal, agent: { session: { header: { agentPreset: SELF.read } } } })
console.log(`${SELF.read} 读取放行，看到 targets:`, xinOut.targets.map(t => t.agentPreset).sort().join(', ') || '(空)')
if (xinOut.targets.length < 1) throw new Error('小芯应至少能看到一个目标')

// 3) 小芯派活 → 应放行（2026-10-09 用户指令给小芯开了派活权）。
//    注意：这条用例只验证**闸门放行**，不真正注入 —— 用 dryRun 参数打桩 prompt。
let xinSendOk = false
{
  const send = registered.find(t => t.name === 'crossbot_send')
  const stubRegistered = []
  // 打桩 sessionController.prompt，确认闸门过了且参数正确，不真发消息。
  let captured = null
  const stubCtx = {
    agents: { currentInitiator: () => ({ session: { header: { agentPreset: SELF.read } } }) },
    tools: { register: (t) => { if (t.name === 'crossbot_send') stubRegistered.push(t) } },
    effect: (fn) => { fn(); return () => {} },
    get: () => ({ prompt: async (req) => { captured = req } }),
  }
  mod.apply(stubCtx, new mod.Config({}))
  const stubSend = stubRegistered.find(t => t.name === 'crossbot_send')
  const target0 = (await chan.execute({}, { ...noSignal, agent: { session: { header: { agentPreset: SELF.read } } } })).targets[0]
  try {
    const out = await stubSend.execute({ target: target0.label, text: '闸门测试（未真发）' },
      { ...noSignal, agent: { session: { header: { agentPreset: SELF.read } } } })
    xinSendOk = out.accepted === true
    console.log(`${SELF.read} 派活放行 ->`, out.label, '| prompt 已调用:', Boolean(captured))
    if (!captured) throw new Error('小芯派活放行但 prompt 未被调用')
    if (captured.sessionId !== target0.sessionId) throw new Error(`注入目标错：${captured.sessionId}`)
  } catch (e) {
    throw new Error(`小芯派活闸门异常：${e.message}`)
  }
}
if (!xinSendOk) throw new Error('小芯应已获得派活权（2026-10-09 指令）')

// 3b) opencode-omo（微信1）→ 必须被拒。它**不在 allowPresets**，
//     所以在第一层「能否看见工具」就被拦下（更严于只读），断言放宽到两种拒绝理由。
let roBlocked = false
try {
  const send = registered.find(t => t.name === 'crossbot_send')
  await send.execute({ target: xinOut.targets[0].label, text: '测试' },
    { ...noSignal, agent: { session: { header: { agentPreset: SELF.third } } } })
} catch (e) { roBlocked = /只有读取权|无权使用/.test(e.message); console.log(`${SELF.third} 派活被拒:`, e.message) }
if (!roBlocked) throw new Error(`${SELF.third} 竟有派活权，闸门过宽`)

// 4) 小A 调用 → 应放行
const aOut = await chan.execute({}, { ...noSignal, agent: { session: { header: { agentPreset: SELF.send } } } })
const presets = aOut.targets.map(t => t.agentPreset).sort()
console.log(`${SELF.send} 看到的目标 preset:`, presets.join(', '))
if (presets.length < 1) throw new Error('应至少 1 个可派活目标')

// 5) 身份未知 → 拒绝（空 ctx，模拟 loop 未注入 agent）
const bareRegistered = []
const bareCtx = { tools: { register: t => bareRegistered.push(t) }, effect: fn => { fn(); return () => {} } }
mod.apply(bareCtx, new mod.Config({}))
const bareChan = bareRegistered.find(t => t.name === 'crossbot_channels')
let unknownRejected = false
try { await bareChan.execute({}, { ...noSignal }) } catch (e) { unknownRejected = /无法确认/.test(e.message); console.log('身份未知被拒:', e.message) }
if (!unknownRejected) throw new Error('身份未知时未拒绝')

console.log(`OK: 闸门四项（外人拒 / ${SELF.read} 可读可派活 / ${SELF.third} 不可用 / 身份未知拒）全部通过`)

// —— 回归：follow() 的 frame.records 每项是 { type:'event', event } ——
// 曾经直接读 record.type，导致 crossbot_read 永远返回空。
const readRegistered = []
const readCtx = {
  tools: { register: t => readRegistered.push(t) },
  effect: fn => { fn(); return () => {} },
  get: () => ({
    async *follow() {
      yield {
        type: 'snapshot',
        cursor: 42,
        records: [
          // 形状照抄真实 session.v4.jsonl：
          // user/message 正文在 data.content、无 data.message、无 turn、带 source.kind；
          // assistant/message 正文在 data.message.content、带 turn。
          // 第二条 user 是 harness 噪声（source.kind≠user），必须被过滤，否则消息数=3。
          { type: 'event', event: { type: 'user/message', time: 1, surfaceOp: 'append', data: { content: [{ type: 'text', text: '派给我的活' }], id: 'u1', role: 'user', source: { kind: 'user' } } } },
          { type: 'event', event: { type: 'user/message', time: 3, surfaceOp: 'append', data: { content: [{ type: 'text', text: '<system-reminder> harness 噪声' }], id: 'u2', role: 'user', source: { kind: 'time-context' } } } },
          { type: 'event', event: { type: 'assistant/message', time: 2, surfaceOp: 'append', data: { turn: 2, message: { role: 'assistant', content: [{ type: 'text', text: '做完了' }] } } } },
          { type: 'event', event: { type: 'tool/call', time: 4, data: {} } },
          { type: 'event', event: { type: 'turn/end', time: 5, data: { turn: 2 } } },
        ],
      }
    },
  }),
}
mod.apply(readCtx, new mod.Config({}))
const readTool = readRegistered.find(t => t.name === 'crossbot_read')
// 夹具 session id 必须取状态文件现役值，不能硬编码旧 id。
if (targets.length === 0) throw new Error('read 回归需要状态文件里有可寻址会话夹具')
const readOut = await readTool.execute(
  { target: targets[0].sessionId },
  { ...noSignal, agent: { session: { header: { agentPreset: SELF.send } } } },
)
console.log('crossbot_read 解析出:', JSON.stringify(readOut.messages, null, 0))
if (readOut.messages.length !== 2) throw new Error('回归失败：应解析出 2 条消息，实际 ' + readOut.messages.length)
if (readOut.messages[0].text !== '派给我的活' || readOut.messages[1].text !== '做完了') throw new Error('回归失败：消息文本不对')
if (readOut.messages[1].role !== 'assistant') throw new Error('回归失败：role 映射不对')
console.log('OK: follow() frame 形状回归通过（2 条消息，角色正确）')

// —— 回归：输出必须是 lossless JSON ——
// 嵌套 undefined 会被宿主校验拒收（"value is not lossless JSON"），任何键都不许是 undefined。
function firstNonLossless(v, path = 'value') {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return null
  if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0) ? null : `${path} = ${String(v)}`
  if (typeof v !== 'object') return `${path} = ${typeof v} (${String(v)})`
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) { const r = firstNonLossless(v[i], `${path}[${i}]`); if (r) return r }
    return null
  }
  for (const k of Object.keys(v)) { const r = firstNonLossless(v[k], `${path}.${k}`); if (r) return r }
  return null
}
const bad = firstNonLossless(readOut)
if (bad) throw new Error(`lossless 回归失败：${bad}`)
const emptyCtx = {
  tools: { register: t => { if (t.name === 'crossbot_read') readRegistered.push(t) } },
  effect: fn => { fn(); return () => {} },
  get: () => ({ async *follow() { yield { type: 'snapshot', cursor: 1, records: [] } } }),
}
mod.apply(emptyCtx, new mod.Config({}))
const emptyTool = readRegistered.filter(t => t.name === 'crossbot_read').at(-1)
const emptyOut = await emptyTool.execute(
  { target: targets[0].sessionId },
  { ...noSignal, agent: { session: { header: { agentPreset: SELF.send } } } },
)
if (emptyOut.messages.length !== 0) throw new Error('空会话应返回 0 条消息')
if (typeof emptyOut.note !== 'string' || !emptyOut.note) throw new Error('空会话应给出 note 字符串')
if (firstNonLossless(emptyOut)) throw new Error('lossless 回归失败（空会话分支）')
console.log('OK: lossless 输出回归通过（有消息无 note 键 / 空会话带 note 字符串）')

// —— 回归：目标标签寻址（label 必须能定位到同一条会话，否则自然语言用法不可用）——
const byLabel = await readTool.execute(
  { target: readOut.label },
  { ...noSignal, agent: { session: { header: { agentPreset: SELF.send } } } },
)
if (byLabel.sessionId !== readOut.sessionId) throw new Error(`按 label 寻址失败：${byLabel.sessionId}`)
console.log('OK: label 寻址回归通过 ->', readOut.label)

console.log('\n全部自检通过（本机环境版，2026-10-08）')