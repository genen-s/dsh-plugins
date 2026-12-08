/**
 * Host half of `@local/dsh-im-tabs`.
 *
 * The IM connector (`@michengai/dsh-im-connect`) keeps its accounts in
 * `channels.json` and its chat→session map in `sessions.json` under the DSH
 * home directory. This half only READS those two files and serves the result
 * as JSON at `/api/dsh-im-tabs/snapshot`; the browser half renders the switch
 * row. Nothing is written back, and the connector keeps owning its own state.
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const name = 'dsh-im-tabs'

/** Snapshot route the Client fetches. Exact path; no wildcard. */
const ROUTE_PATH = '/api/dsh-im-tabs/snapshot'
/** Short cache so a burst of page loads does not re-read two JSON files each time. */
const CACHE_MS = 1500

/** Candidate state directories, first existing one wins. */
function stateDirs() {
  const explicit = process.env.DSH_IM_TABS_STATE_DIR
  if (typeof explicit === 'string' && explicit.length > 0) return [explicit]
  const base = process.env.DSH_HOME || join(homedir(), '.dsh')
  return [join(base, 'dsh-im-connect')]
}

/** Read one JSON file; anything unreadable or malformed reads as undefined. */
function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}

/** Parse a session record timestamp to epoch milliseconds, 0 when unknown. */
function timeOf(value) {
  if (typeof value !== 'string') return 0
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/** Group the connector's session records by channel instance id. */
function recordsByChannel(sessionDoc) {
  const grouped = new Map()
  if (!sessionDoc || typeof sessionDoc !== 'object') return grouped
  for (const [key, record] of Object.entries(sessionDoc)) {
    if (!record || typeof record !== 'object') continue
    const channel = record.channel
    const sessionId = record.sessionId
    if (typeof channel !== 'string' || channel.length === 0) continue
    if (typeof sessionId !== 'string' || sessionId.length === 0) continue
    const updatedAt = typeof record.updatedAt === 'string' ? record.updatedAt : ''
    const entry = {
      sessionId,
      title: typeof record.title === 'string' ? record.title : '',
      updatedAt,
      time: timeOf(updatedAt),
      // `history:` keys are superseded records; they stay usable as a fallback
      // target and for classification, but an active record always wins.
      history: key.startsWith('history:'),
    }
    const list = grouped.get(channel)
    if (list) list.push(entry)
    else grouped.set(channel, [entry])
  }
  return grouped
}

/** Build the full channel list, in the connector's own account order. */
function buildSnapshot() {
  for (const dir of stateDirs()) {
    const channelDoc = readJson(join(dir, 'channels.json'))
    if (!channelDoc || typeof channelDoc !== 'object') continue
    const definitions =
      channelDoc.channels && typeof channelDoc.channels === 'object' ? channelDoc.channels : {}
    const grouped = recordsByChannel(readJson(join(dir, 'sessions.json')))
    const channels = []
    for (const [id, definition] of Object.entries(definitions)) {
      if (!definition || typeof definition !== 'object') continue
      if (definition.enabled === false) continue
      const records = (grouped.get(id) || []).slice().sort((a, b) => b.time - a.time)
      const active = records.filter((record) => !record.history)
      const latest = (active.length > 0 ? active : records)[0]
      const sessionIds = []
      for (const record of records) {
        if (!sessionIds.includes(record.sessionId)) sessionIds.push(record.sessionId)
      }
      channels.push({
        id,
        name:
          typeof definition.name === 'string' && definition.name.length > 0
            ? definition.name
            : id,
        platform: typeof definition.platform === 'string' ? definition.platform : '',
        order: Number.isFinite(definition.nameOrdinal) ? definition.nameOrdinal : 0,
        sessionId: latest ? latest.sessionId : null,
        title: latest ? latest.title : '',
        updatedAt: latest ? latest.updatedAt : '',
        sessionIds,
      })
    }
    return {
      version: 1,
      source: dir,
      generatedAt: Date.now(),
      channels,
    }
  }
  return { version: 1, source: null, generatedAt: Date.now(), channels: [] }
}

let cache
let cacheAt = 0

/** Cached snapshot for the route handler. */
function cachedSnapshot() {
  const now = Date.now()
  if (cache && now - cacheAt < CACHE_MS) return cache
  cache = buildSnapshot()
  cacheAt = now
  return cache
}

/** Answer one snapshot request. */
function handleSnapshot(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8', allow: 'GET, HEAD' })
    res.end('method not allowed\n')
    return
  }
  let body
  try {
    body = JSON.stringify(cachedSnapshot())
  } catch (error) {
    body = JSON.stringify({
      version: 1,
      source: null,
      generatedAt: Date.now(),
      channels: [],
      error: error instanceof Error ? error.message : String(error),
    })
  }
  res.writeHead(200, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(req.method === 'HEAD' ? undefined : body)
}

/** Register the snapshot route while the Host web carrier is available. */
export function apply(ctx) {
  const web = typeof ctx.get === 'function' ? ctx.get('webServer') : undefined
  if (!web || typeof web.register !== 'function') return
  ctx.effect(() =>
    web.register({
      kind: 'exact',
      path: ROUTE_PATH,
      handler: handleSnapshot,
    }),
  )
}
