/**
 * dsh-steer-hint — model-side guidance for DSH's official mid-turn Steer.
 *
 * The Web UI still uses the native composer / Steer delivery. At the next
 * step boundary, this Host-only plugin inserts one hidden user-role context
 * message immediately before each official user steer (a source.kind ===
 * 'user' message claimed after step 1 of the same running turn). Chat hides
 * non-user source kinds, while the request derivation includes them, so the
 * user bubble and the stored steer text stay byte-for-byte unchanged.
 *
 * No DSH core files are modified and no browser code is injected.
 */
import { randomUUID } from 'node:crypto'

export const name = 'dsh-steer-hint'
export const inject = []

/** Hidden context kind; intentionally not 'user', so Chat filters it out. */
export const HIDDEN_SOURCE_KIND = 'dsh-steer-hint'

/** Default guidance injected right before each official Steer message. */
export const DEFAULT_STEER_HINT = [
  '<system-reminder>',
  '[DSH·官方插话 Steer] 紧随本提示的下一条用户消息，是用户通过「插话发送」在当前轮次中途追加的补充或纠偏；它不是新的独立任务，也不是排队后的下一回合。',
  '请把它并入当前任务：保留已完成并已验收的成果，先收尾当前手头步骤，再按插话做最小增量调整或纠偏；不要重新规划整轮、不要重做已完成部分、不要清空原目标，也不要停下来做长篇汇报。',
  '若插话与旧要求冲突，以插话为准且只改相关范围；若它只是催问或提问，先用一两句话简短回答或确认，再继续原任务。只有插话明确要求停止、取消或替换任务时，才按它的指示停止或替换。',
  '</system-reminder>',
].join('\n')

/** Build the hidden context message. Kept frozen like other session messages. */
export function createSteerHintMessage(text = DEFAULT_STEER_HINT) {
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: Object.freeze([Object.freeze({ type: 'text', text })]),
    source: Object.freeze({ kind: HIDDEN_SOURCE_KIND }),
  })
}

/** Normalize optional plugin config from the Cordis patch row. */
export function resolveOptions(config) {
  const enabled = config?.enabled !== false
  const custom = typeof config?.hint === 'string' && config.hint.trim() ? config.hint.trim() : ''
  return { enabled, hint: custom || DEFAULT_STEER_HINT }
}

/**
 * Whether this pre-step continues an already-running turn. Step 1 opens a
 * turn and claims the ordinary prompt/queued next-turn message; mid-turn
 * official Steer is claimed only at steps after that one.
 */
export function isMidTurnStep(payload) {
  return typeof payload?.step === 'number' && Number.isInteger(payload.step) && payload.step > 1
}

/**
 * Decide whether a message in the downstream decision is the official steer
 * being claimed now. Upstream plugins may clone messages; match by identity or
 * stable message id, and require role=user + source.kind='user'.
 */
function isOfficialSteer(message, claimed, claimedIds) {
  return message !== null && typeof message === 'object'
    && message.role === 'user'
    && message.source?.kind === 'user'
    && (claimed.includes(message) || (typeof message.id === 'string' && claimedIds.has(message.id)))
}

/**
 * Pure pre-step transform. Non-mid-turn steps, rejected decisions, other
 * context kinds, and normal queued/new-turn prompts pass through untouched.
 */
export function decorateDecision(decision, payload, text = DEFAULT_STEER_HINT) {
  if (!text || !isMidTurnStep(payload)) return decision
  if (decision === null || typeof decision !== 'object' || decision.kind !== 'enter') return decision
  if (!Array.isArray(decision.messages)) return decision
  const claimed = Array.isArray(payload?.messages) ? payload.messages : []
  if (claimed.length === 0) return decision

  const claimedIds = new Set()
  for (const item of claimed) {
    if (item && typeof item.id === 'string') claimedIds.add(item.id)
  }
  const messages = []
  let changed = false
  for (const message of decision.messages) {
    const officialSteer = isOfficialSteer(message, claimed, claimedIds)
    if (officialSteer && messages.at(-1)?.source?.kind !== HIDDEN_SOURCE_KIND) {
      messages.push(createSteerHintMessage(text))
      changed = true
    }
    messages.push(message)
  }
  return changed ? { ...decision, messages } : decision
}

/** Register the Host-only agent/pre-step waterfall hook. */
export function apply(ctx, config) {
  const { enabled, hint } = resolveOptions(config)
  if (!enabled || typeof ctx?.on !== 'function') return
  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    try {
      return decorateDecision(decision, payload, hint)
    } catch {
      return decision
    }
  }, { prepend: true })
}

export default { name, inject, apply }
