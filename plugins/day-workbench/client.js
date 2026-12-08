// @local/day-workbench — Client half (browser module for dsh __ModuleLoader__).
// Surfaces:
// - conversation.composer.dock: compact today-progress strip (session-scoped).
// - shell.overlay: the full day panel (frame-wide floating layer).
// - sidebar.footer.action: an entry button beside Settings.
// Data: the shared cross-session plan via /plugins/local/day-workbench/plan
// (30s poll + refresh after every mutation); history via
// /plugins/local/day-workbench/history; user mutations POST /op (an HTTP route,
// not the `/day` command — that command is shadowed by a refusal inside Bot and
// group chats, where the panel is usually seen).
window.__ModuleLoader__.load({
  id: '@local/day-workbench',
  factory(require) {
    try { window.__dwbApplied = 'factory-started' } catch { /* ignore */ }
    const React = require('react')
    const reactDom = require('react-dom')
    const h = React.createElement
    const useSyncExternalStore = React.useSyncExternalStore || null

    // ---- tiny cross-root store (strip / panel / button are separate roots) ----
    // The plan value is mirrored here by the session-scoped strip (which owns
    // the useProjection hook); root-scoped surfaces (overlay panel, sidebar
    // button) read the mirror — they have no session context of their own.
    const store = {
      open: false,
      sessionId: undefined,
      plan: undefined,
      // v7：筛选（主线 + 范围）与「全部任务」快照（范围=全部时用）
      filters: { track: '', range: 'today' },
      allTasks: [],
      listeners: new Set(),
      emit() { for (const fn of this.listeners) { try { fn() } catch { /* ignore */ } } },
      setOpen(v) { this.open = !!v; this.emit() },
      setSessionId(id) { if (id !== this.sessionId) { this.sessionId = id; this.emit() } },
      setPlan(plan) { if (plan !== this.plan) { this.plan = plan; this.emit() } },
      setFilters(next) {
        const f = { ...this.filters, ...next }
        if (f.track !== this.filters.track || f.range !== this.filters.range) { this.filters = f; this.emit() }
      },
      setAllTasks(list) { if (list !== this.allTasks) { this.allTasks = list; this.emit() } },
      getFiltersSnapshot() { return this.filters },
      getAllTasksSnapshot() { return this.allTasks },
      subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn) },
      getSnapshot() { return this.open },
      getPlanSnapshot() { return this.plan },
    }
    function useOpen() {
      if (useSyncExternalStore) return useSyncExternalStore(store.subscribe.bind(store), store.getSnapshot.bind(store))
      const [open, setOpen] = React.useState(store.open)
      React.useEffect(() => store.subscribe(() => setOpen(store.open)), [])
      return open
    }
    function useMirroredPlan() {
      if (useSyncExternalStore) return useSyncExternalStore(store.subscribe.bind(store), store.getPlanSnapshot.bind(store))
      const [plan, setPlan] = React.useState(store.plan)
      React.useEffect(() => store.subscribe(() => setPlan(store.plan)), [])
      return plan
    }

    function useFilters() {
      if (useSyncExternalStore) return useSyncExternalStore(store.subscribe.bind(store), store.getFiltersSnapshot.bind(store))
      const [v, setV] = React.useState(store.filters)
      React.useEffect(() => store.subscribe(() => setV(store.filters)), [])
      return v
    }
    function useAllTasks() {
      if (useSyncExternalStore) return useSyncExternalStore(store.subscribe.bind(store), store.getAllTasksSnapshot.bind(store))
      const [v, setV] = React.useState(store.allTasks)
      React.useEffect(() => store.subscribe(() => setV(store.allTasks)), [])
      return v
    }

    // ---- locale (routes visible text through the client locale service) ------
    const DICTS = {
      zh: {
        panelTitle: '今日工作台', goalLabel: '主线', open: '打开面板', close: '关闭',
        todayTab: '今日', historyTab: '历史', summaryTab: '总结', noPlan: '今天还没有计划；昨天要是有没做完的活，打开面板就会自动接上。',
        trackFilter: '主线', rangeToday: '当天', rangeAll: '全部', allTracks: '全部主线',
        carriedFrom: '续', carriedHint: '这项是从之前的日子接下来继续做的',
        underTask: '挂在', childrenN: '子任务', attachBtn: '挂靠', attachTo: '挂到哪个任务下',
        attachNone: '摘回顶层', rollupBtn: '汇总产出', rollupHint: '把子任务产出整理给 agent，让它给这个任务补点',
        noPlanPending: '正在接上昨天没做完的活…',
        summaryEdit: '写今天的总结…', summarySave: '保存总结', summarySaved: '已保存', summaryHint: '自己写，或让 agent 写',
        expandDay: '展开当天全部信息', collapseDay: '收起', weekLabel: '本周', earlierLabel: '更早',
        allRangeHint: '范围＝全部：显示所有日期里未结束的任务',
        progress: '进度', points: '点', changes: '变动', why: '为什么', deps: '依赖',
        estimate: '预估', risk: '有风险', feasible: '可行', noSummary: '还没有收工总结。',
        carry: '遗留', loading: '加载中…', empty: '暂无历史记录',
        addTitle: '任务标题', addWhy: '为什么（可选）', addBtn: '添加',
        descLabel: '描述', descPlaceholder: '做什么、背景、完成到什么程度（可判定）',
        trackPlaceholder: '主线（可选）', miscTrack: '杂项', trackHint: '点主线标签可改名',
        notePlaceholder: '写批注/纠错…', noteBtn: '记', noteTarget: '记到', noteTask: '任务',
        pass: '通过', back: '退回', backPlaceholder: '退回理由…', confirmBack: '确认退回', cancel: '取消',
        editBtn: '改', delBtn: '删', confirmDel: '确认删除', save: '保存',
        editHint: '空字段表示不改；清空后保存即删除该字段内容',
        pointText: '这个点做什么', pointAchieves: '达成什么', addPoint: '加点',
        doneWhen: '做到什么算完成', doneWhenShort: '完成标准', addDoneWhen: '完成标准（可选）',
        askBtn: '提问', askTitle: '一句话问题（≤30 字）', askDetail: '详细说明（可选）', askSend: '记下',
        replyBtn: '追问', replyPlaceholder: '追问或回答…', replySend: '发',
        toAgent: '交给 agent', selfOnly: '自己看', giveAgent: '交给 agent', takeBack: '收回',
        noteFilter: '筛选', filterAll: '全部', filterTask: '任务级', filterPoint: '点',
        titleTooLong: '标题最多 30 字', expandN: '展开', collapseN: '收起',
        deletedLog: '删除记录',
        reviewN: '待你审阅', notesLog: '协作记录', byAgent: 'agent', byUser: '你',
        pushHint: '批注/退回会实时推送给正在做该任务的 agent', clearFilter: '显示全部',
        overviewBtn: '总览', overviewTitle: '全局总览（复制给 agent）', overviewCopy: '复制给 agent', overviewNoPlan: '今天还没有计划，先开工',
        kind: { '产出': '产出', '问题': '问题', '批注': '批注', '修正': '修正', '参考': '参考' },
        status: { todo: '待办', doing: '进行中', review: '待审', done: '已完成', blocked: '受阻', dropped: '放弃' },
        priority: { high: '高', mid: '中', low: '低' },
      },
      en: {
        panelTitle: 'Day workbench', goalLabel: 'Goal', open: 'Open panel', close: 'Close',
        todayTab: 'Today', historyTab: 'History', summaryTab: 'Summary', noPlan: 'No plan yet — unfinished work is brought over automatically when the panel opens.',
        trackFilter: 'Track', rangeToday: 'Today', rangeAll: 'All', allTracks: 'All tracks',
        carriedFrom: 'cont.', carriedHint: 'This task continues from an earlier day',
        underTask: 'under', childrenN: 'subtasks', attachBtn: 'Nest', attachTo: 'Nest under which task',
        attachNone: 'Move to top level', rollupBtn: 'Gather output', rollupHint: 'Hand the subtask output to the agent so it can add points here',
        noPlanPending: 'Bringing over what is unfinished…',
        summaryEdit: 'Write today\'s summary…', summarySave: 'Save summary', summarySaved: 'Saved', summaryHint: 'Write it yourself, or ask the agent',
        expandDay: 'Show everything for this day', collapseDay: 'Collapse', weekLabel: 'This week', earlierLabel: 'Earlier',
        allRangeHint: 'Range=All shows every unfinished task from all days',
        progress: 'Progress', points: 'Points', changes: 'Changes', why: 'Why', deps: 'Depends on',
        estimate: 'Estimate', risk: 'risky', feasible: 'ok', noSummary: 'No end-of-day summary yet.',
        carry: 'Carried', loading: 'Loading…', empty: 'No history yet',
        addTitle: 'Task title', addWhy: 'Why (optional)', addBtn: 'Add',
        descLabel: 'Description', descPlaceholder: 'what to do, background, done criteria',
        trackPlaceholder: 'Track (optional)', miscTrack: 'Misc', trackHint: 'click track tag to rename',
        notePlaceholder: 'Write a comment/correction…', noteBtn: 'Note', noteTarget: 'To', noteTask: 'task',
        pass: 'Accept', back: 'Send back', backPlaceholder: 'Reason…', confirmBack: 'Confirm', cancel: 'Cancel',
        editBtn: 'Edit', delBtn: 'Delete', confirmDel: 'Confirm delete', save: 'Save',
        editHint: 'blank = leave as is; emptying a field then saving clears it',
        pointText: 'what this step does', pointAchieves: 'what it achieves', addPoint: 'Add step',
        doneWhen: 'done when', doneWhenShort: 'done when', addDoneWhen: 'done-when (optional)',
        askBtn: 'Ask', askTitle: 'One-line question (≤30 chars)', askDetail: 'Details (optional)', askSend: 'Save',
        replyBtn: 'Follow up', replyPlaceholder: 'Follow up or answer…', replySend: 'Send',
        toAgent: 'to agent', selfOnly: 'just me', giveAgent: 'Give to agent', takeBack: 'Take back',
        noteFilter: 'Filter', filterAll: 'All', filterTask: 'Task-level', filterPoint: 'Step',
        titleTooLong: 'Title max 30 chars', expandN: 'Expand', collapseN: 'Collapse',
        deletedLog: 'Deletions',
        reviewN: 'needs your review', notesLog: 'Collab log', byAgent: 'agent', byUser: 'you',
        pushHint: 'notes/back-sends push to the working agent', clearFilter: 'Show all',
        overviewBtn: 'Overview', overviewTitle: 'Overview (copy for the agent)', overviewCopy: 'Copy for agent', overviewNoPlan: 'No plan yet — start the day first',
        kind: { '产出': 'output', '问题': 'question', '批注': 'comment', '修正': 'correction', '参考': 'ref' },
        status: { todo: 'todo', doing: 'doing', review: 'review', done: 'done', blocked: 'blocked', dropped: 'dropped' },
        priority: { high: 'high', mid: 'mid', low: 'low' },
      },
    }
    let lang = 'zh'
    const t = (key) => {
      const parts = key.split('.')
      let v = DICTS[lang]
      for (const p of parts) v = v && v[p]
      return typeof v === 'string' ? v : key
    }

    // ---- theme helpers --------------------------------------------------------
    const css = {
      strip: {
        display: 'flex', alignItems: 'center', gap: 8, padding: '4px 10px',
        margin: '0 12px 4px', borderRadius: 8,
        background: 'var(--dsw-alias-bg-layer-1)',
        border: '1px solid var(--dsw-alias-border-l2)',
        color: 'var(--dsw-alias-label-primary)', fontSize: 12,
      },
      bar: { flex: 1, height: 4, borderRadius: 2, background: 'var(--dsw-alias-bg-layer-3)', overflow: 'hidden' },
      barFill: (pct) => ({ height: '100%', width: `${Math.round(pct)}%`, background: 'var(--dsw-alias-state-success-primary)' }),
      carriedChip: {
        padding: '1px 7px', borderRadius: 9, fontSize: 11,
        color: 'var(--dsw-alias-state-warn-primary)',
        border: '1px dashed var(--dsw-alias-state-warn-primary)',
        background: 'transparent', whiteSpace: 'nowrap',
      },
      chip: (kind) => ({
        padding: '1px 8px', borderRadius: 10, fontSize: 11,
        color: kind === 'done' ? 'var(--dsw-alias-state-success-primary)'
          : kind === 'doing' ? 'var(--dsw-alias-brand-primary)'
          : kind === 'blocked' ? 'var(--dsw-alias-state-warn-primary)'
          : 'var(--dsw-alias-label-secondary)',
        background: 'var(--dsw-alias-bg-layer-2)',
      }),
      openBtn: {
        border: 'none', cursor: 'pointer', borderRadius: 6, padding: '3px 10px', fontSize: 12,
        background: 'var(--dsw-alias-button-primary-fill)', color: 'var(--dsw-alias-label-primary-inverted)',
      },
      overlay: {
        position: 'fixed', inset: 0, zIndex: 99995, display: 'flex',
        alignItems: 'center', justifyContent: 'center',
        background: 'rgba(0,0,0,0.65)',
      },
      panel: {
        width: 'min(860px, 94vw)', maxHeight: '86vh', display: 'flex', flexDirection: 'column',
        borderRadius: 14, background: 'rgba(30,34,42,0.985)',
        border: '1px solid rgba(255,255,255,0.14)',
        boxShadow: '0 20px 80px rgba(0,0,0,0.85)', color: 'var(--dsw-alias-label-primary)',
      },
      header: { display: 'flex', alignItems: 'center', gap: 10, padding: '14px 18px', borderBottom: '1px solid var(--dsw-alias-border-l2)', flexWrap: 'nowrap' },
      body: { padding: '12px 18px', overflowY: 'auto', fontSize: 13 },
      task: { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 10, padding: '10px 12px', marginBottom: 10, background: 'var(--dsw-alias-bg-layer-1)' },
      row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      dim: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 12 },
      point: { display: 'flex', gap: 8, alignItems: 'flex-start', padding: '4px 0' },
      change: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12, padding: '2px 0' },
      closeBtn: {
        marginLeft: 'auto', border: 'none', cursor: 'pointer', borderRadius: 6, padding: '4px 10px',
        background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)',
      },
      tab: (active) => ({
        border: 'none', cursor: 'pointer', borderRadius: 6, padding: '4px 10px', fontSize: 12,
        background: active ? 'var(--dsw-alias-button-ghost-active-fill)' : 'transparent',
        color: 'var(--dsw-alias-label-primary)',
      }),
      statusBtn: (active) => ({ whiteSpace: 'nowrap',
        border: '1px solid var(--dsw-alias-border-l2)', cursor: 'pointer', borderRadius: 6,
        padding: '1px 8px', fontSize: 11,
        background: active ? 'var(--dsw-alias-button-ghost-active-fill)' : 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
      }),
      noteInput: {
        flex: 1, minWidth: 120, padding: '3px 8px', borderRadius: 6, fontSize: 12,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)',
      },
      dangerBtn: {
        border: '1px solid var(--dsw-alias-state-error-primary)', cursor: 'pointer', borderRadius: 6,
        padding: '1px 8px', fontSize: 11,
        background: 'transparent', color: 'var(--dsw-alias-state-error-primary)',
      },
      noteSelect: {
        padding: '2px 6px', borderRadius: 6, fontSize: 12,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)',
      },
      footBtn: {
        border: 'none', cursor: 'pointer',
        background: 'transparent', borderRadius: 8,
        color: 'var(--dsw-alias-label-secondary)',
        width: 28, height: 28, padding: 0,
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        flex: '0 0 auto', alignSelf: 'center',
      },
      footIcon: { fontSize: 15, lineHeight: '15px', pointerEvents: 'none' },
      fab: {
        position: 'fixed', right: 18, bottom: 18, zIndex: 99990,
        width: 36, height: 36, borderRadius: 18, padding: 0,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-secondary)',
        cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
      },
    }

    const STATUS_SET = ['todo', 'doing', 'done', 'blocked']
    const TASK_STATUS_SET = ['todo', 'doing', 'review', 'done', 'blocked', 'dropped']
    const NOTE_KINDS = ['产出', '问题', '批注', '修正', '参考']

    async function runPlanCommand(sessionId, line) {
      return api.runCommand(sessionId, line).then((r) => {
        setTimeout(() => { refreshPlan() }, 400) // shared store landed → refresh
        return r
      })
    }

    // ctx faces captured in apply()
    const api = { remote: null, runCommand(sessionId, line) {
      const trace = { sessionId, line, at: Date.now() }
      const done = () => { try { window.__dwbTrace = trace } catch { /* ignore */ } }
      // Panel actions go over the plugin's own HTTP route: the `/day` command is
      // shadowed by a refusal in Bot chats and group chats, so routing buttons
      // through the command layer would fail exactly there.
      return fetch('/plugins/local/day-workbench/op', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ line, sessionId: sessionId || '' }),
      })
        .then((r) => r.json())
        .then((d) => {
          trace.result = d
          trace.via = 'http'
          done()
          return d && d.ok ? d.result : null
        })
        .catch((e) => {
          trace.error = String(e && (e.message || e))
          done()
          return null
        })
    } }

    // Shared-plan polling: the plan is instance-wide (all sessions/workspaces),
    // so any surface can read it from the same mirror the poll keeps fresh.
    function refreshPlan() {
      return fetch('/plugins/local/day-workbench/plan')
        .then((r) => r.json())
        .then((d) => { store.setPlan(d && d.plan ? d.plan : undefined) })
        .catch(() => { /* keep last snapshot */ })
    }
    // 范围切到「全部」时再拉跨天任务表，平时不打扰服务端。
    function refreshAllTasks() {
      return fetch('/plugins/local/day-workbench/tasks')
        .then((r) => r.json())
        .then((d) => { store.setAllTasks(Array.isArray(d && d.tasks) ? d.tasks : []) })
        .catch(() => { /* keep last snapshot */ })
    }

    function statusButtons(sessionId, taskId, pointId, current, allowed) {
      return h('div', { style: { ...css.row, marginTop: 2 } },
        allowed.map((s) => h('button', {
          key: s,
          style: css.statusBtn(s === current),
          title: t(`status.${s}`),
          onClick: () => {
            const suffix = pointId ? ` ${pointId.replace(/^p/, '')}` : ''
            runPlanCommand(sessionId, `/day ${s} ${taskId}${suffix}`)
          },
        }, t(`status.${s}`))))
    }

    // 错误边界：面板里任何一处数据异常都不该把整个 DSH 页面带崩（白屏）。
    // 捕获后只把这块降级成一行提示，页面其余部分继续可用。
    class PanelBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { err: null }
      }
      static getDerivedStateFromError(err) {
        return { err: String((err && err.message) || err || 'unknown') }
      }
      componentDidCatch(err, info) {
        try { console.error('[day-workbench] panel render failed', err, info) } catch { /* ignore */ }
      }
      render() {
        if (this.state.err) {
          return h('div', {
            style: {
              position: 'fixed', right: 16, bottom: 16, zIndex: 99997, maxWidth: 420,
              padding: '10px 14px', borderRadius: 10, fontSize: 12, lineHeight: 1.6,
              background: 'rgba(60,32,32,0.97)', color: 'var(--dsw-alias-label-primary)',
              border: '1px solid rgba(255,120,120,0.5)',
            },
          }, `今日工作台界面出错了：${this.state.err}`, h('div', { style: { marginTop: 6, opacity: 0.8 } }, '刷新页面可恢复；数据不受影响。'))
        }
        return this.props.children
      }
    }

    function TaskCard(props) {
      // 防御：任务对象可能来自不同路由/历史快照，数组字段缺了会让整块面板白屏。
      const task = { ...(props.task || {}), points: (props.task && props.task.points) || [],
        changes: (props.task && props.task.changes) || [], notes: (props.task && props.task.notes) || [] }
      const sessionId = props.sessionId
      // 「续·昨天」：这活不是今天新立的（originDate 早于今天就标记出来）
      const originDate = task.originDate || ''
      const today = props.today || ''
      const carriedFrom = originDate && today && originDate < today ? originDate : ''
      const childCount = (props.children || []).length
      const donePoints = task.points.filter((p) => p.status === 'done').length
      const [noteText, setNoteText] = React.useState('')
      const [noteKind, setNoteKind] = React.useState('批注')
      const [noteTarget, setNoteTarget] = React.useState('')
      const [backing, setBacking] = React.useState(false)
      const [backReason, setBackReason] = React.useState('')
      const [renaming, setRenaming] = React.useState(false)
      const [trackText, setTrackText] = React.useState(task.track || '')
      const [editing, setEditing] = React.useState(false)
      const [et, setEt] = React.useState(task.title || '')
      const [ew, setEw] = React.useState(task.why || '')
      const [ed, setEd] = React.useState(task.description || '')
      const [etr, setEtr] = React.useState(task.track || '')
      const [deleting, setDeleting] = React.useState(false)
      const [pedit, setPedit] = React.useState('') // pointId being edited
      const [pt, setPt] = React.useState('')
      const [pa, setPa] = React.useState('')
      const [pdw, setPdw] = React.useState('')
      const [pdel, setPdel] = React.useState('') // pointId awaiting delete confirm
      const [padd, setPadd] = React.useState(false)
      const [pt2, setPt2] = React.useState('')
      const [pa2, setPa2] = React.useState('')
      const [pdw2, setPdw2] = React.useState('')
      const [attaching, setAttaching] = React.useState(false)
      const [attachTo, setAttachTo] = React.useState('')
      const [nedit, setNedit] = React.useState('') // noteId being edited
      const [ntext, setNtext] = React.useState('')
      const [replyTo, setReplyTo] = React.useState('') // noteId being replied to
      const [replyText, setReplyText] = React.useState('')
      const [askOpen, setAskOpen] = React.useState(false)
      const [askTitle, setAskTitle] = React.useState('')
      const [askDetail, setAskDetail] = React.useState('')
      const [askAgent, setAskAgent] = React.useState(false)
      const [noteFilter, setNoteFilter] = React.useState('') // '' 全部 | 'task' 任务级 | pointId
      const [openThreads, setOpenThreads] = React.useState({}) // noteId → 展开深层追问
      const notes = task.notes || []
      const startEdit = () => {
        setEt(task.title || ''); setEw(task.why || ''); setEd(task.description || ''); setEtr(task.track || '')
        setEditing(true)
      }
      const saveEdit = () => {
        if (!sessionId) return
        const title = et.trim()
        if (!title) return
        // The form is pre-filled with current values, so an emptied input is a
        // deliberate clear: send "-" (parser clears), blank would mean "leave".
        const seg = (v) => (v.trim() === '' ? '-' : v.trim())
        runPlanCommand(sessionId, `/day edit ${task.id} | ${title} | ${seg(ew)} | ${seg(ed)} | ${seg(etr)}`)
        setEditing(false)
      }
      const startPointEdit = (p) => { setPedit(p.id); setPt(p.text || ''); setPa(p.achieves || ''); setPdw(p.doneWhen || '') }
      const savePointEdit = () => {
        if (!sessionId || !pedit) return
        runPlanCommand(sessionId, `/day editpoint ${task.id} ${pedit} | ${pt.trim()} | ${pa.trim()} | ${pdw.trim()}`)
        setPedit('')
      }
      const startNoteEdit = (n) => { setNedit(n.id || ''); setNtext(n.text || '') }
      const saveNoteEdit = () => {
        if (!sessionId || !nedit || !ntext.trim()) return
        runPlanCommand(sessionId, `/day editnote ${task.id} ${nedit} | ${ntext.trim()}`)
        setNedit('')
      }
      const sendNote = () => {
        const text = noteText.trim()
        if (!text || !sessionId) return
        const target = noteTarget ? ` ${noteTarget}` : ''
        runPlanCommand(sessionId, `/day note ${task.id}${target} ${noteKind} ${text}`)
        setNoteText('')
      }
      const sendReply = (parentId) => {
        const text = replyText.trim()
        if (!text || !sessionId) return
        runPlanCommand(sessionId, `/day reply ${task.id} ${parentId} | ${text}`)
        setReplyTo(''); setReplyText('')
      }
      const sendAsk = () => {
        const title = askTitle.trim()
        if (!title || !sessionId) return
        if (title.length > 30) return
        const target = noteTarget ? ` ${noteTarget}` : ''
        const detail = askDetail.trim()
        const own = askAgent ? 'agent' : 'self'
        runPlanCommand(sessionId, `/day ask ${task.id}${target} | ${title} | ${detail} | ${own}`)
        setAskTitle(''); setAskDetail(''); setAskAgent(false); setAskOpen(false)
      }
      // 线程树：顶层是 parentId 为空的记录，其余按 parentId 挂到父记录下（可多级）。
      const byParent = new Map()
      for (const n of notes) {
        const key = n.parentId && notes.some((x) => x.id === n.parentId) ? n.parentId : ''
        if (!byParent.has(key)) byParent.set(key, [])
        byParent.get(key).push(n)
      }
      const visibleRoots = (byParent.get('') || []).filter((n) => {
        if (!noteFilter) return true
        if (noteFilter === 'task') return !n.pointId
        return n.pointId === noteFilter
      })
      const renderNote = (n, depth) => {
        if (nedit && n.id && nedit === n.id) {
          return h('div', { key: n.id, style: { ...css.row, padding: '2px 0', paddingLeft: depth * 14 } },
            h('span', { style: css.dim }, n.at || ''),
            h('input', { style: css.noteInput, value: ntext, onChange: (e) => setNtext(e.target.value) }),
            h('button', { style: css.openBtn, onClick: saveNoteEdit }, t('save')),
            h('button', { style: css.statusBtn(false), onClick: () => setNedit('') }, t('cancel')))
        }
        const kids = byParent.get(n.id) || []
        const deep = depth >= 1 // 第三层起默认折叠
        const expanded = !!openThreads[n.id]
        return h('div', { key: n.id || `${depth}-${n.at}` },
          h('div', {
            style: {
              ...css.change, display: 'flex', gap: 6, alignItems: 'baseline',
              paddingLeft: depth * 14, borderLeft: depth ? '1px dashed var(--dsw-alias-border-l2)' : 'none',
            },
          },
            h('span', null, `${n.at} · ${n.by === 'user' ? t('byUser') : t('byAgent')} · ${t('kind.' + n.kind)}${n.pointId ? ` · ${n.pointId}` : ''}${n.title ? ` · ${n.title}` : ''}${n.owner === 'agent' ? ` · ${t('toAgent')}` : ''}：${n.text}`),
            sessionId && n.id
              ? h('span', { style: { marginLeft: 'auto', display: 'flex', gap: 4, flex: '0 0 auto' } },
                  h('button', { style: css.statusBtn(replyTo === n.id), onClick: () => { setReplyTo(replyTo === n.id ? '' : n.id); setReplyText('') } }, t('replyBtn')),
                  n.kind === '问题'
                    ? h('button', {
                        style: css.statusBtn(n.owner === 'agent'),
                        onClick: () => runPlanCommand(sessionId, `/day delegate ${task.id} ${n.id} ${n.owner === 'agent' ? 'self' : 'agent'}`),
                      }, n.owner === 'agent' ? t('takeBack') : t('giveAgent'))
                    : null,
                  h('button', { style: css.statusBtn(false), onClick: () => startNoteEdit(n) }, t('editBtn')),
                  h('button', { style: css.statusBtn(false), onClick: () => runPlanCommand(sessionId, `/day del ${task.id} ${n.id}`) }, t('delBtn')))
              : null),
          replyTo === n.id
            ? h('div', { style: { ...css.row, marginTop: 2, paddingLeft: depth * 14 + 14 } },
                h('input', {
                  style: css.noteInput, value: replyText, placeholder: t('replyPlaceholder'),
                  onChange: (e) => setReplyText(e.target.value),
                  onKeyDown: (e) => { if (e.key === 'Enter') sendReply(n.id) },
                }),
                h('button', { style: css.openBtn, onClick: () => sendReply(n.id) }, t('replySend')))
            : null,
          kids.length
            ? (deep && !expanded
                ? h('button', {
                    style: { ...css.statusBtn(false), marginLeft: depth * 14 + 14, marginTop: 2 },
                    onClick: () => setOpenThreads((m) => ({ ...m, [n.id]: true })),
                  }, `${t('expandN')} ${kids.length}`)
                : kids.map((k) => renderNote(k, depth + 1)))
            : null)
      }
      // 可选父任务：排除自己、自己的子孙（防成环），也排除已是当前父任务的
      const parentOptions = (props.candidates || []).filter((c) => c.id !== task.id)
      return h('div', { style: css.task },
        attaching && sessionId
          ? h('div', { style: { ...css.row, marginBottom: 6 } },
              h('span', { style: css.dim }, t('attachTo')),
              h('select', {
                style: css.noteInput, value: attachTo,
                onChange: (e) => setAttachTo(e.target.value),
              },
                h('option', { value: '' }, t('attachNone')),
                parentOptions.map((c) => h('option', { key: c.id, value: c.id }, `${c.id} ${c.title}`))),
              h('button', {
                style: css.openBtn,
                onClick: () => { runPlanCommand(sessionId, `/day attach ${task.id} ${attachTo || '-'}`); setAttaching(false) },
              }, t('save')),
              h('button', { style: css.statusBtn(false), onClick: () => setAttaching(false) }, t('cancel')))
          : null,
        h('div', { style: css.row },
          h('strong', null, `${task.id} ${task.title}`),
          h('span', { style: css.chip(task.status) }, t(`status.${task.status}`)),
          h('span', { style: css.chip() }, `${t('priority.' + (task.priority || 'mid'))}`),
          carriedFrom
            ? h('span', { style: css.carriedChip, title: `${t('carriedHint')}（${carriedFrom}）` },
                `${t('carriedFrom')}·${carriedFrom.slice(5)}`)
            : null,
          task.parentId
            ? h('span', { style: css.dim }, `${t('underTask')} ${task.parentId}`)
            : null,
          childCount
            ? h('span', { style: css.chip() }, `${t('childrenN')} ${childCount}`)
            : null,
          h('span', {
            style: { ...css.chip(), cursor: 'pointer' }, title: t('trackHint'),
            onClick: () => setRenaming(!renaming),
          }, `⌗ ${task.track || t('miscTrack')}`),
          renaming && sessionId
            ? h('input', {
                style: css.noteInput, value: trackText, placeholder: t('trackPlaceholder'), autoFocus: true,
                onChange: (e) => setTrackText(e.target.value),
                onKeyDown: (e) => { if (e.key === 'Enter') { runPlanCommand(sessionId, `/day track ${task.id} ${trackText.trim()}`); setRenaming(false) } },
              })
            : null,
          task.estimate ? h('span', { style: css.dim }, `${t('estimate')} ${task.estimate}`) : null,
          sessionId
            ? h('span', { style: { marginLeft: 'auto', display: 'flex', gap: 6 } },
                h('button', { style: css.statusBtn(attaching), title: t('attachBtn'), onClick: () => setAttaching(!attaching) }, t('attachBtn')),
                task.status === 'review'
                  ? h('button', {
                      style: css.statusBtn(false),
                      onClick: () => runPlanCommand(sessionId, `/day pass ${task.id}${noteText.trim() ? ' ' + noteText.trim() : ''}`),
                    }, t('pass'))
                  : null,
                task.status === 'review'
                  ? h('button', { style: css.statusBtn(backing), onClick: () => setBacking(!backing) }, t('back'))
                  : null,
                h('button', { style: css.statusBtn(editing), onClick: () => (editing ? setEditing(false) : startEdit()) }, editing ? t('cancel') : t('editBtn')),
                deleting
                  ? h('button', { style: css.dangerBtn, onClick: () => runPlanCommand(sessionId, `/day del ${task.id}`) }, t('confirmDel'))
                  : h('button', { style: css.statusBtn(false), onClick: () => setDeleting(true) }, t('delBtn')),
                deleting ? h('button', { style: css.statusBtn(false), onClick: () => setDeleting(false) }, t('cancel')) : null)
            : null,
        ),
        editing && sessionId
          ? h('div', { style: { ...css.task, marginTop: 6, background: 'var(--dsw-alias-bg-layer-2)' } },
              h('div', { style: css.row },
                h('input', { style: css.noteInput, value: et, maxLength: 30, placeholder: t('addTitle'), onChange: (e) => setEt(e.target.value) }),
                h('input', { style: css.noteInput, value: ew, placeholder: t('addWhy'), onChange: (e) => setEw(e.target.value) }),
                h('input', { style: css.noteInput, value: etr, placeholder: t('trackPlaceholder'), onChange: (e) => setEtr(e.target.value) })),
              h('textarea', {
                style: { ...css.noteInput, marginTop: 6, width: '100%', boxSizing: 'border-box', resize: 'vertical' },
                rows: 3, value: ed, placeholder: `${t('descLabel')}: ${t('descPlaceholder')}`,
                onChange: (e) => setEd(e.target.value),
              }),
              h('div', { style: { ...css.row, marginTop: 6 } },
                h('button', { style: css.openBtn, onClick: saveEdit }, t('save')),
                h('button', { style: css.statusBtn(false), onClick: () => setEditing(false) }, t('cancel')),
                h('span', { style: css.dim }, t('editHint'))))
          : null,
        backing && sessionId
          ? h('div', { style: { ...css.row, marginTop: 4 } },
              h('input', {
                style: css.noteInput, value: backReason, placeholder: t('backPlaceholder'),
                onChange: (e) => setBackReason(e.target.value),
              }),
              h('button', {
                style: css.openBtn,
                onClick: () => {
                  runPlanCommand(sessionId, `/day back ${task.id} ${backReason.trim() || '退回修正'}`)
                  setBacking(false); setBackReason('')
                },
              }, t('confirmBack')),
              h('button', { style: css.statusBtn(false), onClick: () => setBacking(false) }, t('cancel')))
          : null,
        task.why ? h('div', { style: css.dim }, `${t('why')}: ${task.why}`) : null,
        task.description ? h('div', { style: { marginTop: 2, whiteSpace: 'pre-wrap' } }, task.description) : null,
        task.dependsOn && task.dependsOn.length
          ? h('div', { style: css.dim }, `${t('deps')}: ${task.dependsOn.join(', ')}`) : null,
        // 子任务缩进显示在父卡片里（不再单独占一行）
        (props.children || []).length
          ? h('div', { style: { marginTop: 8, marginLeft: 14, paddingLeft: 12, borderLeft: '2px solid var(--dsw-alias-border-l2)' } },
              h('div', { style: { ...css.dim, marginBottom: 4 } }, `${t('childrenN')} ${props.children.length} —— ${t('rollupHint')}`),
              props.children.map((kid) => h(TaskCard, {
                key: kid.id, task: kid, sessionId: props.sessionId, today: props.today,
                children: [], candidates: props.candidates, allTasks: props.allTasks,
              })))
          : null,
        // 父任务：给 agent 汇总子任务产出、补点用的按钮
        (props.children || []).length && sessionId
          ? h('div', { style: { ...css.row, marginTop: 6 } },
              h('button', {
                style: css.statusBtn(false), title: t('rollupHint'),
                onClick: () => runPlanCommand(sessionId, `/day rollup ${task.id}`),
              }, `${t('rollupBtn')}（${(props.children || []).length}）`))
          : null,
        task.points.length
          ? h('div', { style: { marginTop: 4 } },
              h('div', { style: css.dim }, `${t('points')} ${donePoints}/${task.points.length}`),
              task.points.map((p) => (pedit === p.id
                ? h('div', { key: p.id, style: { ...css.row, padding: '4px 0' } },
                    h('span', { style: css.dim }, p.id),
                    h('input', { style: css.noteInput, value: pt, placeholder: t('pointText'), onChange: (e) => setPt(e.target.value) }),
                    h('input', { style: css.noteInput, value: pa, placeholder: t('pointAchieves'), onChange: (e) => setPa(e.target.value) }),
                    h('input', { style: css.noteInput, value: pdw, placeholder: t('doneWhen'), onChange: (e) => setPdw(e.target.value) }),
                    h('button', { style: css.openBtn, onClick: savePointEdit }, t('save')),
                    h('button', { style: css.statusBtn(false), onClick: () => setPedit('') }, t('cancel')))
                : h('div', { key: p.id, style: css.point },
                    h('span', { style: css.chip(p.status) }, t(`status.${p.status}`)),
                    h('span', null, `${p.id} ${p.text}`),
                    p.achieves ? h('span', { style: css.dim }, `→ ${p.achieves}`) : null,
                    p.doneWhen ? h('span', { style: css.dim }, `[${t('doneWhenShort')}: ${p.doneWhen}]`) : null,
                    p.feasibility === 'risky' ? h('span', { style: { ...css.chip('blocked') } }, t('risk')) : null,
                    sessionId ? h('span', { style: { marginLeft: 'auto', display: 'flex', gap: 4 } },
                      h('button', {
                        style: css.statusBtn(noteTarget === p.id),
                        title: t('noteTarget'),
                        onClick: () => setNoteTarget(noteTarget === p.id ? '' : p.id),
                      }, t('noteBtn')),
                      h('button', { style: css.statusBtn(false), onClick: () => startPointEdit(p) }, t('editBtn')),
                      pdel === p.id
                        ? h('button', { style: css.dangerBtn, onClick: () => { runPlanCommand(sessionId, `/day del ${task.id} ${p.id}`); setPdel('') } }, t('confirmDel'))
                        : h('button', { style: css.statusBtn(false), onClick: () => setPdel(p.id) }, t('delBtn')),
                      pdel === p.id ? h('button', { style: css.statusBtn(false), onClick: () => setPdel('') }, t('cancel')) : null,
                    ) : null,
                  ))),
              padd && sessionId
                ? h('div', { style: { ...css.row, padding: '4px 0' } },
                    h('input', { style: css.noteInput, value: pt2, placeholder: t('pointText'), onChange: (e) => setPt2(e.target.value) }),
                    h('input', { style: css.noteInput, value: pa2, placeholder: t('pointAchieves'), onChange: (e) => setPa2(e.target.value) }),
                    h('input', { style: css.noteInput, value: pdw2, placeholder: t('addDoneWhen'), onChange: (e) => setPdw2(e.target.value) }),
                    h('button', {
                      style: css.openBtn,
                      onClick: () => {
                        const text = pt2.trim()
                        if (!text) return
                        runPlanCommand(sessionId, `/day point ${task.id} | ${text} | ${pa2.trim()} | ${pdw2.trim()}`)
                        setPt2(''); setPa2(''); setPdw2(''); setPadd(false)
                      },
                    }, t('save')),
                    h('button', { style: css.statusBtn(false), onClick: () => setPadd(false) }, t('cancel')))
                : null,
              sessionId && !padd ? h('button', { style: { ...css.statusBtn(false), marginTop: 4 }, onClick: () => setPadd(true) }, `＋ ${t('addPoint')}`) : null,
              sessionId ? statusButtons(sessionId, task.id, null, task.status, TASK_STATUS_SET) : null,
            )
          : h('div', null,
              sessionId ? statusButtons(sessionId, task.id, null, task.status, TASK_STATUS_SET) : null,
              padd && sessionId
                ? h('div', { style: { ...css.row, padding: '4px 0' } },
                    h('input', { style: css.noteInput, value: pt2, placeholder: t('pointText'), onChange: (e) => setPt2(e.target.value) }),
                    h('input', { style: css.noteInput, value: pa2, placeholder: t('pointAchieves'), onChange: (e) => setPa2(e.target.value) }),
                    h('input', { style: css.noteInput, value: pdw2, placeholder: t('addDoneWhen'), onChange: (e) => setPdw2(e.target.value) }),
                    h('button', {
                      style: css.openBtn,
                      onClick: () => {
                        const text = pt2.trim()
                        if (!text) return
                        runPlanCommand(sessionId, `/day point ${task.id} | ${text} | ${pa2.trim()} | ${pdw2.trim()}`)
                        setPt2(''); setPa2(''); setPdw2(''); setPadd(false)
                      },
                    }, t('save')),
                    h('button', { style: css.statusBtn(false), onClick: () => setPadd(false) }, t('cancel')))
                : (sessionId ? h('button', { style: { ...css.statusBtn(false), marginTop: 4 }, onClick: () => setPadd(true) }, `＋ ${t('addPoint')}`) : null)),
        sessionId
          ? h('div', { style: { ...css.row, marginTop: 4 } },
              h('select', {
                style: css.noteSelect, value: noteTarget,
                onChange: (e) => setNoteTarget(e.target.value),
              },
                h('option', { value: '' }, t('noteTask')),
                task.points.map((p) => h('option', { key: p.id, value: p.id }, p.id))),
              h('select', {
                style: css.noteSelect, value: noteKind,
                onChange: (e) => setNoteKind(e.target.value),
              },
                NOTE_KINDS.map((k) => h('option', { key: k, value: k }, t(`kind.${k}`)))),
              h('input', {
                style: css.noteInput, value: noteText, placeholder: t('notePlaceholder'),
                onChange: (e) => setNoteText(e.target.value),
                onKeyDown: (e) => { if (e.key === 'Enter') sendNote() },
              }),
              h('button', { style: css.openBtn, onClick: sendNote }, t('noteBtn')),
              h('button', {
                style: css.statusBtn(false),
                onClick: () => setAskOpen(!askOpen),
              }, `＋ ${t('askBtn')}`))
          : null,
        askOpen && sessionId
          ? h('div', { style: { marginTop: 4, display: 'flex', flexDirection: 'column', gap: 4 } },
              h('div', { style: css.row },
                h('input', {
                  style: css.noteInput, value: askTitle, maxLength: 30,
                  placeholder: t('askTitle'),
                  onChange: (e) => setAskTitle(e.target.value),
                  onKeyDown: (e) => { if (e.key === 'Enter') sendAsk() },
                }),
                h('label', { style: { ...css.dim, display: 'flex', alignItems: 'center', gap: 4 } },
                  h('input', { type: 'checkbox', checked: askAgent, onChange: (e) => setAskAgent(e.target.checked) }),
                  t('toAgent')),
                h('button', { style: css.openBtn, onClick: sendAsk }, t('askSend')),
                h('button', { style: css.statusBtn(false), onClick: () => { setAskOpen(false); setAskTitle(''); setAskDetail('') } }, t('cancel'))),
              h('input', {
                style: css.noteInput, value: askDetail, placeholder: t('askDetail'),
                onChange: (e) => setAskDetail(e.target.value),
              }))
          : null,
        notes.length
          ? h('details', { style: { marginTop: 4 } },
              h('summary', { style: css.dim }, `${t('notesLog')} (${notes.length})`),
              h('div', { style: { ...css.row, marginTop: 4, marginBottom: 2 } },
                h('span', { style: css.dim }, t('noteFilter')),
                h('select', {
                  style: css.noteSelect, value: noteFilter,
                  onChange: (e) => setNoteFilter(e.target.value),
                },
                  h('option', { value: '' }, t('filterAll')),
                  h('option', { value: 'task' }, t('filterTask')),
                  task.points.map((p) => h('option', { key: p.id, value: p.id }, `${t('filterPoint')} ${p.id}`)))),
              visibleRoots.length ? visibleRoots.map((n) => renderNote(n, 0)) : h('div', { style: css.dim }, '—'))
          : null,
        task.changes && task.changes.length
          ? h('details', { style: { marginTop: 4 } },
              h('summary', { style: css.dim }, `${t('changes')} (${task.changes.length})`),
              task.changes.slice(-6).map((c, i) => h('div', { key: i, style: css.change },
                `${c.at} ${c.from || '—'}→${c.to || '—'} ${c.reason || ''}`)))
          : null,
      )
    }

    // 历史：按天折叠（可展开看当天全部信息），并按「本周/更早」分组。
    function DayCard(props) {
      const d = props && props.day
      const [openAll, setOpenAll] = React.useState(false)
      const tasks = d.tasks || []
      return h('div', { key: d.date, style: css.task },
        h('div', { style: css.row },
          h('strong', null, d.date),
          h('span', { style: css.dim }, d.stats || ''),
          tasks.length
            ? h('button', {
                style: css.statusBtn(openAll),
                onClick: () => setOpenAll(!openAll),
              }, openAll ? t('collapseDay') : `${t('expandDay')} (${tasks.length})`)
            : null),
        d.goal ? h('div', { style: css.dim }, `${t('goalLabel')}: ${d.goal}`) : null,
        d.summary ? h('div', { style: { marginTop: 4, whiteSpace: 'pre-wrap' } }, d.summary) : null,
        d.carried && d.carried.length
          ? h('div', { style: { ...css.dim, marginTop: 4 } },
              `${t('carry')}: ` + d.carried.map((c) => c.title).join('、'))
          : null,
        openAll ? h('div', { style: { marginTop: 6 } }, tasks.map((task) => h(HistoryTask, { key: task.id, task }))) : null,
        openAll && d.deletions && d.deletions.length
          ? h('details', { style: { marginTop: 6 } },
              h('summary', { style: css.dim }, `${t('deletedLog')} (${d.deletions.length})`),
              d.deletions.map((x, i) => h('div', { key: i, style: css.change },
                `${x.at} · ${x.by === 'agent' ? t('byAgent') : t('byUser')}删${x.kind} · ${x.title || x.taskId}${x.detail ? `：${x.detail}` : ''}`)))
          : null,
      )
    }

    // 历史里的一天：任务 + 执行点 + 协作记录（只读，但要看得全）。
    function HistoryTask(props) {
      const task = { ...(props.task || {}), points: (props.task && props.task.points) || [],
        notes: (props.task && props.task.notes) || [] }
      const notes = task.notes
      const byParent = new Map()
      for (const n of notes) {
        const k = n.parentId || ''
        if (!byParent.has(k)) byParent.set(k, [])
        byParent.get(k).push(n)
      }
      const roots = byParent.get('') || []
      const renderNote = (n, depth) => h('div', {
        key: n.id || `${n.at}-${depth}-${(n.text || '').slice(0, 8)}`,
        style: { marginLeft: depth * 12, padding: '2px 0' },
      },
        h('div', { style: css.dim },
          `${n.at} · ${n.by === 'agent' ? t('byAgent') : t('byUser')} · ${n.kind}${n.pointId ? ` · ${t('filterPoint')} ${n.pointId}` : ''}${n.owner === 'agent' ? ` · ${t('toAgent')}` : ''}`),
        h('div', { style: { whiteSpace: 'pre-wrap' } }, n.title ? `${n.title}：${n.text}` : n.text),
        (byParent.get(n.id) || []).map((c) => renderNote(c, depth + 1)))
      return h('div', { style: { borderTop: '1px dashed var(--dsw-alias-border-l2)', paddingTop: 6, marginTop: 6 } },
        h('div', { style: css.row },
          h('span', { style: { fontWeight: 600 } }, `${task.id} ${task.title}`),
          h('span', { style: css.chip(task.status) }, t(`status.${task.status}`)),
          task.track ? h('span', { style: css.dim }, `⌗ ${task.track}`) : null),
        task.why ? h('div', { style: css.dim }, task.why) : null,
        task.description ? h('div', { style: { ...css.dim, whiteSpace: 'pre-wrap' } }, task.description) : null,
        (task.points || []).length
          ? h('div', { style: { marginTop: 4 } }, task.points.map((p) => h('div', { key: p.id, style: css.dim },
              `· ${p.id} ${p.status} ${p.text}${p.doneWhen ? `（完成标准：${p.doneWhen}）` : ''}`)))
          : null,
        notes.length ? h('div', { style: { marginTop: 4 } }, roots.map((n) => renderNote(n, 0))) : null,
      )
    }

    function HistoryTab() {
      const [days, setDays] = React.useState(null)
      React.useEffect(() => {
        let alive = true
        fetch('/plugins/local/day-workbench/history')
          .then((r) => r.json())
          .then((data) => { if (alive) setDays(Array.isArray(data && data.days) ? data.days : []) })
          .catch(() => { if (alive) setDays([]) })
        return () => { alive = false }
      }, [])
      if (!days) return h('div', { style: css.dim }, t('loading'))
      if (!days.length) return h('div', { style: css.dim }, t('empty'))
      // 分组：7 天内＝本周，其余＝更早（按天折叠，可展开）
      const dayMs = 24 * 60 * 60 * 1000
      const now = Date.now()
      const groups = [[], []]
      for (const d of days) {
        const at = Date.parse(`${d.date}T00:00:00`)
        const recent = Number.isFinite(at) && now - at <= 7 * dayMs
        groups[recent ? 0 : 1].push(d)
      }
      const titles = [t('weekLabel'), t('earlierLabel')]
      return h('div', null, groups.map((rows, i) => (rows.length
        ? h('div', { key: titles[i] },
            h('div', { style: { ...css.dim, margin: '8px 2px 4px', fontSize: 12 } }, titles[i]),
            rows.map((d) => h(DayCard, { key: d.date, day: d })))
        : null)))
    }

    function SummaryBlock(props) {
      const plan = props && props.plan
      const sessionId = props && props.sessionId
      const [text, setText] = React.useState('')
      const [editing, setEditing] = React.useState(false)
      const saved = plan && plan.summary ? plan.summary : null
      const save = () => {
        const body = text.trim()
        if (!body || !sessionId) return
        runPlanCommand(sessionId, `/day summary ${body}`)
        setText(''); setEditing(false)
      }
      return h('div', { style: css.task },
        h('div', { style: css.row },
          h('strong', null, t('summaryTab')),
          saved ? h('span', { style: css.dim }, saved.createdAt) : null,
          saved ? h('span', { style: css.dim }, saved.stats || '') : null,
          saved ? h('span', { style: css.dim }, saved.by === 'user' ? t('byUser') : t('byAgent')) : null,
          h('button', {
            style: css.statusBtn(editing),
            onClick: () => setEditing(!editing),
          }, editing ? t('close') : (saved ? t('editBtn') : t('summarySave')))),
        editing
          ? h('div', null,
              h('textarea', {
                style: { ...css.noteInput, marginTop: 6, width: '100%', boxSizing: 'border-box', resize: 'vertical' },
                rows: 3, value: text, placeholder: t('summaryEdit'),
                onChange: (e) => setText(e.target.value),
              }),
              h('div', { style: { ...css.row, marginTop: 4 } },
                h('button', { style: css.openBtn, onClick: save }, t('summarySave')),
                h('button', { style: css.statusBtn(false), onClick: () => { setEditing(false); setText('') } }, t('cancel')),
                h('span', { style: css.dim }, t('summaryHint'))))
          : (saved
              ? h('div', { style: { marginTop: 4, whiteSpace: 'pre-wrap' } }, saved.text)
              : h('div', { style: css.dim }, t('noSummary'))),
      )
    }

    function PanelComponent() {
      const open = useOpen()
      const [tab, setTab] = React.useState('today')
      const [onlyReview, setOnlyReview] = React.useState(false)
      const [ovOpen, setOvOpen] = React.useState(false)
      const [ovText, setOvText] = React.useState('')
      const [nt, setNt] = React.useState('')
      const [nw, setNw] = React.useState('')
      const [nd, setNd] = React.useState('')
      const [ntr, setNtr] = React.useState('')
      const plan = useMirroredPlan()
      const filters = useFilters()
      const allDayTasks = useAllTasks()
      React.useEffect(() => { if (open) refreshPlan() }, [open])
      React.useEffect(() => {
        if (open && filters.range === 'all') refreshAllTasks()
      }, [open, filters.range])
      if (!open) return null
      const sessionId = store.sessionId
      // 范围：当天用今天的计划；全部用跨天任务表（只显示未结束的，避免翻旧账）
      const todayStr = (plan && plan.date) || new Date().toISOString().slice(0, 10)
      const baseTasks = filters.range === 'all'
        ? allDayTasks.filter((x) => x.status !== 'done' && x.status !== 'dropped')
        : (plan && plan.tasks ? plan.tasks : [])
      // 主线筛选
      const allTasks = filters.track ? baseTasks.filter((x) => (x.track || '') === filters.track) : baseTasks
      const trackOptions = (() => {
        const set = []
        for (const x of baseTasks) { const k = x.track || ''; if (!set.includes(k)) set.push(k) }
        set.sort((a, b) => (a === '' ? 1 : b === '' ? -1 : 0))
        return set
      })()
      // 父子层级：把子任务挂到父任务下面显示（子任务的父不在当前列表里时，当顶层显示）
      const taskById = new Map(allTasks.map((x) => [x.id, x]))
      const childrenOf = new Map()
      const topTasks = []
      for (const x of allTasks) {
        const pid = x.parentId || ''
        if (pid && taskById.has(pid)) {
          if (!childrenOf.has(pid)) childrenOf.set(pid, [])
          childrenOf.get(pid).push(x)
        } else {
          topTasks.push(x)
        }
      }
      const reviewCount = allTasks.filter((x) => x.status === 'review').length
      const c = allTasks.length ? {
        tasks: allTasks.length,
        tasksDone: allTasks.filter((x) => x.status === 'done' || x.status === 'dropped').length,
        points: allTasks.reduce((n, x) => n + x.points.length, 0),
        pointsDone: allTasks.reduce((n, x) => n + x.points.filter((p) => p.status === 'done').length, 0),
      } : null
      const pct = c && c.tasks ? Math.round(((c.tasksDone + c.pointsDone) / Math.max(1, c.tasks + c.points)) * 100) : 0
      const shown = onlyReview ? allTasks.filter((x) => x.status === 'review') : allTasks
      const addTask = () => {
        const title = nt.trim()
        if (!title || !sessionId) return
        runPlanCommand(sessionId, `/day add ${title} | ${nw.trim()} | ${nd.trim()}${ntr.trim() ? ` | ${ntr.trim()}` : ''}`)
        setNt(''); setNw(''); setNd(''); setNtr('')
      }
      const tree = h('div', { style: css.overlay, onClick: (e) => { if (e.target === e.currentTarget) store.setOpen(false) } },
        h('div', { style: css.panel, role: 'dialog', 'aria-label': t('panelTitle') },
          h('div', { style: css.header },
            h('strong', { style: { fontSize: 15, whiteSpace: 'nowrap' } }, t('panelTitle')),
            plan && plan.date ? h('span', { style: { ...css.dim, whiteSpace: 'nowrap' } }, plan.date) : null,
            plan && plan.goal ? h('span', { style: css.dim }, `${t('goalLabel')}: ${plan.goal}`) : null,
            reviewCount ? h('button', {
              style: css.statusBtn(onlyReview),
              title: t('pushHint'),
              onClick: () => setOnlyReview(!onlyReview),
            }, `⚠ ${reviewCount} ${t('reviewN')}`) : null,
            h('button', { style: css.closeBtn, onClick: () => store.setOpen(false) }, t('close')),
          ),
          h('div', { style: { ...css.row, padding: '8px 18px 0', gap: 6 } },
            h('button', { style: css.tab(tab === 'today'), onClick: () => setTab('today') }, t('todayTab')),
            h('button', { style: css.tab(tab === 'history'), onClick: () => setTab('history') }, t('historyTab')),
            c ? h('span', { style: { ...css.dim, marginLeft: 'auto' } },
              `${t('progress')} ${c.tasksDone}/${c.tasks} · ${t('points')} ${c.pointsDone}/${c.points}${reviewCount ? ` · ${t('reviewN')} ${reviewCount}` : ''}`) : null,
          ),
          h('div', { style: { ...css.row, padding: '8px 18px 0', gap: 6, flexWrap: 'wrap' } },
            h('span', { style: css.dim }, t('trackFilter')),
            h('select', {
              style: css.noteInput, value: filters.track,
              onChange: (e) => store.setFilters({ track: e.target.value }),
            },
              h('option', { value: '' }, t('allTracks')),
              trackOptions.map((k) => h('option', { key: k || '_misc', value: k }, k || t('miscTrack')))),
            h('button', {
              style: css.tab(filters.range === 'today'),
              onClick: () => store.setFilters({ range: 'today' }),
            }, t('rangeToday')),
            h('button', {
              style: css.tab(filters.range === 'all'),
              onClick: () => store.setFilters({ range: 'all' }),
            }, t('rangeAll')),
            h('span', { style: { flex: 1 } }),
            h('button', {
              style: css.statusBtn(ovOpen),
              title: t('overviewTitle'),
              onClick: async () => {
                if (ovOpen) { setOvOpen(false); return }
                const r = await runPlanCommand(sessionId, '/day overview')
                setOvText(r && r.text ? r.text : '')
                setOvOpen(true)
              },
            }, t('overviewBtn')),
            filters.range === 'all' ? h('span', { style: css.dim }, t('allRangeHint')) : null,
          ),
          ovOpen
            ? h('div', { style: { ...css.row, padding: '6px 18px 0', gap: 6 } },
                h('button', {
                  style: css.statusBtn(false),
                  onClick: () => { try { navigator.clipboard.writeText(ovText) } catch (e) {} },
                }, ovText ? t('overviewCopy') : t('overviewNoPlan')),
                h('pre', { style: { ...css.dim, whiteSpace: 'pre-wrap', margin: 0, flex: '1 1 100%', lineHeight: 1.6 } }, ovText))
            : null,
          h('div', { style: css.body },
            tab === 'today'
              ? ((filters.range === 'all' ? !allTasks.length : (!plan || !plan.date))
                  ? h('div', { style: css.dim }, t('noPlan'))
                  : h('div', null,
                      h('div', { style: { ...css.task, borderStyle: 'dashed' } },
                        h('div', { style: css.row },
                          h('input', { style: css.noteInput, value: nt, maxLength: 30, placeholder: t('addTitle'), onChange: (e) => setNt(e.target.value) }),
                          h('input', { style: css.noteInput, value: nw, placeholder: t('addWhy'), onChange: (e) => setNw(e.target.value) }),
                          h('input', { style: css.noteInput, value: ntr, placeholder: t('trackPlaceholder'), onChange: (e) => setNtr(e.target.value) }),
                          h('button', { style: css.openBtn, onClick: addTask }, t('addBtn'))),
                        h('textarea', {
                          style: { ...css.noteInput, marginTop: 6, width: '100%', boxSizing: 'border-box', resize: 'vertical' },
                          rows: 2, value: nd, placeholder: `${t('descLabel')}: ${t('descPlaceholder')}`,
                          onChange: (e) => setNd(e.target.value),
                        })),
                      onlyReview && !shown.length
                        ? h('div', { style: css.dim }, `${t('reviewN')} 0 —— `)
                        : null,
                      shown.length
                        ? (() => {
                            const topSet = new Set(topTasks.map((x) => x.id))
                            const order = []
                            const by = new Map()
                            shown.forEach((task) => {
                              if (!topSet.has(task.id)) return // 子任务挂在父任务里显示
                              const k = task.track || ''
                              if (!by.has(k)) { by.set(k, []); order.push(k) }
                              by.get(k).push(task)
                            })
                            order.sort((a, b) => (a === '' ? 1 : b === '' ? -1 : 0)) // 杂项最后
                            return order.map((k) => h('div', { key: k || '_misc' },
                              h('div', { style: { ...css.dim, margin: '10px 2px 2px', fontSize: 12 } }, `⌗ ${k || t('miscTrack')}`),
                              by.get(k).map((task) => h(TaskCard, {
                                key: task.id, task, sessionId, today: todayStr,
                                children: childrenOf.get(task.id) || [],
                                candidates: topTasks.concat([...childrenOf.values()].flat()),
                                allTasks,
                              })),
                            ))
                          })()
                        : h('div', { style: css.dim }, t('noPlan')),
                      onlyReview ? h('button', { style: css.statusBtn(false), onClick: () => setOnlyReview(false) }, t('clearFilter')) : null,
                      h(SummaryBlock, { sessionId, plan }),
                      plan.deletions && plan.deletions.length
                        ? h('details', { style: { marginTop: 6 } },
                            h('summary', { style: css.dim }, `${t('deletedLog')} (${plan.deletions.length})`),
                            plan.deletions.map((d, i) => h('div', { key: i, style: css.change },
                              `${d.at} · ${d.by === 'agent' ? t('byAgent') : t('byUser')}删${d.kind} · ${d.title || d.taskId}${d.detail ? `：${d.detail}` : ''}`)))
                        : null))
              : h(HistoryTab, null),
          ),
        ),
      )
      const guarded = h(PanelBoundary, null, tree)
      return reactDom.createPortal ? reactDom.createPortal(guarded, document.body) : guarded
    }

    function StripComponent(props) {
      const plan = useMirroredPlan()
      const sessionId = props && props.sessionId
      // 下面的渲染只依赖 plan.tasks；缺字段时用空数组兜底，避免整条 dock 崩掉。
      const safePlan = plan && plan.date ? { ...plan, tasks: plan.tasks || [] } : plan
      React.useEffect(() => {
        if (sessionId) store.setSessionId(sessionId)
      }, [sessionId])
      if (!plan || !plan.date) {
        return h('div', { style: css.strip },
          h('span', { style: css.dim }, '📋 ' + t('noPlanPending')),
          h('button', { style: css.openBtn, onClick: () => store.setOpen(true) }, t('open')),
        )
      }
      const tasks = safePlan.tasks
      const tasksDone = tasks.filter((x) => x.status === 'done' || x.status === 'dropped').length
      const reviewCount = tasks.filter((x) => x.status === 'review').length
      const points = tasks.reduce((n, x) => n + x.points.length, 0)
      const pointsDone = tasks.reduce((n, x) => n + x.points.filter((p) => p.status === 'done').length, 0)
      const total = tasks.length + points
      const pct = total ? Math.round(((tasksDone + pointsDone) / total) * 100) : 0
      return h('div', { style: css.strip },
        h('span', null, `📋 ${plan.date}`),
        plan.goal ? h('span', { style: css.dim }, plan.goal.slice(0, 24)) : null,
        reviewCount ? h('span', { style: css.chip('blocked'), title: t('pushHint') }, `⚠${reviewCount} ${t('reviewN')}`) : null,
        h('div', { style: css.bar }, h('div', { style: css.barFill(pct) })),
        h('span', { style: css.dim }, `${tasksDone}/${tasks.length}`),
        h('button', { style: css.openBtn, onClick: () => store.setOpen(true) }, t('open')),
      )
    }

    function SidebarButton() {
      return h('button', {
        style: css.footBtn,
        title: t('panelTitle'),
        'aria-label': t('panelTitle'),
        onClick: () => store.setOpen(true),
      }, h('span', { style: css.footIcon, 'aria-hidden': 'true' }, '☰'))
    }

    function FabComponent() {
      const open = useOpen()
      if (open) return null
      const tree = h('button', {
        style: css.fab,
        title: t('panelTitle'),
        'aria-label': t('panelTitle'),
        onClick: () => store.setOpen(true),
      }, h('span', { style: css.footIcon, 'aria-hidden': 'true' }, '☰'))
      return reactDom.createPortal ? reactDom.createPortal(tree, document.body) : tree
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        try {
          lang = (navigator.language || 'zh').toLowerCase().startsWith('zh') ? 'zh' : 'en'
          refreshPlan()
          setInterval(() => { refreshPlan() }, 30000)
          ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register(
            { name: 'conversation.composer.dock', id: 'day-workbench-strip', order: 5 }, StripComponent))
          ctx.slots.inject('shell.overlay', () => ctx.slots.register(
            { name: 'shell.overlay', id: 'day-workbench-panel', order: 40 }, PanelComponent))
          ctx.slots.inject('shell.overlay', () => ctx.slots.register(
            { name: 'shell.overlay', id: 'day-workbench-fab', order: 39 }, FabComponent))
          window.__dwbApplied = 'apply-ok'
        } catch (e) {
          window.__dwbApplied = 'apply-err: ' + (e && e.message)
        }
      },
    }
  },
})
