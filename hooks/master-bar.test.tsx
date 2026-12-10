import { expect, mock, test } from 'claude-code/testing'
import type { On, SessionUsage } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { meter, ringSvg } from './register'

const T0 = 1_800_000_000_000

const BAND = {
  plugin: 'master-bar',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 9 },
    view: {},
  },
} as const

const SURFACES = ['terminal', 'desktop'] as const

function usage(over: Partial<SessionUsage> = {}): SessionUsage {
  return {
    startedAt: T0,
    context: { window: 200_000, tokens: 84_000, percent: 42 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 63.5, resetsAt: new Date(T0 + 2 * 3_600_000).toISOString() },
      { kind: 'seven_day', percentUsed: 91 },
    ],
    promptCache: { isWarm: true, expiresAt: T0 + 37 * 60_000, ttl: '1h' },
    ...over,
  }
}

/** Stands in for the engine: Claude Code's figures, a prompt box, and a model that counts its calls. */
/**
 * `appBox`: the Desktop app, which draws its own prompt box: a plugin reads it empty and cannot fill it.
 */
function world(on: On, u: SessionUsage | ((args: { breakdown?: string }) => SessionUsage), reply = 'MASTERED PROMPT', whileThinking?: () => void, gate?: { promise: Promise<void> }, opts: { appBox?: boolean } = {}) {
  const clock = mock.clock(on, { now: T0 })
  const box = { text: '', cursor: 0 }
  const calls: { system?: string; prompt: string; model: string }[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }) as never)
  on('session.measure', (_, e) => ({ changed: e.changed }) as never)
  on('session.usage', (_, e) => ({ value: typeof u === 'function' ? u(e as { breakdown?: string }) : u }) as never)
  on('prompt.read', () => ({ value: opts.appBox ? { text: '', cursor: 0 } : { ...box } }))
  on('prompt.fill', (_, e) => {
    if (opts.appBox) return { isFilled: false, refusal: 'no_composer', text: '', cursor: 0 } as never
    box.text = e.text
    box.cursor = e.text.length
    return { isFilled: true, text: box.text, cursor: box.cursor }
  })
  const sent: { text: string; asUser?: boolean }[] = []
  on('prompt.submit', (_, e) => {
    sent.push({ text: e.text, asUser: (e.origin as { asUser?: boolean } | undefined)?.asUser })
    return { text: e.text } as never
  })
  const copied: string[] = []
  on('ui.copy', (_, e) => {
    copied.push(e.text)
    return { value: { isCopied: true } } as never
  })
  on('command.register', (_, e) => ({ value: { command: (e as { name: string }).name } }) as never)
  on('model.complete', async (_, e) => {
    calls.push({ system: e.system, prompt: e.prompt, model: e.model })
    whileThinking?.()
    await gate?.promise
    return {
      value: {
        isAnswered: true,
        text: reply,
        model: e.model,
        usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      },
    } as never
  })
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text?: unknown }).text))
    return { value: undefined } as never
  })
  return { clock, box, calls, toasts, sent, copied }
}

const start = ($: Engine, surface: 'terminal' | 'desktop') =>
  $.session.start({ cwd: '/', surface, isInteractive: true } as never)

test('rings, cache and button are drawn from Claude Code numbers, with no model call', async ($, on) => {
  const { calls } = world(on, usage())
  for (const surface of SURFACES) {
    await start($, surface)
    const ui = await $.ui.mount({ ...BAND, surface })
    const all = (await ui.findAll({ type: 'Text' })).map(t => t.text).join(' | ')
    expect(all).toContain('42%')
    expect(all).toContain('64%') // 63.5 rounds
    expect(all).toContain('91%')
    expect(all).toContain('cache warm 37m')
    expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()
    expect(await ui.find({ type: 'Button', key: 'undo' })).toBeUndefined()
    if (surface === 'desktop') {
      const svgs = await ui.findAll({ type: 'Svg' })
      expect(svgs).toHaveLength(4) // three rings and the cache's
      expect(String(svgs[0]?.props.alt)).toContain('84,000 of 200,000 tokens')
      expect(String(svgs[1]?.props.alt)).toContain('of your 5-hour usage limit used, resets in 2h 0m')
    }
    await ui.unmount()
  }
  expect(calls).toHaveLength(0)
})

test('the cache counts down and goes cold an hour after the last request', async ($, on) => {
  const { clock } = world(on, usage({ promptCache: { isWarm: true, expiresAt: T0 + 60 * 60_000, ttl: '1h' } }))
  await start($, 'terminal')
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /cache/ }))?.text).toContain('cache warm 60m')
  await clock.advance(45 * 60_000)
  expect((await ui.find({ type: 'Text', text: /cache/ }))?.text).toContain('cache warm 15m')
  await clock.advance(16 * 60_000)
  expect((await ui.find({ type: 'Text', text: /cache/ }))?.text).toContain('cache cold')
  await ui.unmount()
})

test('context matches the Context panel (the /context estimate), measured locally', async ($, on) => {
  const asked: { breakdown?: string }[] = []
  const u = usage({ context: { window: 1_000_000, tokens: 70_000, percent: 7 } })
  const { calls } = world(on, args => {
    asked.push(args)
    return args.breakdown === 'summary' ? { ...u, context: { ...u.context, breakdown: { percentage: 17 } as never } } : u
  })
  await start($, 'desktop')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const all = (await ui.findAll({ type: 'Text' })).map(t => t.text).join(' | ')
  expect(all).toContain('17%')
  expect(all).not.toMatch(/(^|[^0-9])7%/)
  expect(asked.some(a => a.breakdown === 'summary')).toBe(true)
  expect(asked.some(a => a.breakdown === 'full')).toBe(false)
  expect(calls).toHaveLength(0)
  await ui.unmount()
})

test('the cache never reads more than its hour, and under a minute reads <1m', async ($, on) => {
  // The last request went out at T0; 30 seconds later the old rounding read 61m.
  const { clock } = world(on, usage({ promptCache: { isWarm: true, expiresAt: T0 + 60 * 60_000, ttl: '1h' } }))
  await clock.advance(30_000)
  await start($, 'desktop')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /cache/ }))?.text).toContain('cache warm 59m')
  await clock.advance(59 * 60_000)
  expect((await ui.find({ type: 'Text', text: /cache/ }))?.text).toContain('cache warm <1m')
  await clock.advance(31_000)
  expect((await ui.find({ type: 'Text', text: /cache/ }))?.text).toContain('cache cold')
  await ui.unmount()
})

test('the cache shifts color as it cools', async ($, on) => {
  const { clock } = world(on, usage({ promptCache: { isWarm: true, expiresAt: T0 + 20 * 60_000, ttl: '1h' } }))
  await start($, 'desktop')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const cacheText = async () => (await ui.find({ type: 'Text', text: /cache warm|cache cold/ }))?.props.color
  expect(await cacheText()).toBe('claude')
  await clock.advance(6 * 60_000)
  expect(await cacheText()).toBe('warning')
  await clock.advance(10 * 60_000)
  expect(await cacheText()).toBe('error')
  expect(await ui.find({ type: 'Text', text: 'expiring soon' })).toBeDefined()
  await clock.advance(5 * 60_000)
  expect(await cacheText()).toBe('suggestion')
  await ui.unmount()
})

test('a limit at 90% or more is flagged', async ($, on) => {
  world(on, usage())
  for (const surface of SURFACES) {
    await start($, surface)
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /⚠/ })).toBeDefined()
    await ui.unmount()
  }
  expect(ringSvg(91)).toContain('stroke-opacity')
  expect(ringSvg(58)).not.toContain('stroke-opacity')
})

test('the terminal draws a five-cell meter', () => {
  expect(meter(0)).toEqual({ on: '', off: '▱▱▱▱▱' })
  expect(meter(58)).toEqual({ on: '▰▰▰', off: '▱▱' })
  expect(meter(100)).toEqual({ on: '▰▰▰▰▰', off: '' })
})

test('a narrow window keeps every number and drops the extras', async ($, on) => {
  world(on, usage())
  for (const surface of SURFACES) {
    await start($, surface)
    const ui = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, bodyColumns: 60 } })
    const all = (await ui.findAll({ type: 'Text' })).map(t => t.text).join(' | ')
    for (const n of ['42%', '64%', '91%', 'cache warm 37m']) expect(all).toContain(n)
    expect(all).not.toContain('resets')
    expect(all).not.toContain('▰')
    expect(all).not.toContain('prompt cache')
    await ui.unmount()
  }
})

test('the terminal says how to reach the buttons from the keyboard', async ($, on) => {
  world(on, usage())
  await start($, 'terminal')
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /ctrl\+x tab/ }))?.text).toBe('ctrl+x tab, then m')
  await ui.unmount()
})

test('each ring fills only its share', async () => {
  expect(ringSvg(0)).not.toContain('<path')
  expect(ringSvg(58)).toMatch(/A 8 8 0 1 1 /)
  expect(ringSvg(25)).toMatch(/A 8 8 0 0 1 19\.00 11\.00/)
  expect(ringSvg(58)).toContain('<animate attributeName="stroke-dashoffset"')
  expect(ringSvg(58)).toContain('fill="freeze"')
})

test('cold before the first response, and no limits off a subscription', async ($, on) => {
  world(on, usage({ promptCache: undefined, rateLimits: [], context: { window: 200_000 } }))
  await start($, 'desktop')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const all = (await ui.findAll({ type: 'Text' })).map(t => t.text).join(' | ')
  expect(all).toContain('cache cold')
  expect(all).toContain('–')
  await ui.unmount()
})

test('session.measure pushes new figures into the bar', async ($, on) => {
  let estimate = 42
  world(on, args => {
    const u = usage()
    return args.breakdown === 'summary' ? { ...u, context: { ...u.context, breakdown: { percentage: estimate } as never } } : u
  })
  await start($, 'terminal')
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  estimate = 90
  await $.session.measure({
    context: { window: 200_000, tokens: 180_000, percent: 90 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 70 }, { kind: 'seven_day', percentUsed: 92 }],
    promptCache: { isWarm: true, expiresAt: T0 + 59 * 60_000, ttl: '1h' },
    changed: ['context', 'rateLimits', 'promptCache'],
  } as never)
  const all = (await ui.findAll({ type: 'Text' })).map(t => t.text).join(' | ')
  expect(all).toContain('90%')
  expect(all).toContain('70%')
  expect(all).toContain('cache warm 59m')
  await ui.unmount()
})

test('Master prompt rewrites the draft into the box, once per press, and Undo restores it', async ($, on) => {
  const { box, calls, clock } = world(on, usage())
  for (const surface of SURFACES) {
    calls.length = 0
    await start($, surface)
    box.text = 'fix the login bug'
    const ui = await $.ui.mount({ ...BAND, surface })
    await ui.press({ key: 'master' })
    await clock.settle()
    expect(calls).toHaveLength(1)
    expect(calls[0]?.prompt).toBe('fix the login bug')
    expect(calls[0]?.model).toBe('opus')
    expect(calls[0]?.system).toContain('stronger, more ambitious prompt')
    expect(box.text).toBe('MASTERED PROMPT')
    expect(await ui.find({ type: 'Button', key: 'undo' })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /4→2 words/ }))).toBeDefined()
    await ui.press({ key: 'undo' })
    expect(box.text).toBe('fix the login bug')
    expect(await ui.find({ type: 'Button', key: 'undo' })).toBeUndefined()
    expect(calls).toHaveLength(1)
    await ui.unmount()
  }
})

test('a spinner shows while the draft is being rewritten', async ($, on) => {
  let release = () => {}
  const gate = { promise: Promise.resolve() }
  const { box, clock } = world(on, usage(), 'MASTERED PROMPT', undefined, gate)
  for (const surface of SURFACES) {
    gate.promise = new Promise<void>(r => (release = r))
    await start($, surface)
    box.text = 'add dark mode'
    const ui = await $.ui.mount({ ...BAND, surface })
    await ui.press({ key: 'master' })
    await clock.settle()
    // A surface that does not draw Progress gets its label as text instead.
    const spinner = async () => (await ui.find({ type: 'Progress' })) ?? (await ui.find({ type: 'Text', text: /Rewriting your draft/ }))
    expect(await spinner()).toBeDefined()
    expect((await ui.find({ type: 'Button', key: 'master' }))?.props.label).toBe('Mastering…')
    release()
    await clock.settle()
    expect(await spinner()).toBeUndefined()
    expect(box.text).toBe('MASTERED PROMPT')
    await ui.press({ key: 'undo' }) // back to idle for the next surface
    await ui.unmount()
  }
})

test('in the terminal an empty draft makes no model call', async ($, on) => {
  const { calls, box, toasts, clock } = world(on, usage())
  await start($, 'terminal')
  box.text = '   '
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.press({ key: 'master' })
  await clock.settle()
  expect(calls).toHaveLength(0)
  expect(box.text).toBe('   ')
  expect(toasts.join()).toContain('type a draft')
  await ui.unmount()
})

test('a draft edited while rewriting is left alone, the rewrite kept in the bar', async ($, on) => {
  const { calls, box, toasts, clock } = world(on, usage(), 'MASTERED PROMPT', () => {
    box.text = 'fix the login bug, and the logout one'
  })
  await start($, 'terminal')
  box.text = 'fix the login bug'
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.press({ key: 'master' })
  await clock.settle()
  expect(calls).toHaveLength(1)
  expect(box.text).toBe('fix the login bug, and the logout one')
  expect(toasts.join()).toContain('kept in the bar')
  expect(await ui.find({ type: 'Text', text: 'MASTERED PROMPT' })).toBeDefined()
  await ui.unmount()
})

test('the model option picks the model', { options: { model: 'sonnet' } }, async ($, on) => {
  const { calls, box, clock } = world(on, usage())
  await start($, 'desktop')
  box.text = 'write a README'
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'sonnet' })).toBeDefined() // the button names its model
  await ui.press({ key: 'master' })
  await clock.settle()
  expect(calls[0]?.model).toBe('sonnet')
  await ui.unmount()
})

test('Desktop app: the bar takes the draft, masters it, and Send sends it as yours', async ($, on) => {
  const { calls, clock, sent } = world(on, usage(), 'Fix the login bug end to end, with a regression test.', undefined, undefined, { appBox: true })
  await start($, 'desktop')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'master' })
  await clock.settle()
  expect(calls).toHaveLength(0) // the app's box reads empty: no call, the field opens instead
  expect(await ui.find({ type: 'Input', key: 'draft' })).toBeDefined()
  await ui.input({ key: 'draft', text: 'fix the login bug' })
  await clock.settle()
  expect(calls).toHaveLength(1)
  expect(calls[0]?.prompt).toBe('fix the login bug')
  expect(await ui.find({ type: 'Text', text: 'Fix the login bug end to end, with a regression test.' })).toBeDefined()
  expect(sent).toHaveLength(0) // nothing is sent until you press Send
  await ui.press({ key: 'send' })
  expect(sent).toEqual([{ text: 'Fix the login bug end to end, with a regression test.', asUser: true }])
  expect(await ui.find({ type: 'Button', key: 'send' })).toBeUndefined()
  await ui.unmount()
})

test('Desktop app: Edit changes the rewrite before sending; Copy and Discard work', async ($, on) => {
  const { clock, sent, copied } = world(on, usage(), 'MASTERED PROMPT', undefined, undefined, { appBox: true })
  await start($, 'desktop')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'master' })
  await ui.input({ key: 'draft', text: 'add dark mode' })
  await clock.settle()
  await ui.press({ key: 'copy' })
  expect(copied).toEqual(['MASTERED PROMPT'])
  await ui.press({ key: 'edit' })
  expect((await ui.find({ type: 'Input', key: 'edited' }))?.props.value).toBe('MASTERED PROMPT')
  await ui.input({ key: 'edited', text: 'MASTERED PROMPT, in under a day' })
  expect(sent.map(s => s.text)).toEqual(['MASTERED PROMPT, in under a day'])
  await ui.press({ key: 'master' })
  await ui.input({ key: 'draft', text: 'another' })
  await clock.settle()
  await ui.press({ key: 'discard' })
  expect(await ui.find({ type: 'Button', key: 'send' })).toBeUndefined()
  expect(sent).toHaveLength(1)
  await ui.unmount()
})

test('/master <draft> rewrites from any surface and waits in the bar', async ($, on) => {
  const { calls, clock, sent } = world(on, usage(), 'MASTERED PROMPT', undefined, undefined, { appBox: true })
  await start($, 'desktop')
  const out = await $.command.run({ command: 'master', args: 'make the tests faster' } as never)
  expect(out.text).toContain('Mastering your draft')
  await clock.settle()
  expect(calls[0]?.prompt).toBe('make the tests faster')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'MASTERED PROMPT' })).toBeDefined()
  await ui.press({ key: 'send' })
  expect(sent[0]?.text).toBe('MASTERED PROMPT')
  await ui.unmount()
})

test('a failed rewrite says why and keeps the draft', async ($, on) => {
  const { clock, toasts } = world(on, usage(), '', undefined, undefined, { appBox: true })
  await start($, 'desktop')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'master' })
  await ui.input({ key: 'draft', text: 'keep me' })
  await clock.settle()
  expect(toasts.join()).toContain('empty reply')
  expect((await ui.find({ type: 'Input', key: 'draft' }))?.props.value).toBe('keep me')
  await ui.unmount()
})

test('usage limits refresh within five seconds, with no model call', async ($, on) => {
  let pct = 40
  const { clock, calls } = world(on, () => usage({ rateLimits: [{ kind: 'five_hour', percentUsed: pct }, { kind: 'seven_day', percentUsed: 10 }] }))
  await start($, 'terminal')
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.findAll({ type: 'Text' })).map(x => x.text).join()).toContain('40%')
  pct = 47
  await clock.advance(5_000)
  expect((await ui.findAll({ type: 'Text' })).map(x => x.text).join()).toContain('47%')
  expect(calls).toHaveLength(0)
  await ui.unmount()
})
