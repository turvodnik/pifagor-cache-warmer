import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { expect, mock, test } from 'claude-code/testing'

import { ORDER_PREFIX, readOrders, VIEW_PREFIX } from './bridge'
import { DEFAULT_PREFS, priceOf, readCommand, readOwn, readPrefs, shareTexts, smartOf, TITLE_MARKS, titleMarkOf } from './look'
import { langInOutput, speak } from './lang'

// The texts below are the Russian ones; the tests of the English ones say so.
speak('ru')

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

// A store the test can read and write itself, as the Orca plugin does from outside.
function shelf(on: On, items: Map<string, any>) {
  on('store.get', (_, e) => ({ value: e.isVersioned ? { value: items.get(e.key), version: 1 } : items.get(e.key) }))
  on('store.set', (_, e) => {
    items.set(e.key, structuredClone(e.value))
    return { value: { isSet: true as const, version: 1 } }
  })
  on('store.keys', () => ({ value: [...items.keys()] }))
  on('store.delete', (_, e) => {
    items.delete(e.key)
    return { value: undefined }
  })
}

// What stands for Claude Code beneath the mod: a subscription with an hour of cache.
function world(on: On, now: number, context = LONG, stored: Record<string, unknown> | Map<string, any> = {}, env: Record<string, string> = {}, language: string | undefined = 'russian') {
  const seen = { forks: 0, sessionId: 'test-session', next: undefined as string | undefined, opened: [] as unknown[], closed: 0, prompts: 0, config: [] as unknown[], logs: [] as string[], title: 'Диалог', titleBy: 'auto-generated title' }
  const clock = mock.clock(on, { now })
  if (stored instanceof Map) shelf(on, stored)
  else mock.store(on, stored)
  mock.env(on, env)
  on('command.register', () => ({ value: { command: 'keepwarm' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.attach', (_, e) => ({ clientId: e.clientId }))
  on('session.id', () => ({ value: seen.sessionId }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('session.usage', () => ({ value: { startedAt: now, context: { tokens: context, window: 1_000_000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 10 }] } }))
  on('settings.read', () => ({ value: language ? { language } : {} }))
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
  expect(readPrefs({ design: 'dots', smart: false, smartHours: 'days', smartPings: 3 })).toEqual({ ...DEFAULT_PREFS, lang: 'ru', design: 'dots', smart: false, smartHours: 'days', smartPings: 3 })
  expect(readOwn({ leadMin: 10, timerHours: 99, onMode: 'open', smartMin: undefined, design: 'dots' })).toEqual({ leadMin: 10, onMode: 'open' })
  expect(readOwn(undefined)).toEqual({})
  expect(readPrefs({ leadMin: 7, timerHours: 99, onMode: 'x', smartMin: 1 })).toEqual({ ...DEFAULT_PREFS, lang: 'ru', timerHours: 24 })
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
      expect(Boolean(await ui.find({ key: 'settings' }))).toBe(surface === 'mobile' || bodyColumns >= 56)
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
    if (surface === 'terminal') expect(await shown(band)).toContain('▮▮▮')
    else {
      expect(await shown(band)).not.toContain('●●●')
      const boxes = await band.findAll({ type: 'Box' })
      expect(boxes.filter(box => box.props.width === 1 && box.props.height === 0.3).length).toBeGreaterThan(5)
    }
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

test('метка меняется вместе с кэшем и стоит, пока её не выключат', { timeoutMs: 20_000 }, async ($, on) => {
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
  const { time: _time, shares: _shares, ...old } = { ...DEFAULT_PREFS, lang: 'ru' as const }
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

const IN_ORCA = { ORCA_AGENT_SESSION_ID: 'chat-1' }
const VIEW = `${VIEW_PREFIX}test-session`
const ORDER = `${ORDER_PREFIX}test-session`

test('команды из Орки: лишнее, старое и уже выполненное отбрасывается', () => {
  const now = TUESDAY_NOON
  const fresh = { id: 5, at: now, kind: 'mode', mode: 'open' }
  expect(readOrders([fresh], 0, now)).toEqual({ orders: [fresh], last: 5 })
  expect(readOrders([fresh], 5, now)).toEqual({ orders: [], last: 5 })
  expect(readOrders([{ ...fresh, at: now - 3 * MIN }], 0, now)).toEqual({ orders: [], last: 5, dropped: { id: 5, text: 'Команда устарела, повторите' } })
  expect(readOrders([{ ...fresh, mode: 'x' }, { ...fresh, id: 6, kind: 'rm' }, null, 'a', { id: 'x' }], 0, now)).toEqual({ orders: [], last: 6, dropped: { id: 6, text: 'Мод не понял команду, обновите его' } })
  expect(readOrders([{ ...fresh, id: 9 }, { ...fresh, id: 7 }], 0, now).orders.map(o => o.id)).toEqual([7, 9])
  expect(readOrders('мусор', 3, now)).toEqual({ orders: [], last: 3 })
})

test('вне Орки и в запущенном из чата Claude состояние для неё не пишется', async ($, on) => {
  const stored = new Map()
  world(on, TUESDAY_NOON, LONG, stored, { ...IN_ORCA, CLAUDE_CODE_CHILD_SESSION: '1' })
  await start($)
  await talk($, 't1')
  expect([...stored.keys()].filter(k => k.startsWith('orca-'))).toEqual([])
})

test('Орка видит состояние чата и управляет им', async ($, on) => {
  const stored = new Map<string, any>()
  const { clock } = world(on, TUESDAY_NOON, LONG, stored, IN_ORCA)
  const view = () => stored.get(VIEW)
  let id = 0
  let now = TUESDAY_NOON + 15_000
  const order = async (what: object) => {
    stored.set(ORDER, [{ id: ++id, at: now, ...what }])
    now += 3_000
    await clock.advance(3_000)
    expect(view().done).toBe(id)
  }
  await start($)
  expect(view()).toMatchObject({ v: 1, chat: 'chat-1', lastRequestAt: 0, expiresAt: 0, mode: 'auto', isGuarded: false })
  await talk($, 't1')
  await clock.advance(15_000)
  expect(view()).toMatchObject({ mode: 'auto', isGuarded: true, contextTokens: LONG, usage: { read: LONG, written: 0, fresh: 5 }, expiresAt: TUESDAY_NOON + HOUR, nextPingAt: TUESDAY_NOON + 52 * MIN })

  await order({ kind: 'mode', mode: 'off' })
  expect(view()).toMatchObject({ mode: 'off', isOwnMode: true, isGuarded: false, nextPingAt: 0 })
  await order({ kind: 'hours', hours: 5 })
  expect(view().mode).toBe('timer')
  await order({ kind: 'own', change: { leadMin: 15 } })
  expect(view().own.leadMin).toBe(15)
  await order({ kind: 'own', change: { leadMin: null } })
  expect(view().own.leadMin).toBe(undefined)
  await order({ kind: 'prefs', change: { smartPings: 3, palette: 'нет такой' } })
  expect(view().prefs).toMatchObject({ smartPings: 3, palette: 'traffic' })
  await order({ kind: 'mode', mode: 'open' })
  await order({ kind: 'mode', mode: 'common' })
  expect(view()).toMatchObject({ mode: 'auto', isOwnMode: false })
  await order({ kind: 'mode', mode: 'off' })
  await order({ kind: 'apply' })
  expect(view()).toMatchObject({ mode: 'auto', isOwnMode: false, own: {} })
})

test('дата состояния обновляется раз в минуту, забытые чаты удаляются', async ($, on) => {
  const old = { at: TUESDAY_NOON - 25 * HOUR }
  const stored = new Map<string, any>([['orca-view:old', old], ['orca-order:old', []], ['orca-view:near', { at: TUESDAY_NOON - HOUR }]])
  const { clock } = world(on, TUESDAY_NOON, LONG, stored, IN_ORCA)
  await start($)
  const keys = [...stored.keys()]
  expect(keys.includes('orca-view:old') || keys.includes('orca-order:old')).toBe(false)
  expect(keys.includes('orca-view:near')).toBe(true)
  const at = () => stored.get(VIEW).at as number
  const first = at()
  await clock.advance(30_000)
  expect(at()).toBe(first)
  await clock.advance(45_000)
  expect((at()) > first).toBe(true)
})

// Claude Code's own /clear, as measured on 2.1.358: the process, its timers and the module's variables go on,
// the session id is new, `$.state` is empty, session.load brackets it. No session.start. On /resume
// classic.SessionStart comes while the id and the state are still the old ones, on /clear after they changed.
// `during.set` runs once, inside the next write to the state.
function clearable(on: On, seen: { sessionId: string; next?: string }) {
  const during: { set?: () => Promise<unknown>; isLate?: boolean } = {}
  const states = new Map<string, unknown>()
  const at = (e: { plugin: string; key: string }) => `${seen.sessionId}|${e.plugin}|${e.key}`
  on('state.get', (_, e) => ({ value: { value: states.get(at(e)), version: 1 } }) as never)
  on('state.set', async (_, e) => {
    const run = e.key === 'appliedAt' ? during.set : undefined
    if (run) {
      during.set = undefined
      await run()
    }
    states.set(at(e), e.value)
    return { value: { isSet: true, version: 1 } } as never
  })
  on('classic.SessionStart', () => ({}) as never)
  on('session.load', () => {
    const old = `${seen.sessionId}|`
    seen.sessionId = seen.next ?? seen.sessionId
    // Measured too: for a moment the old values still show under the new id.
    if (during.isLate) for (const [key, value] of [...states]) if (key.startsWith(old)) states.set(`${seen.sessionId}|${key.slice(old.length)}`, value)
    // Only Claude Code itself may answer `{ id }`: the mod goes by `$.session.id()`.
    return { skip: 'test' }
  })
  return during
}

type Seen = { sessionId: string; next?: string }

async function clear($: Engine, seen: Seen, id: string) {
  seen.next = id
  await $.session.load({ messages: [] })
  await $.classic.SessionStart({ source: 'clear', session_id: id })
}

async function resume($: Engine, seen: Seen, id: string, secondsAgo = 60) {
  seen.next = id
  await $.classic.SessionStart({ source: 'resume', session_id: id, seconds_since_last_response: secondsAgo, context_tokens: LONG } as never)
  await $.session.load({ id })
}

const viewsIn = (stored: Map<string, any>) => [...stored.keys()].filter(k => k.startsWith('orca-')).sort()

test('после /clear выбор человека остаётся и сохраняется под новым номером, отсчёт начинается заново', async ($, on) => {
  // "Apply to all" was pressed long ago: the empty state of the new session must not obey it again.
  const stored = new Map<string, any>([['apply-all', TUESDAY_NOON - HOUR]])
  const { seen, clock } = world(on, TUESDAY_NOON, LONG, stored)
  clearable(on, seen)
  await start($)
  await talk($, 't1')
  await command($, 'выкл')
  const old = structuredClone(stored.get('session:test-session'))
  expect(old).toMatchObject({ choice: 'off', lastRequestAt: TUESDAY_NOON })
  await clear($, seen, 'second')
  expect(stored.get('session:test-session')).toEqual(old)
  expect(stored.get('session:second')).toMatchObject({ choice: 'off', keepWarm: false, lastRequestAt: 0 })
  expect((await command($, '')).text).toContain('Эта сессия: Выкл, выбрано здесь')
  await clock.advance(MIN)
  await talk($, 't2')
  await clock.advance(2 * HOUR)
  expect(seen.forks).toBe(0)
  expect(stored.get('session:second').choice).toBe('off')

  await command($, '3ч')
  const { stopAt } = stored.get('session:second')
  await clear($, seen, 'third')
  expect(stored.get('session:third')).toMatchObject({ choice: 'off', keepWarm: true, stopAt, lastRequestAt: 0 })
  expect(stored.get('session:second').keepWarm).toBe(true)
  await command($, 'авто')
  expect(stored.get('session:third')).toMatchObject({ choice: 'auto', keepWarm: false })
  expect(viewsIn(stored)).toEqual([])
})

test('пока выбор новой сессии не прочитан, запись прежней не меняется', async ($, on) => {
  const stored = new Map<string, any>()
  const { seen } = world(on, TUESDAY_NOON, LONG, stored)
  clearable(on, seen)
  await start($)
  await command($, 'выкл')
  const old = structuredClone(stored.get('session:test-session'))
  seen.sessionId = 'second'
  await talk($, 't1')
  expect(stored.get('session:test-session')).toEqual(old)
})

test('проверка, начатая до переноса выбора, его не сбрасывает', async ($, on) => {
  const stored = new Map<string, any>([['apply-all', TUESDAY_NOON - HOUR]])
  const { seen, clock } = world(on, TUESDAY_NOON, LONG, stored)
  const during = clearable(on, seen)
  await start($)
  await command($, 'выкл')
  seen.sessionId = 'second'
  // The check found the state empty and is about to write; the whole move happens before it does.
  during.set = () => clear($, seen, 'second')
  await clock.advance(15_000)
  expect(during.set).toBe(undefined)
  expect(stored.get('session:second').choice).toBe('off')
  expect((await command($, '')).text).toContain('Эта сессия: Выкл')
})

test('в Орке после /clear в том же процессе состояние и команды переходят к новому номеру', async ($, on) => {
  const stored = new Map<string, any>()
  const { seen, clock } = world(on, TUESDAY_NOON, LONG, stored, IN_ORCA)
  clearable(on, seen)
  await start($)
  stored.set(ORDER, [
    { id: 1, at: TUESDAY_NOON, kind: 'mode', mode: 'off' },
    { id: 2, at: TUESDAY_NOON, kind: 'own', change: { leadMin: 15 } },
  ])
  await clock.advance(3_000)
  expect(stored.get(VIEW)).toMatchObject({ chat: 'chat-1', mode: 'off' })
  await clear($, seen, 'after-clear')
  expect(viewsIn(stored)).toEqual(['orca-view:after-clear'])
  expect(stored.get('orca-view:after-clear')).toMatchObject({ chat: 'chat-1', mode: 'off', isOwnMode: true, own: { leadMin: 15 }, lastRequestAt: 0 })
  stored.set('orca-order:after-clear', [{ id: 3, at: TUESDAY_NOON + 3_000, kind: 'mode', mode: 'open' }])
  await clock.advance(3_000)
  expect(stored.get('orca-view:after-clear').mode).toBe('open')
})

const SAVED = { lastRequestAt: TUESDAY_NOON - HOUR, keepWarm: false, stopAt: 0, choice: 'off', own: { leadMin: 15 }, appliedAt: 0, savedAt: TUESDAY_NOON - MIN }

// A chat Orca cleared: a new process, the chat's number as before. `other` is another chat, `earlier` a view left from before.
function clearedChat(saved: object) {
  return new Map<string, any>([
    ['session:before', { ...SAVED, ...saved }], ['orca-view:before', { chat: 'chat-1', at: TUESDAY_NOON - MIN }], ['orca-order:before', []],
    ['session:earlier', { ...SAVED, choice: 'auto' }], ['orca-view:earlier', { chat: 'chat-1', at: TUESDAY_NOON - HOUR }],
    ['session:other', { ...SAVED, choice: 'auto' }], ['orca-view:other', { chat: 'chat-2', at: TUESDAY_NOON }], ['orca-order:other', []],
  ])
}

test('новый процесс Орки берёт выбор прошлой сессии чата и убирает её состояние, даже записанное последним', { options: { default_on: true } }, async ($, on) => {
  const stored = clearedChat({})
  const { seen, clock } = world(on, TUESDAY_NOON, LONG, stored, IN_ORCA)
  clearable(on, seen)
  await start($)
  await $.classic.SessionStart({ source: 'startup' })
  const left = ['orca-order:other', 'orca-view:other', VIEW]
  expect(viewsIn(stored)).toEqual(left)
  expect(stored.get(VIEW)).toMatchObject({ mode: 'off', isOwnMode: true, own: { leadMin: 15 }, lastRequestAt: 0 })
  expect(stored.get('session:test-session')).toMatchObject({ choice: 'off', keepWarm: false, own: { leadMin: 15 }, lastRequestAt: 0 })
  stored.set('orca-view:before', { chat: 'chat-1', at: TUESDAY_NOON + 5_000 })
  await clock.advance(75_000)
  expect(viewsIn(stored)).toEqual(left)
})

for (const [name, stopAt, mode] of [['идёт дальше', TUESDAY_NOON + HOUR, 'timer'], ['истёкший не переходит', TUESDAY_NOON - 1, 'off']] as const) {
  test(`срок «На время» в новом процессе Орки: ${name}`, async ($, on) => {
    const stored = clearedChat({ keepWarm: true, stopAt, onSince: TUESDAY_NOON - HOUR })
    const { seen } = world(on, TUESDAY_NOON, LONG, stored, IN_ORCA)
    clearable(on, seen)
    await start($)
    expect(stored.get(VIEW)).toMatchObject({ mode, stopAt: mode === 'timer' ? stopAt : 0 })
  })
}

test('знакомая сессия и терминал Орки чужой выбор не берут', async ($, on) => {
  const stored = clearedChat({})
  stored.set('session:test-session', { ...SAVED, choice: 'auto', own: {} })
  const { seen } = world(on, TUESDAY_NOON, LONG, stored, IN_ORCA)
  clearable(on, seen)
  await start($)
  expect(stored.get(VIEW)).toMatchObject({ mode: 'auto', isOwnMode: true, own: {} })
})

test('терминалы Орки без номера чата друг у друга выбор не берут', async ($, on) => {
  const stored = clearedChat({})
  stored.set('orca-view:before', { chat: '', at: TUESDAY_NOON })
  const { seen } = world(on, TUESDAY_NOON, LONG, stored, { ORCA_PANE_KEY: 'pane' })
  clearable(on, seen)
  await start($)
  expect(stored.get(VIEW)).toMatchObject({ chat: '', isOwnMode: false })
  expect(stored.has('orca-view:before')).toBe(true)
})

test('команды без своего состояния удаляются, свои остаются', async ($, on) => {
  const stored = new Map<string, any>([['orca-order:lost', []], [ORDER, []], ['orca-view:near', { at: TUESDAY_NOON }], ['orca-order:near', []]])
  world(on, TUESDAY_NOON, LONG, stored, IN_ORCA)
  await start($)
  expect(viewsIn(stored)).toEqual(['orca-order:near', ORDER, 'orca-view:near', VIEW])
})

test('о неудачной команде Орка узнаёт, удачная это убирает', async ($, on) => {
  let isBroken = false
  const stored = new (class extends Map<string, any> {
    set(key: string, value: unknown) {
      if (isBroken && key === 'prefs') throw new Error('disk is full')
      return super.set(key, value)
    }
  })()
  const { clock } = world(on, TUESDAY_NOON, LONG, stored, IN_ORCA)
  await start($)
  let now = TUESDAY_NOON
  const order = async (...items: object[]) => {
    stored.set(ORDER, items.map(item => ({ at: now, ...item })))
    now += 3_000
    await clock.advance(3_000)
    return stored.get(VIEW)
  }
  expect('failed' in stored.get(VIEW)).toBe(false)
  isBroken = true
  const prefs = { kind: 'prefs', change: { smart: false } }
  expect(await order({ id: 1, ...prefs })).toMatchObject({ v: 1, done: 1, failed: { id: 1, text: 'Не удалось сохранить выбор' } })
  expect(await order({ id: 2, kind: 'mode', mode: 'off' }, { id: 3, ...prefs })).toMatchObject({ done: 3, mode: 'off', failed: { id: 3 } })
  expect('failed' in (await order({ id: 4, kind: 'mode', mode: 'auto' }))).toBe(false)
  expect((await order({ id: 5, kind: 'mode', mode: 'off', at: now - 3 * MIN })).failed).toEqual({ id: 5, text: 'Команда устарела, повторите' })
  expect((await order({ id: 6, kind: 'rm' })).failed.id).toBe(6)
  isBroken = false
  expect('failed' in (await order({ id: 7, ...prefs }))).toBe(false)
})

test('/resume в том же процессе берёт выбор открытой сессии, /clear после него - её же, прежняя запись цела', async ($, on) => {
  const stored = new Map<string, any>([['session:known', { ...SAVED, lastRequestAt: TUESDAY_NOON - 30 * MIN }]])
  const { seen, clock } = world(on, TUESDAY_NOON, LONG, stored)
  clearable(on, seen)
  await start($)
  await talk($, 't1')
  await command($, 'без срока')
  const first = structuredClone(stored.get('session:test-session'))
  const status = async () => (await command($, '')).text

  // A session the store does not know: neither the choice nor the countdown of the one before.
  await resume($, seen, 'opened', 600)
  expect(await status()).toContain('Эта сессия: Авто, как у всех')
  expect(stored.get('session:opened')).toMatchObject({ choice: 'default', keepWarm: false, lastRequestAt: TUESDAY_NOON - 13 * MIN })
  await command($, 'выкл')
  await clear($, seen, 'cleared')
  await clock.advance(MIN)
  expect(await status()).toContain('Эта сессия: Выкл, выбрано здесь')
  expect(stored.get('session:cleared')).toMatchObject({ choice: 'off', keepWarm: false, lastRequestAt: 0 })

  await command($, 'авто')
  await resume($, seen, 'known')
  expect(await status()).toContain('Эта сессия: Выкл, выбрано здесь')
  expect(stored.get('session:known')).toMatchObject({ choice: 'off', own: { leadMin: 15 } })
  expect(stored.get('session:cleared').choice).toBe('auto')
  expect(stored.get('session:test-session')).toEqual(first)
  await resume($, seen, 'test-session')
  expect(await status()).toContain('Эта сессия: Без срока')
})

test('после /resume первое «Применить всем» снимает и «На время»', async ($, on) => {
  const stored = new Map<string, any>()
  const { seen, clock } = world(on, TUESDAY_NOON, LONG, stored)
  clearable(on, seen)
  await start($)
  await resume($, seen, 'opened')
  await command($, '3ч')
  await command($, 'применить всем')
  await clock.advance(20_000)
  expect((await command($, '')).text).toContain('Эта сессия: Авто, как у всех')
  expect(stored.get('session:opened')).toMatchObject({ choice: 'default', keepWarm: false })
})

test('«Выкл», нажатое в Орке прямо перед /clear, выполняется: и в том же процессе, и в новом', async ($, on) => {
  const stored = clearedChat({ choice: 'default', own: {} })
  stored.set('orca-view:before', { chat: 'chat-1', done: 3, at: TUESDAY_NOON - MIN })
  stored.set('orca-order:before', [{ id: 3, at: TUESDAY_NOON - 9_000, kind: 'mode', mode: 'open' }, { id: 4, at: TUESDAY_NOON - 2_000, kind: 'mode', mode: 'off' }])
  const { seen } = world(on, TUESDAY_NOON, LONG, stored, IN_ORCA)
  clearable(on, seen)
  await start($)
  expect(stored.get(VIEW)).toMatchObject({ mode: 'off', done: 4 })
  expect(stored.get('session:test-session').choice).toBe('off')
  expect(viewsIn(stored)).toEqual(['orca-order:other', 'orca-view:other', VIEW])

  stored.set(ORDER, [{ id: 5, at: TUESDAY_NOON, kind: 'mode', mode: 'open' }])
  await clear($, seen, 'second')
  expect(stored.get('orca-view:second')).toMatchObject({ mode: 'open', done: 5 })
  expect(viewsIn(stored)).toEqual(['orca-order:other', 'orca-view:other', 'orca-view:second'])
})

test('старый процесс Орки живёт долго: его состояние убирается, а выбор берётся у сессии, открытой последней', async ($, on) => {
  // The first session's process outlived the second's start, and wrote both its view and its record after it.
  const stored = new Map<string, any>([
    ['session:s1', { ...SAVED, choice: 'auto', since: TUESDAY_NOON - HOUR, savedAt: TUESDAY_NOON - 1_000 }], ['orca-view:s1', { chat: 'chat-1', at: TUESDAY_NOON - 1_000 }],
    ['session:s2', { ...SAVED, since: TUESDAY_NOON - 2 * MIN, savedAt: TUESDAY_NOON - 2 * MIN }], ['orca-view:s2', { chat: 'chat-1', at: TUESDAY_NOON - MIN }],
  ])
  const { seen, clock } = world(on, TUESDAY_NOON, LONG, stored, IN_ORCA)
  clearable(on, seen)
  await start($)
  expect(stored.get(VIEW).mode).toBe('off')
  expect(stored.get('session:test-session').since).toBe(TUESDAY_NOON)
  for (let i = 0; i < 3; i++) {
    stored.set('orca-view:s1', { chat: 'chat-1', at: TUESDAY_NOON + HOUR })
    await clock.advance(75_000)
    expect(viewsIn(stored)).toEqual([VIEW])
  }
})

test('о неудаче Орка помнит и после перезапуска', async ($, on) => {
  const failed = { id: 4, text: 'Не удалось сохранить выбор' }
  const stored = new Map<string, any>([['session:test-session', SAVED], [VIEW, { chat: 'chat-1', done: 4, failed, at: TUESDAY_NOON - MIN }]])
  world(on, TUESDAY_NOON, LONG, stored, IN_ORCA)
  await start($)
  expect(stored.get(VIEW)).toMatchObject({ done: 4, failed })
})

test('старый процесс Орки уступает: увидев, что чат открыт позже в другом, состояние больше не пишет', async ($, on) => {
  const stored = new Map<string, any>()
  const { clock } = world(on, TUESDAY_NOON, LONG, stored, IN_ORCA)
  await start($)
  // Lost without a newer session, the view comes back.
  stored.delete(VIEW)
  stored.set('orca-view:older', { chat: 'chat-1', at: 0 })
  stored.set('session:older', { ...SAVED, since: TUESDAY_NOON - HOUR })
  await clock.advance(75_000)
  expect(stored.has(VIEW)).toBe(true)
  stored.delete(VIEW)
  stored.set('orca-view:newer', { chat: 'chat-1', at: TUESDAY_NOON + 75_000 })
  stored.set('session:newer', { ...SAVED, since: TUESDAY_NOON + 75_000 })
  await clock.advance(3 * MIN)
  expect(viewsIn(stored)).toEqual(['orca-view:newer', 'orca-view:older'])
})

test('после конца сессии её память пуста, и последнее состояние для Орки остаётся верным', async ($, on) => {
  const stored = new Map<string, any>()
  const { seen, clock } = world(on, TUESDAY_NOON, LONG, stored, IN_ORCA)
  clearable(on, seen)
  await start($)
  stored.set(ORDER, [{ id: 1, at: TUESDAY_NOON, kind: 'mode', mode: 'off' }])
  await clock.advance(3_000)
  seen.sessionId = 'gone'
  await clock.advance(2 * MIN)
  expect(stored.get(VIEW).mode).toBe('off')
})

test('при /resume команда из Орки достаётся своей сессии, а не открытой', async ($, on) => {
  const stored = new Map<string, any>()
  const { seen, clock } = world(on, TUESDAY_NOON, LONG, stored, IN_ORCA)
  clearable(on, seen)
  await start($)
  stored.set(ORDER, [{ id: 1, at: TUESDAY_NOON, kind: 'mode', mode: 'open' }])
  await resume($, seen, 'opened')
  // Lets the title's own work, which nothing waits for, end before the test does.
  await clock.advance(1_000)
  expect(stored.get('session:test-session').keepWarm).toBe(true)
  expect(stored.get('orca-view:opened').mode).toBe('auto')
})

test('память прежней сессии, видимая ещё мгновение, не попадает ни в одну запись', async ($, on) => {
  const stored = new Map<string, any>()
  const { seen, clock } = world(on, TUESDAY_NOON, LONG, stored)
  const during = clearable(on, seen)
  during.isLate = true
  await start($)
  await talk($, 't1')
  await command($, 'без срока')
  const first = structuredClone(stored.get('session:test-session'))
  await resume($, seen, 'opened')
  // Lets the title's own work, which nothing waits for, end before the test does.
  await clock.advance(1_000)
  expect(stored.get('session:test-session')).toEqual(first)
  expect(stored.get('session:opened')).toMatchObject({ choice: 'default', keepWarm: false, own: {} })
})

// The two languages.

const CYRILLIC = /[А-Яа-яЁё]/
const ENGLISH = 'english'

// What the computer answers when the mod asks for its language: `platform`, then the command's output.
function computer(on: On, platform: 'macos' | 'windows' | 'linux', stdout: string) {
  const asked: string[] = []
  on('session.info', () => ({ value: { id: 'test-session', cwd: '/', isInteractive: true, platform } as never }))
  on('process.run', (_, e) => {
    asked.push(e.argv.join(' '))
    return { value: { exitCode: 0, stdout, stderr: '' } as never }
  })
  return asked
}

test('язык узнаётся из ответа macOS и Windows', () => {
  expect(langInOutput('(\n    "ru-RU",\n    "en-US"\n)\n')).toBe('ru-RU')
  expect(langInOutput('(\n    "en-GB",\n    "ru-RU"\n)\n')).toBe('en-GB')
  expect(langInOutput('\r\nHKEY_CURRENT_USER\\Control Panel\\International\r\n    LocaleName    REG_SZ    ru-RU\r\n')).toBe('ru-RU')
  expect(langInOutput('')).toBe('')
})

for (const [name, platform, stdout, env, says] of [
  ['русский Mac', 'macos', '(\n    "ru-RU",\n    "en-US"\n)', { LANG: 'en_US.UTF-8' }, 'Авто'],
  ['английский Mac', 'macos', '(\n    "en-US",\n    "ru-RU"\n)', { LANG: 'ru_RU.UTF-8' }, 'Auto'],
  ['испанский Mac', 'macos', '(\n    "es-ES"\n)', {}, 'Auto'],
  ['русский Windows', 'windows', '    LocaleName    REG_SZ    ru-RU\r\n', {}, 'Авто'],
  ['русский Linux', 'linux', '', { LANG: 'ru_RU.UTF-8' }, 'Авто'],
  ['Linux без языка', 'linux', '', {}, 'Auto'],
] as const) {
  test(`язык системы: ${name}`, async ($, on) => {
    world(on, TUESDAY_NOON, LONG, {}, env, '')
    const asked = computer(on, platform, stdout)
    await start($)
    expect((await command($, ''))?.text).toContain(says)
    await talk($, 't1')
    // Asked once per load, and never on Linux.
    expect(asked).toHaveLength(platform === 'linux' ? 0 : 1)
  })
}

test('язык, заданный в самом Claude Code, важнее системного', async ($, on) => {
  world(on, TUESDAY_NOON, LONG, {}, {}, 'russian')
  const asked = computer(on, 'macos', '(\n    "en-US"\n)')
  await start($)
  expect((await command($, ''))?.text).toContain('Эта сессия: Авто')
  expect(asked).toEqual([])
})

test('кто пользовался модом до двух языков, остаётся на русском', async ($, on) => {
  const { lang: _lang, ...before } = DEFAULT_PREFS
  world(on, TUESDAY_NOON, LONG, { prefs: before }, {}, ENGLISH)
  await start($)
  expect((await command($, ''))?.text).toContain('Эта сессия: Авто')
})

test('по-английски не остаётся ни одного русского слова', async ($, on) => {
  const { clock } = world(on, TUESDAY_NOON, LONG, {}, {}, ENGLISH)
  await start($)
  for (const args of ['', 'что?', 'help', '3h', 'until 18:00', 'no limit', 'off', 'auto', 'shared', 'all auto', 'apply all']) {
    expect((await command($, args))?.text ?? '').not.toMatch(CYRILLIC)
  }
  await talk($, 't1')
  await clock.advance(2 * HOUR)
  for (const surface of ['terminal', 'desktop', 'mobile'] as const) {
    const band = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, bodyColumns: 300 } })
    expect(await shown(band)).not.toMatch(CYRILLIC)
    expect((await band.find({ key: 'toggle' }))?.text).toContain('Turn off')
    await band.unmount()
    const ui = await $.ui.mount({ ...PANEL, surface })
    for (const tab of ['session', 'all', 'look']) {
      await ui.press({ key: `tab-${tab}` })
      // The name of the language is written in the language itself.
      const text = JSON.stringify(await ui.findAll({})).replaceAll('Русский', '')
      expect(text.length).toBeGreaterThan(500)
      expect(text).not.toMatch(CYRILLIC)
    }
    for (const mode of ['timer', 'open', 'off', 'auto']) {
      await ui.press({ key: 'tab-session' })
      await ui.press({ key: `mode-${mode}` })
      expect(await shown(ui)).not.toMatch(CYRILLIC)
    }
    await ui.unmount()
  }
})

test('язык меняется в панели и командой, сразу и для всех сессий', async ($, on) => {
  const items = new Map<string, any>()
  world(on, TUESDAY_NOON, LONG, items, {}, ENGLISH)
  await start($)
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  await ui.press({ key: 'tab-look' })
  expect(await shown(ui)).toContain('Scale')
  await ui.select({ key: 'lang', value: 'ru' })
  expect(await shown(ui)).toContain('Вид шкалы')
  expect(items.get('prefs').lang).toBe('ru')
  expect((await command($, 'english'))?.text).toBe('The mod now speaks English.')
  expect(await shown(ui)).toContain('Scale')
  expect((await command($, 'русский'))?.text).toBe('Мод теперь говорит по-русски.')
  await command($, 'language auto')
  expect(items.get('prefs').lang).toBe('auto')
  expect(await shown(ui)).toContain('Scale')
  await ui.unmount()
})
