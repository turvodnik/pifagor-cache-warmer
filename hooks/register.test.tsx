import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { expect, mock, test } from 'claude-code/testing'

import { DEFAULT_PREFS, priceOf, readCommand, readOwn, readPrefs, shareTexts, smartOf, TITLE_MARKS, titleMarkOf } from './look'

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
  const seen = { forks: 0, opened: [] as unknown[], closed: 0, prompts: 0, config: [] as unknown[], logs: [] as string[], title: 'Диалог', titleBy: 'auto-generated title' }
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
  const panes = new Map<string, string>()
  on('ui.panes', () => ({ value: [...panes].map(([id, title]) => ({ id, title, isShown: true, isFocused: false, isPlaced: true })) }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', (_, e) => {
    seen.logs.push(JSON.stringify(e))
    return { value: undefined }
  })
  on('ui.open', (_, e) => {
    seen.opened.push(e)
    panes.set(e.id, e.title ?? '')
    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    seen.closed++
    panes.delete(e.id)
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
  on('tool.call', (_, e) => {
    const { tool, title } = e as { tool: string; title?: string }
    if (tool.endsWith('get_session')) {
      const text = JSON.stringify({ title: seen.title, label: `"${seen.title}" (${seen.titleBy})` })
      return { result: text, text }
    }
    if (!tool.endsWith('set_session_title')) return { deny: 'нет такого инструмента' }
    seen.title = title ?? ''
    return { result: 'ok', text: 'ok' }
  })
  on('model.fork', () => {
    seen.forks++
    return { value: { isAnswered: true, text: 'ok', usage: { input_tokens: 5, output_tokens: 1, cache_read_input_tokens: context, cache_creation_input_tokens: 0 } } }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: 'ок', toolUses: [], stopReason: 'end_turn', usage: { input_tokens: 5, output_tokens: 5, cache_read_input_tokens: context, cache_creation_input_tokens: 0, model: 'test' } }
  })
  return { clock, seen, panes }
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
  expect(readCommand('как у всех', now)).toEqual({ kind: 'common' })
  expect(readCommand('все выкл', now)).toEqual({ kind: 'all-off' })
  expect(readCommand('для всех авто', now)).toEqual({ kind: 'all-smart' })
  expect(readCommand('применить всем', now)).toEqual({ kind: 'apply' })
  expect(readCommand('все 3ч', now)).toEqual({ kind: 'unknown' })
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
  expect(readOwn({ leadMin: 10, timerHours: 99, onMode: 'open', smartMin: undefined, design: 'dots' })).toEqual({ leadMin: 10, onMode: 'open' })
  expect(readOwn(undefined)).toEqual({})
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
  await ui.press({ key: 'tab-all' })
  // Two pings read 400 thousand tokens each at a tenth; the return saved writing them at double price.
  expect(await shown(ui)).toContain('2, потрачено 80 тыс.')
  expect(await shown(ui)).toContain('1, сбережено 760 тыс.')
  expect(await shown(ui)).toContain('+680 тыс.')
  await ui.unmount()
  // A third ping would come within three hours.
  await clock.advance(4 * HOUR)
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
    expect(await shown(ui)).toContain('авто: диалог короткий')
    expect((await ui.find({ key: 'toggle' }))?.text).toContain('Выключить')
    await ui.press({ key: 'toggle' })
    expect(await shown(ui)).toContain('прогрев выключен')
    expect(await shown(ui)).not.toContain('пинг в')
    expect((await ui.find({ key: 'toggle' }))?.text).toContain('Включить')
    // «Включить» brings back the mode picked last, or the shared one where none was picked.
    await ui.press({ key: 'toggle' })
    expect(await shown(ui)).toContain('авто: диалог короткий')
    const panel = await $.ui.mount({ ...PANEL, surface })
    await panel.press({ key: 'mode-timer' })
    await panel.unmount()
    await ui.press({ key: 'toggle' })
    await ui.press({ key: 'toggle' })
    expect(await shown(ui)).toContain('греем до 15:00')
    await command($, 'авто')
    await ui.unmount()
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
    const chosen = async () => (await ui.findAll({ type: 'Button', text: /^✓/ })).map(b => b.key).filter(key => key?.startsWith('mode-'))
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
  await ui.select({ key: 'leadMin', value: '20' })
  expect(await shown(ui)).toContain('в 12:40')
  await ui.unmount()
  await clock.advance(39 * MIN)
  expect(seen.forks).toBe(0)
  await clock.advance(2 * MIN)
  expect(seen.forks).toBe(1)
})

test('вкладки «Вид» и «Все сессии» меняют вид, цвета и правила «Авто»', async ($, on) => {
  const { seen } = world(on, TUESDAY_NOON)
  await start($)
  await talk($, 't1')
  for (const surface of SURFACES) {
    const band = await $.ui.mount({ ...BAND, surface })
    const ui = await $.ui.mount({ ...PANEL, surface })
    expect(await shown(ui)).toContain('Кэш горячий')
    expect(await ui.find({ key: 'design-dots' })).toBeUndefined()
    await ui.press({ key: 'tab-look' })
    await ui.press({ key: 'design-dots' })
    expect(await shown(band)).toContain('●●●')
    await ui.press({ key: 'design-mini' })
    expect(await shown(band)).not.toContain('●●●')
    await ui.press({ key: 'design-blocks' })
    expect(await shown(band)).toContain('▰▰▰')
    await ui.press({ key: 'palette-heat' })
    expect((await ui.find({ key: 'design-blocks' }))?.text).toContain('Блоки ✓')
    expect((await ui.find({ key: 'palette-heat' }))?.text).toContain('Выбрано')
    await ui.press({ key: 'tab-all' })
    expect(await ui.find({ key: 'design-dots' })).toBeUndefined()
    await ui.select({ key: 'smartHours', value: 'days' })
    await ui.select({ key: 'smartPings', value: '5' })
    expect((await ui.find({ key: 'smartHours' }))?.props).toMatchObject({ value: 'days' })
    expect((await ui.find({ key: 'smartPings' }))?.props).toMatchObject({ value: '5' })
    await ui.press({ key: 'all-off' })
    expect(await shown(band)).toContain('прогрев выключен')
    await ui.press({ key: 'all-auto' })
    expect(await shown(band)).toContain('авто: греет')
    await ui.press({ key: 'tab-look' })
    await ui.press({ key: 'switch-title' })
    await ui.press({ key: 'tab-session' })
    await ui.unmount()
    await band.unmount()
  }
  expect(seen.config[0]).toMatchObject({ key: 'pifagor-cache-warmer.title_mark', value: false })
})

test('своё в сессии не меняет общее и возвращается к нему', async ($, on) => {
  world(on, TUESDAY_NOON)
  await start($)
  await talk($, 't1')
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANEL, surface })
    const value = async (key: string) => (await ui.find({ key }))?.props['value']
    expect(await shown(ui)).toContain('Взято из общих настроек')
    expect(await value('smartMin')).toBe('all')
    await ui.select({ key: 'smartMin', value: '500000' })
    await ui.select({ key: 'leadMin', value: '15' })
    expect(await shown(ui)).toContain('в диалоге 400 тыс., а нужно от 500 тыс.')
    await ui.select({ key: 'smartMin', value: '300000' })
    await ui.press({ key: 'tab-all' })
    expect(await value('smartMin')).toBe('200000')
    expect(await value('leadMin')).toBe('8')
    expect(await value('timerHours')).toBe('3')
    await ui.select({ key: 'leadMin', value: '10' })
    await ui.press({ key: 'tab-session' })
    expect(await value('leadMin')).toBe('15')
    expect(await shown(ui)).toContain('в 12:45')
    await ui.select({ key: 'leadMin', value: 'all' })
    expect(await shown(ui)).toContain('в 12:50')
    await ui.select({ key: 'smartMin', value: 'all' })
    await ui.press({ key: 'mode-off' })
    expect(await shown(ui)).toContain('Выбрано для этой сессии')
    await ui.press({ key: 'mode-common' })
    expect(await shown(ui)).toContain('Взято из общих настроек')
    expect(await shown(ui)).toContain('Сейчас греет')
    await ui.press({ key: 'tab-all' })
    await ui.select({ key: 'leadMin', value: '8' })
    await ui.press({ key: 'tab-session' })
    await ui.unmount()
  }
})

test('«Применить ко всем» сбрасывает своё и в этой сессии, и по просьбе из другой', async ($, on) => {
  const asked = { 'apply-all': TUESDAY_NOON - HOUR, 'session:test-session': { lastRequestAt: 0, keepWarm: true, stopAt: TUESDAY_NOON + 9 * HOUR, choice: 'off', own: { leadMin: 20 }, savedAt: TUESDAY_NOON - 2 * HOUR } }
  world(on, TUESDAY_NOON, LONG, asked)
  await start($)
  await talk($, 't1')
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  // Another session asked while this one was closed.
  expect(await shown(band)).toContain('авто: греет')
  expect(await shown(band)).toContain('пинг в 12:52')
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  await ui.press({ key: 'mode-timer' })
  await ui.select({ key: 'leadMin', value: '20' })
  expect(await shown(band)).toContain('греем до 15:00')
  await ui.press({ key: 'tab-all' })
  await ui.press({ key: 'all-off' })
  expect(await shown(band)).toContain('греем до 15:00')
  await ui.press({ key: 'apply-all' })
  expect(await shown(band)).toContain('прогрев выключен')
  await ui.unmount()
  await band.unmount()
  const answer = await command($, 'все авто')
  expect(answer).toMatchObject({ text: expect.stringContaining('Все сессии: Авто') })
  expect(answer).toMatchObject({ text: expect.stringContaining('Эта сессия: Авто, как у всех') })
})

test('метка повторяет остаток кэша: точкой, столбиком или цветом выбранной палитры', () => {
  const dot = (share: number) => titleMarkOf({ ...DEFAULT_PREFS, titleStyle: 'dot' }, 'warm', share, true)
  expect([1, 0.7, 0.4, 0.1, 0].map(dot)).toEqual(['⦁ ', '⦁ ', '⦁ ', '⦁ ', '∘ '])
  const bars = (share: number) => titleMarkOf(DEFAULT_PREFS, 'warm', share, true)
  expect([1, 0.7, 0.4, 0.1, 0].map(bars)).toEqual(['⣿ ', '⣷ ', '⣧ ', '⣇ ', '⡇ '])
  // Marks of earlier versions come off as well.
  for (const mark of ['⣿', '⡇', '☰', '☷', '◕', '⦁', '🟢']) expect(`${mark} Диалог`.replace(TITLE_MARKS, '')).toBe('Диалог')
  const color = (palette: 'traffic' | 'heat' | 'calm', isGuarded: boolean) =>
    (['warm', 'cooling', 'urgent', 'cold'] as const).map(mood => titleMarkOf({ ...DEFAULT_PREFS, titleStyle: 'color', palette }, mood, 0.5, isGuarded).trim()).join('')
  expect(color('traffic', false)).toBe('🟢🟡🔴⚪')
  expect(color('heat', false)).toBe('🟠🟡🔵⚪')
  expect(color('calm', true)).toBe('🟢🟢🟢⚪')
  expect(color('calm', false)).toBe('⚪⚪⚪⚪')
  expect(titleMarkOf(DEFAULT_PREFS, 'none', 0, false)).toBe('')
})

test('метка меняется вместе с кэшем и стоит, пока её не выключат', async ($, on) => {
  const { clock, seen } = world(on, TUESDAY_NOON)
  // Left by 1.4.0.
  seen.title = '◕ Диалог'
  await start($)
  await talk($, 't1')
  await clock.advance(MIN)
  expect(seen.title).toBe('⣿ Диалог')
  await clock.advance(39 * MIN)
  expect(seen.title).toBe('⣧ Диалог')
  // The ping gives the cache another hour.
  await clock.advance(15 * MIN)
  expect(seen.title).toBe('⣿ Диалог')
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  await ui.press({ key: 'tab-look' })
  await ui.press({ key: 'mark-dot' })
  expect(seen.title).toBe('⦁ Диалог')
  await ui.press({ key: 'mark-color' })
  expect(seen.title).toBe('🟢 Диалог')
  await ui.press({ key: 'palette-heat' })
  await clock.advance(MIN)
  expect(seen.title).toBe('🟠 Диалог')
  // The break outlasts the pings.
  await clock.advance(4 * HOUR)
  expect(seen.title).toBe('⚪ Диалог')
  await command($, 'выкл')
  await talk($, 't2')
  await clock.advance(MIN)
  expect(seen.title).toBe('🟠 Диалог')
  await ui.press({ key: 'switch-title' })
  expect(seen.title).toBe('Диалог')
  await ui.unmount()
})

test('название, которое набрал человек, «Авто» не трогает, а ручной прогрев помечает один раз', async ($, on) => {
  const { clock, seen } = world(on, TUESDAY_NOON)
  seen.titleBy = 'title set by the user'
  await start($)
  await talk($, 't1')
  await clock.advance(6 * MIN)
  expect(seen.title).toBe('Диалог')
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  await ui.press({ key: 'tab-look' })
  expect(await shown(ui)).toContain('Это название набрали вы')
  await ui.unmount()
  await command($, '3ч')
  expect(seen.title).toBe('⣿ Диалог')
  await clock.advance(30 * MIN)
  expect(seen.title).toBe('⣿ Диалог')
  await command($, 'выкл')
  expect(seen.title).toBe('Диалог')
})

test('виджет живёт отдельно от панели, закрытый крестиком сам не возвращается', async ($, on) => {
  const { clock, seen, panes } = world(on, TUESDAY_NOON)
  await start($)
  await clock.settle()
  expect(seen.logs).toEqual([])
  expect(seen.opened[0]).toMatchObject({ id: 'keepwarm-widget', placement: 'widget' })
  await talk($, 't1')
  const widget = await $.ui.mount({ ...PANEL, requestId: 'keepwarm-widget', surface: 'desktop', props: { ...PANEL.props, placement: 'widget' } })
  expect(await shown(widget)).toContain('авто: греет')
  expect(await widget.findAll({ type: 'Button' })).toHaveLength(0)
  await widget.unmount()

  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const label = async () => (await band.find({ key: 'settings' }))?.text
  await band.press({ key: 'settings' })
  expect([...panes.keys()]).toEqual(['keepwarm-widget', 'keepwarm'])
  expect(await label()).toContain('✕')
  await band.press({ key: 'settings' })
  await $.session.attach({ surface: 'desktop', clientId: 'c1' })
  await clock.advance(MIN)
  expect([...panes.keys()]).toEqual(['keepwarm-widget'])
  expect(await label()).toContain('⚙')
  await band.unmount()

  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  await ui.press({ key: 'tab-look' })
  await ui.press({ key: 'switch-widget' })
  expect([...panes.keys()]).toEqual([])
  await ui.press({ key: 'switch-widget' })
  expect([...panes.keys()]).toEqual(['keepwarm-widget'])
  await ui.unmount()
})

test('проценты последнего запроса в сумме дают 100', () => {
  const texts = (read: number, written: number, fresh: number) => shareTexts({ read, written, fresh }, ['read', 'written', 'fresh']).map(p => p.text)
  expect(texts(940, 50, 10)).toEqual(['кэш 94%', 'новое 5%', 'мимо 1%'])
  expect(texts(0, 995, 5)).toEqual(['кэш 0%', 'новое 99%', 'мимо 1%'])
  expect(shareTexts({ read: 1, written: 0, fresh: 0 }, [])).toEqual([])
  expect(shareTexts(null, ['read'])).toEqual([])
  expect(readPrefs({ shares: ['fresh', 'read', 'чужое'] }).shares).toEqual(['read', 'fresh'])
})

test('строка: время, пояснение и проценты включаются отдельно и видны без прогрева', async ($, on) => {
  const { clock, seen } = world(on, TUESDAY_NOON)
  await start($)
  await command($, 'все выкл')
  for (const surface of SURFACES) {
    await talk($, `t-${surface}`)
    const band = await $.ui.mount({ ...BAND, surface })
    await clock.advance(20 * MIN)
    expect(await shown(band)).toContain('40 мин')
    expect(await shown(band)).toContain('кэш 100%')
    expect(await shown(band)).toContain('прогрев выключен')
    expect(seen.title).toBe('⣷ Диалог')
    const ui = await $.ui.mount({ ...PANEL, surface })
    await ui.press({ key: 'tab-look' })
    await ui.press({ key: 'share-written' })
    expect(await shown(band)).toContain('кэш 100% | новое 0%')
    await ui.press({ key: 'share-read' })
    await ui.press({ key: 'share-written' })
    expect(await shown(band)).not.toMatch(/кэш \d|новое/)
    expect(await shown(band)).toContain('40 мин')
    await ui.press({ key: 'switch-details' })
    expect(await shown(band)).toContain('40 мин')
    await ui.press({ key: 'switch-time' })
    // Only the circle, the scale and the buttons are left.
    expect(await shown(band)).not.toMatch(/мин|кэш|новое|прогрев/)
    expect(await band.find({ key: 'settings' })).toBeDefined()
    await ui.press({ key: 'switch-time' })
    await ui.press({ key: 'switch-details' })
    await ui.press({ key: 'share-read' })
    await ui.press({ key: 'tab-session' })
    await ui.unmount()
    await band.unmount()
  }
  expect(seen.logs).toEqual([])
})

test('строка на месте, когда в памяти сессии настройки прошлой версии', async ($, on) => {
  world(on, TUESDAY_NOON)
  const { time: _time, shares: _shares, ...old } = DEFAULT_PREFS
  // Right after /reload-plugins the line is drawn before the store is read again.
  on('state.get', { plugin: 'pifagor-cache-warmer', key: 'prefs' }, () => ({ value: { value: old as typeof DEFAULT_PREFS, version: 1 } }))
  on('state.get', { plugin: 'pifagor-cache-warmer', key: 'lastUsage' }, () => ({ value: { value: { read: 98, written: 1, fresh: 1 }, version: 1 } }))
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const text = await shown(band)
  expect(text).toContain('кэша пока нет')
  expect(text).toContain('кэш 98%')
  expect(text).not.toContain('не нарисовалась')
  await band.unmount()
})
