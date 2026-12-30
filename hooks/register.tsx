import type { EngineInterface, ModelUsage, Register, SessionUsage } from 'claude-code'

import type { KeepWarmChoice, KeepWarmFailure, KeepWarmLang, KeepWarmOrder, KeepWarmOwn, KeepWarmPing, KeepWarmPrefs, KeepWarmSaved, KeepWarmTotals, KeepWarmTtl, KeepWarmView } from '../types'
import {
  circleOf, clampHours, clockTime, colorOf, DEFAULT_PREFS, DESIGNS, fit, LEADS, MAX_HOURS, MODES, MOOD_TITLE, moodOf, PALETTES, pingCount, pingsOf, priceOf,
  readCommand, readOwn, readPrefs, readTotals, scale, scaleCells, SHARES, shareTexts, SMART_HOURS, SMART_NAME, SMART_PINGS, SMART_SIZES, smartOf, span, TITLE_MARKS, TITLE_STYLES, titleMarkOf, tokens,
} from './look'
import { langInOutput, langNow, LANGS, say, setSystemLang, speak } from './lang'
import { failedText, ORDER_PREFIX, ORDER_TICK_MS, readOrders, VIEW_BEAT_MS, VIEW_MAX_AGE_MS, VIEW_PREFIX, VIEW_VERSION } from './bridge'
import type { Mode } from './look'

const HOUR_MS = 60 * 60_000
const FIVE_MIN_MS = 5 * 60_000
// The cache lengths Claude Code offers today; a value seen elsewhere is still accepted.
const KNOWN_TTLS_MS = [FIVE_MIN_MS, HOUR_MS]
// Keep-warm only for a cache this long or longer: on a short cache, pinging every few
// minutes costs more than the single re-write it saves after any real break.
const KEEP_WARM_MIN_TTL_MS = 30 * 60_000
// A ping goes out this long before the cache would expire (52 min into a 1-hour cache), and
// never in its last minute: a cold cache is never pinged. 52 min comes before Claude Code's
// idle compaction, which compacts a long idle conversation at 90% of the hour (54 min); a later
// ping would mean fewer of them, and the lead leaves minutes of retries if the API is busy.
// The cache's life runs from when a request reaches the server, a moment after the time
// recorded here, so the real deadline is slightly later than computed.
// The person picks the lead in the panel (`leadMin`); 8 minutes unless they do.
const PING_MARGIN_MS = 60_000
// After a failed ping, wait this long before trying again inside the window.
const PING_RETRY_MS = 30_000
// Without an explicit stop time, keep-warm stops itself after this many pings in a row
// (~15 h): past ~30 h idle, re-writing the cache once is cheaper than pinging.
const MAX_PINGS = 20
// One check every 15 s: local reads only (clock, session figures, settings), no model call.
// The line is redrawn only when its text changes, at most once a minute.
const TICK_MS = 15_000
// How long the system may take to name its language.
const LANG_WAIT_MS = 2_000
const PING_PENDING_MS = 5 * 60_000
// A request reading at least this share of the conversation from cache found it still warm.
const HIT_SHARE = 0.5
// A re-write after a shorter gap is a change to the prompt (compaction, a model switch),
// not an expiry, so it says nothing about the cache's length.
const EVIDENCE_GAP_MS = FIVE_MIN_MS + 30_000
// A reopened session reports how long ago its last answer came. Its cache's life began when
// that last request was sent, a little earlier: counting from this much before the answer keeps
// the ping early rather than late (a late ping would re-write a cache that already went cold).
const RESUME_MARGIN_MS = 3 * 60_000
// With keep-warm off, the band names what is at stake once this little time is left.
const EXPIRING_MS = 10 * 60_000
// The scale's length in the line, on a narrow terminal, in the panel and in its little samples.
const LINE_CELLS = 10
const NARROW_CELLS = 6
const PANEL_CELLS = 20
const SAMPLE_CELLS = 6
const SAMPLE_SHARE = 0.65
// Below these widths the line drops the scale, then the settings button (the command still opens it).
const NARROW_COLUMNS = 80
const SETTINGS_COLUMNS = 56
const SCALE_COLUMNS = 40
// Space between the details, in the surface's own units (columns on the terminal).
const DETAIL_GAP = 2
// The line is kept tight: the space between its parts, and between the circle and the scale in the app,
// where a gap may be less than a character.
const LINE_GAP = 1
const DOT_GAP = 0.4
// The settings button of the line is an icon, to save room. U+FE0E keeps the gear from turning into an emoji.
const GEAR = '⚙\uFE0E'
const CROSS = '✕'
// The settings panel.
const PANE = 'keepwarm'
// The small form in the desktop app's side column is a pane of its own: under one id the panel took its
// place, and closing the panel closed the widget with it.
const WIDGET = 'keepwarm-widget'
const paneTitle = () => say('Пифагор Кэш Вармер', 'Pifagor Cache Warmer')
const PANE_COLUMNS = 50
const PANE_ROWS = 28
// The session's title in the app's list starts with a mark that shows how much of the cache's life is
// left (`titleMarkOf`), whether or not keep-warm is on. The app asks before changing a title you typed
// yourself, so such a title gets the mark only when you switch keep-warm on by hand; titles the app
// generated change without asking.
// The userConfig key in plugin.json that switches the title mark off.
const TITLE_MARK_OPTION = 'title_mark'
// The userConfig key in plugin.json that turns keep-warm on in every new session.
const DEFAULT_ON_OPTION = 'default_on'
const TITLE_SYNC_MS = 5 * 60_000
const GET_SESSION_TOOL = 'mcp__ccd_session_mgmt__get_session'
const SET_TITLE_TOOL = 'mcp__ccd_session_mgmt__set_session_title'
// A title nobody typed: the app changes it without asking.
const FREE_TITLE = /\((?:auto-generated title|title set by an agent)\)/
const TITLE_FIELD = /"title"\s*:\s*"((?:[^"\\]|\\.)*)"/
const HISTORY_SHOWN = 5
// In a list of the session's own settings: take the shared value.
const AS_ALL = 'all'
const TABS = [
  { id: 'session', get name() { return say('Эта сессия', 'This session') } },
  { id: 'all', get name() { return say('Все сессии', 'All sessions') } },
  { id: 'look', get name() { return say('Вид', 'Look') } },
] as const
// The look, shared by every session on this computer.
const PREFS_KEY = 'prefs'
// What the pings cost and saved, summed over every session, in input tokens at the API's price
// ratios: reading the cache costs a tenth of an input token, writing it for an hour costs two.
// When the person last asked every session to drop its own settings; each obeys at its next check.
const APPLY_KEY = 'apply-all'
const TOTALS_KEY = 'totals'
const READ_PRICE = 0.1
const WRITE_PRICE = 2
const STORE_TRIES = 5
const PING_TEXT = 'Keep-warm ping. Reply with just "ok".'
const COMMAND = 'keepwarm'
const STORE_PREFIX = 'session:'
const STORE_MAX_AGE_MS = 7 * 24 * HOUR_MS
// Shared by every session: the cache length the plan showed last. Claude Code reports the plan
// only with a response, so a session reopened after a relaunch would otherwise not know its
// cache length (and could not keep it warm) until its first answer.
const PLAN_TTL_KEY = 'plan-ttl'
// Rate-limit windows that only a Claude subscription reports; an API key or a cloud provider reports none.
const PLAN_WINDOWS = ['five_hour', 'seven_day']
const PLAN_LIMIT_PERCENT = 100
// The windows can come a moment after an answer: with a plan seen before, only this many answers
// in a row without them mean an API key (one empty look labelled a subscription "API key").
const API_AFTER_ANSWERS = 3
const TTL_VALUE = /^(\d+)\s*(s|m|h)$/
const waitsText = () => say('начнём греть после вашего сообщения', 'starts after your next message')
// After an app restart Claude Code can repeat (fork) a conversation only once it has answered in
// this run. Until then the ping is a real message instead: it shows in the chat, Claude answers
// "ok", and from then on the pings are invisible again. Same window, so never on a cold cache.
const visiblePingText = () => say(
  'Пинг мода «Пифагор Кэш Вармер», чтобы кэш не остыл. Ответь ровно "ок" и ничего больше. Инструменты не используй.',
  'Ping from the Pifagor Cache Warmer mod, to keep the cache warm. Reply with exactly "ok" and nothing else. Use no tools.',
)
const showsInChat = () => say(' (будет виден в чате)', ' (shows in the chat)')
// The visible ping is a real turn, and after a restart Claude Code re-sends the project's
// instruction files (CLAUDE.md, the files it imports, MEMORY.md) with it: 130k tokens in a big
// project. If the conversation, those files and this much room for the ping and its reply do not
// fit in the window's free space (before the compaction reserve), the turn would fail ("Prompt is
// too long") or be compacted, which a ping must never cause: keep-warm then waits for the
// person's own message instead.
const VISIBLE_PING_ROOM = 30_000
// Only where Claude Code gives no breakdown of the window: wait above this share of it.
const VISIBLE_PING_MAX_FILL = 0.75
const nearlyFullText = () => say('диалог почти заполнен: ждём ваше сообщение', 'conversation nearly full: waiting for your message')

const LAST = { plugin: 'pifagor-cache-warmer', key: 'lastRequestAt' } as const
const KEEP_WARM = { plugin: 'pifagor-cache-warmer', key: 'keepWarm' } as const
const STOP_AT = { plugin: 'pifagor-cache-warmer', key: 'stopAt' } as const
const ON_SINCE = { plugin: 'pifagor-cache-warmer', key: 'onSince' } as const
const PREFS = { plugin: 'pifagor-cache-warmer', key: 'prefs' } as const
const TITLE_NOTE = { plugin: 'pifagor-cache-warmer', key: 'titleNote' } as const
const TITLE_MARKED = { plugin: 'pifagor-cache-warmer', key: 'titleMark' } as const
const TOTALS = { plugin: 'pifagor-cache-warmer', key: 'totals' } as const
const CHOICE = { plugin: 'pifagor-cache-warmer', key: 'choice' } as const
const OWN = { plugin: 'pifagor-cache-warmer', key: 'own' } as const
const APPLIED = { plugin: 'pifagor-cache-warmer', key: 'appliedAt' } as const
const PANEL_TAB = { plugin: 'pifagor-cache-warmer', key: 'panelTab' } as const
const PANEL_OPEN = { plugin: 'pifagor-cache-warmer', key: 'panelOpen' } as const
const LAST_USE = { plugin: 'pifagor-cache-warmer', key: 'lastUse' } as const
const WIDGET_CLOSED = { plugin: 'pifagor-cache-warmer', key: 'widgetClosed' } as const
const NOW = { plugin: 'pifagor-cache-warmer', key: 'now' } as const
const PINGS = { plugin: 'pifagor-cache-warmer', key: 'pings' } as const
const TTL = { plugin: 'pifagor-cache-warmer', key: 'ttl' } as const
const LAST_USAGE = { plugin: 'pifagor-cache-warmer', key: 'lastUsage' } as const
const CONTEXT = { plugin: 'pifagor-cache-warmer', key: 'contextTokens' } as const
const WAITING = { plugin: 'pifagor-cache-warmer', key: 'isWaiting' } as const
const SAW_RESPONSE = { plugin: 'pifagor-cache-warmer', key: 'sawResponse' } as const
const SHORT_AFTER = { plugin: 'pifagor-cache-warmer', key: 'shortAfterMs' } as const
const SURVIVED = { plugin: 'pifagor-cache-warmer', key: 'survivedMs' } as const
const WAITS = { plugin: 'pifagor-cache-warmer', key: 'waitsForMessage' } as const
const RESTORED = { plugin: 'pifagor-cache-warmer', key: 'restored' } as const
const PING_ERROR = { plugin: 'pifagor-cache-warmer', key: 'pingError' } as const
const NEARLY_FULL = { plugin: 'pifagor-cache-warmer', key: 'nearlyFull' } as const

// The module's own variables start over on a reload; what must survive one is in $.state.
// `titleMark` is the user's "Mark the session title" setting; changing it in /config reloads
// the module, so it is read once in register(), like `defaultOn` ("On in new sessions").
// `isUnseen`: the store had nothing for this session at start; `startedNew`: Claude Code started
// it as a new session (not reopened). `planTtl` mirrors the shared PLAN_TTL_KEY;
// `savedTtl` is the length this session's own cache had when the store last saw it.
// `visiblePingAt`: when a visible ping was submitted, until its request is seen.
// `pingTurnId`: the visible ping's turn, which is no sign of use when it ends.
// `answersWithoutPlan`: answers since the plan's windows were last seen.
// `roomChecked`: whether this process has worked out if the visible ping fits.
// `isFirstRequest`: the first request after a start says nothing about the cache's length.
// `markedFor`, `hadWidget`: what the last check saw, so the title and the widget follow a change.
// `mark`: the title mark last worked out.
// `band`, `bandSaved`: how the app last asked for the line above the prompt, and what of it the store has.
// `titleRefused`: the app or the person turned the last rename down: not asked again until the next switch.
// `since`: when this process took the session up. `reopened`: what Claude Code says of a session /resume is about to open.
// `orca`: the session its view and orders are under, Orca's number of the chat, the chat's sessions before this
// one, the last order that failed, and what the last view said; undefined outside Orca.
const live: {
  since: number
  reopened: { lastAt: number; contextTokens: number } | undefined
  orca: { sessionId: string; chat: string; before: string[]; done: number; failed: KeepWarmFailure | undefined; shown: string; shownAt: number; isBusy: boolean } | undefined
  storeKey: string
  pingPendingUntil: number
  shownKey: string
  titleMark: boolean
  defaultOn: boolean
  isUnseen: boolean
  startedNew: boolean
  planTtl: KeepWarmTtl | undefined
  savedTtl: KeepWarmTtl | undefined
  isFirstRequest: boolean
  visiblePingAt: number
  pingTurnId: string
  answersWithoutPlan: number
  roomChecked: boolean
  titleRefused: boolean
  band: Record<string, string | number | boolean>
  bandSaved: string
  markedFor: string
  mark: string
  hadWidget: boolean | undefined
  knowsSystemLang: boolean
} = {
  since: 0,
  reopened: undefined,
  orca: undefined,
  storeKey: '',
  pingPendingUntil: 0,
  shownKey: '',
  titleMark: true,
  defaultOn: false,
  isUnseen: false,
  startedNew: false,
  planTtl: undefined,
  savedTtl: undefined,
  isFirstRequest: true,
  visiblePingAt: 0,
  pingTurnId: '',
  answersWithoutPlan: 0,
  roomChecked: false,
  titleRefused: false,
  band: {},
  bandSaved: '',
  markedFor: '',
  mark: '',
  hadWidget: undefined,
  knowsSystemLang: false,
}

function cacheLength(ms: number) {
  return span(ms)
}

// "5m", "1h", "30m", "90s": any length, so a cache length Claude Code adds later still reads.
function parseTtl(value: unknown) {
  if (typeof value !== 'string') return 0
  const m = TTL_VALUE.exec(value.trim())
  if (!m) return 0
  return Number(m[1]) * (m[2] === 'h' ? HOUR_MS : m[2] === 'm' ? 60_000 : 1000)
}

// Keeps what the plan showed for the next session that opens before its first answer; written
// only when it changes, though this runs on every check.
async function rememberPlan($: EngineInterface, ttl: NonNullable<KeepWarmTtl>): Promise<KeepWarmTtl> {
  if (live.planTtl?.ms !== ttl.ms || live.planTtl?.reason !== ttl.reason) {
    live.planTtl = ttl
    await $.store.set(PLAN_TTL_KEY, ttl)
  }
  return ttl
}

// The same precedence Claude Code itself applies, then the plan: a subscription within its
// limits gets the hour, one over its limit (paying usage credits) and an API key get 5 minutes.
async function detectTtl($: EngineInterface, usage: SessionUsage): Promise<KeepWarmTtl> {
  if ((await $.env.get('FORCE_PROMPT_CACHING_5M')) === '1') return { ms: FIVE_MIN_MS, reason: 'setting' }
  const fromEnv = parseTtl(await $.env.get('CLAUDE_CODE_PROMPT_CACHE_TTL'))
  if (fromEnv) return { ms: fromEnv, reason: 'setting' }
  // Only this one setting: asked by its key, Claude Code hands over its value and nothing else.
  const fromSettings = parseTtl(await $.settings.read({ key: 'promptCacheTtl' }))
  if (fromSettings) return { ms: fromSettings, reason: 'setting' }
  if ((await $.env.get('ENABLE_PROMPT_CACHING_1H')) === '1') return { ms: HOUR_MS, reason: 'setting' }

  const plan = usage.rateLimits.filter(w => PLAN_WINDOWS.includes(w.kind))
  if (plan.length === 0) {
    // The windows arrive with the first response, so before one an empty list proves nothing:
    // until then, go by the length this session's cache had when last saved (what its last
    // request really got), else by what the plan showed last time in any session.
    // A saved "API key" next to a plan seen since may be that wrong label: the plan wins.
    const known = live.planTtl && live.planTtl.reason !== 'api' ? live.planTtl : undefined
    const { value: sawResponse = false } = await $.state.get(SAW_RESPONSE)
    if (!sawResponse) return (live.savedTtl?.reason === 'api' ? known : live.savedTtl) ?? live.planTtl ?? null
    if (known && live.answersWithoutPlan < API_AFTER_ANSWERS) return known
    return rememberPlan($, { ms: FIVE_MIN_MS, reason: 'api' })
  }
  live.answersWithoutPlan = 0
  return rememberPlan(
    $,
    plan.some(w => w.percentUsed >= PLAN_LIMIT_PERCENT) ? { ms: FIVE_MIN_MS, reason: 'overage' } : { ms: HOUR_MS, reason: 'subscription' },
  )
}

// What the cache actually did beats what the settings say: if it went cold after a gap it
// should have survived, use the longest known length shorter than that gap.
function correctTtl(base: KeepWarmTtl, shortAfterMs: number): KeepWarmTtl {
  if (!base || shortAfterMs <= 0 || shortAfterMs >= base.ms - PING_MARGIN_MS) return base
  const shorter = KNOWN_TTLS_MS.filter(ms => ms < shortAfterMs)
  return { ms: shorter.length ? Math.max(...shorter) : FIVE_MIN_MS, reason: 'observed' }
}

// Each request after an idle gap shows whether the cache outlived that gap: a read clears an
// earlier "went cold too soon" and proves the cache lasts at least that long; a re-write after a
// gap the cache should have survived records one. Except once per such proof: a re-write after a
// gap the cache has already outlived means it was dropped early, not that it is shorter (the
// API's cache is best-effort: on 2026-12-03 every overnight session's cache went cold within
// half an hour, after hours of pings that read it), and that request has just cached it again for its full
// length. Returns true for that case; a second one in a row counts as a shorter cache.
async function observe($: EngineInterface, gapMs: number, usage: ModelUsage) {
  const total = usage.cache_read_input_tokens + usage.cache_creation_input_tokens
  if (total === 0 || gapMs < EVIDENCE_GAP_MS) return false
  const { value: survived = 0 } = await $.state.get(SURVIVED)
  if (usage.cache_read_input_tokens >= HIT_SHARE * total) {
    await $.state.set(SHORT_AFTER, 0)
    if (gapMs > survived) await $.state.set(SURVIVED, gapMs)
    return false
  }
  const { value: ttl = null } = await $.state.get(TTL)
  const expected = ttl?.reason === 'observed' ? HOUR_MS : (ttl?.ms ?? HOUR_MS)
  if (gapMs >= expected - PING_MARGIN_MS) return false
  await $.state.set(SURVIVED, 0)
  // The pings' gaps vary by a check or two, hence the margin.
  if (gapMs <= survived + PING_MARGIN_MS) return true
  const { value: shortAfter = 0 } = await $.state.get(SHORT_AFTER)
  await $.state.set(SHORT_AFTER, shortAfter > 0 ? Math.min(shortAfter, gapMs) : gapMs)
  return false
}

// /clear and /resume empty `$.state` and change the session's id while checks may be under way. RESTORED is read
// last: true means nothing read before it was already empty, so defaults never land over what was saved.
async function save($: EngineInterface) {
  if (!live.storeKey) return
  const { value: lastRequestAt = 0 } = await $.state.get(LAST)
  const { value: keepWarm = false } = await $.state.get(KEEP_WARM)
  const { value: stopAt = 0 } = await $.state.get(STOP_AT)
  const { value: ttl = null } = await $.state.get(TTL)
  const { value: onSince = 0 } = await $.state.get(ON_SINCE)
  const { value: choice = 'default' } = await $.state.get(CHOICE)
  const { value: own = {} } = await $.state.get(OWN)
  const { value: appliedAt = 0 } = await $.state.get(APPLIED)
  const { value: restored = false } = await $.state.get(RESTORED)
  if (!restored) return
  const saved: KeepWarmSaved = { lastRequestAt, keepWarm, stopAt, ttl, onSince, choice, own, appliedAt, since: live.since, savedAt: await $.clock.now() }
  await $.store.set(live.storeKey, saved)
}

// The session this process is in from now on: what the store has of it, else the choice of `heirTo`, the
// session it goes on from. Only the choice: the countdown and the pings are a conversation's own.
async function take($: EngineInterface, sessionId: string, heirTo: KeepWarmSaved | undefined) {
  const saved = (await $.store.get(STORE_PREFIX + sessionId)) as KeepWarmSaved | undefined
  if (saved) {
    if (saved.ttl && typeof saved.ttl.ms === 'number') live.savedTtl = saved.ttl
    const { value: last = 0 } = await $.state.get(LAST)
    if (saved.lastRequestAt > last) await $.state.set(LAST, saved.lastRequestAt)
  }
  const chosen = saved ?? heirTo
  if (chosen) {
    await $.state.set(KEEP_WARM, chosen.keepWarm)
    await $.state.set(STOP_AT, chosen.stopAt ?? 0)
    await $.state.set(ON_SINCE, chosen.onSince ?? 0)
    const choice: KeepWarmChoice = chosen.choice ?? (chosen.isMuted ? 'off' : 'default')
    await $.state.set(CHOICE, choice)
    await $.state.set(OWN, readOwn(chosen.own))
  } else live.isUnseen = true
  const at = await $.store.get(APPLY_KEY)
  await $.state.set(APPLIED, chosen ? (chosen.appliedAt ?? 0) : typeof at === 'number' ? at : 0)
  live.storeKey = STORE_PREFIX + sessionId
  await $.state.set(RESTORED, true)
  await save($)
}

// Setting another stop time while it is on keeps the time it has been on for.
async function setKeepWarm($: EngineInterface, isOn: boolean, stopAt: number) {
  const t = await $.clock.now()
  const { value: wasOn = false } = await $.state.get(KEEP_WARM)
  const { value: onSince = 0 } = await $.state.get(ON_SINCE)
  await $.state.set(ON_SINCE, isOn ? (wasOn && onSince > 0 ? onSince : t) : 0)
  await $.state.set(NOW, t)
  await $.state.set(KEEP_WARM, isOn)
  await $.state.set(STOP_AT, isOn ? stopAt : 0)
  await $.state.set(PINGS, [])
  await $.state.set(PING_ERROR, '')
  live.titleRefused = false
  await save($)
  await syncTitle($)
}

// The one switch of the panel, the line and the command: a session is in one mode at a time.
// "For a time" and "no limit" run over the session's own choice between automatic and off, which
// is what it goes back to when the time is up.
async function chooseMode($: EngineInterface, mode: Mode) {
  if (mode !== 'off') await setOwn($, { onMode: mode })
  if (mode === 'off' || mode === 'auto') {
    await $.state.set(CHOICE, mode)
    await setKeepWarm($, false, 0)
  } else {
    const { timerHours } = await prefsHere($)
    await setKeepWarm($, true, mode === 'timer' ? (await $.clock.now()) + timerHours * HOUR_MS : 0)
  }
}

async function chooseHours($: EngineInterface, hours: number) {
  const timerHours = clampHours(hours)
  await setOwn($, { timerHours, onMode: 'timer' })
  await setKeepWarm($, true, (await $.clock.now()) + timerHours * HOUR_MS)
}

// Back to the mode shared by every session, whatever it is now or becomes later.
async function followAll($: EngineInterface) {
  await $.state.set(CHOICE, 'default')
  await setKeepWarm($, false, 0)
}

// The shared settings everywhere, now: whatever sessions had of their own is dropped, their timers
// included. The other sessions see the request in the store at their next check.
async function applyToAll($: EngineInterface) {
  await $.store.set(APPLY_KEY, await $.clock.now())
  await obeyAll($)
  $.ui.toast(say(`Общие настройки применены. Открытые сессии подхватят их за ${TICK_MS / 1000} секунд.`, `Shared settings applied. Open sessions pick them up within ${TICK_MS / 1000} seconds.`))
}

async function obeyAll($: EngineInterface) {
  const at = await $.store.get(APPLY_KEY)
  const { value: applied } = await $.state.get(APPLIED)
  if (typeof at !== 'number' || at <= (applied ?? 0)) return
  // A session just opened, its choice not back yet: there is nothing to drop, and nothing may be saved.
  if (applied === undefined) return $.state.set(APPLIED, at)
  await $.state.set(APPLIED, at)
  await $.state.set(OWN, {})
  await followAll($)
}

// The line's "on": the mode last picked here, else the shared one, else for a time.
async function switchOn($: EngineInterface) {
  const { value: own = {} } = await $.state.get(OWN)
  if (own.onMode) return chooseMode($, own.onMode)
  const { smart } = await loadPrefs($)
  return smart ? followAll($) : chooseMode($, 'timer')
}

// The "On in new sessions" setting: keep-warm on for a session Claude Code started new and the
// store has never seen. A reopened session keeps its own switch, even once the store has forgotten
// it after a week. Needs both the start event and the restore, which come in either order.
async function switchOnIfNew($: EngineInterface) {
  if (!live.defaultOn || !live.isUnseen || !live.startedNew) return
  live.isUnseen = false
  await setKeepWarm($, true, 0)
}

// The conversation starts over (cleared, or replaced by its summary): nothing of it is cached
// until the next request writes it.
async function startOver($: EngineInterface) {
  await $.state.set(LAST, 0)
  await $.state.set(PINGS, [])
  await $.state.set(SAW_RESPONSE, false)
  await $.state.set(CONTEXT, 0)
  await $.state.set(LAST_USAGE, null)
  await $.state.set(PING_ERROR, '')
  await $.state.set(NOW, await $.clock.now())
  live.roomChecked = false
  await save($)
}

// Puts the mark on this session's title in the app's list while keep-warm is on, and takes it
// off otherwise (or always, with the setting off). Runs on every switch, at start (which also
// clears a mark a crash left behind) and every few minutes (a title the app regenerated loses
// the mark). Outside the desktop app there are no session tools and nothing is marked.
async function syncTitle($: EngineInterface, isForced = true) {
  const s = await snapshot($)
  const isMarked = live.titleMark && !(s.ttl && s.ttl.ms < KEEP_WARM_MIN_TTL_MS)
  // Until the first answer the app may still be naming the session, and a reopened one keeps its mark.
  if (isMarked && (s.last === 0 || (!s.isOn && s.smart === 'start'))) return
  const mark = isMarked ? titleMarkOf(s.prefs, s.mood, s.share, s.isGuarded) : ''
  if (!isForced && mark === live.mark) return
  live.mark = mark
  let note = ''
  try {
    const found = await $.tool.call({ tool: GET_SESSION_TOOL, session_id: 'self' })
    const match = TITLE_FIELD.exec(found.text ?? '')
    if (!match) note = mark && `${say('Приложение не назвало сессию', 'The app did not name the session')}${found.deny ? `: ${found.deny}` : '.'}`
    else {
      const title: string = JSON.parse(`"${match[1]}"`)
      // A typed title gets one mark, which then stays as it is until keep-warm is off: each change is a question.
      const isTyped = !FREE_TITLE.test(found.text ?? '')
      if (isTyped && s.isOn && mark && TITLE_MARKS.test(title)) return
      const wanted = (isTyped && !s.isOn ? '' : mark) + title.replace(TITLE_MARKS, '')
      if (isTyped && !s.isOn && mark) note = say('Это название набрали вы. Мод ставит метку, только когда вы сами включаете прогрев.', 'You typed this title yourself. It gets the mark only when you switch keep-warm on by hand.')
      if (title !== wanted && live.titleRefused) return
      if (title !== wanted) {
        const renamed = await $.tool.call({ tool: SET_TITLE_TOOL, session_id: 'self', title: wanted })
        live.titleRefused = Boolean(renamed.deny)
        if (renamed.deny) note = say(`Приложение не дало переименовать: ${renamed.deny}`, `The app refused the rename: ${renamed.deny}`)
      }
    }
  } catch (error) {
    // No session tools here: a terminal session.
    note = mark && say(`Списка сессий здесь нет: ${String(error)}`, `No session list here: ${String(error)}`)
  }
  const { value: was = '' } = await $.state.get(TITLE_NOTE)
  if (was !== note) await $.state.set(TITLE_NOTE, note)
}

// The ping re-sends the main thread's last request outside the conversation with one short
// question after it: it reads the conversation from cache (restarting its life), adds no
// message, and runs even while the session waits on a question or a permission prompt.
async function ping($: EngineInterface, startedAt: number, lastRequestAt: number) {
  const r = await $.model.fork({ prompt: PING_TEXT })
  if (!r.isAnswered && r.reason === 'nothing-to-fork') {
    // Claude Code has no request of this conversation to repeat yet: send the visible one.
    await $.state.set(WAITS, true)
    // The smart mode never writes in the chat: only a session switched on by hand does.
    const { value: isOn = false } = await $.state.get(KEEP_WARM)
    if (!isOn) return
    const { value: contextTokens = 0 } = await $.state.get(CONTEXT)
    const { context } = await $.session.usage()
    if (!(await checkRoom($, context.window, contextTokens))) await visiblePing($, startedAt)
    return
  }
  if (!r.isAnswered && r.reason === 'api-error') {
    // A busy or failing API may answer on a retry; a request the API refuses (the conversation
    // over the model's limit, for one) gets the same answer every time, so stop and say so.
    const status = r.status ?? 0
    if (status >= 400 && status < 500 && status !== 429) {
      await $.state.set(PING_ERROR, `HTTP ${status}`)
      $.ui.toast(say(`Пинг не прошёл (HTTP ${status}), кэш остынет как обычно.`, `Ping failed (HTTP ${status}), the cache will expire as usual.`))
      return
    }
    $.ui.toast(say(`Пинг не прошёл (HTTP ${status || '?'}), повторим через ${PING_RETRY_MS / 1000} с.`, `Ping failed (HTTP ${status || '?'}), retrying in ${PING_RETRY_MS / 1000} s.`))
    live.pingPendingUntil = startedAt + PING_RETRY_MS
    return
  }
  const { cache_read_input_tokens: read, cache_creation_input_tokens: written } = r.usage
  const isHit = read > 0 && read >= HIT_SHARE * (read + written)
  const done: KeepWarmPing = { at: startedAt, isHit, read }
  const { value: pings = [] } = await $.state.get(PINGS)
  await $.state.set(PINGS, [...pings, done].slice(-MAX_PINGS))
  await addTotals($, { pings: 1, spent: read * READ_PRICE + written * WRITE_PRICE })
  // A ping that found the cache cold proves the cache is shorter than assumed, which pauses
  // keep-warm (another cold ping would only pay for a full re-write again), unless the cache had
  // already outlived as long a gap: then it was dropped early, and this ping has cached it again.
  const gapMs = startedAt - lastRequestAt
  if (await observe($, gapMs, r.usage)) {
    $.ui.toast(say(`Кэш пропал раньше срока, хотя до этого держался ${span(gapMs)}. Пинг записал его заново, греем дальше.`, `The cache was dropped early, though it had lasted ${span(gapMs)} before. The ping wrote it again, keep-warm goes on.`))
  }
  await $.state.set(LAST, startedAt)
  await save($)
}

// Whether the visible ping would not fit: the conversation, the instruction files Claude Code
// re-sends after a restart, and the ping with its reply must all fit in the window's free space.
// Claude Code estimates the breakdown locally (no request), from the same figures as /context.
async function visiblePingWontFit($: EngineInterface, window: number, contextTokens: number) {
  try {
    const { breakdown } = (await $.session.usage({ breakdown: 'summary' })).context
    if (breakdown) {
      const free = breakdown.categories.filter(c => c.kind === 'free').reduce((n, c) => n + c.tokens, 0)
      const instructions = breakdown.memoryFiles.reduce((n, f) => n + f.tokens, 0)
      return free < instructions + VISIBLE_PING_ROOM
    }
  } catch {
    // No breakdown here: go by the share of the window below.
  }
  return window > 0 && contextTokens >= VISIBLE_PING_MAX_FILL * window
}

// Works out once per start, and only while the next ping would be the visible one, whether it
// fits; the line shows the answer before the ping is due.
async function checkRoom($: EngineInterface, window: number, contextTokens: number) {
  live.roomChecked = true
  const wontFit = await visiblePingWontFit($, window, contextTokens)
  const { value: was = false } = await $.state.get(NEARLY_FULL)
  if (wontFit !== was) await $.state.set(NEARLY_FULL, wontFit)
  return wontFit
}

// The fallback ping: a real prompt, so it shows in the chat with Claude's "ok". Its request reads
// the conversation from cache like the invisible ping, and the turn.step hook records it.
async function visiblePing($: EngineInterface, startedAt: number) {
  live.visiblePingAt = startedAt
  const r = await $.prompt.submit({ text: visiblePingText() })
  if (typeof r.drop === 'string') {
    live.visiblePingAt = 0
    $.ui.toast(say(`Пинг не отправлен: ${r.drop}`, `Ping not sent: ${r.drop}`))
  }
}

const BAND_KEY = 'band-check'

async function tick($: EngineInterface) {
  const t = await $.clock.now()
  // Why the line is missing where it is: a render hook may not write, so what it saw is stored here.
  const band = JSON.stringify(live.band)
  if (live.bandSaved !== band) {
    live.bandSaved = band
    await $.store.set(BAND_KEY, { at: t, session: live.storeKey, ...live.band })
  }
  const { sideWidget, palette, titleStyle } = await loadPrefs($)
  await obeyAll($)
  if (live.hadWidget !== sideWidget) {
    live.hadWidget = sideWidget
    void syncWidget($)
  }
  const { leadMin } = await prefsHere($)
  const usage = await $.session.usage()
  const { value: shortAfter = 0 } = await $.state.get(SHORT_AFTER)
  const ttl = correctTtl(await detectTtl($, usage), shortAfter)
  const { value: last = 0 } = await $.state.get(LAST)

  // Redraw only when what the band shows would change: each minute, and whenever the cache
  // length or the context size moves. A reopened session reports its size before its first
  // answer, while the engine has none yet: keep that one until the engine has its own.
  const { value: knownContext = 0 } = await $.state.get(CONTEXT)
  const contextTokens = usage.context.tokens ?? knownContext
  const shownKey = `${Math.floor(t / 60_000)}|${ttl?.ms ?? 0}|${ttl?.reason ?? ''}|${contextTokens}|${last}|${shortAfter}`
  if (shownKey !== live.shownKey) {
    live.shownKey = shownKey
    await $.state.set(TTL, ttl)
    await $.state.set(CONTEXT, contextTokens)
    await $.state.set(NOW, t)
  }

  const { value: isOn = false } = await $.state.get(KEEP_WARM)
  const { value: stopAt = 0 } = await $.state.get(STOP_AT)
  // Invisible once the conversation has answered in this run; before that, the visible ping,
  // whose fit is worked out once so the line can say in advance when it has to wait.
  const { value: sawResponse = false } = await $.state.get(SAW_RESPONSE)
  const { value: waits = false } = await $.state.get(WAITS)
  const needsVisible = !sawResponse || waits
  const smart = await smartState($, t, contextTokens, needsVisible)
  const isWarming = isOn || smart === 'ready'
  const markFor = `${shownKey}|${isOn}|${smart}|${palette}|${titleStyle}`
  if (live.markedFor !== markFor) {
    live.markedFor = markFor
    void syncTitle($, false)
  }
  if (isOn && stopAt > 0 && t >= stopAt) {
    await setKeepWarm($, false, 0)
    $.ui.toast(say(`Время прогрева вышло в ${clockTime(stopAt)}, как вы просили.`, `Keep-warm ended at ${clockTime(stopAt)}, as you asked.`))
    return
  }
  if (!isWarming) return
  if (needsVisible && !live.roomChecked) await checkRoom($, usage.context.window, contextTokens)
  const idle = t - last
  const isPingWindow =
    ttl !== null &&
    ttl.ms >= KEEP_WARM_MIN_TTL_MS &&
    last > 0 &&
    idle >= ttl.ms - leadMin * 60_000 &&
    idle < ttl.ms - PING_MARGIN_MS
  if (!isPingWindow || t < live.pingPendingUntil) return

  const { value: pings = [] } = await $.state.get(PINGS)
  if (isOn && stopAt === 0 && pings.length >= MAX_PINGS) {
    await setKeepWarm($, false, 0)
    $.ui.toast(say(`Прогрев выключился сам: ${pingCount(MAX_PINGS)} подряд без вас. Кэш остынет.`, `Keep-warm switched itself off: ${pingCount(MAX_PINGS)} in a row without you. The cache will expire.`))
    return
  }
  live.pingPendingUntil = t + PING_PENDING_MS
  const { value: nearlyFull = false } = await $.state.get(NEARLY_FULL)
  if (!needsVisible) await ping($, t, last)
  else if (!nearlyFull) await visiblePing($, t)
}

// What the smart mode makes of this session now: see `smartOf`.
async function smartState($: EngineInterface, t: number, contextTokens: number, isNextVisible: boolean) {
  const prefs = await prefsHere($)
  const { value: choice = 'default' } = await $.state.get(CHOICE)
  const { value: lastUse = 0 } = await $.state.get(LAST_USE)
  const { value: ttl = null } = await $.state.get(TTL)
  return smartOf(prefs, { choice, lastUse, contextTokens, isNextVisible, now: t, pingEvery: (ttl?.ms ?? HOUR_MS) - prefs.leadMin * 60_000 })
}

// The person is back after longer than the cache lives by itself, and pings kept it: without them
// this request would have written the conversation anew instead of reading it.
async function countReturn($: EngineInterface, t: number, usage: ModelUsage) {
  const { value: lastUse = 0 } = await $.state.get(LAST_USE)
  const { value: pings = [] } = await $.state.get(PINGS)
  const { value: ttl = null } = await $.state.get(TTL)
  const { cache_read_input_tokens: read, cache_creation_input_tokens: written } = usage
  if (pings.length === 0 || lastUse === 0 || t - lastUse <= (ttl?.ms ?? HOUR_MS) || read < HIT_SHARE * (read + written)) return
  await addTotals($, { returns: 1, saved: read * (WRITE_PRICE - READ_PRICE) })
}

// Sessions share the sums, so each write goes in only over the version it was worked out from.
async function addTotals($: EngineInterface, more: Partial<KeepWarmTotals>) {
  for (let attempt = 0; attempt < STORE_TRIES; attempt++) {
    const { value, version } = await $.store.get(TOTALS_KEY, { isVersioned: true })
    const was = readTotals(value)
    const totals: KeepWarmTotals = {
      since: was.since || (await $.clock.now()),
      pings: was.pings + (more.pings ?? 0),
      spent: was.spent + (more.spent ?? 0),
      returns: was.returns + (more.returns ?? 0),
      saved: was.saved + (more.saved ?? 0),
    }
    const { isSet } = await $.store.set(TOTALS_KEY, totals, { ifVersion: version })
    if (!isSet) continue
    await $.state.set(TOTALS, totals)
    return
  }
}

// The look and the sums, read from the store shared by every session: a change made in one shows
// in the others at their next check.
async function loadPrefs($: EngineInterface) {
  const prefs = readPrefs(await $.store.get(PREFS_KEY))
  await useLang($, prefs)
  const { value: known } = await $.state.get(PREFS)
  if (JSON.stringify(known) !== JSON.stringify(prefs)) await $.state.set(PREFS, prefs)
  const totals = readTotals(await $.store.get(TOTALS_KEY))
  const { value: knownTotals } = await $.state.get(TOTALS)
  if (JSON.stringify(knownTotals) !== JSON.stringify(totals)) await $.state.set(TOTALS, totals)
  return prefs
}

// The computer's language, for `auto`: Claude Code's own `language` setting, else the system's, else the
// terminal's. Looked up once per load, and only while the person has not chosen a language in the mod.
async function findSystemLang($: EngineInterface) {
  live.knowsSystemLang = true
  setSystemLang(await systemLangName($))
}

async function systemLangName($: EngineInterface): Promise<string> {
  try {
    const chosen: unknown = await $.settings.read({ key: 'language' })
    if (typeof chosen === 'string' && chosen.trim()) return chosen
    const { platform } = await $.session.info()
    const asks = platform === 'macos' ? $.process.run(['/usr/bin/defaults', 'read', '-g', 'AppleLanguages'], { timeoutMs: LANG_WAIT_MS })
      : platform === 'windows' ? $.process.run(['reg', 'query', 'HKCU\\Control Panel\\International', '/v', 'LocaleName'], { timeoutMs: LANG_WAIT_MS })
        : undefined
    const answer = await asks
    const found = answer?.exitCode === 0 ? langInOutput(answer.stdout) : ''
    if (found) return found
  } catch {
    // Not allowed or not there: the terminal's language is the next best.
  }
  return (await $.env.get('LC_ALL')) || (await $.env.get('LC_MESSAGES')) || (await $.env.get('LANG')) || ''
}

async function useLang($: EngineInterface, prefs: KeepWarmPrefs) {
  if (prefs.lang === 'auto' && !live.knowsSystemLang) await findSystemLang($)
  speak(prefs.lang)
}

async function registerCommand($: EngineInterface) {
  await $.command.register({
    name: COMMAND,
    description: say(
      'Прогрев кэша этой сессии: 3ч, до 18:00, без срока, авто, выкл, как у всех. Для всех сессий: все авто, все выкл, применить всем. Панель: настройки',
      'Keeps this session\'s cache warm: 3h, until 18:00, no limit, auto, off, shared. For every session: all auto, all off, apply all. Panel: settings',
    ),
    argumentHint: say(
      '[3ч | до 18:00 | без срока | авто | выкл | как у всех | все авто | все выкл | применить всем | настройки]',
      '[3h | until 18:00 | no limit | auto | off | shared | all auto | all off | apply all | settings]',
    ),
    immediate: true,
  })
}

// The texts change at once; the other sessions follow at their next check, the command's own line in the
// menu there at their next start.
async function setLang($: EngineInterface, lang: KeepWarmLang) {
  await setPrefs($, { lang })
  try {
    await registerCommand($)
  } catch (error) {
    $.ui.log(`keep-warm: the command keeps its old description: ${String(error)}`)
  }
}

async function setPrefs($: EngineInterface, change: Partial<KeepWarmPrefs>) {
  const prefs = readPrefs({ ...readPrefs(await $.store.get(PREFS_KEY)), ...change })
  await useLang($, prefs)
  await $.store.set(PREFS_KEY, prefs)
  await $.state.set(PREFS, prefs)
}

// The settings in force in this session: the shared ones, with its own over them.
// `readPrefs`: after /reload-plugins the session still holds what the version before stored, without the newer settings.
async function prefsHere($: EngineInterface) {
  const shared = readPrefs((await $.state.get(PREFS)).value)
  const { value: own = {} } = await $.state.get(OWN)
  return { ...shared, ...own }
}

// Touches this session alone. A value left undefined goes back to the shared one.
async function setOwn($: EngineInterface, change: Partial<Record<keyof KeepWarmOwn, unknown>>) {
  const { value: own = {} } = await $.state.get(OWN)
  await $.state.set(OWN, readOwn({ ...own, ...change }))
  await save($)
}

// The title mark is a plugin setting Claude Code itself keeps (it is in /config too). Writing it reloads the mod.
async function setTitleMark($: EngineInterface, isOn: boolean) {
  const { deny } = await $.config.set({ key: 'pifagor-cache-warmer.title_mark', value: isOn })
  if (deny) {
    $.ui.toast(say(`Настройка не изменилась: ${deny}`, `The setting did not change: ${deny}`))
    return
  }
  live.titleMark = isOn
  live.titleRefused = false
  await $.state.set(TITLE_MARKED, isOn)
  await syncTitle($)
}

// The small form in the desktop app's side column follows the shared setting, except where the person closed it.
async function syncWidget($: EngineInterface) {
  try {
    const { sideWidget } = await loadPrefs($)
    const { value: isClosed = false } = await $.state.get(WIDGET_CLOSED)
    const isOpen = (await $.ui.panes()).some(pane => pane.id === WIDGET)
    if (!sideWidget && isOpen) await $.ui.close({ id: WIDGET })
    if (!sideWidget || isOpen || isClosed || !(await $.session.surfaces()).includes('desktop')) return
    await $.ui.open({ id: WIDGET, title: paneTitle(), placement: 'widget' })
  } catch (error) {
    $.ui.log(`keep-warm: the widget did not open: ${String(error)}`)
  }
}

// Switched on by hand, it comes back here too, even after its cross was pressed.
async function setWidget($: EngineInterface, isOn: boolean) {
  await setPrefs($, { sideWidget: isOn })
  live.hadWidget = isOn
  if (isOn) await $.state.set(WIDGET_CLOSED, false)
  await syncWidget($)
}

// The panel is open only when asked for. A pane keeps the seat it was first shown in, so one the
// person has minimized is closed before it opens anew.
async function openPanel($: EngineInterface) {
  if ((await $.ui.panes()).some(pane => pane.id === PANE)) await $.ui.close({ id: PANE })
  await $.ui.open({ id: PANE, title: paneTitle(), focus: true, closeOnEscape: true, columns: PANE_COLUMNS, rows: PANE_ROWS })
  await $.state.set(PANEL_OPEN, true)
}

// The line's settings button: a second press closes what the first one opened.
async function togglePanel($: EngineInterface) {
  const { value: isOpen = false } = await $.state.get(PANEL_OPEN)
  if (!isOpen || !(await $.ui.panes()).some(pane => pane.id === PANE)) return openPanel($)
  await $.ui.close({ id: PANE })
  await $.state.set(PANEL_OPEN, false)
}

// Everything the line, the panel, the widget and the command say, worked out once.
async function snapshot($: EngineInterface) {
  const { value: last = 0 } = await $.state.get(LAST)
  const { value: now = 0 } = await $.state.get(NOW)
  const { value: isOn = false } = await $.state.get(KEEP_WARM)
  const { value: onSince = 0 } = await $.state.get(ON_SINCE)
  const { value: stopAt = 0 } = await $.state.get(STOP_AT)
  const { value: pings = [] } = await $.state.get(PINGS)
  const { value: ttl = null } = await $.state.get(TTL)
  const { value: contextTokens = 0 } = await $.state.get(CONTEXT)
  const { value: isWaiting = false } = await $.state.get(WAITING)
  const { value: shortAfter = 0 } = await $.state.get(SHORT_AFTER)
  const { value: waits = false } = await $.state.get(WAITS)
  const { value: sawResponse = false } = await $.state.get(SAW_RESPONSE)
  const { value: pingError = '' } = await $.state.get(PING_ERROR)
  const { value: nearlyFull = false } = await $.state.get(NEARLY_FULL)
  const shared = readPrefs((await $.state.get(PREFS)).value)
  speak(shared.lang)
  const { value: own = {} } = await $.state.get(OWN)
  const prefs = await prefsHere($)
  const { value: totals = readTotals(undefined) } = await $.state.get(TOTALS)
  const { value: choice = 'default' } = await $.state.get(CHOICE)
  const { value: lastUse = 0 } = await $.state.get(LAST_USE)
  const { value: isPanelOpen = false } = await $.state.get(PANEL_OPEN)
  const { value: lastUsage = null } = await $.state.get(LAST_USAGE)

  const leadMs = prefs.leadMin * 60_000
  const t = Math.max(now, last)
  const ttlMs = ttl?.ms ?? HOUR_MS
  const canKeepWarm = ttl !== null && ttl.ms >= KEEP_WARM_MIN_TTL_MS
  // The next ping has to be the visible one: before the conversation has answered in this run.
  const isNextVisible = !sawResponse || waits
  const isBlocked = isNextVisible && nearlyFull
  const smart = await smartState($, t, contextTokens, isNextVisible)
  const mode: Mode = isOn ? (stopAt > 0 ? 'timer' : 'open') : smart === 'off' ? 'off' : 'auto'
  const isActive = isOn || smart === 'ready'
  const isGuarded = isActive && canKeepWarm && !pingError && !isBlocked
  const expiresAt = last + ttlMs
  const remaining = expiresAt - t
  const isWarm = last > 0 && remaining > 0
  const share = isWarm ? remaining / ttlMs : 0
  const mood = moodOf(last > 0, share, isGuarded)
  const color = colorOf(prefs.palette, mood, isGuarded)
  // No switch where keep-warm can never ping (an API key, or a short cache set on purpose).
  const canToggle = isOn || !ttl || canKeepWarm || ttl.reason === 'overage' || ttl.reason === 'observed'

  const isPaused = isActive && ttl !== null && !canKeepWarm
  const status = isPaused ? say('прогрев на паузе', 'keep-warm is paused') : mode === 'timer' ? say(`греем до ${clockTime(stopAt)}`, `keeping warm until ${clockTime(stopAt)}`) : mode === 'open' ? say('греем без срока', 'keeping warm, no limit') : SMART_NAME[smart]
  const main = last === 0 ? say('кэша пока нет', 'no cache yet') : isWarm ? span(remaining) : say(`остыл в ${clockTime(expiresAt)}`, `went cold at ${clockTime(expiresAt)}`)
  const until = isWarm ? say(` до ${clockTime(expiresAt)}`, ` until ${clockTime(expiresAt)}`) : ''
  const nextPing = isWarm && isGuarded ? `${clockTime(expiresAt - leadMs)}${isNextVisible ? showsInChat() : ''}` : ''

  // What needs the person's eye, shown even in the short line.
  const alerts: string[] = []
  if (isWaiting && isWarm) alerts.push(say('Claude ждёт ваш ответ', 'Claude is waiting for your answer'))
  if (ttl && !canKeepWarm) {
    if (ttl.reason === 'observed') alerts.push(say(`кэш пропал через ${span(shortAfter)}, раньше срока`, `cache gone after ${span(shortAfter)}, sooner than expected`))
    else if (ttl.reason === 'overage') alerts.push(say(`лимит плана исчерпан, кэш живёт ${cacheLength(ttl.ms)}`, `over the plan limit, the cache lasts ${cacheLength(ttl.ms)}`))
    else alerts.push(say(`кэш живёт ${cacheLength(ttl.ms)} (${TTL_REASON[ttl.reason]}), для прогрева нужен час`, `the cache lasts ${cacheLength(ttl.ms)} (${TTL_REASON[ttl.reason]}), keep-warm needs an hour`))
  } else if (isActive) {
    if (pingError) alerts.push(say(`пинг не прошёл: ${pingError}`, `ping failed: ${pingError}`))
    else if (!ttl) alerts.push(waitsText())
    else if (isBlocked) alerts.push(nearlyFullText())
  }

  const details: string[] = []
  const lastPing = pings[pings.length - 1]
  if (nextPing) details.push(say(`пинг в ${nextPing}`, `ping at ${nextPing}`))
  if (isOn && onSince > 0 && t - onSince >= 60_000) details.push(say(`включён ${span(t - onSince)}`, `on for ${span(t - onSince)}`))
  if (lastPing) details.push(`${pingCount(pings.length)} ${lastPing.isHit ? '✓' : '✗'}`)
  if (contextTokens > 0 && last > 0) {
    if (!isWarm) details.push(say(`следующее сообщение перезапишет ${tokens(contextTokens)}`, `next message re-writes ${tokens(contextTokens)}`))
    else if (!isGuarded && remaining < EXPIRING_MS) details.push(say(`потом перезапись ${tokens(contextTokens)}`, `then ${tokens(contextTokens)} to re-write`))
    else details.push(say(`в кэше ${tokens(contextTokens)}`, `${tokens(contextTokens)} cached`))
  }

  // The hours still ahead, so the number in the panel and the time beside it always agree.
  const hours = mode === 'timer' ? clampHours(Math.ceil((stopAt - t) / HOUR_MS - 0.01)) : prefs.timerHours
  // What the session goes back to once its time is up.
  const isAutoNext = choice === 'auto' || (choice === 'default' && prefs.smart)
  // Whether the mode was picked here, or is the one every session has.
  const isOwnMode = isOn || choice !== 'default'
  const pingEvery = ttlMs - leadMs
  const autoUntil = lastUse + prefs.smartPings * pingEvery + ttlMs

  return { isOn, mode, isOwnMode, shared, own, smart, hours, isAutoNext, pingEvery, autoUntil, isPanelOpen, totals, now: t, stopAt, pings, ttl, contextTokens, isNextVisible, prefs, isGuarded, expiresAt, isWarm, share, mood, color, canToggle, status, main, until, nextPing, alerts, details, last, lastUsage }
}

const TTL_REASON = {
  get subscription() { return say('подписка', 'subscription') },
  get api() { return say('API-ключ', 'API key') },
  get overage() { return say('лимит плана исчерпан', 'over the plan limit') },
  get setting() { return say('ваши настройки', 'your settings') },
  get observed() { return say('остывал раньше срока', 'it went cold early') },
}

function pingLine(p: KeepWarmPing) {
  return `${clockTime(p.at)} · ${p.isHit ? say(`прочитано ${tokens(p.read)} из кэша`, `${tokens(p.read)} read from cache`) : say('кэш уже остыл', 'cache was already cold')}`
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>

function modeName(mode: Mode) {
  return MODES.find(m => m.id === mode)?.name ?? ''
}

function hoursName(prefs: KeepWarmPrefs) {
  const name = SMART_HOURS.find(h => h.id === prefs.smartHours)?.name ?? ''
  return name.slice(0, 1).toLowerCase() + name.slice(1)
}

// What the chosen mode does, right now and next, in plain words.
function modeText(s: Snapshot): string[] {
  if (s.mode === 'timer') {
    return [say(`Греет до ${clockTime(s.stopAt)}, потом ${s.isAutoNext ? 'вернётся в «Авто»' : 'выключится'}.`, `Keeps warm until ${clockTime(s.stopAt)}, then ${s.isAutoNext ? 'goes back to Auto' : 'switches off'}.`), priceOf(Math.max(1, Math.floor((s.hours * HOUR_MS) / s.pingEvery)))]
  }
  if (s.mode === 'open') {
    return [say('Греет, пока вы сами не нажмёте «Выкл».', 'Keeps warm until you press Off.'), say(`Страховка: остановится после ${pingsOf(MAX_PINGS)} подряд без ваших сообщений, это около ${Math.round((MAX_PINGS * s.pingEvery) / HOUR_MS)} часов.`, `Safety stop: after ${pingsOf(MAX_PINGS)} in a row without a message from you, about ${Math.round((MAX_PINGS * s.pingEvery) / HOUR_MS)} hours.`)]
  }
  if (s.mode === 'off') return [s.isWarm ? say(`Не греет. Кэш остынет в ${clockTime(s.expiresAt)}.`, `Not keeping warm. The cache expires at ${clockTime(s.expiresAt)}.`) : say('Не греет.', 'Not keeping warm.')]
  const rule = say('Сам решает, греть или нет, пока вы отошли.', 'Decides by itself whether to keep warm while you are away.')
  if (s.smart === 'ready') return [rule, say(`Сейчас греет. Не вернётесь: ${pingCount(s.prefs.smartPings)}, и кэш остынет в ${clockTime(s.autoUntil)}.`, `Keeping warm now. If you stay away: ${pingCount(s.prefs.smartPings)}, then the cache expires at ${clockTime(s.autoUntil)}.`)]
  if (s.smart === 'short') return [rule, say(`Сейчас не греет: в диалоге ${tokens(s.contextTokens)}, а нужно от ${tokens(s.prefs.smartMin)} Короткий дешевле записать заново.`, `Not now: the conversation has ${tokens(s.contextTokens)} tokens and the rule asks for ${tokens(s.prefs.smartMin)}. A short one is cheaper to write again.`)]
  if (s.smart === 'hours') return [rule, say(`Сейчас не греет: вы выбрали ${hoursName(s.prefs)}.`, `Not now: you chose ${hoursName(s.prefs)}.`)]
  if (s.smart === 'spent') return [rule, say('Перерыв затянулся, пинги закончились. Начнёт снова после вашего сообщения.', 'A long break, the pings are used up. Starts again after your message.')]
  return [rule, say('Начнёт после первого ответа Claude.', "Starts after Claude's first answer.")]
}

function signed(n: number) {
  return `${n >= 0 ? '+' : '-'}${tokens(Math.abs(n))}`
}

function totalRows(totals: KeepWarmTotals): [string, string][] {
  return [
    [say('Пинги', 'Pings'), say(`${totals.pings}, потрачено ${tokens(totals.spent)}`, `${totals.pings}, ${tokens(totals.spent)} spent`)],
    [say('Возвраты в тёплый кэш', 'Returns to a warm cache'), say(`${totals.returns}, сбережено ${tokens(totals.saved)}`, `${totals.returns}, ${tokens(totals.saved)} saved`)],
  ]
}

function balanceText(totals: KeepWarmTotals) {
  return say(`${pingCount(totals.pings)} за ${tokens(totals.spent)}, возвратов в тёплый кэш ${totals.returns}, баланс ${signed(totals.saved - totals.spent)}`, `${pingCount(totals.pings)} for ${tokens(totals.spent)}, returns to a warm cache: ${totals.returns}, balance ${signed(totals.saved - totals.spent)}`)
}

// The samples in the panel: a cache two thirds full, and the colours from hot to nearly lost.
const SAMPLE_MOODS = ['warm', 'cooling', 'urgent'] as const

function sampleColor(palette: KeepWarmPrefs['palette']) {
  return colorOf(palette, 'warm', true)
}

// In Orca nothing draws the line or the panel, so the Orca plugin draws them from what is stored here.
async function joinOrca($: EngineInterface, sessionId: string) {
  // A Claude another session started from its shell inherits that chat's number: it is not that chat.
  if (await $.env.get('CLAUDE_CODE_CHILD_SESSION')) return
  const chat = (await $.env.get('ORCA_AGENT_SESSION_ID')) ?? ''
  if (!chat && !(await $.env.get('ORCA_PANE_KEY'))) return
  const before = chat ? (await sameChat($, chat, sessionId)).map(s => s.id) : []
  // Orca clears a chat by starting a new process: until `moveInOrca` it stands in for the session before.
  const isKnown = Boolean(await $.store.get(STORE_PREFIX + sessionId))
  const from = isKnown ? sessionId : (before[0] ?? sessionId)
  const view = (await $.store.get(VIEW_PREFIX + from)) as Partial<KeepWarmView> | undefined
  live.orca = { sessionId: from, chat, before, done: typeof view?.done === 'number' ? view.done : 0, failed: view?.failed, shown: '', shownAt: 0, isBusy: false }
}

// The other sessions of a chat, the one opened last first. Not by the dates of the views: a process Orca has
// replaced may live on for a while and write its view last.
async function sameChat($: EngineInterface, chat: string, sessionId: string) {
  const found: { id: string; since: number }[] = []
  for (const key of await $.store.keys()) {
    const id = key.slice(VIEW_PREFIX.length)
    if (!key.startsWith(VIEW_PREFIX) || id === sessionId) continue
    if (((await $.store.get(key)) as Partial<KeepWarmView> | undefined)?.chat !== chat) continue
    const saved = (await $.store.get(STORE_PREFIX + id)) as KeepWarmSaved | undefined
    found.push({ id, since: saved?.since ?? saved?.savedAt ?? 0 })
  }
  return found.sort((a, b) => b.since - a.since)
}

async function dropFromOrca($: EngineInterface, id: string) {
  await $.store.delete(VIEW_PREFIX + id)
  await $.store.delete(ORDER_PREFIX + id)
}

// The view and the orders go on under the session's new id; what was still asked of the old one is done first.
async function moveInOrca($: EngineInterface, sessionId: string) {
  const { orca } = live
  if (!orca) return
  if (orca.sessionId !== sessionId) {
    await obeyOrca($)
    const old = orca.sessionId
    orca.sessionId = sessionId
    orca.before = orca.before.filter(id => id !== sessionId)
    orca.shown = ''
    await dropFromOrca($, old)
  }
  await showInOrca($)
}

async function showInOrca($: EngineInterface) {
  const { orca } = live
  if (!orca) return
  const s = await snapshot($)
  const t = await $.clock.now()
  const view: Omit<KeepWarmView, 'at'> = {
    v: VIEW_VERSION,
    lang: langNow(),
    chat: orca.chat,
    done: orca.done,
    ...(orca.failed && { failed: orca.failed }),
    mode: s.mode,
    isOwnMode: s.isOwnMode,
    isGuarded: s.isGuarded,
    canToggle: s.canToggle,
    status: s.status,
    explain: modeText(s),
    alerts: s.alerts,
    lastRequestAt: s.last,
    expiresAt: s.last > 0 ? s.expiresAt : 0,
    ttl: s.ttl,
    stopAt: s.stopAt,
    nextPingAt: s.nextPing ? s.expiresAt - s.prefs.leadMin * 60_000 : 0,
    isNextVisible: s.isNextVisible,
    contextTokens: s.contextTokens,
    usage: s.lastUsage,
    pings: s.pings.slice(-HISTORY_SHOWN),
    pingCount: s.pings.length,
    prefs: s.shared,
    own: s.own,
    totals: s.totals,
  }
  const shown = JSON.stringify(view)
  if (shown === orca.shown && t - orca.shownAt < VIEW_BEAT_MS) return
  // Once the session has ended, or before the next one is read, the state is empty: that is not what is in force.
  const { value: restored = false } = await $.state.get(RESTORED)
  if (!restored) return
  // Its view removed by a process that opened the chat later: this one is closing and has no more to say.
  if (orca.chat && orca.shown && !(await $.store.get(VIEW_PREFIX + orca.sessionId))) {
    const [last] = await sameChat($, orca.chat, orca.sessionId)
    if (last && last.since > live.since) {
      live.orca = undefined
      return
    }
  }
  await $.store.set(VIEW_PREFIX + orca.sessionId, { ...view, at: t })
  orca.shown = shown
  orca.shownAt = t
  // However long the process before this one lives on, what it writes goes.
  for (const id of orca.before) {
    if (await $.store.get(VIEW_PREFIX + id)) await dropFromOrca($, id)
  }
}

async function obeyOrder($: EngineInterface, order: KeepWarmOrder) {
  if (order.kind === 'mode') return order.mode === 'common' ? followAll($) : chooseMode($, order.mode)
  if (order.kind === 'hours') return chooseHours($, order.hours)
  if (order.kind === 'apply') return applyToAll($)
  // In JSON a value that goes back to the shared one is null.
  if (order.kind === 'own') return setOwn($, Object.fromEntries(Object.entries(order.change).map(([key, value]) => [key, value ?? undefined])))
  return setPrefs($, order.change as Partial<KeepWarmPrefs>)
}

// An order that fails is not tried again: the view then shows what is really in force.
async function obeyOrca($: EngineInterface) {
  const { orca } = live
  if (!orca || orca.isBusy) return
  orca.isBusy = true
  try {
    const { orders, last, dropped } = readOrders(await $.store.get(ORDER_PREFIX + orca.sessionId), orca.done, await $.clock.now())
    if (last === orca.done) return
    orca.done = last
    let failed = dropped ?? orca.failed
    for (const order of orders) {
      try {
        await obeyOrder($, order)
        if (failed && failed.id < order.id) failed = undefined
      } catch (error) {
        if (!failed || failed.id < order.id) failed = { id: order.id, text: failedText() }
        $.ui.log(`keep-warm: a request from Orca failed: ${String(error)}`)
      }
    }
    orca.failed = failed
    await showInOrca($)
  } finally {
    orca.isBusy = false
  }
}

// Views of chats closed long ago, and orders with no view beside them.
async function forgetOrca($: EngineInterface) {
  const t = await $.clock.now()
  const keys = await $.store.keys()
  const kept = new Set([live.orca?.sessionId])
  for (const key of keys.filter(k => k.startsWith(VIEW_PREFIX))) {
    const id = key.slice(VIEW_PREFIX.length)
    if (kept.has(id)) continue
    const { at = 0 } = ((await $.store.get(key)) ?? {}) as Partial<KeepWarmView>
    if (t - at <= VIEW_MAX_AGE_MS) kept.add(id)
    else await $.store.delete(key)
  }
  for (const key of keys) {
    if (key.startsWith(ORDER_PREFIX) && !kept.has(key.slice(ORDER_PREFIX.length))) await $.store.delete(key)
  }
}

export const register: Register = (on, options) => {
  live.titleMark = options[TITLE_MARK_OPTION] !== false
  live.defaultOn = options[DEFAULT_ON_OPTION] === true

  on('session.start', async ($, e, next) => {
    await loadPrefs($)
    await registerCommand($)

    const sessionId = await $.session.id()
    live.since = await $.clock.now()
    live.isFirstRequest = true
    await $.state.set(TITLE_MARKED, live.titleMark)
    const plan = (await $.store.get(PLAN_TTL_KEY)) as KeepWarmTtl | undefined
    if (plan && typeof plan.ms === 'number') live.planTtl = plan
    await joinOrca($, sessionId)

    // After an app relaunch the session's values are gone; the store keeps them per session id.
    // A reopened session may already have its last answer's time from Claude Code (the
    // classic.SessionStart hook below, which can run before or after this one): keep the later.
    const { value: restored = false } = await $.state.get(RESTORED)
    if (!restored) {
      const from = live.orca && ((await $.store.get(STORE_PREFIX + live.orca.sessionId)) as KeepWarmSaved | undefined)
      await take($, sessionId, from)
      await switchOnIfNew($)
    } else live.storeKey = STORE_PREFIX + sessionId

    // Forget sessions untouched for a week so the store stays small. Aged by the last save: a
    // session /compact or /clear just reset has no last request, yet is in use (counting from 0
    // deleted its entry, keep-warm switch included). An old entry with no date at all is kept
    // while its keep-warm is on.
    const t = await $.clock.now()
    for (const key of await $.store.keys()) {
      if (!key.startsWith(STORE_PREFIX) || key === live.storeKey) continue
      const old = (await $.store.get(key)) as KeepWarmSaved | undefined
      const at = old ? (old.savedAt ?? old.lastRequestAt) : 0
      if (!old || (at > 0 ? t - at > STORE_MAX_AGE_MS : !old.keepWarm)) await $.store.delete(key)
    }

    await forgetOrca($)
    await tick($)
    $.clock.every(TICK_MS, () => void tick($).then(() => showInOrca($)))
    if (live.orca) {
      await moveInOrca($, sessionId)
      $.clock.every(ORDER_TICK_MS, () => void obeyOrca($))
    }
    $.clock.every(TITLE_SYNC_MS, () => void syncTitle($))
    // Up to 1.2.0 the widget was the panel's own pane: one left from then is not the panel.
    const { value: isPanelOpen = false } = await $.state.get(PANEL_OPEN)
    if (!isPanelOpen && (await $.ui.panes()).some(pane => pane.id === PANE)) await $.ui.close({ id: PANE })

    return next(e)
  })

  // The desktop app joins after the session has started: the side widget waits for it.
  on('session.attach', { surface: 'desktop' }, async ($, e, next) => {
    const result = await next(e)
    void syncWidget($)
    return result
  })

  // The panel and the widget close apart. A widget closed by hand does not come back by itself in this session.
  on('ui.close', { id: PANE }, async ($, e, next) => {
    const result = await next(e)
    await $.state.set(PANEL_OPEN, false)
    return result
  })

  on('ui.close', { id: WIDGET }, async ($, e, next) => {
    const result = await next(e)
    if (e.origin.kind === 'person') await $.state.set(WIDGET_CLOSED, true)
    return result
  })

  // A session reopened (an app relaunch, a resume): Claude Code says how long ago its last
  // answer came and how big the conversation is, so the countdown carries on before the first
  // message. Its
  // 'compact' is not used: it also comes when a subagent compacts its own conversation, with
  // nothing saying so (no agent_id), which reset the main countdown. session.compact says whose.
  on('classic.SessionStart', async ($, e, next) => {
    if (e.source === 'startup') {
      live.startedNew = true
      await switchOnIfNew($)
    } else if ((e.source === 'resume' || e.source === 'fork') && typeof e.seconds_since_last_response === 'number') {
      const t = await $.clock.now()
      const lastAt = t - e.seconds_since_last_response * 1000 - RESUME_MARGIN_MS
      const { value: last = 0 } = await $.state.get(LAST)
      // Opened inside this process: the id and `$.state` are still those of the session before.
      if (live.storeKey && live.storeKey !== STORE_PREFIX + e.session_id) {
        live.reopened = { lastAt, contextTokens: e.context_tokens ?? 0 }
        return next(e)
      }
      if (lastAt > last) await $.state.set(LAST, lastAt)
      if (e.context_tokens) await $.state.set(CONTEXT, e.context_tokens)
      await $.state.set(NOW, t)
      // At a relaunch this can run before session.start has restored the saved values: `save` then
      // writes nothing, and session.start saves after it.
      await save($)
    }
    return next(e)
  })

  // /clear, /resume and /branch inside this process: another session id, an empty `$.state`, no session.start.
  // /clear and /branch go on with the same chat, so with the person's choice for it; /resume opens another
  // one, with its own.
  on('session.load', async ($, e, next) => {
    await obeyOrca($)
    const old = live.storeKey
    const result = await next(e)
    const sessionId = await $.session.id()
    if (!old || old === STORE_PREFIX + sessionId) return result
    const from = e.id === undefined ? ((await $.store.get(old)) as KeepWarmSaved | undefined) : undefined
    // Nothing is saved until the new session is read: some of the old state may still show.
    live.storeKey = ''
    live.since = await $.clock.now()
    live.isFirstRequest = true
    live.shownKey = ''
    await startOver($)
    if (live.reopened) {
      await $.state.set(LAST, live.reopened.lastAt)
      await $.state.set(CONTEXT, live.reopened.contextTokens)
      live.reopened = undefined
    }
    const applied = await $.store.get(APPLY_KEY)
    await take($, sessionId, from ?? { lastRequestAt: 0, keepWarm: false, stopAt: 0, appliedAt: typeof applied === 'number' ? applied : 0 })
    await tick($)
    await moveInOrca($, sessionId)
    return result
  })

  // A compaction of the main conversation (/compact, the threshold, a plugin) replaces it with its
  // summary, so the countdown starts over. A subagent's own (agentId) is not this cache, a
  // precomputed one is not applied yet, and a skipped one changed nothing. Read only: the
  // compaction passes on unchanged.
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if (!e.agentId && e.trigger !== 'precompute' && result.skip === undefined) {
      try {
        await startOver($)
      } catch {
        // Never fail a compaction over the countdown.
      }
    }
    return result
  })

  // Each model request of the main conversation (not a subagent's: its cache is its own):
  // it restarts the cache's life, and its usage shows whether the cache outlived the gap.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId) return yield* next(e)
    const t = await $.clock.now()
    const { value: previous = 0 } = await $.state.get(LAST)
    live.pingPendingUntil = 0
    await $.state.set(LAST, t)
    await $.state.set(NOW, t)
    await save($)
    const result = yield* next(e)
    // A request that never reached the model (an error, the conversation over its limit) did not
    // touch the cache, so its life still runs from the request before.
    const u = result?.usage
    if (!u || u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens === 0) {
      await $.state.set(LAST, previous)
      await save($)
      return result
    }
    await $.state.set(WAITS, false)
    await $.state.set(PING_ERROR, '')
    if (live.visiblePingAt > 0) {
      const { cache_read_input_tokens: read, cache_creation_input_tokens: written } = u
      const done: KeepWarmPing = { at: live.visiblePingAt, isHit: read > 0 && read >= HIT_SHARE * (read + written), read }
      const { value: pings = [] } = await $.state.get(PINGS)
      await $.state.set(PINGS, [...pings, done].slice(-MAX_PINGS))
      live.visiblePingAt = 0
      live.pingTurnId = e.turnId
      await addTotals($, { pings: 1, spent: read * READ_PRICE + written * WRITE_PRICE })
    } else if (e.turnId !== live.pingTurnId) {
      await countReturn($, t, u)
      await $.state.set(LAST_USE, t)
      await $.state.set(LAST_USAGE, { read: u.cache_read_input_tokens, written: u.cache_creation_input_tokens, fresh: u.input_tokens })
    }
    // Not the first request after a start: a restart can change the prompt itself (a new
    // Claude Code version), which re-writes the cache whatever the gap, so it proves nothing.
    const isFirst = live.isFirstRequest
    live.isFirstRequest = false
    if (previous > 0 && !isFirst) await observe($, t - previous, u)
    return result
  })

  // A turn with real requests behind it: the conversation has answered in this run (so the next
  // ping can be invisible, and an empty plan list now means an API key), and unless it was the
  // mod's own visible ping, the conversation is in use, yours or a turn it ran by itself (an
  // agent's report, another session's message): the pings in a row start over. A turn that died
  // on an error has no usage; if it was the visible ping, the line says why it failed.
  on('turn.complete', async ($, e, next) => {
    if (!e.agentId) {
      const isPingTurn = e.turnId === live.pingTurnId
      if (isPingTurn) live.pingTurnId = ''
      if (e.usage) {
        await $.state.set(SAW_RESPONSE, true)
        if (!isPingTurn) await $.state.set(PINGS, [])
        live.answersWithoutPlan++
      } else if (live.visiblePingAt > 0) {
        live.visiblePingAt = 0
        if (e.reason === 'error') {
          const why = e.answer.trim() || say('ошибка API', 'API error')
          await $.state.set(PING_ERROR, why)
          $.ui.toast(say(`Пинг не прошёл: ${why}. Кэш остынет как обычно.`, `Ping failed: ${why}. The cache will expire as usual.`))
        }
      }
    }
    return next(e)
  })

  // While Claude's question waits for an answer the turn stays open; the band says so.
  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    await $.state.set(WAITING, true)
    try {
      return await next(e)
    } finally {
      await $.state.set(WAITING, false)
    }
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const asked = readCommand(e.args, await $.clock.now())
    if (asked.kind === 'unknown') {
      return { text: say('Не понял. Примеры: /keepwarm 3ч, /keepwarm до 18:00, /keepwarm без срока, /keepwarm авто, /keepwarm выкл, /keepwarm как у всех, /keepwarm настройки. Для всех сессий: /keepwarm все авто, /keepwarm все выкл, /keepwarm применить всем', 'Not understood. Examples: /keepwarm 3h, /keepwarm until 18:00, /keepwarm no limit, /keepwarm auto, /keepwarm off, /keepwarm shared, /keepwarm settings. For every session: /keepwarm all auto, /keepwarm all off, /keepwarm apply all') }
    }
    if (asked.kind === 'panel') {
      await openPanel($)
      return { text: say('Панель настроек открыта.', 'Settings panel opened.') }
    }
    if (asked.kind === 'lang') {
      await setLang($, asked.lang)
      return { text: say('Мод теперь говорит по-русски.', 'The mod now speaks English.') }
    }
    if (asked.kind === 'off') await chooseMode($, 'off')
    if (asked.kind === 'smart') await chooseMode($, 'auto')
    if (asked.kind === 'common') await followAll($)
    if (asked.kind === 'apply') await applyToAll($)
    const isForAll = asked.kind === 'all-off' || asked.kind === 'all-smart'
    if (isForAll) await setPrefs($, { smart: asked.kind === 'all-smart' })
    if (asked.kind === 'on') await setKeepWarm($, true, asked.stopAt)

    const s = await snapshot($)
    const lines = [`${say('Эта сессия', 'This session')}: ${modeName(s.mode)}, ${s.isOwnMode ? say('выбрано здесь', 'chosen here') : say('как у всех', 'shared setting')}. ${modeText(s).join(' ')}`]
    const forAll = say(`Все сессии: ${modeName(s.shared.smart ? 'auto' : 'off')}.`, `All sessions: ${modeName(s.shared.smart ? 'auto' : 'off')}.`)
    if (isForAll) lines.unshift(say(`${forAll} Действует везде, где режим не выбран отдельно. Чтобы сбросить и там: /keepwarm применить всем.`, `${forAll} In force wherever no mode was chosen separately. To reset those too: /keepwarm apply all.`))
    else if (s.isOwnMode) lines.push(say(`${forAll} Вернуться к общему: /keepwarm как у всех.`, `${forAll} Back to the shared one: /keepwarm shared.`))
    if (s.nextPing) lines.push(say(`Следующий пинг в ${s.nextPing}, за ${s.prefs.leadMin} мин до остывания.`, `Next ping at ${s.nextPing}, ${s.prefs.leadMin} min before the cache expires.`))
    if (s.isOn && s.isNextVisible) lines.push(say('После запуска приложения первый пинг будет коротким сообщением в чате, следующие незаметны.', 'After an app start the first ping is a short message in the chat, the later ones are invisible.'))
    if (s.ttl) lines.push(say(`Кэш этой сессии живёт ${cacheLength(s.ttl.ms)} (${TTL_REASON[s.ttl.reason]}).`, `This session's cache lasts ${cacheLength(s.ttl.ms)} (${TTL_REASON[s.ttl.reason]}).`))
    if (s.ttl && s.ttl.ms < KEEP_WARM_MIN_TTL_MS) lines.push(say(`Прогрев работает, только если кэш живёт от ${span(KEEP_WARM_MIN_TTL_MS)}.`, `Keep-warm works only with a cache of ${span(KEEP_WARM_MIN_TTL_MS)} or longer.`))
    for (const p of s.pings.slice(-HISTORY_SHOWN)) lines.push(pingLine(p))
    if (s.totals.pings > 0) lines.push(say(`Итог по всем сессиям: ${balanceText(s.totals)}.`, `Every session together: ${balanceText(s.totals)}.`))
    return { text: lines.join('\n') }
  })

  // The line above the prompt. Nothing wraps: the time and the buttons keep their size, and only the
  // details that fit are drawn.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    live.band = { surface: e.surface, columns: e.props.bodyColumns, hasSurvey: e.props.hasSurvey, isCollapsed: e.props.isCollapsed }
    if (e.props.hasSurvey) return next(e)

    const { Box, Button, Text } = $.ui.resolve(e)
    const s = await snapshot($)
    const columns = e.props.bodyColumns
    const isTerminal = e.surface === 'terminal'
    // A phone is always narrow: there the settings button matters more than the scale.
    const isPhone = e.surface === 'mobile'
    const cells = columns < (isPhone ? SETTINGS_COLUMNS : SCALE_COLUMNS) ? 0 : columns < NARROW_COLUMNS ? NARROW_CELLS : LINE_CELLS
    const hasSettings = isPhone || columns >= SETTINGS_COLUMNS
    const toggle = s.mode === 'off' ? say('Включить', 'Turn on') : say('Выключить', 'Turn off')
    const buttons = [...(s.canToggle ? [toggle] : []), ...(hasSettings ? [CROSS] : [])]
    const { time: hasTime, details: hasNotes } = s.prefs
    const fixed = 2 + scaleCells(s.prefs.design, cells, isTerminal) + LINE_GAP + (hasTime ? s.main.length + s.until.length : 0)
    const room = columns - fixed - buttons.reduce((n, label) => n + label.length + 5, 0)
    // The percentages leave room for the mode and the first thing that needs the person's eye.
    const parts = shareTexts(s.lastUsage, s.prefs.shares)
    const shares = parts.slice(0, fit(parts.map(p => p.text), room - (hasNotes ? s.status.length + 1 : 0) - (s.alerts[0] ? s.alerts[0].length + 5 : 0)).length)
    const notes = fit([...(hasNotes ? [s.status] : []), ...s.alerts, ...(hasNotes ? s.details : [])], room - shares.reduce((n, p) => n + p.text.length + 1, 0))
    const status = hasNotes ? notes.shift() : undefined

    return (
      <Box alignItems="center" flexWrap="nowrap" columnGap={LINE_GAP}>
        <Box flexGrow={1} flexShrink={1} minWidth={0} overflow="hidden" flexWrap="nowrap" alignItems="center" columnGap={LINE_GAP}>
          <Box flexShrink={0} alignItems="center" columnGap={isTerminal ? LINE_GAP : DOT_GAP}>
            {s.color ? <Text color={s.color}>{circleOf(s.share)}</Text> : <Text dimColor>{circleOf(s.share)}</Text>}
            {cells > 0 && s.prefs.design !== 'mini' && scale({ Box, Text }, { design: s.prefs.design, share: s.share, color: s.color, cells, isTerminal })}
          </Box>
          {hasTime && (
            <Box flexShrink={0}>
              <Text bold tabular>{s.main}</Text>
              <Text dimColor tabular>{s.until}</Text>
            </Box>
          )}
          {shares.length > 0 && (
            <Box flexShrink={0} columnGap={1}>
              {shares.map(p => (p.color && s.isWarm ? <Text color={p.color} tabular>{p.text}</Text> : <Text dimColor tabular>{p.text}</Text>))}
            </Box>
          )}
          {status && (
            <Box flexShrink={0}>{s.isGuarded ? <Text color="success">{status}</Text> : s.isOn ? <Text color="warning">{status}</Text> : <Text dimColor>{status}</Text>}</Box>
          )}
          {notes.map(note => (
            <Box flexShrink={0}><Text dimColor>· {note}</Text></Box>
          ))}
        </Box>
        <Box flexShrink={0} gap="xs">
          {s.canToggle && <Button key="toggle" label={toggle} onPress={() => (s.mode === 'off' ? switchOn($) : chooseMode($, 'off'))} />}
          {hasSettings && (
            <Button key="settings" label={s.isPanelOpen ? say('Закрыть настройки', 'Close settings') : say('Настройки', 'Settings')} plain dimColor onPress={() => togglePanel($)}>
              {s.isPanelOpen ? CROSS : GEAR}
            </Button>
          )}
        </Box>
      </Box>
    )
  }).catch(($, e, next) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const reason = next.error.message ?? next.error.kind
    live.band = { ...live.band, error: reason }
    return (
      <Box columnGap={DETAIL_GAP}>
        <Text color="warning">{say('Прогрев кэша: строка не нарисовалась', 'Cache keep-warm: the line could not be drawn')} ({reason.slice(0, 80)})</Text>
        <Button key="settings" label={say('Настройки', 'Settings')} onPress={() => togglePanel($)} />
      </Box>
    )
  })

  // The panel: how the cache is doing, the switch with a time, the look and the settings. In its
  // small seat (the desktop app's side column) only what reads at a glance, as clicks may not reach it.
  on('ui.render', { component: 'Pane', requestId: [PANE, WIDGET] }, async ($, e) => {
    const { Box, Button, Select, Text } = $.ui.resolve(e)
    const s = await snapshot($)
    const { value: hasTitleMark = live.titleMark } = await $.state.get(TITLE_MARKED)
    const { value: titleNote = '' } = await $.state.get(TITLE_NOTE)
    const isTerminal = e.surface === 'terminal'
    const circle = s.color ? <Text color={s.color}>{circleOf(s.share)}</Text> : <Text dimColor>{circleOf(s.share)}</Text>
    const statusText = s.isGuarded ? <Text color="success">{s.status}</Text> : s.isOn ? <Text color="warning">{s.status}</Text> : <Text dimColor>{s.status}</Text>
    const wide = Math.min(PANEL_CELLS, Math.max(NARROW_CELLS, e.props.bodyColumns - 4))
    // Drawn blocks have gaps between them: fewer of them take the same width.
    const cells = Math.floor((wide * wide) / Math.max(wide, scaleCells(s.prefs.design, wide, isTerminal)))
    const bar = scale({ Box, Text }, { design: s.prefs.design === 'mini' ? 'line' : s.prefs.design, share: s.share, color: s.color, cells, isTerminal })

    if (e.props.placement === 'widget') {
      return (
        <Box flexDirection="column" gap="xs">
          <Box gap="sm" alignItems="center">
            {circle}
            <Text weight="semibold" tabular>{s.main}</Text>
            <Text dimColor tabular>{s.until.trim()}</Text>
          </Box>
          {bar}
          {statusText}
          {s.nextPing !== '' && <Text dimColor size="footnote">{say('Пинг в', 'Ping at')} {s.nextPing}</Text>}
        </Box>
      )
    }

    const facts: [string, string][] = [
      [say('Осталось', 'Left'), s.isWarm ? `${s.main},${s.until}` : s.main],
      [say('Следующий пинг', 'Next ping'), s.nextPing ? say(`в ${s.nextPing}`, `at ${s.nextPing}`) : say('не будет', 'none')],
      ...(s.contextTokens > 0 ? [[say('Размер диалога', 'Conversation'), say(`${tokens(s.contextTokens)} токенов`, `${tokens(s.contextTokens)} tokens`)] as [string, string]] : []),
    ]
    const lineToggles = [
      { key: 'time', name: say('Время', 'Time'), hint: say('Сколько осталось до сброса кэша', 'How long until the cache expires'), isOn: s.prefs.time, flip: () => setPrefs($, { time: !s.prefs.time }) },
      { key: 'details', name: say('Пояснение', 'Details'), hint: say('Режим, время пинга, размер', 'Mode, next ping, size'), isOn: s.prefs.details, flip: () => setPrefs($, { details: !s.prefs.details }) },
    ]
    const toggles = [
      { key: 'widget', name: say('Виджет сбоку', 'Side widget'), hint: say('В правой колонке приложения', "In the app's right column"), isOn: s.prefs.sideWidget, flip: () => setWidget($, !s.prefs.sideWidget) },
      { key: 'title', name: say('Метка в списке сессий', 'Mark in the session list'), hint: titleNote && !isTerminal ? titleNote : say('Сколько осталось кэшу', 'How much of the cache is left'), isOn: hasTitleMark, flip: () => setTitleMark($, !hasTitleMark) },
    ]
    const switchRow = (row: (typeof toggles)[number]) => (
      <Box justifyContent="space-between" alignItems="center" columnGap={DETAIL_GAP}>
        <Box flexDirection="column" flexShrink={1}>
          <Text>{row.name}</Text>
          <Text dimColor size="footnote">{row.hint}</Text>
        </Box>
        <Button key={`switch-${row.key}`} label={row.isOn ? say('Вкл', 'On') : say('Выкл', 'Off')} variant={row.isOn ? 'primary' : 'secondary'} onPress={() => row.flip()} />
      </Box>
    )

    const { value: tab = 'session' } = await $.state.get(PANEL_TAB)
    const isAll = tab === 'all'
    const ttlMs = s.ttl?.ms ?? HOUR_MS
    const pingEvery = ttlMs - (isAll ? s.shared : s.prefs).leadMin * 60_000
    // The same four settings in both halves: shared values, or this session's own over them.
    const picker = (field: 'leadMin' | 'smartMin' | 'smartHours' | 'smartPings', label: string, values: { value: string; name: string; note?: string }[]) => {
      const shared = String(s.shared[field])
      const own = s.own[field]
      return (
        <Select
          key={field}
          label={label}
          options={[
            ...(isAll ? [] : [{ value: AS_ALL, label: say(`как у всех (${values.find(v => v.value === shared)?.name ?? shared})`, `shared (${values.find(v => v.value === shared)?.name ?? shared})`) }]),
            ...values.map(v => ({ value: v.value, label: v.name + (v.note ?? '') })),
          ]}
          value={isAll ? shared : own === undefined ? AS_ALL : String(own)}
          onSelect={value => {
            const change = { [field]: value === AS_ALL ? undefined : field === 'smartHours' ? value : Number(value) }
            void (isAll ? setPrefs($, readOwn(change)) : setOwn($, change))
          }}
        />
      )
    }
    const tabs = (
      <Box flexDirection="column" gap="xs">
        <Box gap="xs" flexWrap="wrap">
          {TABS.map(t => (
            <Button key={`tab-${t.id}`} label={t.id === tab ? `✓ ${t.name}` : t.name} variant={t.id === tab ? 'primary' : 'secondary'} onPress={() => $.state.set(PANEL_TAB, t.id)} />
          ))}
        </Box>
        <Text dimColor>{tab === 'look' ? say('Вид один для всех сессий и меняется сразу везде.', 'One look for every session, changed everywhere at once.') : isAll ? say('Общие правила. Действуют там, где не выбрано своё.', 'Shared rules, in force where a session has none of its own.') : say('Меняется только здесь, другие сессии не затронет.', 'Changes this session only.')}</Text>
      </Box>
    )
    const rules = (
      <Box flexDirection="column" gap="md">
        <Box flexDirection="column" gap="xs">
          <Text weight="semibold">{say('Когда слать пинг', 'When to ping')}</Text>
          {picker('leadMin', say('До остывания', 'Before it expires'), LEADS.map(min => ({ value: String(min), name: say(`за ${min} мин`, `${min} min`), ...(min === DEFAULT_PREFS.leadMin && { note: say(', обычно', ', default') }) })))}
        </Box>
        <Box flexDirection="column" gap="xs">
          <Text weight="semibold">{say('Правила режима «Авто»', 'Rules of the Auto mode')}</Text>
          {picker('smartMin', say('Размер диалога', 'Conversation'), SMART_SIZES.map(n => ({ value: String(n), name: say(`от ${tokens(n)}`, `from ${tokens(n)}`), ...(n === DEFAULT_PREFS.smartMin && { note: say(', выгодно', ', pays off') }) })))}
          {picker('smartHours', say('Когда', 'When'), SMART_HOURS.map(h => ({ value: h.id, name: h.name })))}
          {picker('smartPings', say('Ждать вас', 'Wait for you'), SMART_PINGS.map(n => ({ value: String(n), name: `${span(n * pingEvery + ttlMs)}, ${pingCount(n)}` })))}
        </Box>
      </Box>
    )

    if (tab === 'session') return (
      <Box flexDirection="column" gap="md">
        {tabs}
        <Box flexDirection="column" gap="xs">
          <Box gap="sm" alignItems="center">
            {circle}
            <Text size="heading" weight="semibold">{MOOD_TITLE[s.mood]}</Text>
          </Box>
          {bar}
          {s.alerts.map(alert => <Text color="warning">{alert}</Text>)}
        </Box>

        <Box flexDirection="column">
          {facts.map(([name, value]) => (
            <Box justifyContent="space-between" columnGap={DETAIL_GAP}>
              <Text dimColor>{name}</Text>
              <Text tabular>{value}</Text>
            </Box>
          ))}
        </Box>

        {s.canToggle && (
          <Box flexDirection="column" gap="xs">
            <Text weight="semibold">{say('Режим этой сессии', 'Mode of this session')}</Text>
            <Box gap="xs" flexWrap="wrap">
              {MODES.map(m => (
                <Button
                  key={`mode-${m.id}`}
                  label={m.id === s.mode ? `✓ ${m.name}` : m.name}
                  variant={m.id === s.mode ? 'primary' : 'secondary'}
                  onPress={() => chooseMode($, m.id)}
                />
              ))}
            </Box>
            {s.mode === 'timer' && (
              <Box gap="sm" alignItems="center" flexWrap="wrap">
                <Button key="hours-less" label="-" onPress={() => chooseHours($, s.hours - 1)} />
                <Select
                  key="hours"
                  label={say('Греть', 'Keep warm')}
                  options={Array.from({ length: MAX_HOURS }, (_, i) => ({ value: String(i + 1), label: say(`${i + 1} ч`, `${i + 1} h`) }))}
                  value={String(s.hours)}
                  onSelect={value => void chooseHours($, Number(value))}
                />
                <Button key="hours-more" label="+" onPress={() => chooseHours($, s.hours + 1)} />
              </Box>
            )}
            {modeText(s).map(line => <Text dimColor>{line}</Text>)}
            <Box justifyContent="space-between" alignItems="center" columnGap={DETAIL_GAP}>
              <Text dimColor>{s.isOwnMode ? say('Выбрано для этой сессии', 'Chosen for this session') : say('Взято из общих настроек', 'From the shared settings')}</Text>
              {s.isOwnMode && <Button key="mode-common" label={say(`Как у всех: ${modeName(s.shared.smart ? 'auto' : 'off')}`, `Shared: ${modeName(s.shared.smart ? 'auto' : 'off')}`)} dimColor onPress={() => followAll($)} />}
            </Box>
          </Box>
        )}

        {rules}

        {s.pings.length > 0 && (
          <Box flexDirection="column">
            <Text weight="semibold">{say('Последние пинги', 'Latest pings')}</Text>
            {s.pings.slice(-HISTORY_SHOWN).map(p => <Text dimColor tabular>{pingLine(p)}</Text>)}
          </Box>
        )}
      </Box>
    )

    if (tab === 'look') return (
      <Box flexDirection="column" gap="md">
        {tabs}

        <Select
          key="lang"
          label={say('Язык', 'Language')}
          options={LANGS.map(l => ({ value: l.id, label: l.name }))}
          value={s.shared.lang}
          onSelect={value => {
            const lang = LANGS.find(l => l.id === value)?.id
            if (lang) void setLang($, lang)
          }}
        />

        <Box flexDirection="column" gap="xs">
          <Text weight="semibold">{say('Вид шкалы', 'Scale')}</Text>
          <Box gap="sm" flexWrap="wrap">
            {DESIGNS.map(design => {
              const isChosen = design.id === s.prefs.design
              return (
                <Button key={`design-${design.id}`} plain label={`${say('Вид', 'Scale')}: ${design.name}${isChosen ? say(', выбран', ', chosen') : ''}`} onPress={() => setPrefs($, { design: design.id })}>
                  <Box flexDirection="column" borderStyle="round" borderColor={isChosen ? 'success' : 'promptBorder'} paddingX={1}>
                    {design.id === 'mini'
                      ? <Text color={sampleColor(s.prefs.palette)}>{circleOf(SAMPLE_SHARE)}</Text>
                      : scale({ Box, Text }, { design: design.id, share: SAMPLE_SHARE, color: sampleColor(s.prefs.palette), cells: SAMPLE_CELLS, isTerminal })}
                    {isChosen ? <Text bold>{design.name} ✓</Text> : <Text dimColor>{design.name}</Text>}
                  </Box>
                </Button>
              )
            })}
          </Box>
        </Box>

        <Box flexDirection="column" gap="xs">
          <Text weight="semibold">{say('Цвета', 'Colours')}</Text>
          {PALETTES.map(palette => {
            const isChosen = palette.id === s.prefs.palette
            return (
              <Box justifyContent="space-between" alignItems="center" columnGap={DETAIL_GAP}>
                <Box columnGap={1} flexShrink={1}>
                  {SAMPLE_MOODS.map(mood => {
                    const color = colorOf(palette.id, mood, mood === 'warm')
                    return color ? <Text color={color}>●</Text> : <Text dimColor>●</Text>
                  })}
                  <Text>{palette.name}</Text>
                  {!isTerminal && <Text dimColor size="footnote">{palette.hint}</Text>}
                </Box>
                <Button key={`palette-${palette.id}`} label={isChosen ? say('Выбрано', 'Chosen') : say('Выбрать', 'Choose')} dimColor={!isChosen} onPress={() => setPrefs($, { palette: palette.id })} />
              </Box>
            )
          })}
        </Box>

        <Box flexDirection="column" gap="xs">
          <Text weight="semibold">{say('Строка над полем ввода', 'Line above the prompt')}</Text>
          {lineToggles.map(switchRow)}
          <Text>{say('Проценты последнего запроса', 'Last request in percent')}</Text>
          <Box gap="xs" flexWrap="wrap">
            {SHARES.map(part => {
              const isShown = s.shared.shares.includes(part.id)
              const shares = isShown ? s.shared.shares.filter(id => id !== part.id) : [...s.shared.shares, part.id]
              return <Button key={`share-${part.id}`} label={isShown ? `✓ ${part.name}` : part.name} variant={isShown ? 'primary' : 'secondary'} onPress={() => setPrefs($, { shares })} />
            })}
          </Box>
        </Box>

        <Box flexDirection="column" gap="xs">
          <Text weight="semibold">{say('Сбоку', 'At the side')}</Text>
          {toggles.map(switchRow)}
          {hasTitleMark && (
            <Box gap="xs" flexWrap="wrap">
              {TITLE_STYLES.map(style => {
                const isChosen = style.id === s.shared.titleStyle
                const label = titleMarkOf({ ...s.shared, titleStyle: style.id }, 'warm', 1, true) + style.name
                return <Button key={`mark-${style.id}`} label={isChosen ? `✓ ${label}` : label} variant={isChosen ? 'primary' : 'secondary'} onPress={() => setPrefs($, { titleStyle: style.id }).then(() => syncTitle($))} />
              })}
            </Box>
          )}
          {hasTitleMark && s.shared.titleStyle === 'color' && <Text dimColor size="footnote">{say('Меньше цветной не бывает: в названии сессии цветные только эмодзи.', 'It cannot be smaller: only emoji have colours in a session title.')}</Text>}
        </Box>
      </Box>
    )

    return (
      <Box flexDirection="column" gap="md">
        {tabs}

        <Box flexDirection="column" gap="xs">
          <Text weight="semibold">{say('Режим по умолчанию', 'Default mode')}</Text>
          <Box gap="xs" flexWrap="wrap">
            {MODES.filter(m => m.id === 'off' || m.id === 'auto').map(m => {
              const isChosen = s.shared.smart === (m.id === 'auto')
              return <Button key={`all-${m.id}`} label={isChosen ? `✓ ${m.name}` : m.name} variant={isChosen ? 'primary' : 'secondary'} onPress={() => setPrefs($, { smart: m.id === 'auto' })} />
            })}
          </Box>
          <Text dimColor>{s.shared.smart
            ? say(`Греет диалоги от ${tokens(s.shared.smartMin)}, пока вы отошли. Когда: ${hoursName(s.shared)}. Хватит на ${span(s.shared.smartPings * pingEvery + ttlMs)} после вашего сообщения.`, `Keeps conversations of ${tokens(s.shared.smartMin)} tokens or more warm while you are away. When: ${hoursName(s.shared)}. Lasts ${span(s.shared.smartPings * pingEvery + ttlMs)} after your message.`)
            : say('Сессия греется, только если включить прогрев в ней самой.', 'A session is kept warm only if you switch it on there.')}</Text>
          {live.defaultOn && <Text color="warning">{say('В настройках мода включено «Греть все новые сессии».', '"Keep every new session warm" is on in the plugin settings.')}</Text>}
          <Select
            key="timerHours"
            label={say('«На время» начинать с', 'Timer starts with')}
            options={Array.from({ length: MAX_HOURS }, (_, i) => ({ value: String(i + 1), label: say(`${i + 1} ч`, `${i + 1} h`) }))}
            value={String(s.shared.timerHours)}
            onSelect={value => void setPrefs($, readOwn({ timerHours: Number(value) }))}
          />
        </Box>

        {rules}

        <Box flexDirection="column" gap="xs">
          <Button key="apply-all" label={say('Применить ко всем сессиям сейчас', 'Apply to every session now')} variant="primary" onPress={() => applyToAll($)} />
          <Text dimColor>{say('Сбросит всё, что выбрано в отдельных сессиях, и остановит их таймеры.', 'Resets whatever was chosen in single sessions and stops their timers.')}</Text>
        </Box>

        {s.totals.pings > 0 && (
          <Box flexDirection="column">
            <Text weight="semibold">{say('Выгода по всем сессиям', 'Savings over every session')}</Text>
            {totalRows(s.totals).map(([name, value]) => (
              <Box justifyContent="space-between" columnGap={DETAIL_GAP}>
                <Text dimColor>{name}</Text>
                <Text tabular>{value}</Text>
              </Box>
            ))}
            <Box justifyContent="space-between" columnGap={DETAIL_GAP}>
              <Text>{say('Итог', 'Total')}</Text>
              <Text bold tabular color={s.totals.saved >= s.totals.spent ? 'success' : 'warning'}>{signed(s.totals.saved - s.totals.spent)}</Text>
            </Box>
            <Text dimColor size="footnote">{say('Оценка в условных входных токенах', 'Estimate, in input-token equivalents')}</Text>
          </Box>
        )}
      </Box>
    )
  })
}
