import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionPromptCache, SessionRateLimit, SessionContextUsage } from 'claude-code'

import type { Limit, Meters, Rewrite } from '../types'

const EMPTY: Meters = { context: null, fiveHour: null, sevenDay: null, cacheExpiresAt: null }

const meters = atom({ plugin: 'master-bar', key: 'meters' } as const, EMPTY)
const tick = atom({ plugin: 'master-bar', key: 'tick' } as const, 0)

/** How often the bar re-reads Claude Code's figures and redraws its countdowns. */
const TICK_MS = 5_000
const rewrite = atom({ plugin: 'master-bar', key: 'rewrite' } as const, { status: 'idle' } as Rewrite)

/** Fallback lifetime when the engine reports a warm cache but no expiry: the 1-hour cache. */
const CACHE_TTL_MS = 3_600_000

export const MASTER_SYSTEM = `You rewrite a draft prompt that a person is about to send to Claude Code, an AI coding agent working in their project.

Turn the draft into a stronger, more ambitious prompt:
- Keep the person's intent, facts, names, paths, code and constraints exactly. Never invent requirements they would not want, and never drop one they gave.
- State the goal and the outcome that would make it a clear success, then raise the bar: ask for the complete, polished, production-quality version rather than the minimum.
- Add what a senior engineer would ask for: edge cases, tests that prove it works, verification steps, and a short report of what was done and anything left open.
- Make it specific and well structured (short sections or a numbered list where that helps), in the person's own voice, written to Claude.
- If the draft is ambiguous, tell Claude to make reasonable choices and state them, rather than asking you.

Reply with the rewritten prompt only: no preamble, no quotes, no code fence around it, no commentary.`

/** The figure Claude Code's own Context panel shows (/context's estimate), else the last response's fill. */
export function contextPercent(context: SessionContextUsage | undefined): number | null {
  return context?.breakdown?.percentage ?? context?.percent ?? null
}

/** The tokens behind `contextPercent`, from the same source. */
export function contextTokens(context: SessionContextUsage | undefined): { used: number; of: number } | null {
  const b = context?.breakdown
  if (b && b.rawMaxTokens > 0) return { used: b.totalTokens, of: b.rawMaxTokens }
  return context?.tokens !== undefined && context.window > 0 ? { used: context.tokens, of: context.window } : null
}

/** `34k`, `1.2M`. */
export function kTokens(n: number): string {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M` : `${Math.round(n / 1000)}k`
}

function toMeters(context: SessionContextUsage | undefined, limits: readonly SessionRateLimit[], cache: SessionPromptCache | undefined, now: number): Meters {
  const pick = (kind: string): Limit | null => {
    const l = limits.find(x => x.kind === kind)
    return l ? { percentUsed: l.percentUsed, resetsAt: l.resetsAt } : null
  }
  let cacheExpiresAt: number | null = null
  if (cache?.isWarm) cacheExpiresAt = cache.expiresAt ?? now + CACHE_TTL_MS
  return {
    context: contextPercent(context),
    fiveHour: pick('five_hour'),
    sevenDay: pick('seven_day'),
    cacheExpiresAt,
    cacheTtlMs: cache?.ttl === '5m' ? 300_000 : CACHE_TTL_MS,
  }
}

const same = (a: Meters, b: Meters) => JSON.stringify(a) === JSON.stringify(b)

export function cacheLabel(expiresAt: number | null, now: number): { isWarm: boolean; text: string } {
  const left = expiresAt === null ? 0 : expiresAt - now
  if (left <= 0) return { isWarm: false, text: 'cache cold' }
  if (left < 60_000) return { isWarm: true, text: 'cache warm <1m' }
  return { isWarm: true, text: `cache warm ${Math.min(60, Math.floor(left / 60_000))}m` }
}

function tone(pct: number): 'success' | 'warning' | 'error' {
  return pct >= 85 ? 'error' : pct >= 60 ? 'warning' : 'success'
}
const HEX = { success: '#3fb950', warning: '#d29922', error: '#f85149' } as const
/** Each tone's gradient, light end first. */
const GRAD = { success: ['#7ee787', '#2ea043'], warning: ['#f2cc60', '#bb8009'], error: ['#ffa198', '#da3633'] } as const

/** A quarter-step ring glyph for the terminal, which draws no SVG. */
export function glyph(pct: number): string {
  return ['○', '◔', '◑', '◕', '●'][Math.min(4, Math.max(0, Math.round(pct / 25)))] ?? '●'
}

/** A five-cell meter for the terminal: filled cells and empty ones. */
export function meter(pct: number, cells = 5): { on: string; off: string } {
  const n = Math.min(cells, Math.max(0, Math.round((pct / 100) * cells)))
  return { on: '▰'.repeat(n), off: '▱'.repeat(cells - n) }
}

export function ringSvg(pct: number, title = '', label = ''): string {
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22">` +
    (title ? `<title>${esc(title)}</title>` : '') +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${GRAD[tone(pct)][0]}"/><stop offset="1" stop-color="${GRAD[tone(pct)][1]}"/></linearGradient></defs>` +
    (pct >= 90 ? `<circle cx="11" cy="11" r="10.2" fill="none" stroke="${HEX.error}" stroke-opacity=".35" stroke-width="1.4"/>` : '') +
    `<circle cx="11" cy="11" r="6.6" fill="#161b22"/>` +
    `<circle cx="11" cy="11" r="8" fill="none" stroke="#80808040" stroke-width="2.5"/>` +
    ringArc(pct, 'url(#g)', true) +
    (label ? `<text x="11" y="11" text-anchor="middle" dominant-baseline="central" font-family="system-ui,Segoe UI,sans-serif" font-size="6.2" font-weight="600" fill="#e6e6e6">${esc(label)}</text>` : '') +
    `</svg>`
}

/** How close the cache is to cooling: `fresh`, `cooling` under 15 minutes, `expiring` under 5. */
export function cacheUrgency(leftMs: number): 'cold' | 'fresh' | 'cooling' | 'expiring' {
  return leftMs <= 0 ? 'cold' : leftMs < 300_000 ? 'expiring' : leftMs < 900_000 ? 'cooling' : 'fresh'
}
const CACHE_HEX = { cold: '#79c0ff', fresh: '#f0883e', cooling: '#d29922', expiring: '#f85149' } as const
const CACHE_TONE = { cold: 'suggestion', fresh: 'claude', cooling: 'warning', expiring: 'error' } as const
const CACHE_CAPTION = { cold: 'next request re-caches', fresh: 'prompt cache', cooling: 'prompt cache cooling', expiring: 'expiring soon' } as const

/** The cache's own ring: what is left of its lifetime, draining as it cools, a snowflake once cold. */
export function cacheSvg(leftMs: number, ttlMs: number, title: string): string {
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const warm = leftMs > 0
  const color = CACHE_HEX[cacheUrgency(leftMs)]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22"><title>${esc(title)}</title>` +
    `<circle cx="11" cy="11" r="6.6" fill="#161b22"/>` +
    `<circle cx="11" cy="11" r="8" fill="none" stroke="#80808040" stroke-width="2.5"/>` +
    (warm ? ringArc((leftMs / ttlMs) * 100, color) : '') +
    `<text x="11" y="11.4" text-anchor="middle" dominant-baseline="central" font-size="8">${warm ? '🔥' : '❄'}</text></svg>`
}

/** The used share as an arc from 12 o'clock, clockwise: a plain path, drawn the same everywhere. */
export function ringArc(pct: number, color: string, sweep = false): string {
  const f = Math.min(100, Math.max(0, pct)) / 100
  if (f <= 0) return ''
  if (f >= 1) return `<circle cx="11" cy="11" r="8" fill="none" stroke="${color}" stroke-width="2.5"/>`
  const a = f * 2 * Math.PI
  const x = (11 + 8 * Math.sin(a)).toFixed(2), y = (11 - 8 * Math.cos(a)).toFixed(2)
  return `<path d="M 11 3 A 8 8 0 ${f > 0.5 ? 1 : 0} 1 ${x} ${y}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round"` +
    (sweep ? ` pathLength="100" stroke-dasharray="100"><animate attributeName="stroke-dashoffset" from="100" to="0" dur="0.7s" fill="freeze" calcMode="spline" keySplines="0.2 0.8 0.2 1" keyTimes="0;1"/></path>` : `/>`)
}

/** `2h 10m`, `3d 4h`, `12m`: how long until `iso`; '' when past or unknown. */
export function untilShort(iso: string | undefined, now: number): string {
  if (!iso) return ''
  const ms = Date.parse(iso) - now
  if (!(ms > 0)) return ''
  const d = Math.floor(ms / 86_400_000), h = Math.floor((ms % 86_400_000) / 3_600_000), m = Math.floor((ms % 3_600_000) / 60_000)
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${Math.max(1, m)}m`
}

function resetsIn(iso: string | undefined, now: number): string {
  if (!iso) return ''
  const ms = Date.parse(iso) - now
  if (!(ms > 0)) return ''
  const h = Math.floor(ms / 3_600_000), m = Math.round((ms % 3_600_000) / 60_000)
  return h >= 24 ? `, resets in ${Math.floor(h / 24)}d ${h % 24}h` : `, resets in ${h}h ${m}m`
}

/** /context's local estimate (`summary`: counted on this machine, no request sent). */
async function measureContext($: EngineInterface) {
  const u = await $.session.usage({ breakdown: 'summary' })
  const pct = contextPercent(u.context)
  const tokens = contextTokens(u.context)
  const cur = await read($, meters)
  if (pct !== null && (cur.context !== pct || JSON.stringify(cur.contextTokens) !== JSON.stringify(tokens)))
    await update($, meters, m => ({ ...m, context: pct, contextTokens: tokens }))
}

export const words = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0)

/** Re-reads Claude Code's figures (a free, local read) and moves the tick. */
async function refresh($: EngineInterface) {
  const now = await $.clock.now()
  const u = await $.session.usage()
  const prev = await read($, meters)
  const m = { ...toMeters(u.context, u.rateLimits, u.promptCache, now), context: prev.context ?? contextPercent(u.context), contextTokens: prev.contextTokens ?? contextTokens(u.context) }
  if (!same(prev, m)) await update($, meters, () => m)
  const t = Math.floor(now / TICK_MS)
  if ((await read($, tick)) !== t) await update($, tick, () => t)
}

const IDLE: Rewrite = { status: 'idle' }
const setRewrite = ($: EngineInterface, value: Rewrite) => update($, rewrite, () => value)

/** One model call: the draft rewritten, or why not. The only place the mod calls the model. */
async function rewriteDraft($: EngineInterface, model: string, draft: string): Promise<{ text: string } | { error: string }> {
  try {
    const r = await $.model.complete({ model, system: MASTER_SYSTEM, prompt: draft, maxTokens: 4096, timeoutMs: 120_000 })
    if (!r.isAnswered) return { error: r.reason === 'api-error' ? `the API answered ${r.status ?? 'an error'}` : r.reason }
    return r.text.trim() ? { text: r.text.trim() } : { error: 'the model sent back an empty reply' }
  } catch (err) {
    return { error: String(err) }
  }
}

/**
 * Rewrites `draft`, then puts the rewrite in the prompt box where the box takes it (the terminal),
 * else keeps it in the bar for review (the Desktop app, whose own prompt box no plugin can reach).
 * Runs on a timer, so it outlives the press or command that started it.
 */
function startRewrite($: EngineInterface, model: string, draft: string, fromBox: boolean) {
  $.clock.after(0, () => void (async () => {
    const result = await rewriteDraft($, model, draft)
    if ('error' in result) {
      $.ui.toast(`Master prompt failed: ${result.error}. Your draft is unchanged.`)
      await setRewrite($, fromBox ? IDLE : { status: 'compose', draft })
      return
    }
    if (fromBox) {
      if ((await $.prompt.read()).text !== draft) {
        $.ui.toast('Master prompt: you edited the draft while it was rewriting, so it is kept in the bar instead of replacing yours.')
        await setRewrite($, { status: 'review', original: draft, rewritten: result.text })
        return
      }
      const filled = await $.prompt.fill({ text: result.text, mode: 'replace' })
      if (filled.isFilled) {
        await setRewrite($, { status: 'done', original: draft, rewritten: result.text })
        return
      }
    }
    await setRewrite($, { status: 'review', original: draft, rewritten: result.text })
  })().catch(async err => {
    $.ui.toast(`Master prompt failed: ${String(err)}`)
    await setRewrite($, IDLE)
  }))
}

/**
 * The ✨ button. With a draft in the prompt box (the terminal), rewrites it in place.
 * Where the box reads empty: the Desktop app draws its own prompt box, which plugins cannot read,
 * so the bar opens its own field for the draft; the terminal's box is truly empty, so it says so.
 */
async function master($: EngineInterface, model: string, surface: string) {
  const rw = await read($, rewrite)
  if (rw.status === 'busy') return
  if (rw.status === 'compose') return
  if (rw.status === 'review' || rw.status === 'done') {
    await setRewrite($, { status: 'busy', draft: rw.original })
    startRewrite($, model, rw.original, false)
    return
  }
  const draft = (await $.prompt.read()).text
  if (draft.trim()) {
    await setRewrite($, { status: 'busy', draft })
    startRewrite($, model, draft, true)
    return
  }
  if (surface === 'terminal') {
    $.ui.toast('Master prompt: type a draft in the prompt box first.')
    return
  }
  await setRewrite($, { status: 'compose', draft: '' })
}

/** A draft from the bar's field or `/master <draft>`. */
async function masterDraft($: EngineInterface, model: string, draft: string) {
  if (!draft.trim()) {
    $.ui.toast('Master prompt: type your draft first.')
    return
  }
  await setRewrite($, { status: 'busy', draft })
  startRewrite($, model, draft, false)
}

/** Sends the rewrite as your prompt: this press is your consent. */
async function send($: EngineInterface, text: string) {
  if (!text.trim()) return
  await setRewrite($, IDLE)
  await $.prompt.submit({ text, asUser: true, consent: 'Send the mastered prompt' })
}

async function copy($: EngineInterface, text: string, surface: Parameters<EngineInterface['ui']['copy']>[0]['surface']) {
  const r = await $.ui.copy({ text, surface })
  $.ui.toast(r.isCopied ? 'Mastered prompt copied: paste it into the prompt box.' : 'Could not copy the prompt here; use Edit to select it.')
}

async function undo($: EngineInterface) {
  const rw = await read($, rewrite)
  if (rw.status !== 'done') return
  await $.prompt.fill({ text: rw.original, mode: 'replace' })
  await setRewrite($, IDLE)
}

export const register: Register = (on, options) => {
  const model = typeof options?.model === 'string' && options.model ? options.model : 'opus'

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await $.command.register({
      name: 'master',
      description: 'Rewrite a draft into a stronger, more ambitious prompt to review before sending',
      argumentHint: '<your draft>',
    })
    await measureContext($)
    await refresh($)
    // Local reads only: no model calls. Keeps the countdowns and limits moving between turns.
    $.clock.every(TICK_MS, () => void refresh($).catch(() => {}))
    return result
  })

  // `/master <draft>`: the same rewrite, from any surface; the result waits in the bar.
  on('command.run', { command: 'master' }, async ($, e) => {
    const draft = e.args.trim()
    if (!draft) {
      await setRewrite($, { status: 'compose', draft: '' })
      return { text: 'Type your draft in the Master prompt field above the prompt box.', isTextDisplayOnly: true }
    }
    await masterDraft($, model, draft)
    return { text: 'Mastering your draft: it will wait above the prompt box for you to send, edit or copy.', isTextDisplayOnly: true }
  })

  // Every API response carries new usage figures: read them as each step ends, not only after the turn.
  let lastContext = 0
  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    void refresh($).catch(() => {})
    const now = await $.clock.now()
    if (now - lastContext > 3_000) {
      lastContext = now
      void measureContext($).catch(() => {})
    }
    return result
  })

  // Claude Code pushes its own figures after each turn and when a limit moves.
  on('session.measure', async ($, e, next) => {
    const prev = await read($, meters)
    const m = { ...toMeters(e.context, e.rateLimits, e.promptCache, await $.clock.now()), context: prev.context ?? contextPercent(e.context), contextTokens: prev.contextTokens ?? contextTokens(e.context) }
    if (!same(prev, m)) await update($, meters, () => m)
    if (e.changed.includes('context')) await measureContext($)
    return next(e)
  })

  // Sending the prompt retires the Undo button. Never blocks a submission.
  on('prompt.submit', async ($, e, next) => {
    const sent = await next(e)
    if ((await read($, rewrite)).status === 'done') await setRewrite($, IDLE)
    return sent
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const m = await read($, meters)
    await read($, tick) // redraws the countdowns every tick
    const now = await $.clock.now()
    const rw = await read($, rewrite)
    const cache = cacheLabel(m.cacheExpiresAt, now)
    const urgency = cacheUrgency(m.cacheExpiresAt === null ? 0 : m.cacheExpiresAt - now)

    const reset = (iso: string | undefined) => (untilShort(iso, now) ? `resets ${untilShort(iso, now)}` : '')
    const rings: { key: string; name: string; pct: number | null; detail: string; caption: string }[] = [
      { key: 'ctx', name: 'context', pct: m.context, detail: `of the context window used${m.contextTokens ? ` (${m.contextTokens.used.toLocaleString('en-US')} of ${m.contextTokens.of.toLocaleString('en-US')} tokens, as /context counts them)` : ''}`, caption: m.contextTokens ? `${kTokens(m.contextTokens.used)} / ${kTokens(m.contextTokens.of)}` : '' },
      { key: '5h', name: '5h', pct: m.fiveHour?.percentUsed ?? null, detail: `of your 5-hour usage limit used${resetsIn(m.fiveHour?.resetsAt, now)}`, caption: reset(m.fiveHour?.resetsAt) },
      { key: '7d', name: '7d', pct: m.sevenDay?.percentUsed ?? null, detail: `of your weekly (7-day) usage limit used${resetsIn(m.sevenDay?.resetsAt, now)}`, caption: reset(m.sevenDay?.resetsAt) },
    ]

    const busy = rw.status === 'busy'
    const term = e.surface === 'terminal'
    const { Box: PBox, Text: PText, Button: PButton, Input: PInput } = $.ui.resolve(e)
    /** The Master prompt panel: its own row under the meters while there is a draft or a rewrite to handle. */
    const panel =
      rw.status === 'compose' ? (
        <PBox key="panel" width="100%" flexDirection="column" gap={1}>
          <PText size="footnote" dimColor>✨ Type or paste the draft to master. The rewrite waits here for you to read before anything is sent.</PText>
          <PInput key="draft" rows={4} autoFocus placeholder="Your draft prompt…" value={rw.draft} submitLabel="✨ Master it"
            onSubmit={value => masterDraft($, model, value)} />
          <PBox flexDirection="row" gap={1}>
            <PButton key="cancel" label="Cancel" hotkey={term ? 'x' : undefined} onPress={() => setRewrite($, IDLE)} />
          </PBox>
        </PBox>
      ) : rw.status === 'review' ? (
        <PBox key="panel" width="100%" flexDirection="column" gap={1}>
          <PText size="footnote" color="claude">✨ Mastered prompt <PText dimColor tabular>{words(rw.original)}→{words(rw.rewritten)} words</PText></PText>
          <PText key="rewritten" wrap="wrap">{rw.rewritten}</PText>
          <PBox flexDirection="row" flexWrap="wrap" gap={1}>
            <PButton key="send" label="Send" variant="primary" hotkey={term ? 's' : undefined} onPress={() => send($, rw.rewritten)}>➤ Send</PButton>
            <PButton key="edit" label="Edit" hotkey={term ? 'e' : undefined} onPress={() => setRewrite($, { status: 'edit', original: rw.original, rewritten: rw.rewritten })}>✎ Edit</PButton>
            <PButton key="copy" label="Copy" hotkey={term ? 'c' : undefined} onPress={press => copy($, rw.rewritten, press.surface)}>⧉ Copy</PButton>
            <PButton key="discard" label="Discard" hotkey={term ? 'd' : undefined} onPress={() => setRewrite($, IDLE)}>✕ Discard</PButton>
          </PBox>
        </PBox>
      ) : rw.status === 'edit' ? (
        <PBox key="panel" width="100%" flexDirection="column" gap={1}>
          <PText size="footnote" color="claude">✎ Edit the mastered prompt, then send it</PText>
          <PInput key="edited" rows={8} autoFocus value={rw.rewritten} submitLabel="➤ Send" onSubmit={value => send($, value)} />
          <PBox flexDirection="row" gap={1}>
            <PButton key="back" label="Back" hotkey={term ? 'b' : undefined} onPress={() => setRewrite($, { status: 'review', original: rw.original, rewritten: rw.rewritten })}>← Back</PButton>
          </PBox>
        </PBox>
      ) : null
    const masterLabel = busy ? 'Mastering…' : rw.status === 'done' || rw.status === 'review' ? 'Again' : 'Master prompt'
    const showMaster = rw.status !== 'compose' && rw.status !== 'edit'
    /** A narrow window: drop captions and dividers, keep every number. */
    const compact = e.props.bodyColumns < 90
    if (e.surface === 'terminal') {
      const { Box, Text, Button, Progress } = $.ui.resolve(e)
      return (
        <Box flexDirection="row" flexWrap="wrap" columnGap={compact ? 1 : 2}>
          {rings.map(r => (
            <Text key={r.key}>
              <Text dimColor>{compact && r.key === 'ctx' ? 'ctx' : r.name} </Text>
              {compact ? null : <Text color={r.pct === null ? 'inactive' : tone(r.pct)}>{meter(r.pct ?? 0).on}</Text>}
              {compact ? null : <Text color="inactive">{meter(r.pct ?? 0).off}</Text>}
              {compact ? null : <Text> </Text>}
              <Text bold={r.pct !== null && r.pct >= 90} color={r.pct !== null && r.pct >= 90 ? 'error' : undefined}>{r.pct === null ? '–' : `${Math.round(r.pct)}%`}{r.pct !== null && r.pct >= 90 ? ' ⚠' : ''}</Text>
              {r.key !== 'ctx' && r.caption && e.props.bodyColumns >= 110 ? <Text dimColor> ↻{r.caption.replace('resets ', '')}</Text> : null}
            </Text>
          ))}
          <Text color="promptBorder">│</Text>
          <Text>
            <Text color={CACHE_TONE[urgency]}>{cache.isWarm ? '◆' : '◇'} {cache.text}</Text>
            {cache.isWarm && !compact ? <Text color={CACHE_TONE[urgency]}> {meter(((m.cacheExpiresAt ?? now) - now) / (m.cacheTtlMs ?? CACHE_TTL_MS) * 100).on}</Text> : null}
            {cache.isWarm && !compact ? <Text color="inactive">{meter(((m.cacheExpiresAt ?? now) - now) / (m.cacheTtlMs ?? CACHE_TTL_MS) * 100).off}</Text> : null}
            {urgency === 'expiring' ? <Text color="error" bold> expiring</Text> : null}
          </Text>
          <Text color="promptBorder">│</Text>
          {busy ? <Progress key="busy" label="Rewriting your draft…" color="claude" /> : null}
          {showMaster ? <Button key="master" label={masterLabel} variant="primary" hotkey="m" onPress={press => master($, model, press.surface)} /> : null}
          {rw.status === 'done' ? <Text key="done" color="success">✓ <Text dimColor>{words(rw.original)}→{words(rw.rewritten)} words</Text></Text> : null}
          {rw.status === 'done' ? <Button key="undo" label="↶ Undo" hotkey="u" onPress={() => undo($)} /> : null}
          {compact || busy || panel ? null : <Text key="hint" color="inactive">ctrl+x tab, then {rw.status === 'done' ? 'm / u' : 'm'}</Text>}
          {panel}
        </Box>
      )
    }

    const { Box, Text, Button, Svg, Progress } = $.ui.resolve(e)
    return (
      <Box flexDirection="row" flexWrap="wrap" columnGap={2} rowGap={1} alignItems="center"
        borderStyle="round" borderColor="promptBorder" paddingX={2} paddingY={1}>
        {rings.map(r => (
          <Box key={r.key} flexDirection="row" gap={1} alignItems="center">
            <Svg
              source={ringSvg(r.pct ?? 0, r.pct === null ? `${r.name}: no reading yet` : `${Math.round(r.pct)}% ${r.detail}`, r.pct === null ? '–' : `${Math.round(r.pct)}`)}
              alt={r.pct === null ? `${r.name}: no reading yet` : `${Math.round(r.pct)}% ${r.detail}`}
              isInteractive
              width={34}
              height={34}
            />
            <Box flexDirection="column">
              <Text size="footnote">
                <Text weight="semibold" tabular color={r.pct !== null && r.pct >= 90 ? 'error' : undefined}>{r.pct === null ? '–' : `${Math.round(r.pct)}%`}</Text>
                <Text dimColor hover={{ dimColor: false }}> {r.name}</Text>
                {r.pct !== null && r.pct >= 90 ? <Text color="error"> ⚠</Text> : null}
              </Text>
              {r.caption && !compact ? <Text size="caption" dimColor tabular hover={{ dimColor: false }}>{r.caption}</Text> : null}
            </Box>
          </Box>
        ))}
        {compact ? null : <Text key="div1" color="promptBorder">│</Text>}
        <Box key="cache" flexDirection="row" gap={1} alignItems="center">
          <Svg
            source={cacheSvg(m.cacheExpiresAt === null ? 0 : m.cacheExpiresAt - now, m.cacheTtlMs ?? CACHE_TTL_MS,
              cache.isWarm ? `Prompt cache warm: ${cache.text.replace('cache warm ', '')} left before it expires` : 'Prompt cache cold: the next request re-reads the conversation')}
            alt={cache.isWarm ? 'Prompt cache warm' : 'Prompt cache cold'}
            isInteractive
            width={34}
            height={34}
          />
          <Box flexDirection="column">
            <Text size="footnote" color={CACHE_TONE[urgency]}>{cache.text}</Text>
            {compact ? null : <Text size="caption" dimColor={urgency !== 'expiring'} color={urgency === 'expiring' ? 'error' : undefined}>{CACHE_CAPTION[urgency]}</Text>}
          </Box>
        </Box>
        <Box key="spacer" flexGrow={1} />
        {busy ? <Progress key="busy" label="Rewriting your draft…" color="claude" /> : null}
        {rw.status === 'done' ? (
          <Button key="undo" label="Undo" onPress={() => undo($)}>
            ↶ Undo <Text dimColor tabular>{words(rw.original)}→{words(rw.rewritten)} words</Text>
          </Button>
        ) : null}
        {showMaster ? (
          <Button key="master" label={masterLabel} variant="primary" onPress={press => master($, model, press.surface)}>
            ✨ {masterLabel}{compact || masterLabel === 'Again' ? '' : ' '}{compact || masterLabel === 'Again' ? null : <Text size="caption" dimColor>{model}</Text>}
          </Button>
        ) : null}
        {panel}
      </Box>
    )
  })
}
