// dsh-plugin-agent-monitor — Host half (real Node ESM): a webServer JSON route
// aggregating running sessions and their active subagents.
export const name = 'agent-monitor'
// 硬依赖 webServer：让 cordis 等 webServer 服务激活后再 apply，
// 否则 apply 时 ctx.get('webServer') 为 undefined，路由静默不注册。
export const inject = ['webServer']

export function apply(ctx) {
  function firstTextOf(data) {
    try {
      const c = data && data.content
      if (Array.isArray(c)) {
        for (const b of c) {
          if (b && typeof b.text === 'string' && b.text.trim()) return b.text.trim()
        }
      } else if (data && typeof data.content === 'string' && data.content.trim()) {
        return data.content.trim()
      }
    } catch {}
    return ''
  }

  // Session event-log access across DSH releases: 0.1.6-alpha replaced the
  // `events` array with snapshotEvents(); capability detection keeps both.
  function sessionEvents(session) {
    if (typeof session.snapshotEvents === 'function') {
      try {
        const snapshot = session.snapshotEvents()
        if (Array.isArray(snapshot)) return snapshot
      } catch {}
    }
    return Array.isArray(session.events) ? session.events : []
  }

  function describe(agent, bwdScanCap) {
    const out = {
      ok: true, id: '', name: '', brief: '', model: '', provider: '',
      status: 'idle', kind: '会话', turns: 0, effort: '', maxTokens: 0,
      subMode: '',
    }
    try {
      out.id = typeof agent.id === 'string' ? agent.id : ''
      out.status = agent.status === 'running' ? 'running' : 'idle'
      const opts = agent.options || {}
      out.provider = typeof opts.provider === 'string' ? opts.provider : ''
      out.model = typeof opts.model === 'string' ? opts.model : ''
      const s = agent.session
      if (!s) return out
      const header = s.header || {}
      const title = typeof header.title === 'string' ? header.title : ''
      const events = sessionEvents(s)
      out.turns = Math.max(0, events.length - (Number(header.seedLength) || 0))

      let brief = '', reqModel = '', reqProvider = '', reqEffort = '', reqMax = 0
      let subLabel = '', subMode = '', subModel = ''
      // Forward scan from seedLength (0 for unseeded): a subagent's first own
      // descriptor sits there by construction; the capped tail scan can miss it.
      const seed = Math.max(0, Number(header.seedLength) || 0)
      if (header.origin === 'subagent') {
        for (let i = seed; i < events.length; i++) {
          const ev = events[i]
          if (!ev || ev.type !== 'subagent/descriptor' || !ev.data) continue
          subLabel = typeof ev.data.label === 'string' ? ev.data.label : subLabel
          subMode = typeof ev.data.mode === 'string' ? ev.data.mode : subMode
          subModel = typeof ev.data.agentModel === 'string' ? ev.data.agentModel : subModel
          break
        }
      }
      const cap = Math.min(events.length, Math.max(0, Number(bwdScanCap) || 0))
      let scanned = 0
      for (let i = events.length - 1; i >= 0 && scanned < cap; i--, scanned++) {
        const ev = events[i]
        if (!ev) continue
        const t = ev.type
        const d = ev.data
        if (!brief && t === 'user/message') brief = firstTextOf(d)
        if (!subLabel && t === 'subagent/descriptor' && d) {
          subLabel = typeof d.label === 'string' ? d.label : ''
          subMode = typeof d.mode === 'string' ? d.mode : ''
          subModel = typeof d.agentModel === 'string' ? d.agentModel : ''
        }
        if (brief && subLabel) break
      }
      // Latest actual route wins: request/header events carry the per-request
      // resolved route at data.header.config (older shapes may be flat), while
      // agent.options.model is the creation-time default and goes stale after a
      // mid-session model switch. Scan the full tail for the newest header
      // instead of the capped window so long sessions still report the real one.
      for (let i = events.length - 1; i >= 0; i--) {
        const ev = events[i]
        if (!ev || ev.type !== 'request/header') continue
        const d = ev.data || {}
        const cfg = (d.header && d.header.config) ? d.header.config : d
        reqModel = typeof cfg.model === 'string' ? cfg.model : ''
        reqProvider = typeof cfg.provider === 'string' ? cfg.provider : ''
        reqEffort = typeof cfg.reasoningEffort === 'string' ? cfg.reasoningEffort : ''
        reqMax = typeof cfg.maxTokens === 'number' ? cfg.maxTokens : 0
        break
      }

      const isSub = !!(subLabel || subMode)
      out.subMode = subMode
      out.kind = isSub ? '子代理' : '会话'
      out.name = (isSub && subLabel) ? subLabel : title
      out.brief = brief.slice(0, 120)
      out.model = reqModel || out.model || subModel || ''
      out.provider = reqProvider || out.provider || ''
      out.effort = reqEffort
      out.maxTokens = reqMax
    } catch (error) {
      try { console.error('agent-monitor: describe failed', error) } catch {}
    }
    return out
  }

  const webServer = ctx.get('webServer')
  if (!webServer || typeof webServer.register !== 'function') return

  ctx.effect(() => webServer.register({
    kind: 'exact',
    path: '/plugins/local/agent-monitor/snapshot',
    handler: async (req, res) => {
      const send = (status, body) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(body))
      }
      const rows = []
      let registryOk = false
      try {
        const agentsSvc = ctx.get('agents')
        registryOk = !!agentsSvc
        const list = agentsSvc && typeof agentsSvc.list === 'function' ? agentsSvc.list() : []

        const running = list.filter((a) => a.status === 'running')

        for (const a of running) {
          const row = describe(a, 4000)
          row.kind = '会话'
          const kids = []
          // Derive running children from the LIVE agent registry instead of
          // subagents.listChildren(): the catalog path resolves COLD (dead)
          // seeded children by fully zstd-decoding their session logs on every
          // call (no projection-cache fast path for isSeeded sessions), which
          // saturated the event loop when a long-lived parent kept dead
          // subagents in its tree. Only running children were ever displayed,
          // and those are live agents — no persistence read is needed.
          for (const c of list) {
            if (c === a || c.status !== 'running') continue
            const header = (c.session && c.session.header) || {}
            if (header.origin !== 'subagent') continue
            if (String(header.parentSession || '') !== String(a.id || '')) continue
            const d = describe(c, 4000)
            kids.push({
              ok: true,
              id: String(c.id || ''),
              name: d.name,
              brief: d.brief,
              model: d.model,
              provider: d.provider,
              status: 'running',
              kind: d.subMode === 'continuable' ? '子代理·可续' : '子代理',
              turns: d.turns,
              effort: d.effort,
              maxTokens: d.maxTokens,
            })
          }
          row.children = kids
          rows.push(row)
        }
      } catch (error) {
        try { console.error('agent-monitor: snapshot failed', error) } catch {}
      }
      send(200, { ok: true, registryOk, agents: rows, ts: Date.now() })
    },
  }), 'agent-monitor:route-snapshot')
}
