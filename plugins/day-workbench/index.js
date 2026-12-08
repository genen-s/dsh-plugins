// @local/day-workbench — Host half (v2: shared cross-session plan).
// Day work organizer. Design notes:
// - ONE shared plan per date lives in a storage domain: every session and
//   workspace sees and updates the same plan (multi-task parallel safe — all
//   mutations ride the domain's serial write chain via `update(key, fn)`).
// - Tasks are first-class records with global tN ids. Unfinished tasks roll
//   into the next day's plan automatically at `start` (cross-day tracking:
//   id, points and change history survive day boundaries).
// - Daily summaries persist to the `days` table (history tab + next-morning
//   report). The client polls one webServer route — no session projection.
import { randomUUID } from 'node:crypto'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { defineTool } from '@deepseek-ai/dsh-tools'
import Schema from '@deepseek-ai/schemastery'

export const name = 'day-workbench'
export const inject = ['tools', 'commands', 'storageDomain', 'timer', 'systemPrompt', 'webServer']

export const Config = Schema.object({
  eveningSummaryEnabled: Schema.boolean().default(false)
    .description('到点自动唤醒会话生成当日总结（默认关：总结由用户主动要求 agent 填，或自己在面板填）'),
  eveningSummaryTime: Schema.string().default('18:00')
    .description('收工总结提醒时间，本地时区 HH:mm'),
}).description('今日工作台配置')

// ---------------------------------------------------------------------------
// Minimal duck-typed schema builder. The only schema surface the host
// consumers call is `parse(value)` (throws) and `safeParse(value)` (returns
// {success,data}|{success:false,error}). Zod is NOT importable from a bundle,
// so schemas are built with this zero-dependency builder. Semantics follow
// zod: `.default` fills undefined, `.optional` allows undefined, `.nullable`
// allows null, object parse returns default-filled copies.
// ---------------------------------------------------------------------------
function makeNode(inner) {
  const node = {
    parse(v) { return inner(v) },
    safeParse(v) {
      try { return { success: true, data: inner(v) } } catch (e) { return { success: false, error: e } }
    },
  }
  node.optional = () => makeNode((v) => (v === undefined ? undefined : inner(v)))
  node.nullable = () => makeNode((v) => (v === null ? null : inner(v)))
  node.default = (d) => makeNode((v) => (v === undefined ? structuredClone(d) : inner(v)))
  return node
}
const vString = () => makeNode((v) => {
  if (typeof v !== 'string') throw new Error('expected string')
  return v
})
const vNumber = () => makeNode((v) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('expected finite number')
  return v
})
const vEnum = (values) => makeNode((v) => {
  if (!values.includes(v)) throw new Error(`expected one of ${values.join('|')}`)
  return v
})
const vArray = (item) => makeNode((v) => {
  if (!Array.isArray(v)) throw new Error('expected array')
  return v.map((x) => item.parse(x))
})
const vObject = (shape) => makeNode((v) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('expected object')
  const out = { ...v }
  for (const [k, node] of Object.entries(shape)) {
    const parsed = node.parse(v[k])
    if (parsed === undefined) delete out[k]
    else out[k] = parsed
  }
  return out
})

// ---------------------------------------------------------------------------
// Schemas and constants
// ---------------------------------------------------------------------------
const TASK_STATUSES = ['todo', 'doing', 'review', 'done', 'blocked', 'dropped']
const POINT_STATUSES = ['todo', 'doing', 'done', 'blocked']
const PRIORITIES = ['high', 'mid', 'low']
const OPEN_STATUSES = ['todo', 'doing', 'review', 'blocked'] // rolls to the next day (review = 待用户审阅)
const NOTE_KINDS = ['产出', '问题', '批注', '修正', '参考']
const TITLE_MAX = 30 // 标题/问题短标题上限，细节进描述
const FIELD_LABEL = { title: '标题', why: '为什么', description: '描述', track: '主线' }

const pointSchema = vObject({
  id: vString(),
  text: vString(),
  achieves: vString().default(''),
  doneWhen: vString().default(''), // 做到什么程度算完成（状态定义）
  feasibility: vEnum(['ok', 'risky']).optional(),
  status: vEnum(POINT_STATUSES).default('todo'),
})
const changeSchema = vObject({
  at: vString(),
  from: vString().default(''),
  to: vString().default(''),
  reason: vString().default(''),
})
const noteSchema = vObject({
  id: vString().default(''),
  at: vString(),
  by: vEnum(['agent', 'user']).default('agent'),
  kind: vEnum(NOTE_KINDS).default('批注'),
  title: vString().default(''), // 问题/条目的短标题（≤30 字）
  text: vString(),
  pointId: vString().default(''),
  parentId: vString().default(''), // 追问挂到哪条记录下，空＝该线程的根
  owner: vEnum(['self', 'agent']).default('self'), // 自己看 or 交给 agent 处理
})
// Deleted things leave one line behind, so a wrong delete is recoverable by hand.
const deletionSchema = vObject({
  at: vString(),
  by: vEnum(['agent', 'user']).default('user'),
  kind: vString().default(''), // 任务 | 执行点 | 协作记录
  taskId: vString().default(''),
  title: vString().default(''),
  detail: vString().default(''),
})
const taskSchema = vObject({
  id: vString(),
  title: vString(),
  why: vString().default(''),
  description: vString().default(''),
  track: vString().default(''),
  priority: vEnum(PRIORITIES).default('mid'),
  estimate: vString().optional(),
  status: vEnum(TASK_STATUSES).default('todo'),
  points: vArray(pointSchema).default([]),
  dependsOn: vArray(vString()).default([]),
  parentId: vString().default(''), // 挂在哪个任务下（空＝顶层任务）
  changes: vArray(changeSchema).default([]),
  notes: vArray(noteSchema).default([]),
  boundSession: vString().default(''),
  originDate: vString().default(''),
  createdAt: vString().default(''),
  updatedAt: vString().default(''),
})
const summarySchema = vObject({
  text: vString(),
  stats: vString().default(''),
  by: vEnum(['agent', 'user']).default('agent'), // 谁写的这版总结
  createdAt: vString().default(''),
})
const planSchema = vObject({
  date: vString(),
  goal: vString().default(''),
  taskIds: vArray(vString()).default([]),
  sessions: vArray(vString()).default([]),
  summary: summarySchema.nullable().default(null),
  deletions: vArray(deletionSchema).default([]),
  createdAt: vString().default(''),
  updatedAt: vString().default(''),
})
const metaSchema = vObject({ nextTaskSeq: vNumber().default(0), nextNoteSeq: vNumber().default(0) })
const dayRecordSchema = vObject({
  date: vString(),
  goal: vString().default(''),
  summary: vString().default(''),
  stats: vString().default(''),
  tasksTotal: vNumber().default(0),
  tasksDone: vNumber().default(0),
  carried: vArray(vObject({
    title: vString(),
    why: vString().default(''),
    pointsLeft: vNumber().default(0),
  })).default([]),
  // 当天全部信息快照：历史里能展开看到每个任务/执行点/协作记录/变动。
  tasks: vArray(vObject({
    id: vString(),
    title: vString(),
    why: vString().default(''),
    description: vString().default(''),
    track: vString().default(''),
    status: vString().default(''),
    priority: vString().default(''),
    points: vArray(vObject({
      id: vString(),
      text: vString().default(''),
      achieves: vString().default(''),
      doneWhen: vString().default(''),
      status: vString().default(''),
      feasibility: vString().default(''),
    })).default([]),
    changes: vArray(vObject({
      at: vString().default(''),
      from: vString().default(''),
      to: vString().default(''),
      reason: vString().default(''),
    })).default([]),
    notes: vArray(vObject({
      id: vString().default(''),
      at: vString().default(''),
      by: vString().default(''),
      kind: vString().default(''),
      title: vString().default(''),
      text: vString().default(''),
      pointId: vString().default(''),
      parentId: vString().default(''),
      owner: vString().default(''),
    })).default([]),
  })).default([]),
  deletions: vArray(vObject({
    at: vString().default(''),
    by: vString().default(''),
    kind: vString().default(''),
    taskId: vString().default(''),
    title: vString().default(''),
    detail: vString().default(''),
  })).default([]),
  savedAt: vString().default(''),
  createdAt: vString().default(''),
})
const historySpec = defineDomain({
  name: 'day_workbench_store',
  version: 1,
  tables: {
    days: domainTable(dayRecordSchema),
    plans: domainTable(planSchema),
    tasks: domainTable(taskSchema),
    meta: domainTable(metaSchema),
  },
})

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const str = (v) => (typeof v === 'string' ? v.trim() : '')
const p2 = (n) => String(n).padStart(2, '0')
function todayStr(d = new Date()) {
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
}
function nowStamp() {
  const d = new Date()
  return `${todayStr(d)} ${p2(d.getHours())}:${p2(d.getMinutes())}`
}
const findTask = (state, id) => state.tasks.find((t) => t.id === id) || null
function counts(state) {
  const tasks = state.tasks.length
  const tasksDone = state.tasks.filter((t) => t.status === 'done' || t.status === 'dropped').length
  const review = state.tasks.filter((t) => t.status === 'review').length
  let points = 0
  let pointsDone = 0
  for (const t of state.tasks) {
    points += t.points.length
    pointsDone += t.points.filter((p) => p.status === 'done').length
  }
  return { tasks, tasksDone, points, pointsDone, review }
}
function statsLine(state) {
  const c = counts(state)
  return `任务 ${c.tasksDone}/${c.tasks} · 点 ${c.pointsDone}/${c.points}${c.review ? ` · 待审 ${c.review}` : ''}`
}

// ---------------------------------------------------------------------------
// Yesterday report — accepts a stored dayRecord (days table) or a plan-like
// state; kept exported for smoke tests. Unfinished-task tracking itself is
// done by `unfinishedBefore` over the shared task records.
// ---------------------------------------------------------------------------
export function normalizePrevious(previous) {
  if (!previous || !previous.date) return { yesterday: null, carried: [] }
  if (Array.isArray(previous.tasks)) {
    // plan-like shape
    const c = counts(previous)
    const summaryText = previous.summary ? previous.summary.text : ''
    const stats = previous.summary ? previous.summary.stats : `任务 ${c.tasksDone}/${c.tasks} · 点 ${c.pointsDone}/${c.points}`
    const carried = previous.tasks
      .filter((t) => t.status !== 'done' && t.status !== 'dropped')
      .map((t) => ({ title: t.title, why: t.why || '', pointsLeft: t.points.filter((p) => p.status !== 'done').length }))
    return { yesterday: { date: previous.date, goal: previous.goal || '', summary: summaryText, stats }, carried }
  }
  // dayRecord shape (days table)
  const carried = Array.isArray(previous.carried)
    ? previous.carried.map((c) => ({ title: c.title, why: c.why || '', pointsLeft: Number(c.pointsLeft) || 0 }))
    : []
  return {
    yesterday: {
      date: previous.date,
      goal: previous.goal || '',
      summary: previous.summary || '',
      stats: previous.stats || `任务 ${previous.tasksDone || 0}/${previous.tasksTotal || 0}`,
    },
    carried,
  }
}

// ---------------------------------------------------------------------------
// Command grammar — `/day <verb> …` shared by fold and handler.
// ---------------------------------------------------------------------------
export function parsePlanLine(rawInput) {
  const raw = String(rawInput || '').trim()
  const tokens = raw.split(/\s+/).filter(Boolean)
  if (!tokens.length) return { action: 'show' }
  const verb = tokens[0]
  const afterFirst = () => raw.replace(/^\S+\s*/, '') // raw text after the verb token
  if (verb === 'start') return { action: 'start' }
  if (verb === 'overview') return { action: 'overview' }
  if (verb === 'show') return { action: 'show' }
  if (verb === 'summary') return { action: 'summarize', summary: tokens.slice(1).join(' ') }
  if (verb === 'add') {
    const [title, why, description, track] = afterFirst().split(/\s*\|\s*/)
    return { action: 'add', title: (title || '').trim(), why: (why || '').trim(), description: (description || '').trim(), track: (track || '').trim() }
  }
  if (verb === 'attach') {
    // attach <taskId> <parentId>   —— 挂到父任务下；parentId 留空或用 - ＝摘回顶层
    const rest = afterFirst().trim()
    const m = /^(t\d+)\s*(?:\s+|$)(.*)$/i.exec(rest)
    if (!m) return { action: 'noop' }
    const parentRaw = (m[2] || '').trim()
    return { action: 'attach', taskId: m[1], parentId: parentRaw === '-' ? '' : parentRaw }
  }
  if (verb === 'rollup') {
    return { action: 'rollup', taskId: (tokens[1] || '').trim() }
  }
  if (verb === 'track') {
    // track <taskId> <主线名（可空=清除，归杂项）>
    const taskId = tokens[1] || ''
    return { action: 'set_track', taskId, track: tokens.slice(2).join(' ').trim() }
  }
  if (verb === 'edit') {
    // edit <taskId> [| <标题> | <why> | <描述> | <主线>]
    // 空段＝不改；单独一个 `-` ＝清空该字段（标题不允许清空）。
    const parts = afterFirst().split(/\s*\|\s*/)
    const taskId = (parts.shift() || '').trim()
    const out = { action: 'edit_task', taskId }
    const assign = (key, raw) => {
      if (raw === undefined) return
      const v = raw.trim()
      if (v === '') return
      out[key] = v === '-' ? '' : v
    }
    assign('title', parts[0]); assign('why', parts[1]); assign('description', parts[2]); assign('track', parts[3])
    return out
  }
  if (verb === 'del' || verb === 'delete' || verb === 'rm') {
    // del <taskId> [<pointId|noteId>] —— 都不给=删任务
    const taskId = tokens[1] || ''
    const target = tokens[2] || ''
    if (!target) return { action: 'delete_task', taskId }
    if (/^p\d+$/.test(target)) return { action: 'delete_point', taskId, pointId: target }
    if (/^n\d+$/.test(target)) return { action: 'delete_note', taskId, noteId: target }
    return { action: 'noop' }
  }
  if (verb === 'point') {
    // point <taskId> | <做什么> | <达成什么> [| ok|risky] [| <完成标准>]
    const parts = afterFirst().split(/\s*\|\s*/)
    const taskId = (parts.shift() || '').trim()
    const [text, achieves, third, fourth] = parts
    const isFeas = (v) => v === 'ok' || v === 'risky'
    const feasibility = [third, fourth].map((v) => (v || '').trim()).find(isFeas) || ''
    const doneWhen = [third, fourth].map((v) => (v || '').trim()).find((v) => v && !isFeas(v)) || ''
    return { action: 'add_point', taskId, text: (text || '').trim(), achieves: (achieves || '').trim(), doneWhen, feasibility }
  }
  if (verb === 'editpoint' || verb === 'editp') {
    // editpoint <taskId> <pN> [| <做什么> | <达成什么> | <ok|risky> | <完成标准>]
    const parts = afterFirst().split(/\s*\|\s*/)
    const head = (parts.shift() || '').trim().split(/\s+/)
    const taskId = head[0] || ''
    const pointId = head[1] || ''
    const out = { action: 'edit_point', taskId, pointId }
    const isFeas = (v) => v === 'ok' || v === 'risky'
    const segs = parts.map((x) => (x || '').trim())
    if (segs[0]) out.text = segs[0]
    if (segs[1]) out.achieves = segs[1]
    const feas = segs.slice(2).find(isFeas)
    if (feas) out.feasibility = feas
    const done = segs.slice(2).find((v) => v && !isFeas(v))
    if (done) out.doneWhen = done
    return out
  }
  if (verb === 'editnote' || verb === 'editn') {
    // editnote <taskId> <nN> | <新文本>
    const parts = afterFirst().split(/\s*\|\s*/)
    const head = (parts.shift() || '').trim().split(/\s+/)
    const taskId = head[0] || ''
    const noteId = head[1] || ''
    return { action: 'edit_note', taskId, noteId, text: (parts[0] || '').trim() }
  }
  if (verb === 'ask') {
    // ask <taskId> [pN] | <短问题> | <详细说明> [| self|agent]
    const parts = afterFirst().split(/\s*\|\s*/)
    const head = (parts.shift() || '').trim().split(/\s+/)
    const taskId = head[0] || ''
    const pointId = /^p\d+$/.test(head[1] || '') ? head[1] : ''
    const title = (parts[0] || '').trim()
    const text = (parts[1] || '').trim()
    const owner = (parts[2] || '').trim() === 'agent' ? 'agent' : 'self'
    return { action: 'ask', taskId, pointId, title, text, owner }
  }
  if (verb === 'reply') {
    // reply <taskId> <nN> [产出|问题|批注|修正|参考] | <文本>
    const parts = afterFirst().split(/\s*\|\s*/)
    const head = (parts.shift() || '').trim().split(/\s+/)
    const taskId = head[0] || ''
    const parentId = head[1] || ''
    let kind = '批注'
    if (head[2] && NOTE_KINDS.includes(head[2])) kind = head[2]
    return { action: 'note', taskId, parentId, kind, text: (parts[0] || '').trim() }
  }
  if (verb === 'delegate') {
    // delegate <taskId> <nN> [agent|self]
    return { action: 'delegate', taskId: tokens[1] || '', noteId: tokens[2] || '', owner: tokens[3] === 'self' ? 'self' : 'agent' }
  }
  if (verb === 'note') {
    // note <taskId> [pN] [产出|问题|批注|修正|参考] <自由文本>
    let r = afterFirst()
    const taskId = (r.match(/^\S+/) || [''])[0]
    r = r.replace(/^\S+\s*/, '')
    let pointId
    const pm = r.match(/^p?(\d+)\s+/)
    if (pm) { pointId = `p${pm[1]}`; r = r.replace(/^\S+\s*/, '') }
    let kind = '批注'
    const km = r.match(/^(产出|问题|批注|修正|参考)\s+/)
    if (km) { kind = km[1]; r = r.replace(/^\S+\s*/, '') }
    return { action: 'note', taskId, pointId, kind, text: r.trim() }
  }
  if (verb === 'pass') return { action: 'review', taskId: tokens[1] || '', verdict: 'pass', reason: afterFirst().replace(/^\S+\s*/, '') }
  if (verb === 'back') return { action: 'review', taskId: tokens[1] || '', verdict: 'back', reason: afterFirst().replace(/^\S+\s*/, '') }
  const statusVerbs = TASK_STATUSES
  if (statusVerbs.includes(verb)) {
    const taskId = tokens[1] || ''
    const pointId = /^\d+$/.test(tokens[2] || '') ? `p${tokens[2]}` : (tokens[2] || '')
    return { action: 'status', taskId, pointId: pointId || undefined, status: verb }
  }
  return { action: 'noop' }
}

// ---------------------------------------------------------------------------
// Bounded briefs (tool output limiter: single tool output ≤ 2K token).
// ---------------------------------------------------------------------------
function taskBrief(t) {
  const out = {
    id: t.id,
    title: t.title,
    why: t.why,
    description: String(t.description || '').slice(0, 160),
    ...(t.track ? { track: String(t.track) } : {}),
    status: t.status,
    priority: t.priority,
    originDate: t.originDate,
    ...(t.parentId ? { parentId: String(t.parentId) } : {}),
    points: t.points.slice(0, 6).map((p) => {
      const pp = { id: p.id, text: p.text, achieves: p.achieves, status: p.status }
      if (p.doneWhen) pp.doneWhen = p.doneWhen
      if (p.feasibility) pp.feasibility = p.feasibility
      return pp
    }),
    dependsOn: t.dependsOn,
    changes: t.changes.slice(-3),
    notes: (t.notes || []).slice(-3).map((n) => {
      const e = { at: n.at, by: n.by, kind: n.kind, text: String(n.text || '').slice(0, 80) }
      if (n.id) e.id = n.id
      if (n.title) e.title = n.title
      if (n.pointId) e.pointId = n.pointId
      if (n.parentId) e.parentId = n.parentId
      if (n.owner === 'agent') e.owner = 'agent'
      return e
    }),
  }
  if (t.estimate) out.estimate = t.estimate // no explicit-undefined keys (lossless JSON)
  return out
}
function planBrief(state) {
  return {
    date: state.date,
    goal: state.goal,
    summary: state.summary,
    stats: statsLine(state),
    tasks: state.tasks.slice(0, 6).map(taskBrief),
    tasksTotal: state.tasks.length,
  }
}

// ---------------------------------------------------------------------------
// Plugin entry
// ---------------------------------------------------------------------------
export async function apply(ctx, config) {
  const cfg = config || {}
  const log = (msg) => ctx.logger?.info?.(`[day-workbench] ${msg}`)

  // -- shared storage domain (whole-instance plan store) ---------------------
  let history = null
  let storageError = null
  let T = null
  try {
    history = await ctx.storageDomain.open(historySpec)
    T = {
      days: history.table('days'),
      plans: history.table('plans'),
      tasks: history.table('tasks'),
      meta: history.table('meta'),
    }
    // One-time meta init (single plugin instance, enqueued before any op).
    if (!T.meta.get('meta')) T.meta.put('meta', { nextTaskSeq: 0 }).catch((e) => log(`meta init failed: ${e && e.message}`))
    backfillNoteIds().catch((e) => log(`note id backfill failed: ${e && e.message}`))
    // Release the domain on plugin unload — the facility holds it otherwise.
    ctx.effect(() => () => { try { history && history.close && history.close() } catch (e) { log(`domain close failed: ${e && e.message}`) } }, 'day-workbench:storage-close')
  } catch (error) {
    storageError = String(error && error.message)
    log(`storage domain unavailable: ${storageError}`)
  }
  const requireStore = () => {
    if (!T) throw new Error(`共享存储不可用（${storageError || 'domain 未打开'}）`)
  }

  // -- shared-plan accessors -------------------------------------------------
  // All mutations go through `update(key, fn)` — the domain serializes writes,
  // so read-modify-write is atomic across concurrent sessions. Where a record
  // must be created first (ensurePlan / nextTaskId) the follow-up mutation is
  // an idempotent union, so racing creators cannot lose each other's writes.
  function loadPlanState(date) {
    const plan = T.plans.get(date)
    if (!plan) return null
    const tasks = []
    for (const id of plan.taskIds) {
      const t = T.tasks.get(id)
      if (t) tasks.push(t)
    }
    return { date: plan.date, goal: plan.goal, summary: plan.summary || null, deletions: plan.deletions || [], tasks }
  }
  async function ensurePlan(date) {
    requireStore()
    try {
      await T.plans.update(date, (p) => p) // existence probe (serial chain)
    } catch {
      await T.plans.put(date, {
        date, goal: '', taskIds: [], sessions: [], summary: null,
        createdAt: nowStamp(), updatedAt: nowStamp(),
      })
    }
  }
  const touch = (sessions, sid) => {
    if (!sid) return sessions
    const out = sessions.filter((s) => s !== sid)
    out.push(sid)
    return out.slice(-20)
  }
  function unfinishedBefore(date) {
    const out = []
    for (const [, t] of T.tasks.entries()) {
      if (t && t.id && OPEN_STATUSES.includes(t.status) && (t.originDate || '') < date) out.push(t)
    }
    out.sort((a, b) => (a.originDate < b.originDate ? -1 : 1))
    return out
  }
  async function nextTaskId() {
    const m = await T.meta.update('meta', (mm) => ({ ...mm, nextTaskSeq: (Number(mm.nextTaskSeq) || 0) + 1 }))
    return `t${m.nextTaskSeq}`
  }
  async function nextNoteId() {
    const m = await T.meta.update('meta', (mm) => ({ ...mm, nextNoteSeq: (Number(mm.nextNoteSeq) || 0) + 1 }))
    return `n${m.nextNoteSeq}`
  }
  // Notes written before ids existed have no handle to edit/delete them by.
  // Give them one on first load (bounded pass; ids are monotonic).
  async function backfillNoteIds() {
    for (const [, t] of T.tasks.entries()) {
      if (!Array.isArray(t.notes) || !t.notes.length) continue
      if (t.notes.every((n) => n && n.id)) continue
      const filled = []
      for (const n of t.notes) filled.push(n && n.id ? n : { ...n, id: await nextNoteId() })
      await T.tasks.update(t.id, (cur) => ({ ...cur, notes: filled }))
    }
  }
  function todayState() {
    return loadPlanState(todayStr())
  }
// 全局总览：一眼看清「今天几条主线、哪些任务、彼此怎么挂、卡在哪」
// 一行一任务，只给判断用的信息；执行点细节要展开时再看具体任务。
function overviewFor() {
  const date = todayStr()
  const plan = T.plans.get(date) || null
  const todayIds = new Set(plan ? plan.taskIds : [])
  const all = []
  for (const [, t] of T.tasks.entries()) if (t) all.push(t)
  const kidsOf = new Map()
  for (const t of all) {
    const pid = t.parentId || ''
    if (!pid) continue
    if (!kidsOf.has(pid)) kidsOf.set(pid, [])
    kidsOf.get(pid).push(t.id)
  }
  // 今日计划内的全部显示；其余只显示还没结束的（跨天遗留）
  const rows = all.filter((t) => todayIds.has(t.id) || OPEN_STATUSES.includes(t.status))
  const rank = (t) => ({ review: 0, doing: 1, blocked: 2, todo: 3, done: 4, dropped: 5 })[t.status] ?? 9
  rows.sort((a, b) => rank(a) - rank(b) || String(a.id).localeCompare(String(b.id)))

  const line = (t) => {
    const pts = t.points || []
    const o = {
      id: t.id,
      title: String(t.title || '').slice(0, 40),
      status: t.status,
      points: `${pts.filter((p) => p.status === 'done').length}/${pts.length}`,
    }
    if (t.track) o.track = t.track
    if (t.parentId) o.parent = t.parentId
    if (t.dependsOn && t.dependsOn.length) o.dependsOn = t.dependsOn
    const kids = kidsOf.get(t.id) || []
    if (kids.length) o.children = kids
    if (t.originDate && t.originDate < date) o.carriedFrom = t.originDate
    if (!todayIds.has(t.id)) o.notInToday = true
    return o
  }

  // 按主线分组（空主线=杂项，排最后）
  const tracks = []
  const byTrack = new Map()
  for (const t of rows) {
    const k = t.track || ''
    if (!byTrack.has(k)) { byTrack.set(k, []); tracks.push(k) }
    byTrack.get(k).push(line(t))
  }
  tracks.sort((a, b) => (a === '' ? 1 : b === '' ? -1 : 0))

  const pick = (fn) => rows.filter(fn).map((t) => t.id)
  const focus = {}
  const review = pick((t) => t.status === 'review')
  if (review.length) focus.waitingForYou = review
  const blocked = pick((t) => t.status === 'blocked')
  if (blocked.length) focus.blocked = blocked
  const noPoints = pick((t) => ['todo', 'doing'].includes(t.status) && !(t.points || []).length)
  if (noPoints.length) focus.notBrokenDown = noPoints
  const rollup = rows.filter((t) => (kidsOf.get(t.id) || []).length && ['todo', 'doing', 'review'].includes(t.status)).map((t) => t.id)
  if (rollup.length) focus.hasChildren = rollup
  const orphans = rows.filter((t) => t.parentId && !T.tasks.get(t.parentId)).map((t) => t.id)
  if (orphans.length) focus.brokenLinks = orphans

  const st = plan ? statsLine({ ...plan, tasks: rows }) : ''
  return {
    date,
    goal: plan ? plan.goal : '',
    stats: st,
    tasksTotal: rows.length,
    tracks: tracks.map((k) => ({ track: k || '（杂项）', tasks: byTrack.get(k) })),
    focus,
    hint: '先看 tracks 分清几条主线、每个任务归哪、点做到哪；再看 focus 抓要动的（等你审阅 / 受阻 / 还没拆点 / 下面有子任务可 rollup）。要细节就调 action=show，或直接问某个任务的来龙去脉。',
  }
}

  function requireToday() {
    const st = todayState()
    if (!st) throw new Error('今日计划未开始：先调 action=start（或 /day start）')
    return st
  }
  // 工具侧自动续接：agent 直接 add_task/status 而今天还没开工时，先接上昨天没做完的，
  // 再照常执行——避免「昨天做到一半，今天忘了 start」把活丢掉。
  async function ensureToday(sid) {
    if (todayState()) return todayState()
    await autoCarry(sid)
    return todayState()
  }

  // -- operations (one implementation, two callers: tool + /day) -------------
  // —— 自动续接：今天还没有计划时，把昨天没做完的活接进今天 ——
  // 只有「确实有未完成任务」才建计划，避免空转出一份空计划。
  let autoCarryPromise = null
  function autoCarry(sid) {
    if (autoCarryPromise) return autoCarryPromise
    autoCarryPromise = (async () => {
      requireStore()
      const date = todayStr()
      if (todayState()) return null // 今天已经开工，交给正常流程
      const rolled = unfinishedBefore(date)
      if (!rolled.length) return null
      await ensurePlan(date)
      const ids = rolled.map((t) => t.id)
      await T.plans.update(date, (p) => ({
        ...p,
        taskIds: [...new Set([...p.taskIds, ...ids])],
        sessions: touch(p.sessions, sid),
        updatedAt: nowStamp(),
      }))
      log(`auto-carried ${ids.length} unfinished task(s) into ${date}`)
      return { date, rolled }
    })().finally(() => { autoCarryPromise = null })
    return autoCarryPromise
  }

  async function opStart(sid) {
    requireStore()
    const date = todayStr()
    await ensurePlan(date)
    const rolled = unfinishedBefore(date)
    const rolledIds = rolled.map((t) => t.id)
    await T.plans.update(date, (p) => ({
      ...p,
      taskIds: [...new Set([...p.taskIds, ...rolledIds])], // idempotent union
      sessions: touch(p.sessions, sid),
      updatedAt: nowStamp(),
    }))
    const prev = T.days.get(todayStr(new Date(Date.now() - 86400000))) || null
    const { yesterday } = normalizePrevious(prev)
    const st = todayState()
    return {
      ok: true,
      date,
      goal: st ? st.goal : '',
      yesterday,
      rolled: rolled.map((t) => ({ id: t.id, title: t.title, why: t.why, pointsLeft: t.points.filter((p) => p.status !== 'done').length })),
      progress: st ? statsLine(st) : '',
      message: rolled.length
        ? `今日计划已就绪（${date}）。未完成任务自动滚入 ${rolled.length} 项：${rolled.map((t) => `${t.id} ${t.title}`).join('、')}。继续跟踪更新状态即可；新任务用 add_task。`
        : `今日计划已就绪（${date}），先盘任务：set_goal / add_task。`,
    }
  }

  async function opSetGoal(sid, goal) {
    requireStore()
    const date = todayStr()
    await ensureToday(sid)
    const st0 = todayState()
    if (!st0) return { ok: false, error: '今日计划未开始：先调 action=start（或 /day start）' }
    await T.plans.update(date, (p) => ({ ...p, goal: str(goal), sessions: touch(p.sessions, sid), updatedAt: nowStamp() }))
    const st = todayState()
    return { ok: true, goal: st.goal, progress: statsLine(st) }
  }

  async function opAddTask(sid, args) {
    requireStore()
    const date = todayStr()
    const st = await ensureToday(sid)
    if (!st) return { ok: false, error: '今日计划未开始：先调 action=start（或 /day start）' }
    const title = str(args.title)
    if (!title) return { ok: false, error: 'title 不能为空' }
    if (title.length > TITLE_MAX) return { ok: false, error: `标题最多 ${TITLE_MAX} 字（现在 ${title.length} 字）——短标题，细节写进 description` }
    const parentId = str(args.parentId)
    if (parentId && !T.tasks.get(parentId)) return { ok: false, error: `要挂到的任务不存在：${parentId}` }
    const id = await nextTaskId()
    const task = {
      id,
      title,
      why: str(args.why),
      description: str(args.description),
      track: str(args.track),
      priority: pickStatus(str(args.priority), PRIORITIES, 'mid'),
      status: 'todo',
      points: [],
      dependsOn: [],
      parentId: str(args.parentId),
      changes: [],
      originDate: date,
      createdAt: nowStamp(),
      updatedAt: nowStamp(),
    }
    const estimate = str(args.estimate)
    if (estimate) task.estimate = estimate // no explicit-undefined keys
    await T.tasks.put(id, task)
    await T.plans.update(date, (p) => ({
      ...p,
      taskIds: p.taskIds.includes(id) ? p.taskIds : [...p.taskIds, id],
      sessions: touch(p.sessions, sid),
      updatedAt: nowStamp(),
    }))
    return { ok: true, task: taskBrief(task), progress: statsLine(todayState()) }
  }

  async function opAddPoint(sid, args) {
    requireStore()
    const taskId = str(args.taskId)
    const task = T.tasks.get(taskId)
    if (!task) return { ok: false, error: `任务不存在：${taskId || '(缺 taskId)'}，show 可查现有任务` }
    const text = str(args.text)
    if (!text) return { ok: false, error: 'text 不能为空' }
    const feasibility = str(args.feasibility)
    const updated = await T.tasks.update(taskId, (t) => {
      const point = {
        id: `p${t.points.length + 1}`,
        text,
        achieves: str(args.achieves),
        doneWhen: str(args.doneWhen),
        status: 'todo',
      }
      if (feasibility === 'risky' || feasibility === 'ok') point.feasibility = feasibility
      return { ...t, points: [...t.points, point], updatedAt: nowStamp() }
    })
    const p = updated.points[updated.points.length - 1]
    return { ok: true, task: taskBrief(updated), point: p || null }
  }

  // 把任务挂到另一个任务下（真父子层级）。两件事必须拦住：
  // ①不能挂自己；②不能挂到自己的子孙下面（成环），否则面板树会无限递归。
  async function opAttach(sid, args) {
    requireStore()
    const taskId = str(args.taskId)
    const parentId = str(args.parentId)
    const task = T.tasks.get(taskId)
    if (!task) return { ok: false, error: `任务不存在：${taskId || '(缺 taskId)'}，show 可查现有任务` }
    if (!parentId) {
      // 空＝摘下来，回到顶层
      if (!task.parentId) return { ok: true, task: taskBrief(task), detached: false }
      const updated = await T.tasks.update(taskId, (t) => ({
        ...t,
        parentId: '',
        changes: [...t.changes, { at: nowStamp(), from: `挂在 ${t.parentId} 下`, to: '顶层任务', reason: str(args.reason) || '调整挂靠' }],
        ...(sid ? { boundSession: sid } : {}),
        updatedAt: nowStamp(),
      }))
      return { ok: true, task: taskBrief(updated), detached: true }
    }
    if (parentId === taskId) return { ok: false, error: '不能把任务挂到它自己下面' }
    const parent = T.tasks.get(parentId)
    if (!parent) return { ok: false, error: `要挂到的任务不存在：${parentId}` }
    // 环检测：从 parent 往上走，若碰到 taskId 就是成环
    const seen = new Set()
    let cursor = parent
    while (cursor && cursor.parentId) {
      if (cursor.parentId === taskId) return { ok: false, error: `不能挂到 ${parentId} 下：${parentId} 本身就在 ${taskId} 下面（会成环）` }
      if (seen.has(cursor.parentId)) break // 数据里已有环，别再走
      seen.add(cursor.parentId)
      cursor = T.tasks.get(cursor.parentId)
    }
    if (parent.parentId === taskId) return { ok: false, error: `不能挂到 ${parentId} 下：它本身就在 ${taskId} 下面（会成环）` }
    const updated = await T.tasks.update(taskId, (t) => ({
      ...t,
      parentId,
      // 挂到别人下面就不再单独占一份今日计划名额，父任务会带着它显示
      changes: [...t.changes, { at: nowStamp(), from: t.parentId ? `挂在 ${t.parentId} 下` : '顶层任务', to: `挂在 ${parentId} 下`, reason: str(args.reason) || '挂到父任务' }],
      ...(sid ? { boundSession: sid } : {}),
      updatedAt: nowStamp(),
    }))
    return { ok: true, task: taskBrief(updated), parent: taskBrief(parent) }
  }

  // 列出某任务的所有子孙（供合并输出时用）
  function descendantsOf(taskId) {
    const out = []
    const walk = (id, depth) => {
      for (const [, t] of T.tasks.entries()) {
        if (t && t.parentId === id) {
          out.push({ task: t, depth })
          if (depth < 10) walk(t.id, depth + 1)
        }
      }
    }
    walk(taskId, 1)
    return out
  }

  // 整理「父任务＋挂在它下面的子任务」的产出，供 agent 结合生成新执行点。
  function rollupFor(taskId) {
    const task = T.tasks.get(taskId)
    if (!task) return null
    const kids = descendantsOf(taskId)
    const material = kids.map(({ task: k, depth }) => ({
      id: k.id,
      depth,
      title: k.title,
      why: String(k.why || '').slice(0, 200),
      description: String(k.description || '').slice(0, 400),
      status: k.status,
      points: k.points.map((p) => ({
        id: p.id, text: p.text, status: p.status,
        ...(p.achieves ? { achieves: p.achieves } : {}),
        ...(p.doneWhen ? { doneWhen: p.doneWhen } : {}),
      })),
      // 只带产出/问题/参考这类有信息量的记录，批注噪声不进材料
      notes: (k.notes || [])
        .filter((n) => ['产出', '问题', '参考'].includes(n.kind))
        .slice(-8)
        .map((n) => ({ at: n.at, kind: n.kind, title: n.title || '', text: String(n.text || '').slice(0, 400) })),
    }))
    return {
      parent: {
        id: task.id,
        title: task.title,
        why: task.why,
        description: task.description,
        status: task.status,
        points: task.points.map((p) => ({ id: p.id, text: p.text, status: p.status, ...(p.doneWhen ? { doneWhen: p.doneWhen } : {}) })),
      },
      children: material,
      hint: material.length
        ? '结合下面的子任务产出，给父任务补出「还缺什么才能完善它」的执行点：每点写 text（做什么）、achieves（达成什么）、doneWhen（做到什么程度算完成）。补的点要来自子任务的实际产出，不要另起炉灶。'
        : '这个任务下面还没有挂子任务。',
    }
  }

  async function opLink(sid, args) {
    requireStore()
    const taskId = str(args.taskId)
    const task = T.tasks.get(taskId)
    if (!task) return { ok: false, error: `任务不存在：${taskId || '(缺 taskId)'}，show 可查现有任务` }
    const deps = (Array.isArray(args.dependsOn) ? args.dependsOn : []).map(str).filter(Boolean)
    const missing = deps.filter((d) => !T.tasks.get(d))
    if (missing.length) return { ok: false, error: `依赖的任务不存在：${missing.join('、')}` }
    const updated = await T.tasks.update(taskId, (t) => ({
      ...t,
      dependsOn: [...new Set([...t.dependsOn, ...deps])],
      updatedAt: nowStamp(),
    }))
    return { ok: true, task: taskBrief(updated), taskChangesTail: updated.changes.slice(-3) }
  }

  async function opStatus(sid, args) {
    requireStore()
    const taskId = str(args.taskId)
    const task = T.tasks.get(taskId)
    if (!task) return { ok: false, error: `任务不存在：${taskId || '(缺 taskId)'}，show 可查现有任务` }
    const pointId = str(args.pointId)
    const note = str(args.note)
    let updated
    if (pointId) {
      const point = task.points.find((p) => p.id === pointId)
      if (!point) return { ok: false, error: `点不存在：${pointId}（该任务的点：${task.points.map((p) => p.id).join('、') || '无'}）` }
      const to = pickStatus(str(args.status), POINT_STATUSES, null)
      if (!to) return { ok: false, error: `点状态非法：${str(args.status)}，可用 ${POINT_STATUSES.join('|')}` }
      updated = await T.tasks.update(taskId, (t) => ({
        ...t,
        points: t.points.map((p) => (p.id === pointId ? { ...p, status: to } : p)),
        changes: [...t.changes, { at: nowStamp(), from: `${pointId} ${point.status}`, to: `${pointId} ${to}`, reason: note }],
        ...(sid ? { boundSession: sid } : {}),
        updatedAt: nowStamp(),
      }))
    } else {
      const to = pickStatus(str(args.status), TASK_STATUSES, null)
      if (!to) return { ok: false, error: `任务状态非法：${str(args.status)}，可用 ${TASK_STATUSES.join('|')}` }
      updated = await T.tasks.update(taskId, (t) => ({
        ...t,
        status: to,
        changes: [...t.changes, { at: nowStamp(), from: t.status, to, reason: note }],
        ...(sid ? { boundSession: sid } : {}),
        updatedAt: nowStamp(),
      }))
    }
    return { ok: true, task: taskBrief(updated), taskChangesTail: updated.changes.slice(-3), progress: statsLine(todayState() || { tasks: [] }) }
  }

  async function opChange(sid, args) {
    requireStore()
    const taskId = str(args.taskId)
    const task = T.tasks.get(taskId)
    if (!task) return { ok: false, error: `任务不存在：${taskId || '(缺 taskId)'}，show 可查现有任务` }
    const updated = await T.tasks.update(taskId, (t) => ({
      ...t,
      changes: [...t.changes, {
        at: nowStamp(),
        from: str(args.from),
        to: str(args.to),
        reason: str(args.reason) || str(args.note) || '(未说明)',
      }],
      ...(sid ? { boundSession: sid } : {}), // agent-side touch binds the working session
      updatedAt: nowStamp(),
    }))
    return { ok: true, task: taskBrief(updated), taskChangesTail: updated.changes.slice(-3), progress: statsLine(todayState() || { tasks: [] }) }
  }

  async function opSetTrack(sid, args) {
    requireStore()
    const taskId = str(args.taskId)
    const task = T.tasks.get(taskId)
    if (!task) return { ok: false, error: `任务不存在：${taskId || '(缺 taskId)'}，show 可查现有任务` }
    const track = str(args.track)
    const updated = await T.tasks.update(taskId, (t) => ({
      ...t,
      track,
      changes: [...t.changes, {
        at: nowStamp(),
        from: `主线·${t.track || '杂项'}`,
        to: `主线·${track || '杂项'}`,
        reason: str(args.reason) || '主线调整',
      }],
      ...(sid ? { boundSession: sid } : {}),
      updatedAt: nowStamp(),
    }))
    return { ok: true, task: taskBrief(updated), taskChangesTail: updated.changes.slice(-3), progress: statsLine(todayState() || { tasks: [] }) }
  }

  // -- edit: change a task's own words (title / why / description / track) -----
  // Both the panel and the agent go through this; every field that actually
  // changed leaves one line in the task's change log, so two editors racing
  // simply produce two lines (last write wins, nothing silently overwritten).
  async function opEditTask(sid, args, by) {
    requireStore()
    const taskId = str(args.taskId)
    const task = T.tasks.get(taskId)
    if (!task) return { ok: false, error: `任务不存在：${taskId || '(缺 taskId)'}，show 可查现有任务` }
    const want = {}
    for (const f of ['title', 'why', 'description', 'track']) {
      if (typeof args[f] === 'string') want[f] = args[f].trim()
    }
    if (want.title === '') return { ok: false, error: 'title 不能改成空' }
    if (want.title && want.title.length > TITLE_MAX) {
      return { ok: false, error: `标题最多 ${TITLE_MAX} 字（现在 ${want.title.length} 字）——短标题，细节写进 description` }
    }
    if (!Object.keys(want).length) return { ok: false, error: '没有要改的字段（可用 title/why/description/track）' }
    const updated = await T.tasks.update(taskId, (t) => {
      const lines = []
      for (const f of Object.keys(want)) {
        const from = String(t[f] || '')
        const to = want[f]
        if (from === to) continue
        lines.push({
          at: nowStamp(),
          from: `${FIELD_LABEL[f]}：${from || '（空）'}`,
          to: `${FIELD_LABEL[f]}：${to || '（空）'}`,
          reason: `${by === 'user' ? '用户' : 'agent'}修改`,
        })
      }
      if (!lines.length) return t
      return {
        ...t,
        ...want,
        changes: [...t.changes, ...lines],
        ...(by === 'agent' && sid ? { boundSession: sid } : {}),
        updatedAt: nowStamp(),
      }
    })
    return { ok: true, task: taskBrief(updated), taskChangesTail: updated.changes.slice(-3) }
  }

  // -- edit / delete a single execution point ---------------------------------
  async function opEditPoint(sid, args, by) {
    requireStore()
    const taskId = str(args.taskId)
    const task = T.tasks.get(taskId)
    if (!task) return { ok: false, error: `任务不存在：${taskId || '(缺 taskId)'}` }
    const pointId = str(args.pointId)
    const point = task.points.find((p) => p.id === pointId)
    if (!point) return { ok: false, error: `点不存在：${pointId}（该任务的点：${task.points.map((p) => p.id).join('、') || '无'}）` }
    const want = {}
    if (typeof args.text === 'string') want.text = args.text.trim()
    if (typeof args.achieves === 'string') want.achieves = args.achieves.trim()
    if (typeof args.doneWhen === 'string') want.doneWhen = args.doneWhen.trim()
    if (typeof args.feasibility === 'string') want.feasibility = str(args.feasibility)
    if (want.text === '') return { ok: false, error: '点的 text 不能改成空' }
    if (!Object.keys(want).length) return { ok: false, error: '没有要改的字段（可用 text/achieves/doneWhen/feasibility）' }
    const updated = await T.tasks.update(taskId, (t) => ({
      ...t,
      points: t.points.map((p) => (p.id === pointId ? { ...p, ...want } : p)),
      changes: [...t.changes, {
        at: nowStamp(),
        from: `点·${point.text}`,
        to: `点·${want.text !== undefined ? want.text : point.text}`,
        reason: `${by === 'user' ? '用户' : 'agent'}修改`,
      }],
      ...(by === 'agent' && sid ? { boundSession: sid } : {}),
      updatedAt: nowStamp(),
    }))
    return { ok: true, task: taskBrief(updated) }
  }

  async function recordDeletion(date, line) {
    try {
      await T.plans.update(date, (p) => ({
        ...p,
        deletions: [...(p.deletions || []), line].slice(-40),
        updatedAt: nowStamp(),
      }))
    } catch (e) {
      log(`deletion log skipped: ${e && e.message}`)
    }
  }

  async function opDeleteTask(sid, args, by) {
    requireStore()
    const taskId = str(args.taskId)
    const task = T.tasks.get(taskId)
    if (!task) return { ok: false, error: `任务不存在：${taskId || '(缺 taskId)'}` }
    // Drop the reference first, then the record, then leave the line behind.
    for (const [, plan] of T.plans.entries()) {
      if (!plan.taskIds.includes(taskId)) continue
      await T.plans.update(plan.date, (p) => ({ ...p, taskIds: p.taskIds.filter((x) => x !== taskId), updatedAt: nowStamp() }))
    }
    await T.tasks.delete(taskId)
    const date = todayStr()
    if (T.plans.get(date)) {
      await recordDeletion(date, {
        at: nowStamp(), by: by === 'agent' ? 'agent' : 'user', kind: '任务', taskId, title: task.title,
        detail: `${task.status}｜${String(task.description || '').slice(0, 120)}`,
      })
    }
    return { ok: true, deleted: { taskId, title: task.title }, progress: statsLine(todayState() || { tasks: [] }) }
  }

  async function opDeletePoint(sid, args, by) {
    requireStore()
    const taskId = str(args.taskId)
    const task = T.tasks.get(taskId)
    if (!task) return { ok: false, error: `任务不存在：${taskId || '(缺 taskId)'}` }
    const pointId = str(args.pointId)
    const point = task.points.find((p) => p.id === pointId)
    if (!point) return { ok: false, error: `点不存在：${pointId}（该任务的点：${task.points.map((p) => p.id).join('、') || '无'}）` }
    const updated = await T.tasks.update(taskId, (t) => ({
      ...t,
      points: t.points.filter((p) => p.id !== pointId),
      notes: (t.notes || []).filter((n) => n.pointId !== pointId), // notes hung on a gone point go with it
      changes: [...t.changes, { at: nowStamp(), from: `点·${point.text}`, to: '（已删除）', reason: `${by === 'agent' ? 'agent' : '用户'}删除执行点` }],
      updatedAt: nowStamp(),
    }))
    const date = todayStr()
    if (T.plans.get(date)) {
      await recordDeletion(date, { at: nowStamp(), by: by === 'agent' ? 'agent' : 'user', kind: '执行点', taskId, title: point.text, detail: `${task.title} / ${pointId}` })
    }
    return { ok: true, task: taskBrief(updated) }
  }

  async function opDeleteNote(sid, args, by) {
    requireStore()
    const taskId = str(args.taskId)
    const task = T.tasks.get(taskId)
    if (!task) return { ok: false, error: `任务不存在：${taskId || '(缺 taskId)'}` }
    const noteId = str(args.noteId)
    if (!noteId) return { ok: false, error: 'noteId 不能为空' }
    const note = (task.notes || []).find((n) => n.id === noteId)
    if (!note) return { ok: false, error: `协作记录不存在：${noteId}（该任务共 ${(task.notes || []).length} 条）` }
    // A reply carries its own replies: delete the whole subtree, or the threads below would dangle.
    const doomed = new Set([noteId])
    let grew = true
    while (grew) {
      grew = false
      for (const n of task.notes || []) {
        if (n.parentId && doomed.has(n.parentId) && !doomed.has(n.id)) { doomed.add(n.id); grew = true }
      }
    }
    const updated = await T.tasks.update(taskId, (t) => ({
      ...t,
      notes: (t.notes || []).filter((n) => !doomed.has(n.id)),
      updatedAt: nowStamp(),
    }))
    const date = todayStr()
    if (T.plans.get(date)) {
      await recordDeletion(date, {
        at: nowStamp(), by: by === 'agent' ? 'agent' : 'user', kind: '协作记录', taskId,
        title: note.title || note.kind, detail: String(note.text || '').slice(0, 120) + (doomed.size > 1 ? `（连同 ${doomed.size - 1} 条追问）` : ''),
      })
    }
    return { ok: true, task: taskBrief(updated), removed: doomed.size }
  }

  async function opEditNote(sid, args) {
    requireStore()
    const taskId = str(args.taskId)
    const task = T.tasks.get(taskId)
    if (!task) return { ok: false, error: `任务不存在：${taskId || '(缺 taskId)'}` }
    const noteId = str(args.noteId)
    const text = str(args.text)
    if (!noteId) return { ok: false, error: 'noteId 不能为空' }
    if (!text) return { ok: false, error: 'text 不能为空' }
    const note = (task.notes || []).find((n) => n.id === noteId)
    if (!note) return { ok: false, error: `协作记录不存在：${noteId}` }
    const want = { text }
    if (typeof args.title === 'string') {
      const title = args.title.trim()
      if (title.length > TITLE_MAX) return { ok: false, error: `标题最多 ${TITLE_MAX} 字（现在 ${title.length} 字）` }
      want.title = title
    }
    if (typeof args.kind === 'string') want.kind = pickStatus(args.kind.trim(), NOTE_KINDS, note.kind)
    if (typeof args.owner === 'string') want.owner = args.owner.trim() === 'agent' ? 'agent' : 'self'
    const updated = await T.tasks.update(taskId, (t) => ({
      ...t,
      notes: (t.notes || []).map((n) => (n.id === noteId ? { ...n, ...want } : n)),
      updatedAt: nowStamp(),
    }))
    return { ok: true, task: taskBrief(updated) }
  }

  function rootOwner(notes, noteId) {
    const byId = new Map((notes || []).map((n) => [n.id, n]))
    let cur = byId.get(noteId)
    let guard = 0
    while (cur && cur.parentId && guard++ < 50) cur = byId.get(cur.parentId)
    return cur ? (cur.owner || 'self') : 'self'
  }

  async function opLog(sid, args, by) {
    requireStore()
    const taskId = str(args.taskId)
    const task = T.tasks.get(taskId)
    if (!task) return { ok: false, error: `任务不存在：${taskId || '(缺 taskId)'}，show 可查现有任务` }
    const text = str(args.text)
    if (!text) return { ok: false, error: 'text 不能为空' }
    const title = str(args.title)
    if (title && title.length > TITLE_MAX) {
      return { ok: false, error: `标题最多 ${TITLE_MAX} 字（现在 ${title.length} 字）——短标题，细节写进 text` }
    }
    const kind = pickStatus(str(args.kind), NOTE_KINDS, '批注')
    let pointId = str(args.pointId)
    // Replies: the parent decides where the note hangs when the reply does not say.
    const parentId = str(args.parentId)
    let parent = null
    if (parentId) {
      parent = (task.notes || []).find((n) => n.id === parentId) || null
      if (!parent) return { ok: false, error: `父记录不存在：${parentId}（该任务共 ${(task.notes || []).length} 条协作记录）` }
      if (!pointId) pointId = parent.pointId || ''
    }
    if (pointId && !task.points.find((p) => p.id === pointId)) {
      return { ok: false, error: `点不存在：${pointId}（该任务的点：${task.points.map((p) => p.id).join('、') || '无'}）` }
    }
    const owner = str(args.owner) === 'agent' ? 'agent' : 'self'
    const entry = {
      id: await nextNoteId(), at: nowStamp(), by: by === 'user' ? 'user' : 'agent',
      kind, title, text, pointId: pointId || '', parentId: parentId || '', owner,
    }
    const updated = await T.tasks.update(taskId, (t) => ({
      ...t,
      notes: [...(t.notes || []), entry],
      ...(by === 'agent' && sid ? { boundSession: sid } : {}), // user notes never rebind
      updatedAt: nowStamp(),
    }))
    return { ok: true, task: taskBrief(updated), note: entry }
  }

  // 交给 agent：把某条记录（通常是问题的根）的所有权转给 agent，并推送过去。
  async function opDelegate(sid, args) {
    requireStore()
    const taskId = str(args.taskId)
    const task = T.tasks.get(taskId)
    if (!task) return { ok: false, error: `任务不存在：${taskId || '(缺 taskId)'}，show 可查现有任务` }
    const noteId = str(args.noteId)
    const note = (task.notes || []).find((n) => n.id === noteId)
    if (!note) return { ok: false, error: `协作记录不存在：${noteId}（该任务共 ${(task.notes || []).length} 条）` }
    const owner = str(args.owner) === 'agent' ? 'agent' : 'self'
    const updated = await T.tasks.update(taskId, (t) => ({
      ...t,
      notes: (t.notes || []).map((n) => (n.id === noteId ? { ...n, owner } : n)),
      updatedAt: nowStamp(),
    }))
    return { ok: true, task: taskBrief(updated), note: { ...note, owner } }
  }

  async function opReview(sid, args) {
    requireStore()
    const taskId = str(args.taskId)
    const task = T.tasks.get(taskId)
    if (!task) return { ok: false, error: `任务不存在：${taskId || '(缺 taskId)'}，show 可查现有任务` }
    const verdict = str(args.verdict)
    if (verdict !== 'pass' && verdict !== 'back') return { ok: false, error: 'verdict 只能是 pass（通过）或 back（退回）' }
    const reason = str(args.reason)
    const to = verdict === 'pass' ? 'done' : 'doing'
    const entry = {
      id: await nextNoteId(), at: nowStamp(), by: 'user', kind: verdict === 'pass' ? '批注' : '修正',
      text: reason || (verdict === 'pass' ? '审阅通过' : '退回修正'), pointId: '',
    }
    const updated = await T.tasks.update(taskId, (t) => ({
      ...t,
      status: to,
      changes: [...t.changes, { at: nowStamp(), from: t.status, to, reason: entry.text }],
      notes: [...(t.notes || []), entry],
      updatedAt: nowStamp(),
    }))
    return { ok: true, verdict, task: taskBrief(updated), taskChangesTail: updated.changes.slice(-3), progress: statsLine(todayState() || { tasks: [] }) }
  }

  // —— 当天快照：历史里要能看到「当天所有信息」 ——
  function snapshotOf(state) {
    const tasks = (state.tasks || []).map((t) => ({
      id: t.id,
      title: t.title || '',
      why: t.why || '',
      description: t.description || '',
      track: t.track || '',
      status: t.status || '',
      priority: t.priority || '',
      points: (t.points || []).map((p) => ({
        id: p.id, text: p.text || '', achieves: p.achieves || '',
        doneWhen: p.doneWhen || '', status: p.status || '', feasibility: p.feasibility || '',
      })),
      changes: (t.changes || []).slice(-40).map((c) => ({
        at: c.at || '', from: c.from || '', to: c.to || '', reason: c.reason || '',
      })),
      notes: (t.notes || []).map((n) => ({
        id: n.id || '', at: n.at || '', by: n.by || '', kind: n.kind || '',
        title: n.title || '', text: String(n.text || '').slice(0, 400),
        pointId: n.pointId || '', parentId: n.parentId || '', owner: n.owner || '',
      })),
    }))
    const deletions = (state.deletions || []).slice(-40).map((d) => ({
      at: d.at || '', by: d.by || '', kind: d.kind || '',
      taskId: d.taskId || '', title: d.title || '', detail: d.detail || '',
    }))
    return { tasks, deletions }
  }
  // 快照节流：面板每次轮询都会打 /plan，改一次存一次没必要。
  let lastSnapAt = 0
  let lastSnapSig = ''
  function snapshotSignature(state) {
    const tasks = state.tasks || []
    const points = tasks.reduce((n, t) => n + (t.points || []).length, 0)
    const notes = tasks.reduce((n, t) => n + (t.notes || []).length, 0)
    const changes = tasks.reduce((n, t) => n + (t.changes || []).length, 0)
    const body = tasks.map((t) => `${t.id}:${t.status}:${(t.points || []).map((p) => p.status).join('')}`).join(',')
    return `${state.date}|${tasks.length}|${points}|${notes}|${changes}|${(state.deletions || []).length}|${body}`
  }
  function maybeSaveSnapshot(state) {
    const now = Date.now()
    const sig = snapshotSignature(state)
    if (sig === lastSnapSig && now - lastSnapAt < 5 * 60 * 1000) return
    if (now - lastSnapAt < 3000) return // 抖动保护
    lastSnapAt = now
    lastSnapSig = sig
    saveDaySnapshot(state) // 异步，失败只记日志
  }

  // 每天一份快照：面板轮询 /plan 时刷新（当天最后状态即历史留档）。
  async function saveDaySnapshot(state) {
    if (!T || !state || !state.date) return
    const { tasks, deletions } = snapshotOf(state)
    const c = counts(state)
    const base = {
      date: state.date,
      goal: state.goal || '',
      stats: statsLine(state),
      tasksTotal: c.tasks,
      tasksDone: c.tasksDone,
      tasks,
      deletions,
      savedAt: nowStamp(),
    }
    try {
      const old = T.days.get(state.date)
      if (old) {
        const planSummary = state.summary && state.summary.text ? state.summary.text : ''
        const carried = old.carried && old.carried.length
          ? old.carried
          : (state.tasks || []).filter((t) => t.status !== 'done' && t.status !== 'dropped')
              .map((t) => ({ title: t.title, why: t.why || '', pointsLeft: (t.points || []).filter((x) => x.status !== 'done').length }))
        await T.days.update(state.date, (r) => ({
          ...r,
          ...base,
          // 已有总结不覆盖（面板/agent 写过就留着）
          summary: r.summary || planSummary,
          carried,
        }))
      } else {
        const carried = (state.tasks || []).filter((t) => t.status !== 'done' && t.status !== 'dropped')
          .map((t) => ({ title: t.title, why: t.why || '', pointsLeft: (t.points || []).filter((x) => x.status !== 'done').length }))
        await T.days.put(state.date, { ...base, summary: (state.summary && state.summary.text) || '', carried, createdAt: nowStamp() })
      }
    } catch (e) {
      log(`snapshot failed: ${e && e.message}`)
    }
  }

  async function opSummarize(sid, args, by) {
    requireStore()
    const date = todayStr()
    const st = requireToday()
    const text = str(args.summary)
    if (!text) return { ok: false, error: 'summary 文本不能为空' }
    const c = counts(st)
    const stats = statsLine(st)
    const carried = st.tasks
      .filter((t) => t.status !== 'done' && t.status !== 'dropped')
      .map((t) => ({ title: t.title, why: t.why, pointsLeft: t.points.filter((p) => p.status !== 'done').length }))
    await T.plans.update(date, (p) => ({
      ...p,
      summary: { text, stats, by: by === 'user' ? 'user' : 'agent', createdAt: nowStamp() },
      sessions: touch(p.sessions, sid),
      updatedAt: nowStamp(),
    }))
    const { tasks: snapTasks, deletions: snapDeletions } = snapshotOf(st)
    const prev = T.days.get(date)
    await T.days.put(date, {
      ...(prev || {}),
      date,
      goal: st.goal,
      summary: text,
      stats,
      tasksTotal: c.tasks,
      tasksDone: c.tasksDone,
      carried,
      tasks: snapTasks,
      deletions: snapDeletions,
      savedAt: nowStamp(),
      createdAt: (prev && prev.createdAt) || nowStamp(),
    })
    return { ok: true, summary: { text, stats, by: by === 'user' ? 'user' : 'agent', createdAt: nowStamp() }, next: '已落盘跨天存储；历史面板与次日 start 可见。' }
  }

  function opShow() {
    requireStore()
    const st = todayState()
    if (!st) return { ok: true, plan: null, message: '今日计划未开始：先调 action=start' }
    return { ok: true, plan: planBrief(st) }
  }

  const pickStatus = (v, list, dflt) => (list.includes(v) ? v : dflt)

  // -- agent tool ------------------------------------------------------------
  const tool = defineTool({
    name: 'day_workbench',
    description: [
      '今日工作台：把一天工作组织成「任务→执行点」两级结构并全程跟踪，改动实时反映到工作台面板。',
      '开工先 start（自动带出未完成任务继续跟踪，并返回昨日总结）；set_goal 定今日主线；',
      '任务定义有两条路：用户在面板自定义（用户主场，不要代改）；或你和用户讨论后用 add_task 把结论落成任务。',
      'add_task 加任务（title 必填**且不超过 30 字**，why 说明它支撑什么，description 必须具体完整：做什么、背景、完成到什么程度——**把口述/TODO 扩写成完整描述，不要照抄一句话充数**；**任务是给人看的，内容说人话：用自然语言，不写行话**）；track 归主线（多主线分组，set_track 可调整）；add_point 拆执行点（text 做什么，achieves 达成什么，doneWhen 做到什么算完成，feasibility 标可行性）；',
      'link 声明任务依赖；status 更新任务/点状态（自动记入变动流水）；change 补记中途变动原因；',
      'log 记协作条目到任务（kind=产出|问题|批注|修正|参考，pointId 可挂到执行点，parentId 挂到某条记录下形成多级追问，owner=agent 表示交给 agent 处理）——协作型任务的产出、发现与回应都记这里；',
      'ask 把一个问题记成线程根（title ≤30 字短问题，text 写详细，owner=self 自己看/agent 交给 agent）；reply 用 log 带 parentId 回答或追问；',
      '**对话中出现值得回头再想的问题时，主动用 ask 记下来**（不是闲聊就不记）；',
      'review 审阅任务（pass=通过，back=退回）——**只在用户明确口头指示时代办，不要自行 pass**；',
      'edit_task / edit_point / edit_note 改已有内容的措辞（用户和你都能改，改一处留一条变动记录）；delete_task / delete_point / delete_note 删除（真删，但当天留一条删除记录，删错了能照着重做）；**删除是用户的决定，只有用户明确说了才删**；',
      'summarize 收工总结（写入跨天存储，次日 start 带出）；show 查看当前计划。',
      '计划跨会话跨工作区共享：多个会话可并行推进不同任务。',
    ].join(''),
    parameters: {
      action: {
        type: 'string', required: true,
        description: 'start | set_goal | add_task | edit_task | delete_task | attach | rollup | overview | add_point | edit_point | delete_point | link | status | change | set_track | log | ask | delegate | edit_note | delete_note | review | summarize | show',
      },
      goal: { type: 'string', description: 'set_goal：今日主线' },
      title: { type: 'string', description: 'add_task/edit_task/**ask**：标题或问题短标题（**不超过 30 字**，细节写 description/text）' },
      why: { type: 'string', description: 'add_task/edit_task：为什么做、支撑什么' },
      description: { type: 'string', description: 'add_task/edit_task：**具体完整的任务描述，必含三要素**：做什么、背景、做到什么程度（可判定）。不要照抄 TODO 一句话，要把口述/TODO 扩写成完整描述' },
      priority: { type: 'string', description: 'add_task：high | mid | low，默认 mid' },
      estimate: { type: 'string', description: 'add_task：预估（如 2h）' },
      track: { type: 'string', description: 'add_task/edit_task/set_track：主线归属（多主线分组，如「RNIC 仿真」；set_track 传空=清除归杂项）' },
      taskId: { type: 'string', description: 'add_point/edit_*/delete_*/link/status/change/set_track/log/review：任务 id（t1、t2…）' },
      text: { type: 'string', description: 'add_point/edit_point：这个点做什么；log/edit_note/ask：正文（可详细）' },
      achieves: { type: 'string', description: 'add_point/edit_point：这个点达成什么' },
      doneWhen: { type: 'string', description: 'add_point/edit_point：**状态定义**——做到什么程度算这个点完成（可判定的标准）' },
      feasibility: { type: 'string', description: 'add_point/edit_point：ok | risky' },
      dependsOn: { type: 'array', items: { type: 'string' }, description: 'link：依赖的任务 id 列表' },
      pointId: { type: 'string', description: 'status/log/edit_point/delete_point：点 id（p1、p2…）；status/log 缺省记任务级' },
      noteId: { type: 'string', description: 'edit_note/delete_note/delegate：协作记录 id（n1、n2…，task.notes[].id）' },
      parentId: { type: 'string', description: 'log：把这条记录挂到某条已有记录下（多级追问；n1、n2…）；attach/add_task：把任务挂到这个父任务下（留空＝摘回顶层）' },
      owner: { type: 'string', description: 'log/ask/delegate：self（自己看，默认）| agent（交给 agent 处理并推送）' },
      status: { type: 'string', description: 'status：任务 todo|doing|review|done|blocked|dropped；点 todo|doing|done|blocked' },
      note: { type: 'string', description: 'status/change：变动原因' },
      kind: { type: 'string', description: 'log：产出 | 问题 | 批注 | 修正 | 参考，默认批注' },
      verdict: { type: 'string', description: 'review：pass（审阅通过）| back（退回）' },
      reason: { type: 'string', description: 'review：审阅意见或退回理由' },
      from: { type: 'string', description: 'change：变动前情况（自由文本）' },
      to: { type: 'string', description: 'change：变动后情况（自由文本）' },
      summary: { type: 'string', description: 'summarize：当日总结文本' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const agent = exec && exec.agent
      const sid = agent && agent.session ? String(agent.session.id) : ''
      const action = args && args.action
      try {
        if (action === 'start') return await opStart(sid)
        if (action === 'show') return opShow()
        if (action === 'overview') return { ok: true, ...overviewFor() }
        if (action === 'summarize') return await opSummarize(sid, args || {})
        if (action === 'set_goal') return await opSetGoal(sid, (args || {}).goal)
        if (action === 'add_task') return await opAddTask(sid, args || {})
        if (action === 'add_point') return await opAddPoint(sid, args || {})
        if (action === 'attach') return await opAttach(sid, args || {})
        if (action === 'rollup') return rollupFor(str((args || {}).taskId)) || { ok: false, error: '任务不存在' }
        if (action === 'link') return await opLink(sid, args || {})
        if (action === 'status') return await opStatus(sid, args || {})
        if (action === 'change') return await opChange(sid, args || {})
        if (action === 'set_track') return await opSetTrack(sid, args || {})
        if (action === 'log') return await opLog(sid, args || {}, 'agent')
        if (action === 'ask') return await opLog(sid, { ...(args || {}), kind: '问题' }, 'agent')
        if (action === 'delegate') return await opDelegate(sid, args || {})
        if (action === 'edit_task') return await opEditTask(sid, args || {}, 'agent')
        if (action === 'edit_point') return await opEditPoint(sid, args || {}, 'agent')
        if (action === 'edit_note') return await opEditNote(sid, args || {})
        if (action === 'delete_task') return await opDeleteTask(sid, args || {}, 'agent')
        if (action === 'delete_point') return await opDeletePoint(sid, args || {}, 'agent')
        if (action === 'delete_note') return await opDeleteNote(sid, args || {}, 'agent')
        if (action === 'review') return await opReview(sid, args || {})
        return { ok: false, error: `未知 action：${action}` }
      } catch (error) {
        return { ok: false, error: String(error && error.message) }
      }
    },
  })

  ctx.effect(() => ctx.tools.register(tool), 'day-workbench:tool')

  // -- human command `/day` ---------------------------------------------------
  const command = {
    name: 'day',
    description: '今日工作台：start 开今日（带出未完成任务）；add <标题（≤30字）> [| <why> | <描述> | <主线>] 加任务；edit <taskId> [| <标题> | <why> | <描述> | <主线>] 改任务；del <taskId> [pN|nN] 删除（任务/点/协作记录，删记录连带其追问）；track <taskId> <主线> 改主线归属；doing/done/todo/review/blocked/dropped <taskId> [pointId] 改状态；point <taskId> | <做什么> | <达成什么> [| <ok|risky>] [| <完成标准>] 加执行点；note <taskId> [pN] [kind] [nN] <文本> 写批注；ask <taskId> [pN] | <短问题> | <详细> [| self|agent] 记问题；reply <taskId> <nN> | <文本> 追问/回答；delegate <taskId> <nN> [agent|self] 交给/收回；editnote <taskId> <nN> | <文本> 改协作记录；editpoint <taskId> <pN> [| <做什么> | <达成什么> | <ok|risky> | <完成标准>] 改执行点；pass/back <taskId> [理由] 审阅；summary <文本> 收工总结；show 查看计划',
    input: { hint: 'done t2 p1' },
    async handler(invocation) {
      const sid = invocation.agent && invocation.agent.session ? String(invocation.agent.session.id) : ''
      const args = parsePlanLine(invocation.rawInput)
      try {
        if (args.action === 'noop') {
          return { kind: 'error', text: '无法识别的子命令。可用：start | show | add <标题> [| <why> | <描述> | <主线>] | edit <taskId> [| <标题> | <why> | <描述> | <主线>] | del <taskId> [pN|nN] | point <taskId> | <做什么> | <达成什么> | <完成标准> | editpoint <taskId> <pN> [| …] | overview | attach <taskId> <父任务id|-> | rollup <taskId> | track <taskId> <主线> | summary <文本> | todo|doing|review|done|blocked|dropped <taskId> [pointId] | ask <taskId> | <短问题> | <详细> [| self|agent] | reply <taskId> <nN> | <文本> | delegate <taskId> <nN> [agent|self] | note <taskId> [pN] [kind] <文本> | editnote <taskId> <nN> | <文本> | pass|back <taskId> [理由]' }
        }
        if (args.action === 'show') {
          const st = todayState()
          return st
            ? { kind: 'success', text: `今日 ${statsLine(st)}${st.goal ? ` · 主线：${st.goal}` : ''}${st.summary ? ' · 已总结' : ''}` }
            : { kind: 'success', text: '今日计划未开始：/day start 开工' }
        }
        if (args.action !== 'start' && args.action !== 'noop') {
          // 命令路径同样自动续接：今天没开工就先把昨天没做完的接进来
          await ensureToday(sid)
        }
        if (args.action === 'start') {
          const r = await opStart(sid)
          return {
            kind: 'success',
            text: r.rolled.length
              ? `今日计划已就绪（${r.date}）。未完成任务自动滚入 ${r.rolled.length} 项：${r.rolled.map((x) => `${x.id} ${x.title}`).join('、')}。继续跟踪即可，新任务让 agent 用 add_task。`
              : `今日计划已就绪（${r.date}），当前 ${r.progress}`,
          }
        }
        if (args.action === 'summarize') {
          const r = await opSummarize(sid, { summary: args.summary }, 'user')
          return r.ok
            ? { kind: 'success', text: `已记录收工总结：${r.summary.stats}` }
            : { kind: 'error', text: r.error }
        }
        if (args.action === 'add') {
          const r = await opAddTask(sid, { title: args.title, why: args.why, description: args.description, track: args.track })
          return r.ok
            ? { kind: 'success', text: `已加 ${r.task.id} ${r.task.title}（${r.progress}）` }
            : { kind: 'error', text: r.error }
        }
        if (args.action === 'set_track') {
          const r = await opSetTrack(sid, { taskId: args.taskId, track: args.track })
          return r.ok
            ? { kind: 'success', text: `${r.task.id} 主线 → ${args.track || '杂项'}（${r.progress}）` }
            : { kind: 'error', text: r.error }
        }
        if (args.action === 'note') {
          const r = await opLog(sid, { taskId: args.taskId, pointId: args.pointId, kind: args.kind, text: args.text, parentId: args.parentId }, 'user')
          if (!r.ok) return { kind: 'error', text: r.error }
          // 追问只在「这条线程的根交给 agent」时才打扰它；普通批注/纠错照旧推送。
          if (r.note.parentId && rootOwner(r.task.notes, r.note.parentId) !== 'agent') {
            return { kind: 'success', text: `已记录${r.note.kind}（自己看，未推送给 agent）` }
          }
          const push = pushToAgent(r.task.id, `${r.note.kind}：${r.note.title || r.note.text}`, r.note.pointId)
          return {
            kind: 'success',
            text: push.pushed
              ? `已记录${r.note.kind}并推送给正在做该任务的会话（${push.sessionId}）`
              : '已记录；该任务暂无活跃 agent 会话，下次开工可见',
          }
        }
        if (args.action === 'ask') {
          const r = await opLog(sid, {
            taskId: args.taskId, pointId: args.pointId, kind: '问题',
            title: args.title, text: args.text || args.title, owner: args.owner,
          }, 'user')
          if (!r.ok) return { kind: 'error', text: r.error }
          const push = args.owner === 'agent'
            ? pushToAgent(r.task.id, `问题：${r.note.title || r.note.text}`, r.note.pointId)
            : { pushed: false }
          return {
            kind: 'success',
            text: `已记下问题 ${r.note.id}「${r.note.title || String(r.note.text).slice(0, 20)}」${args.owner === 'agent' ? (push.pushed ? `，已交给 agent（${push.sessionId}）` : '，已标记交给 agent（当前无活跃会话，下次开工处理）') : '（自己看，未交给 agent）'}`,
          }
        }
        if (args.action === 'delegate') {
          const owner = args.owner === 'self' ? 'self' : 'agent'
          const r = await opDelegate(sid, { taskId: args.taskId, noteId: args.noteId, owner })
          if (!r.ok) return { kind: 'error', text: r.error }
          if (owner === 'self') return { kind: 'success', text: `${args.noteId} 已收回，自己看` }
          const push = pushToAgent(r.task.id, `问题：${r.note.title || r.note.text}`, r.note.pointId)
          return {
            kind: 'success',
            text: push.pushed ? `${args.noteId} 已交给 agent（${push.sessionId}）` : `${args.noteId} 已标记交给 agent（当前无活跃会话，下次开工处理）`,
          }
        }
        if (args.action === 'overview') {
          const ov = overviewFor()
          const lines = ov.tracks.map((g) => `${g.track}：` + g.tasks.map((x) => `${x.id} ${x.title}（${x.status} · 点 ${x.points}${x.parent ? ` · 挂 ${x.parent}` : ''}）`).join('；'))
          const focusBits = []
          if (ov.focus.waitingForYou) focusBits.push(`等你审阅 ${ov.focus.waitingForYou.join('、')}`)
          if (ov.focus.blocked) focusBits.push(`受阻 ${ov.focus.blocked.join('、')}`)
          if (ov.focus.notBrokenDown) focusBits.push(`还没拆点 ${ov.focus.notBrokenDown.join('、')}`)
          if (ov.focus.hasChildren) focusBits.push(`下面挂子任务 ${ov.focus.hasChildren.join('、')}`)
          return { kind: 'success', text: [`总览 ${ov.date}（${ov.stats}）`, ...lines, focusBits.length ? `要盯的：${focusBits.join('；')}` : ''].filter(Boolean).join('\n') }
        }
        if (args.action === 'attach') {
          const r = await opAttach(sid, { taskId: args.taskId, parentId: args.parentId }, 'user')
          if (!r.ok) return { kind: 'error', text: r.error }
          return {
            kind: 'success',
            text: r.detached
              ? `${args.taskId} 已摘回顶层`
              : `${args.taskId} 已挂到 ${args.parentId}（${r.parent.title}）下面`,
          }
        }
        if (args.action === 'rollup') {
          const r = rollupFor(args.taskId)
          if (!r) return { kind: 'error', text: `任务不存在：${args.taskId}` }
          return {
            kind: 'success',
            text: `材料已备好：${args.taskId} 下挂 ${r.children.length} 个子任务${r.children.length ? '（' + r.children.map((c) => c.id).join('、') + '）' : ''}；把材料交给 agent，它会结合产出补点。`,
          }
        }
        if (args.action === 'add_point') {
          const r = await opAddPoint(sid, args)
          return r.ok
            ? { kind: 'success', text: `已加 ${r.task.id} 的执行点 ${r.point ? r.point.id : ''}` }
            : { kind: 'error', text: r.error }
        }
        if (args.action === 'edit_task') {
          const r = await opEditTask(sid, args, 'user')
          return r.ok
            ? { kind: 'success', text: `已更新 ${r.task.id} ${r.task.title}` }
            : { kind: 'error', text: r.error }
        }
        if (args.action === 'edit_point') {
          const r = await opEditPoint(sid, args, 'user')
          return r.ok ? { kind: 'success', text: `已更新 ${r.task.id} 的 ${args.pointId}` } : { kind: 'error', text: r.error }
        }
        if (args.action === 'edit_note') {
          const r = await opEditNote(sid, args)
          return r.ok ? { kind: 'success', text: `已更新协作记录 ${args.noteId}` } : { kind: 'error', text: r.error }
        }
        if (args.action === 'delete_task') {
          const r = await opDeleteTask(sid, args, 'user')
          return r.ok
            ? { kind: 'success', text: `已删除任务 ${r.deleted.taskId}「${r.deleted.title}」（当天留了一条删除记录）` }
            : { kind: 'error', text: r.error }
        }
        if (args.action === 'delete_point') {
          const r = await opDeletePoint(sid, args, 'user')
          return r.ok ? { kind: 'success', text: `已删除 ${r.task.id} 的 ${args.pointId}` } : { kind: 'error', text: r.error }
        }
        if (args.action === 'delete_note') {
          const r = await opDeleteNote(sid, args, 'user')
          return r.ok ? { kind: 'success', text: `已删除协作记录 ${args.noteId}` } : { kind: 'error', text: r.error }
        }
        if (args.action === 'review') {
          const r = await opReview(sid, args)
          if (!r.ok) return { kind: 'error', text: r.error }
          if (args.verdict === 'back') {
            const push = pushToAgent(r.task.id, `退回：${args.reason || '退回修正'}`, '')
            return { kind: 'success', text: `${r.task.id} 已退回 ${r.task.title}（${r.progress}）${push.pushed ? `，已推送 ${push.sessionId} 处理` : ''}` }
          }
          return { kind: 'success', text: `${r.task.id} ${r.task.title} 审阅通过 → 已完成（${r.progress}）` }
        }
        const r = await opStatus(sid, { taskId: args.taskId, pointId: args.pointId, status: args.status, note: '' })
        return r.ok
          ? { kind: 'success', text: `${r.task.id} ${r.task.title} → ${r.task.status}（${r.progress}）` }
          : { kind: 'error', text: r.error }
      } catch (error) {
        return { kind: 'error', text: String(error && error.message) }
      }
    },
  }
  ctx.effect(() => ctx.commands.register(command), 'day-workbench:command')

  // -- system prompt section: teach the daily rhythm --------------------------
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'day-workbench',
    order: 55,
    text: [
      '# 今日工作台',
      '用户环境装有「今日工作台」。一天的工作按此节奏组织：',
      '0. 接新会话先看总览：接到没头没尾的一句话、或用户问「现在有哪些任务」时，**先调 day_workbench action=overview** 拿全局（按主线分组的任务一行一条：标题/状态/点进度/挂在谁下面/依赖谁，外加「等你审阅/受阻/还没拆点/下面有子任务」这些要盯的），再决定开口问什么或动手做什么；别在没看总览的情况下瞎猜上下文。开工口述当天要做的事时，start 之前也可以先 overview 一眼昨天遗留。',
      '1. 开工：用户口述当天要做的事后，调 day_workbench action=start（自动带出未完成任务继续跟踪，并给出昨日总结与遗留项，据此补建）；',
      '2. 盘任务：set_goal 定主线；**任务定义两条路：用户事先在面板自定义（用户主场，agent 不代改）；或你和用户讨论后用 add_task 把结论落成任务**；add_task 写明 why（支撑什么）与 description——**标题不超过 30 字**，**description 具体完整（做什么、背景、完成到什么程度可判定）但尽可能精简**，把用户口述/TODO 扩写成完整描述，禁止照抄一句话充数；**任务是给人看的，内容一律说人话：用自然语言写标题/why/描述，不写行话缩略语**；多主线并行时用 track 把任务归到主线分组；add_point 把任务拆成可执行点，每点写 achieves（达成什么）、**doneWhen（状态定义：做到什么程度算完成）** 与 feasibility；有关联用 link；',
      '3. 执行：开工一个任务/点前先向用户梳理脉络（做什么、达成什么）；随做随调 status 更新任务/点状态，方案变动用 change 补记原因；',
      '4. 收工：用户示意收工、或**明确让你写总结**时，才用 summarize 生成总结（完成情况、偏差、经验、明日建议），它会落盘供次日 start 带出；系统默认不再自动催总结——用户也可能自己在面板里写，你替他写前先看一眼面板里有没有已写的总结。',
      '5. 协作型任务（阅读文献/设计方案等需要人机往还的）：动工前先看任务 notes 协作记录里的用户批注/纠错并回应；阶段性产出用 log 记到任务（kind=产出|问题|参考，可带 pointId 挂到执行点）；有阶段性产出待用户审阅时把任务置 status=review——**审阅是用户的事，不要自行 pass**；收到用户批注推送（followup 消息）立即处理——**推送是异步注入：空闲会话即时唤醒，忙碌会话在下一对话边界送达（分钟级）**。',
      '6. 任务挂靠与完善：任务可以挂到另一个任务下面（attach <taskId> <父任务id>，用 - 摘回顶层；add_task 也可带 parentId）。父任务靠子任务的产出来完善——当子任务有了阶段性产出（协作记录里有 产出/参考/问题）或走到完成时，**你自己判断值得就该主动补**：先调 action=rollup 拿到「父任务＋挂在它下面的子任务」的完整材料，再结合子任务的实际产出，给父任务用 add_point 补出「还缺什么才能完善它」的执行点（每点写 text/achieves/doneWhen，落成 todo 直接进父任务）。补的点要来自子任务的实际产出，不要另起炉灶；没有新产出就别硬补。',
      '7. 问题线程：一个问题和它的后续追问是**多级线程**（note 有 parentId）。用户或你用 ask 记下一个短问题（title ≤30 字）作为线程根；后续追问/回答用 log 带 parentId 挂在上一条记录下，可以一层层往下。**对话中出现值得回头再想的问题时，主动用 ask 记下来**（闲聊不记）。每条记录有 owner：默认 self（用户自己看，你不要主动展开），用户勾选「交给 agent」后才是 agent 处理并推送给你——收到这类推送立即回应。',
      '计划跨会话跨工作区共享：多个会话可并行推进不同任务；**当天没完成的任务次日自动接进今日计划**——今天第一次打开面板、或你直接调工具，都会先自动续接（不用等 start），任务 id、执行点进度、协作记录全程保留；面板上这类任务带「续·MM-DD」标记。',
      '用户和你都能改已有内容：edit_task / edit_point / edit_note 改措辞（每改一处留一条变动记录）；delete_task / delete_point / delete_note 删除（真删 + 当天一条删除记录）——**删除必须由用户明确说了才做，不要自作主张删**。',
      '面板按主线分组展示全部任务并实时更新，顶部一条筛选条可按主线、按范围（当天/全部）过滤；用户可从面板直接加任务、改内容、删除、写批注/纠错（会实时推送给正在做该任务的会话）、审阅通过(pass)/退回(back)、自己写当日总结，也可用 /day 命令。历史页按天折叠、分本周与更早，展开某天能看到当天全部信息（任务、执行点、协作记录、变动、删除记录、总结）。',
    ].join('\n'),
  }), 'day-workbench:prompt')

  // -- client routes ----------------------------------------------------------
  // Panel actions arrive over HTTP, not through the `/day` command: a Bot chat
  // (and a group chat) shadows every DSH command with a refusal, so a button that
  // only existed as a command would fail exactly where the panel is usually seen.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/plugins/local/day-workbench/op',
    handler: (req, res) => {
      const send = (code, body) => {
        res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(body))
      }
      if (req.method !== 'POST') return send(405, { ok: false, error: 'POST only' })
      let raw = ''
      req.on('data', (chunk) => {
        raw += chunk
        if (raw.length > 65536) raw = raw.slice(0, 65536)
      })
      req.on('end', () => {
        let body = {}
        try { body = JSON.parse(raw || '{}') } catch { return send(400, { ok: false, error: '请求体不是合法 JSON' }) }
        // The panel speaks the same line syntax as the command, so accept both
        // `/day add …` and the bare `add …`.
        const line = String(body.line || '').trim().replace(/^\/day\s+/i, '')
        if (!line) return send(400, { ok: false, error: '缺少 line' })
        const sid = String(body.sessionId || '')
        Promise.resolve()
          .then(() => command.handler({ agent: sid ? { session: { id: sid } } : undefined, rawInput: line }))
          .then((result) => send(200, { ok: true, result: result || null }))
          .catch((e) => send(200, { ok: false, error: String(e && e.message) }))
      })
    },
  }), 'day-workbench:op-route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/plugins/local/day-workbench/history',
    handler: (_req, res) => {
      const send = (code, body) => {
        res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(body))
      }
      if (!T) return send(200, { ok: true, days: [], historyOpen: false, storageError })
      try {
        const rows = []
        for (const [, record] of T.days.entries()) rows.push(record)
        rows.sort((a, b) => (a.date < b.date ? 1 : -1))
        send(200, { ok: true, days: rows.slice(0, 60), historyOpen: true, storageError })
      } catch (e) {
        send(200, { ok: true, days: [], historyOpen: true, storageError: String(e && e.message) })
      }
    },
  }), 'day-workbench:history-route')

  // 全部任务（跨天）：面板把范围切到「全部」时用这一个快照。
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/plugins/local/day-workbench/tasks',
    handler: (_req, res) => {
      const send = (code, body) => {
        res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(body))
      }
      if (!T) return send(200, { ok: true, tasks: [], storageError })
      try {
        const tasks = []
        for (const [, t] of T.tasks.entries()) tasks.push(t)
        send(200, { ok: true, tasks, storageError })
      } catch (e) {
        send(200, { ok: true, tasks: [], storageError: String(e && e.message) })
      }
    },
  }), 'day-workbench:tasks-route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/plugins/local/day-workbench/plan',
    handler: async (_req, res) => {
      const send = (code, body) => {
        res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(body))
      }
      if (!T) return send(200, { ok: true, plan: null, storageError })
      try {
        let st = todayState()
        if (!st) {
          // 今天还没开工但昨天有没做完的活 → 自动接上（用户拍板：不用手动点）。
          // handler 是 async 的，服务端会 await 它，所以这里可以直接等结果。
          try {
            const carried = await autoCarry('')
            if (carried) log(`plan route auto-carried ${carried.rolled.length} task(s)`)
          } catch (e) {
            log(`auto-carry failed: ${e && e.message}`)
          }
          st = todayState()
        }
        if (!st) return send(200, { ok: true, plan: null, storageError })
        maybeSaveSnapshot(st) // 节流写当天快照，历史里才能看到当天全部信息
        // Same shape the old projection carried: {date, goal, summary, tasks[]}.
        // Points bounded high so progress counts stay exact.
        send(200, {
          ok: true,
          plan: {
            date: st.date,
            goal: st.goal,
            summary: st.summary,
            deletions: (st.deletions || []).slice(-8),
            tasks: st.tasks.slice(0, 30).map((t) => ({
              ...t,
              points: t.points.slice(0, 20),
              changes: t.changes.slice(-4),
              notes: (t.notes || []).slice(-30).map((n) => {
                const e = { at: n.at, by: n.by, kind: n.kind, text: String(n.text || '').slice(0, 200) }
                if (n.id) e.id = n.id
                if (n.title) e.title = n.title
                if (n.pointId) e.pointId = n.pointId
                if (n.parentId) e.parentId = n.parentId
                if (n.owner === 'agent') e.owner = 'agent'
                return e
              }),
            })),
          },
          storageError,
        })
      } catch (e) {
        send(200, { ok: true, plan: null, storageError: String(e && e.message) })
      }
    },
  }), 'day-workbench:plan-route')

  // -- evening summary reminder ----------------------------------------------
  const liveAgents = new Map() // sessionId -> agent
  ctx.effect(() => ctx.on('agent/created', (payload) => {
    try {
      const agent = payload && payload.agent
      if (agent && agent.session && agent.session.id) liveAgents.set(String(agent.session.id), agent)
    } catch { /* ignore */ }
  }), 'day-workbench:agent-created')
  ctx.effect(() => ctx.on('agent/disposed', (payload) => {
    try {
      const agent = payload && payload.agent
      if (agent && agent.session && agent.session.id) liveAgents.delete(String(agent.session.id))
    } catch { /* ignore */ }
  }), 'day-workbench:agent-disposed')

  // -- push user notes/corrections to the task's bound working session ----------
  function pushToAgent(taskId, message, pointId) {
    try {
      const task = T && T.tasks.get(taskId)
      const sessionId = task && task.boundSession ? String(task.boundSession) : ''
      const agent = sessionId ? liveAgents.get(sessionId) : null
      if (!agent) return { pushed: false }
      const where = pointId ? `的点 ${pointId} ` : ''
      agent.followup({
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: `用户对任务 ${taskId}「${task.title}」${where}留下${message}。请立即查看该任务的协作记录并处理：理解类问题直接向用户解释，纠错/退回要修正后用 day_workbench action=log（kind=修正）记录你的回应，必要时用 status 更新状态。` }],
        source: { kind: 'user' },
      })
      log(`user note pushed to session ${sessionId} (task ${taskId})`)
      return { pushed: true, sessionId }
    } catch (e) {
      return { pushed: false }
    }
  }

  // 收工总结默认不自动催（config.eveningSummaryEnabled 默认 false）：
  // 由用户主动要求 agent 填，或自己在面板写。打开开关才「到点提醒一次」。
  const prompted = new Set() // `${sessionId}:${date}` — one reminder per session per day
  function eveningTick() {
    if (!cfg.eveningSummaryEnabled || !T) return
    const target = /^(\d{1,2}):(\d{2})$/.exec(String(cfg.eveningSummaryTime || '18:00'))
    if (!target) return
    const now = new Date()
    const minutesNow = now.getHours() * 60 + now.getMinutes()
    const minutesTarget = Number(target[1]) * 60 + Number(target[2])
    if (minutesNow < minutesTarget) return
    const today = todayStr(now)
    let plan = null
    try { plan = T.plans.get(today) } catch { return }
    if (!plan || !plan.taskIds.length || plan.summary) return
    for (const sessionId of plan.sessions) {
      const agent = liveAgents.get(sessionId)
      if (!agent) continue
      const key = `${sessionId}:${today}`
      if (prompted.has(key)) continue
      prompted.add(key)
      try {
        agent.followup({
          id: randomUUID(),
          role: 'user',
          content: [{ type: 'text', text: `已到收工时间（${cfg.eveningSummaryTime}）。请根据今日工作台当前状态，调 day_workbench action=summarize 生成当日总结（完成情况、偏差与变动、经验、明日建议），然后向用户简要汇报。` }],
          source: { kind: 'user' },
        })
        log(`evening reminder sent to session ${sessionId}`)
      } catch { /* session gone */ }
    }
  }
  ctx.effect(() => ctx.timer.interval(eveningTick, 30000), 'day-workbench:evening-timer')

  log('activated (v2 shared plan)')
}
