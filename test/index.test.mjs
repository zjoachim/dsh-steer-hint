import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_STEER_HINT,
  HIDDEN_SOURCE_KIND,
  apply,
  createSteerHintMessage,
  decorateDecision,
  isMidTurnStep,
  resolveOptions,
} from '../lib/index.js'

const user = (text, id = 'u1', source = { kind: 'user', rpcId: 'r-' + id, clientTimeZone: 'Asia/Shanghai' }) =>
  Object.freeze({
    id,
    role: 'user',
    content: Object.freeze([Object.freeze({ type: 'text', text })]),
    source: Object.freeze(source),
  })

const context = (kind, id = 'c1') => user('context from ' + kind, id, { kind })

const enter = (messages) => ({ kind: 'enter', messages, startsRequestSeries: true })

test('step 1 (new turn / queued follow-up) is untouched', () => {
  const u = user('ordinary prompt')
  const decision = enter([u])
  const payload = { turn: 2, step: 1, messages: [u] }
  assert.equal(decorateDecision(decision, payload), decision)
  assert.equal(isMidTurnStep(payload), false)
})

test('mid-turn official steer gets one hidden reminder before the original message', () => {
  const original = user('把动画改慢一点，别动其它部分')
  const decision = enter([original])
  const payload = { turn: 3, step: 2, messages: [original] }
  const out = decorateDecision(decision, payload)

  assert.notEqual(out, decision)
  assert.equal(out.kind, 'enter')
  assert.equal(out.messages.length, 2)
  const [hint, steer] = out.messages
  assert.equal(hint.role, 'user')
  assert.equal(hint.source.kind, HIDDEN_SOURCE_KIND)
  assert.notEqual(hint.source.kind, 'user')
  assert.notEqual(hint.id, original.id)
  assert.equal(hint.content[0].text, DEFAULT_STEER_HINT)
  assert.match(hint.content[0].text, /官方插话 Steer/)
  assert.match(hint.content[0].text, /不是新的独立任务/)
  assert.match(hint.content[0].text, /保留已完成并已验收的成果/)
  assert.match(hint.content[0].text, /催问或提问/)
  assert.equal(steer, original)
  assert.equal(original.content[0].text, '把动画改慢一点，别动其它部分')
  assert.equal(original.content.length, 1)
  assert.ok(Object.isFrozen(hint))
})

test('claimed non-user context is never decorated', () => {
  const goal = context('goal', 'c-goal')
  const steer = user('只修滚动反馈', 'u-steer')
  const decision = enter([goal, steer])
  const payload = { turn: 4, step: 5, messages: [goal, steer] }
  const out = decorateDecision(decision, payload)

  assert.equal(out.messages.length, 3)
  assert.equal(out.messages[0], goal)
  assert.equal(out.messages[1].source.kind, HIDDEN_SOURCE_KIND)
  assert.equal(out.messages[2], steer)
})

test('every pending official steer in the same step gets its own reminder', () => {
  const a = user('第一条插话', 'u-a')
  const b = user('第二条插话', 'u-b')
  const decision = enter([a, b])
  const out = decorateDecision(decision, { step: 2, messages: [a, b] })

  assert.deepEqual(out.messages.map((m) => m.source.kind), [HIDDEN_SOURCE_KIND, 'user', HIDDEN_SOURCE_KIND, 'user'])
  assert.equal(out.messages[1], a)
  assert.equal(out.messages[3], b)
  assert.notEqual(out.messages[0].id, out.messages[2].id)
})

test('cloned claimed message with the same id is still recognized', () => {
  const claimed = user('保留输入法改动', 'u-clone')
  const clone = { ...claimed, content: [...claimed.content] }
  const decision = enter([clone])
  const out = decorateDecision(decision, { step: 3, messages: [claimed] })

  assert.equal(out.messages.length, 2)
  assert.equal(out.messages[0].source.kind, HIDDEN_SOURCE_KIND)
  assert.equal(out.messages[1], clone)
})

test('user messages that were not claimed by this step are untouched', () => {
  const claimed = context('runtime-context', 'ctx-1')
  const otherUser = user('not the current steer', 'u-other')
  const decision = enter([otherUser, claimed])
  const out = decorateDecision(decision, { step: 2, messages: [claimed] })

  assert.equal(out, decision)
})

test('non-enter decisions, missing payloads and missing claims pass through', () => {
  const u = user('x')
  const decision = enter([u])
  assert.equal(decorateDecision(decision, { step: 1, messages: [u] }), decision)
  assert.equal(decorateDecision(decision, { step: 2 }), decision)
  assert.equal(decorateDecision({ kind: 'reject', reason: 'blocked' }, { step: 2, messages: [u] }).kind, 'reject')
  assert.equal(decorateDecision(null, { step: 2, messages: [u] }), null)
  assert.equal(decorateDecision(undefined, { step: 2, messages: [u] }), undefined)
  assert.equal(decorateDecision(decision, { step: 2, messages: [u] }, ''), decision)
  assert.equal(isMidTurnStep({ step: 0 }), false)
  assert.equal(isMidTurnStep({}), false)
})

test('custom hint text is used and createSteerHintMessage only exposes text + hidden source', () => {
  const u = user('继续')
  const out = decorateDecision(enter([u]), { step: 2, messages: [u] }, 'CUSTOM GUIDE')
  assert.equal(out.messages[0].content[0].text, 'CUSTOM GUIDE')
  const m = createSteerHintMessage('X')
  assert.deepEqual(Object.keys(m).sort(), ['content', 'id', 'role', 'source'])
  assert.deepEqual(m.source, { kind: HIDDEN_SOURCE_KIND })
  assert.deepEqual(m.content, [{ type: 'text', text: 'X' }])
})

test('resolveOptions defaults, disables and accepts custom hint', () => {
  assert.deepEqual(resolveOptions(undefined), { enabled: true, hint: DEFAULT_STEER_HINT })
  assert.equal(resolveOptions({ enabled: false }).enabled, false)
  assert.equal(resolveOptions({ hint: '  CUSTOM  ' }).hint, 'CUSTOM')
  assert.equal(resolveOptions({ hint: '   ' }).hint, DEFAULT_STEER_HINT)
})

test('apply registers a prepended agent/pre-step waterfall and decorates only mid-turn steers', async () => {
  const calls = []
  const ctx = { on(type, handler, options) { calls.push({ type, handler, options }) } }
  apply(ctx, { hint: 'GUIDE' })

  assert.equal(calls.length, 1)
  assert.equal(calls[0].type, 'agent/pre-step')
  assert.deepEqual(calls[0].options, { prepend: true })

  const u = user('继续做，但别重做前面的')
  const handler = calls[0].handler
  const step1 = await handler({ step: 1, messages: [u] }, async () => enter([u]))
  assert.equal(step1.messages.length, 1)

  const step2 = await handler({ step: 2, messages: [u] }, async () => enter([u]))
  assert.equal(step2.messages.length, 2)
  assert.equal(step2.messages[0].content[0].text, 'GUIDE')
  assert.equal(step2.messages[1], u)

  const rejected = await handler({ step: 2, messages: [u] }, async () => ({ kind: 'reject', reason: 'blocked' }))
  assert.equal(rejected.kind, 'reject')
})

test('apply does nothing when disabled', () => {
  const calls = []
  apply({ on(...args) { calls.push(args) } }, { enabled: false })
  assert.equal(calls.length, 0)
})
