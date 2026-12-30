import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { expect, mock, test } from 'claude-code/testing'

import { DEFAULT_PREFS, priceOf, readCommand, readPrefs, smartOf } from './look'

const MIN = 60_000
const HOUR = 60 * MIN
// A Tuesday at noon and the Saturday after it, in this computer's own time zone.
const TUESDAY_NOON = new Date(2026, 11, 29, 12, 0).getTime()
const SATURDAY_NOON = new Date(2027, 0, 2, 12, 0).getTime()
const LONG = 400_000
const SURFACES = ['terminal', 'desktop'] as const

const BAND = {
  plugin: 'pifagor-cache-warmer',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isFocused: false, isWorking: false, maxRows: 4, bodyColumns: 140, scroll: { offset: 0, bodyRows: 4 }, view: {} },
} as const
const PANEL = {
  plugin: 'pifagor-cache-warmer',
  component: 'Pane',
  requestId: 'keepwarm',
  props: { title: 'Прогрев кэша', isFocused: true, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 28 }, view: {} },
} as const

// What stands for Claude Code beneath the mod: a subscription with an hour of cache.
function world(on: On, now: number, context = LONG, stored: Record<string, unknown> = {}) {
  const seen = { forks: 0, opened: [] as unknown[], closed: 0, prompts: 0, config: [] as unknown[], logs: [] as string[] }
  const clock = mock.clock(on, { now })
  mock.store(on, stored)
  mock.env(on, {})
  on('command.register', () => ({ value: { command: 'keepwarm' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.attach', (_, e) => ({ clientId: e.clientId }))
  on('session.id', () => ({ value: 'test-session' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('session.usage', () => ({ value: { startedAt: now, context: { tokens: context, window: 1_000_000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 10 }] } }))
  on('settings.read', () => ({ value: {} }))
  let pane: { id: string; title: string } | undefined
  on('ui.panes', () => ({ value: pane ? [{ ...pane, isShown: true, isFocused: false, isPlaced: true }] : [] }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', (_, e) => {
    seen.logs.push(JSON.stringify(e))
    return { value: undefined }
  })
  on('ui.open', (_, e) => {
    seen.opened.push(e)
    pane = { id: e.id, title: e.title ?? '' }
    return { value: { isPlaced: true } }
  })
  on('ui.close', () => {
    seen.closed++
    pane = undefined
    return { value: undefined }
  })
  on('config.set', (_, e) => {
    seen.config.push(e)
    return { value: e.value }
  })
  on('prompt.submit', (_, e) => {
    seen.prompts++
    return { text: e.text }
  })
  on('tool.call', () => ({ deny: 'нет такого инструмента' }))
  on('model.fork', () => {
    seen.forks++
    return { value: { isAnswered: true, text: 'ok', usage: { input_tokens: 5, output_tokens: 1, cache_read_input_tokens: context, cache_creation_input_tokens: 0 } } }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: 'ок', toolUses: [], stopReason: 'end_turn', usage: { input_tokens: 5, output_tokens: 5, cache_read_input_tokens: context, cache_creation_input_tokens: 0, model: 'test' } }
  })
  return { clock, seen }
}

async function start($: Engine) {
  await $.session.start({ cwd: '/', surface: null, isInteractive: true })
}

// A message of the person's, answered.
async function talk($: Engine, turnId: string) {
  const step = $.turn.step({ turnId, index: 0, model: 'test', messageCount: 2 })
  for await (const _ of step) void _
  await $.turn.complete({ turnId, answer: 'ок', durationMs: 1000, isAborted: false, reason: 'answer', usage: { input_tokens: 5, output_tokens: 5, cache_read_input_tokens: LONG, cache_creation_input_tokens: 0, model: 'test' } })
}

function command($: Engine, args: string) {
  return $.command.run({ command: 'keepwarm', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })
}

async function shown(ui: { findAll: (q: { type: 'Text' }) => Promise<{ text: string }[]> }) {
  return (await ui.findAll({ type: 'Text' })).map(t => t.text).join(' | ')
}

test('команда понимает русские и английские слова', () => {
  const now = TUESDAY_NOON
  expect(readCommand('', now)).toEqual({ kind: 'status' })
  expect(readCommand('Вкл', now)).toEqual({ kind: 'on', stopAt: 0 })
  expect(readCommand('3ч', now)).toEqual({ kind: 'on', stopAt: now + 3 * HOUR })
  expect(readCommand('вкл 90 мин', now)).toEqual({ kind: 'on', stopAt: now + 90 * MIN })
  expect(readCommand('1,5 часа', now)).toEqual({ kind: 'on', stopAt: now + 1.5 * HOUR })
  expect(readCommand('до 18:00', now)).toEqual({ kind: 'on', stopAt: now + 6 * HOUR })
  expect(readCommand('on until 11:00', now)).toEqual({ kind: 'on', stopAt: now + 23 * HOUR })
  expect(readCommand('стоп', now)).toEqual({ kind: 'off' })
  expect(readCommand('без срока', now)).toEqual({ kind: 'on', stopAt: 0 })
  expect(readCommand('20ч', now)).toEqual({ kind: 'on', stopAt: now + 20 * HOUR })
  expect(readCommand('авто', now)).toEqual({ kind: 'smart' })
  expect(readCommand('настройки', now)).toEqual({ kind: 'panel' })
  expect(readCommand('до 25:00', now)).toEqual({ kind: 'unknown' })
  expect(readCommand('абв', now)).toEqual({ kind: 'unknown' })
})

test('умный режим выбирает, когда греть', () => {
  const s = { choice: 'default' as const, lastUse: TUESDAY_NOON, contextTokens: LONG, isNextVisible: false, now: TUESDAY_NOON + 52 * MIN, pingEvery: 52 * MIN }
  expect(smartOf(DEFAULT_PREFS, s)).toBe('ready')
  expect(smartOf({ ...DEFAULT_PREFS, smart: false }, s)).toBe('off')
  expect(smartOf({ ...DEFAULT_PREFS, smart: false }, { ...s, choice: 'auto' })).toBe('ready')
  expect(smartOf(DEFAULT_PREFS, { ...s, choice: 'off' })).toBe('off')
  expect(smartOf({ ...DEFAULT_PREFS, smartMin: 500_000 }, s)).toBe('short')
  expect(smartOf(DEFAULT_PREFS, { ...s, contextTokens: 90_000 })).toBe('short')
  expect(smartOf(DEFAULT_PREFS, { ...s, isNextVisible: true })).toBe('start')
  expect(smartOf(DEFAULT_PREFS, { ...s, lastUse: SATURDAY_NOON, now: SATURDAY_NOON })).toBe('hours')
  expect(smartOf({ ...DEFAULT_PREFS, smartHours: 'days' }, { ...s, lastUse: SATURDAY_NOON, now: SATURDAY_NOON })).toBe('ready')
  const late = TUESDAY_NOON + 10 * HOUR
  expect(smartOf(DEFAULT_PREFS, { ...s, lastUse: late, now: late })).toBe('hours')
  expect(smartOf(DEFAULT_PREFS, { ...s, now: TUESDAY_NOON + 157 * MIN })).toBe('spent')
})

test('настройки прошлой версии читаются, лишние значения отбрасываются', () => {
  expect(readPrefs({ design: 'dots', smart: false, smartHours: 'days', smartPings: 3 })).toEqual({ ...DEFAULT_PREFS, design: 'dots', smart: false, smartHours: 'days', smartPings: 3 })
  expect(readPrefs({ leadMin: 7, timerHours: 99, onMode: 'x', smartMin: 1 })).toEqual({ ...DEFAULT_PREFS, timerHours: 24 })
  expect(priceOf(3)).toBe('Цена: до 3 пингов, это 16% от повторной записи кэша.')
  expect(priceOf(23)).toContain('Невыгодно')
})

test('умный режим шлёт два пинга за перерыв и считает возврат', async ($, on) => {
  const { clock, seen } = world(on, TUESDAY_NOON)
  await start($)
  await talk($, 't1')
  await clock.advance(50 * MIN)
  expect(seen.forks).toBe(0)
  await clock.advance(5 * MIN)
  expect(seen.forks).toBe(1)
  await clock.advance(55 * MIN)
  expect(seen.forks).toBe(2)
  await talk($, 't2')
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  // Two pings read 400 thousand tokens each at a tenth; the return saved writing them at double price.
  expect(await shown(ui)).toContain('2, потрачено 80 тыс.')
  expect(await shown(ui)).toContain('1, сбережено 760 тыс.')
  expect(await shown(ui)).toContain('+680 тыс.')
  await ui.unmount()
  await clock.advance(10 * HOUR)
  expect(seen.forks).toBe(4)
  expect(seen.prompts).toBe(0)
})

test('короткий диалог умный режим не греет', async ($, on) => {
  const { clock, seen } = world(on, TUESDAY_NOON, 90_000)
  await start($)
  await talk($, 't1')
  await clock.advance(3 * HOUR)
  expect(seen.forks).toBe(0)
})

test('кнопка в строке включает и выключает, статус всегда совпадает с режимом', async ($, on) => {
  const { clock, seen } = world(on, TUESDAY_NOON, 90_000)
  await start($)
  await talk($, 't1')
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await shown(ui)).toContain(surface === 'terminal' ? 'авто: диалог короткий' : 'греем до 15:00')
    expect((await ui.find({ key: 'toggle' }))?.text).toContain('Выключить')
    await ui.press({ key: 'toggle' })
    expect(await shown(ui)).toContain('прогрев выключен')
    expect(await shown(ui)).not.toContain('пинг в')
    expect((await ui.find({ key: 'toggle' }))?.text).toContain('Включить')
    await ui.press({ key: 'toggle' })
    expect(await shown(ui)).toContain('греем до 15:00')
    // «Включить» brings back the mode picked last.
    await command($, 'авто')
    await ui.press({ key: 'toggle' })
    await ui.press({ key: 'toggle' })
    expect(await shown(ui)).toContain('авто: диалог короткий')
    await ui.unmount()
    const panel = await $.ui.mount({ ...PANEL, surface })
    await panel.press({ key: 'mode-timer' })
    await panel.unmount()
  }
  await command($, '3ч')
  await clock.advance(5 * HOUR)
  expect(seen.forks).toBe(3)
})

test('остановленную вручную сессию умный режим не трогает', async ($, on) => {
  const { clock, seen } = world(on, TUESDAY_NOON)
  await start($)
  await talk($, 't1')
  await command($, 'выкл')
  await clock.advance(3 * HOUR)
  expect(seen.forks).toBe(0)
})

test('строка на любой ширине рисуется, узкая прячет лишнее', async ($, on) => {
  world(on, TUESDAY_NOON)
  await start($)
  await talk($, 't1')
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    for (const bodyColumns of [30, 50, 70, 100, 200]) {
      const ui = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, bodyColumns } })
      expect(await shown(ui)).toContain('1 ч')
      expect(Boolean(await ui.find({ key: 'settings' }))).toBe(bodyColumns >= 56)
      await ui.unmount()
    }
  }
})

test('в панели всегда выбран ровно один режим', async ($, on) => {
  world(on, TUESDAY_NOON)
  await start($)
  await talk($, 't1')
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANEL, surface })
    const chosen = async () => (await ui.findAll({ type: 'Button', text: /^✓/ })).map(b => b.key)
    for (const [mode, says] of [
      ['off', 'Не греет. Кэш остынет в 13:00'],
      ['auto', 'Сейчас греет. Не вернётесь: 2 пинга, и кэш остынет в 14:44'],
      ['timer', 'Греет до 15:00, потом вернётся в «Авто»'],
      ['open', 'остановится после 20 пингов подряд'],
    ] as const) {
      await ui.press({ key: `mode-${mode}` })
      expect(await chosen()).toEqual([`mode-${mode}`])
      expect(await shown(ui)).toContain(says)
      expect(Boolean(await ui.find({ key: 'hours' }))).toBe(mode === 'timer')
    }
    await ui.press({ key: 'mode-off' })
    expect(await shown(ui)).toContain('не будет')
    await ui.press({ key: 'mode-timer' })
    expect(await shown(ui)).toContain('Греет до 15:00, потом выключится')
    await ui.press({ key: 'mode-auto' })
    await ui.unmount()
  }
})

test('время меняется плюсом, минусом и из списка до 24 часов', async ($, on) => {
  const { clock } = world(on, TUESDAY_NOON)
  await start($)
  await talk($, 't1')
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANEL, surface })
    const hours = async () => (await ui.find({ key: 'hours' }))?.props['value']
    await ui.press({ key: 'mode-timer' })
    expect(await hours()).toBe('3')
    await ui.press({ key: 'hours-less' })
    await ui.press({ key: 'hours-less' })
    expect(await hours()).toBe('1')
    expect(await shown(ui)).toContain('Греет до 13:00')
    await ui.press({ key: 'hours-less' })
    expect(await hours()).toBe('1')
    await ui.press({ key: 'hours-more' })
    expect(await hours()).toBe('2')
    await ui.select({ key: 'hours', value: '20' })
    expect(await hours()).toBe('20')
    expect(await shown(ui)).toContain('Греет до 08:00')
    expect(await shown(ui)).toContain('Невыгодно')
    await ui.select({ key: 'hours', value: '3' })
    await ui.unmount()
  }
  // The number is the hours still ahead, so it goes down with the time beside it.
  await clock.advance(70 * MIN)
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  expect((await ui.find({ key: 'hours' }))?.props).toMatchObject({ value: '2' })
  expect(await shown(ui)).toContain('Греет до 15:00')
  await ui.unmount()
})

test('пинг уходит за выбранное число минут', async ($, on) => {
  const { clock, seen } = world(on, TUESDAY_NOON)
  await start($)
  await talk($, 't1')
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  expect(await shown(ui)).toContain('в 12:52')
  await ui.select({ key: 'lead', value: '20' })
  expect(await shown(ui)).toContain('в 12:40')
  await ui.unmount()
  await clock.advance(39 * MIN)
  expect(seen.forks).toBe(0)
  await clock.advance(2 * MIN)
  expect(seen.forks).toBe(1)
})

test('панель меняет вид, цвета и правила «Авто»', async ($, on) => {
  const { seen } = world(on, TUESDAY_NOON)
  await start($)
  await talk($, 't1')
  for (const surface of SURFACES) {
    const band = await $.ui.mount({ ...BAND, surface })
    const ui = await $.ui.mount({ ...PANEL, surface })
    expect(await shown(ui)).toContain('Кэш горячий')
    await ui.press({ key: 'design-dots' })
    expect(await shown(band)).toContain('●●●')
    await ui.press({ key: 'design-mini' })
    expect(await shown(band)).not.toContain('●●●')
    await ui.press({ key: 'design-blocks' })
    expect(await shown(band)).toContain('▰▰▰')
    await ui.press({ key: 'palette-heat' })
    expect((await ui.find({ key: 'design-blocks' }))?.text).toContain('Блоки ✓')
    expect((await ui.find({ key: 'palette-heat' }))?.text).toContain('Выбрано')
    await ui.select({ key: 'smart-hours', value: 'days' })
    await ui.select({ key: 'smart-pings', value: '5' })
    expect((await ui.find({ key: 'smart-hours' }))?.props).toMatchObject({ value: 'days' })
    expect((await ui.find({ key: 'smart-pings' }))?.props).toMatchObject({ value: '5' })
    await ui.select({ key: 'smart-min', value: '500000' })
    expect(await shown(ui)).toContain('в диалоге 400 тыс., а нужно от 500 тыс.')
    await ui.select({ key: 'smart-min', value: '200000' })
    await ui.press({ key: 'switch-smart' })
    expect(await shown(band)).toContain('прогрев выключен')
    await ui.press({ key: 'switch-smart' })
    expect(await shown(band)).toContain('авто: греет')
    await ui.press({ key: 'switch-title' })
    await ui.unmount()
    await band.unmount()
  }
  expect(seen.config[0]).toMatchObject({ key: 'pifagor-cache-warmer.title_mark', value: false })
})

test('виджет открывается в приложении сам и рисуется без кнопок', async ($, on) => {
  const { clock, seen } = world(on, TUESDAY_NOON)
  await start($)
  await clock.settle()
  expect(seen.logs).toEqual([])
  expect(seen.opened[0]).toMatchObject({ id: 'keepwarm', placement: 'widget' })
  await talk($, 't1')
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop', props: { ...PANEL.props, placement: 'widget' } })
  expect(await shown(ui)).toContain('авто: греет')
  expect(await ui.findAll({ type: 'Button' })).toHaveLength(0)
  await ui.unmount()
})

test('кнопка настроек открывает и закрывает, закрытое само не возвращается', async ($, on) => {
  const { clock, seen } = world(on, TUESDAY_NOON)
  await start($)
  await clock.settle()
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const label = async () => (await band.find({ key: 'settings' }))?.text
  await band.press({ key: 'settings' })
  expect(seen.opened).toHaveLength(2)
  expect(seen.opened[1]).toMatchObject({ id: 'keepwarm', focus: true })
  expect(await label()).toContain('Закрыть')
  await band.press({ key: 'settings' })
  expect(await label()).toContain('Настройки')
  await $.session.attach({ surface: 'desktop', clientId: 'c1' })
  await clock.settle()
  expect(seen.opened).toHaveLength(2)
  await band.press({ key: 'settings' })
  expect(seen.opened).toHaveLength(3)
  await band.unmount()
})
