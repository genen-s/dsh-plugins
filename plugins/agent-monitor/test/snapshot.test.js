import { strict as assert } from 'node:assert'

const mod = await import(new URL('../lib/index.js', import.meta.url))

function ev(type, data) { return { type, data } }
function agent(id, status, { header = {}, events = [], options = {} } = {}) {
  return { id, status, options, session: { header, events } }
}

const parent = agent('p1', 'running', {
  header: { title: '父会话' },
  events: [
    ev('user/message', { content: [{ text: '研究 RTL 方案' }] }),
    ev('request/header', { header: { config: { model: 'm1', provider: 'p1', reasoningEffort: 'high', maxTokens: 8000 } } }),
  ],
})
const childContinuable = agent('c1', 'running', {
  header: { origin: 'subagent', parentSession: 'p1', isSeeded: true, seedLength: 2 },
  events: [
    ev('user/message', { content: [{ text: 'inherit-a' }] }),
    ev('user/message', { content: [{ text: 'inherit-b' }] }),
    ev('subagent/descriptor', { label: '研究员', mode: 'continuable', agentModel: 'x' }),
    ev('user/message', { content: [{ text: '调研 QP' }] }),
  ],
})
const childOneShot = agent('c2', 'running', {
  header: { origin: 'subagent', parentSession: 'p1', isSeeded: true },
  events: [ev('subagent/descriptor', { mode: 'one-shot' })],
})
const otherParent = agent('p2', 'running', {
  header: { title: '另一个会话' },
  events: [ev('user/message', { content: [{ text: 'hi' }] })],
})
const otherChild = agent('c3', 'running', {
  header: { origin: 'subagent', parentSession: 'p2' },
  events: [ev('subagent/descriptor', { label: '别人家的', mode: 'continuable' })],
})
const idleChild = agent('c4', 'idle', {
  header: { origin: 'subagent', parentSession: 'p1' },
  events: [ev('subagent/descriptor', { label: '已结束', mode: 'continuable' })],
})

const list = [parent, childContinuable, childOneShot, otherParent, otherChild, idleChild]
const listChildrenCalls = []
const subagents = {
  listChildren(...args) {
    listChildrenCalls.push(args)
    throw new Error('listChildren must not be called')
  },
}

let route = null
const ctx = {
  effect(fn) { fn() },
  get(name) {
    if (name === 'webServer') return { register: (r) => { route = r } }
    if (name === 'agents') return { list: () => list }
    if (name === 'subagents') return subagents
    return undefined
  },
}

mod.apply(ctx)
assert.ok(route, 'route registered')

let body = null
const res = {
  writeHead() {},
  end(text) { body = JSON.parse(text) },
}
await route.handler({}, res)

assert.equal(listChildrenCalls.length, 0, 'listChildren must never be called')
assert.equal(body.ok, true)
assert.equal(body.registryOk, true)
const byId = new Map(body.agents.map((a) => [a.id, a]))
assert.ok(byId.has('p1') && byId.has('p2'), 'running sessions present')
const p1 = byId.get('p1')
assert.equal(p1.kind, '会话')
assert.equal(p1.children.length, 2, 'p1 has exactly its two live direct children')
const c1 = p1.children.find((k) => k.id === 'c1')
const c2 = p1.children.find((k) => k.id === 'c2')
assert.equal(c1.kind, '子代理·可续')
assert.equal(c1.name, '研究员')
assert.equal(c1.status, 'running')
assert.equal(c2.kind, '子代理')
assert.deepEqual(byId.get('p2').children.map((k) => k.id), ['c3'], 'p2 shows only its own child')
assert.ok(!p1.children.some((k) => k.id === 'c4'), 'idle child excluded')

// --- scenario 2: long UNSEEDED live child keeps its descriptor identity ---
function longEvents(n) {
  const arr = [ev('subagent/descriptor', { label: '长跑子代理', mode: 'continuable', agentModel: 'x' })]
  for (let i = 0; i < n; i++) arr.push(ev('user/message', { content: [{ text: `m${i}` }] }))
  return arr
}
const longChild = agent('c5', 'running', {
  header: { origin: 'subagent', parentSession: 'p1' },
  events: longEvents(5000),
})
const list2 = [agent('p1', 'running', { header: { title: '父会话2' }, events: [] }), longChild]
let route2 = null
const ctx2 = {
  effect(fn) { fn() },
  get(name) {
    if (name === 'webServer') return { register: (r) => { route2 = r } }
    if (name === 'agents') return { list: () => list2 }
    return undefined
  },
}
mod.apply(ctx2)
let body2 = null
const res2 = { writeHead() {}, end(text) { body2 = JSON.parse(text) } }
await route2.handler({}, res2)
const kid5 = body2.agents.find((a) => a.id === 'p1').children.find((k) => k.id === 'c5')
assert.ok(kid5, 'long child listed')
assert.equal(kid5.name, '长跑子代理', 'descriptor beyond tail cap found for unseeded child')
assert.equal(kid5.kind, '子代理·可续')

// --- scenario 3: descriptor replayed inside the seed prefix must not win ---
const seededChild = agent('c6', 'running', {
  header: { origin: 'subagent', parentSession: 'p1', isSeeded: true, seedLength: 3 },
  events: [
    ev('user/message', { content: [{ text: 'p' }] }),
    ev('subagent/descriptor', { label: '祖先代理', mode: 'one-shot' }),
    ev('user/message', { content: [{ text: 'p2' }] }),
    ev('subagent/descriptor', { label: '本体代理', mode: 'continuable' }),
  ],
})
const list3 = [agent('p1', 'running', { header: { title: '父会话3' }, events: [] }), seededChild]
let route3 = null
const ctx3 = {
  effect(fn) { fn() },
  get(name) {
    if (name === 'webServer') return { register: (r) => { route3 = r } }
    if (name === 'agents') return { list: () => list3 }
    return undefined
  },
}
mod.apply(ctx3)
let body3 = null
const res3 = { writeHead() {}, end(text) { body3 = JSON.parse(text) } }
await route3.handler({}, res3)
const kid6 = body3.agents.find((a) => a.id === 'p1').children.find((k) => k.id === 'c6')
assert.ok(kid6, 'seeded child listed')
assert.equal(kid6.name, '本体代理', 'own descriptor wins over the replayed ancestor one')
assert.equal(kid6.kind, '子代理·可续')

// --- scenario 4: alpha Session API (snapshotEvents() only, no .events) ---
const alphaChild = agent('c7', 'running', {
  header: { origin: 'subagent', parentSession: 'p1', isSeeded: true, seedLength: 1 },
  events: [],
})
alphaChild.session.snapshotEvents = () => [
  ev('user/message', { content: [{ text: 'inherit' }] }),
  ev('subagent/descriptor', { label: 'Alpha子代理', mode: 'continuable' }),
  ev('user/message', { content: [{ text: '干活' }] }),
]
const list4 = [agent('p1', 'running', { header: { title: '父会话4' }, events: [] }), alphaChild]
let route4 = null
const ctx4 = {
  effect(fn) { fn() },
  get(name) {
    if (name === 'webServer') return { register: (r) => { route4 = r } }
    if (name === 'agents') return { list: () => list4 }
    return undefined
  },
}
mod.apply(ctx4)
let body4 = null
const res4 = { writeHead() {}, end(text) { body4 = JSON.parse(text) } }
await route4.handler({}, res4)
const kid7 = body4.agents.find((a) => a.id === 'p1').children.find((k) => k.id === 'c7')
assert.ok(kid7, 'alpha child listed')
assert.equal(kid7.name, 'Alpha子代理', 'name resolved through snapshotEvents()')
assert.equal(kid7.kind, '子代理·可续')
assert.equal(kid7.brief, '干活')
assert.equal(kid7.turns, 2)
console.log('snapshot regression test: PASS')
