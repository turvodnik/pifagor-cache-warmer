// Everything the mod shows, with no `$` in it: wording, colours, scale designs, and the reading of
// what a person types. The hooks module works the figures out and draws with these.
import type { Color, Elements } from 'claude-code'

import { langNow, say } from './lang'
import type { KeepWarmChoice, KeepWarmDesign, KeepWarmLang, KeepWarmOwn, KeepWarmPalette, KeepWarmPrefs, KeepWarmShare, KeepWarmSmartHours, KeepWarmTotals, KeepWarmUsage } from '../types'

const MIN_MS = 60_000
const HOUR_MS = 60 * MIN_MS
const DAY_MS = 24 * HOUR_MS

export const DEFAULT_PREFS: KeepWarmPrefs = {
  lang: 'auto',
  design: 'blocks',
  palette: 'traffic',
  time: true,
  details: true,
  shares: ['read'],
  sideWidget: true,
  titleStyle: 'bars',
  leadMin: 8,
  timerHours: 3,
  smart: true,
  smartHours: 'workdays',
  smartPings: 2,
  smartMin: 200_000,
}

/** What a session does: exactly one of these at a time. */
export type Mode = 'off' | 'auto' | 'timer' | 'open'

export const MODES: readonly { id: Mode; name: string }[] = [
  { id: 'off', get name() { return say('Выкл', 'Off') } },
  { id: 'auto', get name() { return say('Авто', 'Auto') } },
  { id: 'timer', get name() { return say('На время', 'Timer') } },
  { id: 'open', get name() { return say('Без срока', 'No limit') } },
]

export const MAX_HOURS = 24

export function clampHours(hours: number) {
  return Math.min(MAX_HOURS, Math.max(1, Math.round(hours)))
}

/** How long before the cache's end the ping may go out: late enough to be rare, early enough to retry. */
export const LEADS: readonly number[] = [5, 8, 10, 15, 20]

/** Pings against one re-write of the whole conversation: a read costs 0.1, a write 2 instead of that read. */
const PINGS_PER_REWRITE = 19

export function priceOf(pings: number) {
  const share = Math.round((pings / PINGS_PER_REWRITE) * 100)
  return pings >= PINGS_PER_REWRITE
    ? say(`Цена: до ${pingsOf(pings)}. Невыгодно, записать кэш заново дешевле.`, `Cost: up to ${pingCount(pings)}. Not worth it, writing the cache again is cheaper.`)
    : say(`Цена: до ${pingsOf(pings)}, это ${share}% от повторной записи кэша.`, `Cost: up to ${pingCount(pings)}, ${share}% of writing the cache again.`)
}

// The automatic mode's defaults come from measuring real sessions (60 days, December 2026): away for
// under three hours is common by day and rare in the evening and at night, a third ping already
// costs more than it saves, and below 200 thousand tokens a re-write is too cheap to be worth a ping.
export const SMART_SIZES: readonly number[] = [100_000, 200_000, 300_000, 500_000]
const DAY_START = 8
const DAY_END = 20

export const SMART_HOURS: readonly { id: KeepWarmSmartHours; name: string }[] = [
  { id: 'workdays', get name() { return say('Будни с 8 до 20', 'Weekdays, 8 to 20') } },
  { id: 'days', get name() { return say('Каждый день с 8 до 20', 'Every day, 8 to 20') } },
  { id: 'always', get name() { return say('Круглосуточно', 'Around the clock') } },
]

export const SMART_PINGS: readonly number[] = [1, 2, 3, 4, 5, 6]

/** Whether the automatic mode keeps this session warm now, or why not. */
export type Smart = 'off' | 'start' | 'short' | 'hours' | 'spent' | 'ready'

export const SMART_NAME: Record<Smart, string> = {
  get off() { return say('прогрев выключен', 'keep-warm is off') },
  get start() { return say('авто: ждёт ответа Claude', "auto: waiting for Claude's answer") },
  get short() { return say('авто: диалог короткий', 'auto: short conversation') },
  get hours() { return say('авто: сейчас не греет', 'auto: outside its hours') },
  get spent() { return say('авто: перерыв затянулся', 'auto: long break') },
  get ready() { return say('авто: греет', 'auto: keeping warm') },
}

export function smartOf(
  prefs: KeepWarmPrefs,
  s: { choice: KeepWarmChoice; lastUse: number; contextTokens: number; isNextVisible: boolean; now: number; pingEvery: number },
): Smart {
  if (s.choice === 'off' || (s.choice === 'default' && !prefs.smart)) return 'off'
  if (s.lastUse === 0 || s.isNextVisible) return 'start'
  if (s.contextTokens < prefs.smartMin) return 'short'
  // The hour the person left counts, not the ping's: leaving at 19:30 is still a daytime break.
  const left = new Date(s.lastUse)
  const isDaytime = left.getHours() >= DAY_START && left.getHours() < DAY_END
  const isWorkday = left.getDay() >= 1 && left.getDay() <= 5
  if (prefs.smartHours !== 'always' && !isDaytime) return 'hours'
  if (prefs.smartHours === 'workdays' && !isWorkday) return 'hours'
  // Half an interval of slack: a ping goes out some checks late, never half an interval late.
  return s.now - s.lastUse > (prefs.smartPings + 0.5) * s.pingEvery ? 'spent' : 'ready'
}

export const DESIGNS: readonly { id: KeepWarmDesign; name: string }[] = [
  { id: 'blocks', get name() { return say('Блоки', 'Blocks') } },
  { id: 'line', get name() { return say('Полоса', 'Bar') } },
  { id: 'dots', get name() { return say('Точки', 'Dots') } },
  { id: 'mini', get name() { return say('Минимум', 'Minimal') } },
]

export const PALETTES: readonly { id: KeepWarmPalette; name: string; hint: string }[] = [
  { id: 'traffic', get name() { return say('Светофор', 'Traffic light') }, get hint() { return say('зелёный, жёлтый, красный', 'green, yellow, red') } },
  { id: 'heat', get name() { return say('Тепло', 'Heat') }, get hint() { return say('от оранжевого к синему', 'from orange to blue') } },
  { id: 'calm', get name() { return say('Спокойная', 'Calm') }, get hint() { return say('зелёный, только когда греем', 'green only while keeping warm') } },
]

/** How the cache is doing: `warm` and `cooling` by what is left, `urgent` when it is about to be lost. */
export type Mood = 'none' | 'warm' | 'cooling' | 'urgent' | 'cold'

const COOLING_SHARE = 0.5
const URGENT_SHARE = 0.2

/**
 * While keep-warm is on and able to ping, the last minutes are the wait for the ping, not a
 * danger: the scale then stops at "cooling" and never turns to the alarm colour.
 */
export function moodOf(hasCache: boolean, share: number, isGuarded: boolean): Mood {
  if (!hasCache) return 'none'
  if (share <= 0) return 'cold'
  if (share > COOLING_SHARE) return 'warm'
  return share > URGENT_SHARE || isGuarded ? 'cooling' : 'urgent'
}

export const MOOD_TITLE: Record<Mood, string> = {
  get none() { return say('Кэша пока нет', 'No cache yet') },
  get warm() { return say('Кэш горячий', 'Cache is hot') },
  get cooling() { return say('Кэш остывает', 'Cache is cooling') },
  get urgent() { return say('Кэш вот-вот остынет', 'Cache is about to expire') },
  get cold() { return say('Кэш остыл', 'Cache is cold') },
}

const TRAFFIC: Record<Mood, Color | undefined> = { none: undefined, warm: 'success', cooling: 'warning', urgent: 'error', cold: undefined }
const HEAT: Record<Mood, Color | undefined> = { none: undefined, warm: '#ee6c35', cooling: '#dda02b', urgent: '#4a9fd8', cold: '#6485b0' }

/** The scale's colour; undefined is the surface's own dim grey. */
export function colorOf(palette: KeepWarmPalette, mood: Mood, isGuarded: boolean): Color | undefined {
  if (palette === 'heat') return HEAT[mood]
  if (palette === 'traffic') return TRAFFIC[mood]
  return isGuarded && mood !== 'none' && mood !== 'cold' ? 'success' : undefined
}

// The circle empties with the cache's life, a quarter at a time; hollow once cold. The full one is
// the "medium black circle" in text style: the plain one is drawn smaller in the desktop app's font.
const CIRCLE_BY_QUARTER = ['◔', '◑', '◕', '⚫︎']
const CIRCLE_COLD = '○'

export function circleOf(share: number) {
  if (share <= 0) return CIRCLE_COLD
  const quarters = CIRCLE_BY_QUARTER.length
  return CIRCLE_BY_QUARTER[Math.min(quarters, Math.max(1, Math.ceil(share * quarters))) - 1] ?? CIRCLE_COLD
}

export const SHARES: readonly { id: KeepWarmShare; name: string; short: string; color?: Color }[] = [
  { id: 'read', get name() { return say('Из кэша', 'From cache') }, get short() { return say('кэш', 'cache') }, color: 'success' },
  { id: 'written', get name() { return say('Новое', 'New') }, get short() { return say('новое', 'new') }, color: 'warning' },
  { id: 'fresh', get name() { return say('Мимо кэша', 'Uncached') }, get short() { return say('мимо', 'uncached') } },
]

/** The chosen parts of the last request in percent; the three always add up to 100. */
export function shareTexts(usage: KeepWarmUsage, chosen: readonly KeepWarmShare[]) {
  const total = usage ? usage.read + usage.written + usage.fresh : 0
  if (!usage || total === 0) return []
  const fresh = Math.round((usage.fresh / total) * 100)
  const written = Math.min(100 - fresh, Math.round((usage.written / total) * 100))
  const percent = { read: 100 - written - fresh, written, fresh }
  return SHARES.filter(part => chosen.includes(part.id)).map(part => ({ text: `${part.short} ${percent[part.id]}%`, color: part.color }))
}

// A title is plain text: only emoji have colours there, and no round one is drawn smaller than these
// (16 points in the list's font, measured over every emoji of macOS). The dot without colour takes 4.
const DOT_ALIVE = '⦁'
const DOT_COLD = '∘'
// Four rows, filled from the bottom up as many as quarters of the cache's life are left: a filled row is
// two dots, an empty one is one. Half as wide as a letter, and every row stays in sight.
const BARS = ['⡇', '⣇', '⣧', '⣷', '⣿'] as const
const TITLE_COLORS: Record<Exclude<KeepWarmPalette, 'calm'>, Record<Exclude<Mood, 'none'>, string>> = {
  traffic: { warm: '🟢', cooling: '🟡', urgent: '🔴', cold: '⚪' },
  heat: { warm: '🟠', cooling: '🟡', urgent: '🔵', cold: '⚪' },
}
// The quarter circles (1.4.0) and the trigrams (1.4.1, 1.4.2) still stand in front of some titles.
export const TITLE_MARKS = /^(?:⦁|∘|⡇|⣇|⣧|⣷|⣿|☷|☳|☱|☰|○|◔|◑|◕|●|🟢|🟡|🔴|🟠|🔵|⚪) /u
export const TITLE_STYLES = [{ id: 'dot', get name() { return say('Точка', 'Dot') } }, { id: 'bars', get name() { return say('Столбик', 'Column') } }, { id: 'color', get name() { return say('Цветная', 'Colour') } }] as const

/** The mark before the session's title: the same life of the cache the line shows, in the same palette. */
export function titleMarkOf(prefs: KeepWarmPrefs, mood: Mood, share: number, isGuarded: boolean) {
  if (mood === 'none') return ''
  if (prefs.titleStyle === 'dot') return `${share > 0 ? DOT_ALIVE : DOT_COLD} `
  if (prefs.titleStyle === 'bars') return `${BARS[Math.min(4, Math.max(0, Math.ceil(share * 4)))]} `
  if (prefs.palette === 'calm') return isGuarded && mood !== 'cold' ? '🟢 ' : '⚪ '
  return `${TITLE_COLORS[prefs.palette][mood]} `
}

// Both signs of a pair have to come from one font. On macOS ▰ is Menlo's and ▱ is not, so the empty
// ones were larger and stood higher (measured, 1.8.1); ▮ ▯ are both Menlo's.
const GLYPHS: Record<'blocks' | 'line' | 'dots', readonly [string, string]> = {
  blocks: ['▮', '▯'],
  line: ['━', '─'],
  dots: ['●', '○'],
}

// In the app a block is a Box one cell wide: any two are the same size and stand on the circle's centre.
const BLOCK_GAP = 0.4
const BLOCK_HEIGHT = 0.3

type Draw = Pick<Elements['desktop'], 'Box' | 'Text'>

/** The scale in the chosen design. `line` and `blocks` are drawn shapes where the surface has them, characters on the terminal. */
export function scale(
  { Box, Text }: Draw,
  look: { design: KeepWarmDesign; share: number; color: Color | undefined; cells: number; isTerminal: boolean },
) {
  const { design, share, color, cells, isTerminal } = look
  const part = Math.min(1, Math.max(0, share))
  if (design === 'mini') return <Box />
  if (design === 'line' && !isTerminal) {
    return (
      <Box width={cells} height={0.3} flexShrink={0} backgroundColor="promptBorder">
        <Box width={`${Math.round(part * 100)}%`} height={0.3} backgroundColor={color ?? 'inactive'} />
      </Box>
    )
  }
  const filled = part > 0 ? Math.max(1, Math.ceil(part * cells)) : 0
  if (design === 'blocks' && !isTerminal) {
    return (
      <Box flexShrink={0} flexWrap="nowrap" alignItems="center" columnGap={BLOCK_GAP}>
        {Array.from({ length: cells }, (_, i) => (
          <Box width={1} height={BLOCK_HEIGHT} flexShrink={0} backgroundColor={i < filled ? (color ?? 'inactive') : 'promptBorder'} />
        ))}
      </Box>
    )
  }
  const [full, empty] = GLYPHS[design]
  return (
    <Box flexShrink={0}>
      {color ? <Text color={color}>{full.repeat(filled)}</Text> : <Text dimColor>{full.repeat(filled)}</Text>}
      <Text dimColor>{empty.repeat(cells - filled)}</Text>
    </Box>
  )
}

/** Cells the scale takes in the line, so the details can be fitted beside it. */
export function scaleCells(design: KeepWarmDesign, cells: number, isTerminal: boolean) {
  if (design === 'mini') return 0
  return design === 'blocks' && !isTerminal ? Math.ceil(cells * (1 + BLOCK_GAP)) : cells
}

export function clockTime(ms: number) {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** "меньше минуты", "47 мин", "1 ч 20 мин", "2 д 3 ч"; in English "47 min", "1 h 20 min", "2 d 3 h". */
export function span(ms: number) {
  if (ms < MIN_MS) return say('меньше минуты', 'under a minute')
  const [d, h, min] = [say('д', 'd'), say('ч', 'h'), say('мин', 'min')]
  const minutes = Math.floor((ms % HOUR_MS) / MIN_MS)
  const hours = Math.floor((ms % DAY_MS) / HOUR_MS)
  const days = Math.floor(ms / DAY_MS)
  if (days > 0) return hours > 0 ? `${days} ${d} ${hours} ${h}` : `${days} ${d}`
  if (hours > 0) return minutes > 0 ? `${hours} ${h} ${minutes} ${min}` : `${hours} ${h}`
  return `${minutes} ${min}`
}

export function tokens(n: number) {
  if (n >= 1_000_000) {
    const millions = (n / 1_000_000).toFixed(1)
    return say(`${millions.replace('.', ',')} млн`, `${millions}M`)
  }
  const thousands = Math.round(n / 1000)
  return say(`${thousands} тыс.`, `${thousands}k`)
}

/** 1 пинг, 2 пинга, 5 пингов. */
export function pingCount(n: number) {
  if (langNow() === 'en') return `${n} ${n === 1 ? 'ping' : 'pings'}`
  const tens = n % 100
  const ones = n % 10
  if (ones === 1 && tens !== 11) return `${n} пинг`
  return ones >= 2 && ones <= 4 && (tens < 12 || tens > 14) ? `${n} пинга` : `${n} пингов`
}

/** After "до": 1 пинга, 2 пингов. English has no such form. */
export function pingsOf(n: number) {
  if (langNow() === 'en') return pingCount(n)
  return n % 10 === 1 && n % 100 !== 11 ? `${n} пинга` : `${n} пингов`
}

/** The details that fit in `room` cells, in order, each with the " · " before it; the first that does not fit ends the row. */
export function fit(parts: readonly string[], room: number) {
  const shown: string[] = []
  let left = room
  for (const part of parts) {
    left -= part.length + 5
    if (left < 0) break
    shown.push(part)
  }
  return shown
}

const LANG_IDS: readonly KeepWarmLang[] = ['auto', 'ru', 'en']
const ON_MODES = ['auto', 'timer', 'open'] as const

/** What the store held, whatever an earlier version wrote there. */
export function readPrefs(value: unknown): KeepWarmPrefs {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Partial<Record<keyof KeepWarmPrefs, unknown>>
  // Up to 1.7.0 the mod spoke only Russian and kept no language: who set it up then goes on in Russian.
  const isOlder = typeof value === 'object' && value !== null && v.lang === undefined
  return {
    lang: isOlder ? 'ru' : (LANG_IDS.find(id => id === v.lang) ?? DEFAULT_PREFS.lang),
    design: DESIGNS.find(d => d.id === v.design)?.id ?? DEFAULT_PREFS.design,
    palette: PALETTES.find(p => p.id === v.palette)?.id ?? DEFAULT_PREFS.palette,
    time: typeof v.time === 'boolean' ? v.time : DEFAULT_PREFS.time,
    details: typeof v.details === 'boolean' ? v.details : DEFAULT_PREFS.details,
    shares: Array.isArray(v.shares) ? SHARES.map(part => part.id).filter(id => (v.shares as unknown[]).includes(id)) : DEFAULT_PREFS.shares,
    sideWidget: typeof v.sideWidget === 'boolean' ? v.sideWidget : DEFAULT_PREFS.sideWidget,
    titleStyle: TITLE_STYLES.find(style => style.id === v.titleStyle)?.id ?? DEFAULT_PREFS.titleStyle,
    leadMin: LEADS.find(l => l === v.leadMin) ?? DEFAULT_PREFS.leadMin,
    timerHours: typeof v.timerHours === 'number' && Number.isFinite(v.timerHours) ? clampHours(v.timerHours) : DEFAULT_PREFS.timerHours,
    smart: typeof v.smart === 'boolean' ? v.smart : DEFAULT_PREFS.smart,
    smartHours: SMART_HOURS.find(h => h.id === v.smartHours)?.id ?? DEFAULT_PREFS.smartHours,
    smartPings: SMART_PINGS.find(n => n === v.smartPings) ?? DEFAULT_PREFS.smartPings,
    smartMin: SMART_SIZES.find(n => n === v.smartMin) ?? DEFAULT_PREFS.smartMin,
  }
}

/** The session's own settings out of the store or a list in the panel: only what is set and makes sense. */
export function readOwn(value: unknown): KeepWarmOwn {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Partial<Record<keyof KeepWarmOwn, unknown>>
  const known = readPrefs(v)
  const onMode = ON_MODES.find(m => m === v.onMode)
  return {
    ...(known.leadMin === v.leadMin && { leadMin: known.leadMin }),
    ...(known.timerHours === v.timerHours && { timerHours: known.timerHours }),
    ...(known.smartHours === v.smartHours && { smartHours: known.smartHours }),
    ...(known.smartPings === v.smartPings && { smartPings: known.smartPings }),
    ...(known.smartMin === v.smartMin && { smartMin: known.smartMin }),
    ...(onMode && { onMode }),
  }
}

export function readTotals(value: unknown): KeepWarmTotals {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Partial<Record<keyof KeepWarmTotals, unknown>>
  const count = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : 0)
  return { since: count(v.since), pings: count(v.pings), spent: count(v.spent), returns: count(v.returns), saved: count(v.saved) }
}

const ON_WORDS = ['on', 'вкл', 'включи', 'включить', 'греть', 'грей']
const OPEN_WORDS = ['без срока', 'всегда', 'no limit', 'forever']
const OFF_WORDS = ['off', 'выкл', 'выключи', 'выключить', 'стоп', 'stop']
const STATUS_WORDS = ['', 'status', 'статус']
const SMART_WORDS = ['auto', 'авто', 'умный']
const COMMON_WORDS = ['как у всех', 'общие', 'common', 'shared']
const APPLY_WORDS = ['применить всем', 'применить ко всем', 'apply all']
// Before "авто" or "выкл": the shared setting, not this session's.
const ALL = /^(?:для всех|всем|все|all)\s+/
const PANEL_WORDS = ['settings', 'настройки', 'панель']
const LANG_WORDS: Record<KeepWarmLang, readonly string[]> = {
  auto: ['язык авто', 'язык системы', 'language auto'],
  ru: ['русский', 'по-русски', 'russian', 'язык русский', 'language russian'],
  en: ['english', 'in english', 'английский', 'по-английски', 'язык английский', 'language english'],
}
const DURATION = /^(\d+(?:[.,]\d+)?)\s*(h|ч|час|часа|часов|m|min|м|мин)$/
const UNTIL = /^(?:until|до)\s+(\d{1,2}):(\d{2})$/

export type Asked = { kind: 'lang'; lang: KeepWarmLang } | { kind: 'status' | 'off' | 'smart' | 'common' | 'all-off' | 'all-smart' | 'apply' | 'panel' | 'unknown' } | { kind: 'on'; stopAt: number }

/** "/keepwarm вкл 3ч", "/keepwarm до 18:00", "/keepwarm выкл", in Russian or English. `stopAt` 0 = no stop time. */
export function readCommand(args: string, now: number): Asked {
  const words = args.trim().toLowerCase()
  if (STATUS_WORDS.includes(words)) return { kind: 'status' }
  if (OFF_WORDS.includes(words)) return { kind: 'off' }
  if (OPEN_WORDS.includes(words)) return { kind: 'on', stopAt: 0 }
  if (SMART_WORDS.includes(words)) return { kind: 'smart' }
  if (COMMON_WORDS.includes(words)) return { kind: 'common' }
  if (APPLY_WORDS.includes(words)) return { kind: 'apply' }
  const lang = LANG_IDS.find(id => LANG_WORDS[id].includes(words))
  if (lang) return { kind: 'lang', lang }
  if (ALL.test(words)) {
    const forAll = words.replace(ALL, '')
    return { kind: OFF_WORDS.includes(forAll) ? 'all-off' : SMART_WORDS.includes(forAll) ? 'all-smart' : 'unknown' }
  }
  if (PANEL_WORDS.includes(words)) return { kind: 'panel' }
  const [first = '', ...others] = words.split(/\s+/)
  const when = ON_WORDS.includes(first) ? others.join(' ') : words
  if (when === '') return { kind: 'on', stopAt: 0 }
  const duration = DURATION.exec(when)
  if (duration) {
    const unit = /^(h|ч)/.test(duration[2] ?? '') ? HOUR_MS : MIN_MS
    return { kind: 'on', stopAt: now + Number((duration[1] ?? '').replace(',', '.')) * unit }
  }
  const until = UNTIL.exec(when)
  if (!until || Number(until[1]) > 23 || Number(until[2]) > 59) return { kind: 'unknown' }
  const at = new Date(now)
  at.setHours(Number(until[1]), Number(until[2]), 0, 0)
  return { kind: 'on', stopAt: at.getTime() > now ? at.getTime() : at.getTime() + DAY_MS }
}
