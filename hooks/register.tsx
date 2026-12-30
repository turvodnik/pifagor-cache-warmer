import type { EngineInterface, ModelUsage, Register, SessionUsage } from 'claude-code'

import type { KeepWarmChoice, KeepWarmOwn, KeepWarmPing, KeepWarmPrefs, KeepWarmSaved, KeepWarmTotals, KeepWarmTtl } from '../types'
import {
  circleOf, clampHours, clockTime, colorOf, DEFAULT_PREFS, DESIGNS, fit, LEADS, MAX_HOURS, MODES, MOOD_TITLE, moodOf, PALETTES, pingCount, pingsOf, priceOf,
  readCommand, readOwn, readPrefs, readTotals, scale, scaleCells, SHARES, shareTexts, SMART_HOURS, SMART_NAME, SMART_PINGS, SMART_SIZES, smartOf, span, TITLE_MARKS, TITLE_STYLES, titleMarkOf, tokens,
} from './look'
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
const PANE_TITLE = 'Пифагор Кэш Вармер'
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
const TABS = [{ id: 'session', name: 'Эта сессия' }, { id: 'all', name: 'Все сессии' }, { id: 'look', name: 'Вид' }] as const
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
const WAITS_TEXT = 'начнём греть после вашего сообщения'
// After an app restart Claude Code can repeat (fork) a conversation only once it has answered in
// this run. Until then the ping is a real message instead: it shows in the chat, Claude answers
// "ok", and from then on the pings are invisible again. Same window, so never on a cold cache.
const VISIBLE_PING_TEXT = 'Пинг мода «Пифагор Кэш Вармер», чтобы кэш не остыл. Ответь ровно "ок" и ничего больше. Инструменты не используй.'
const SHOWS_IN_CHAT = ' (будет виден в чате)'
// The visible ping is a real turn, and after a restart Claude Code re-sends the project's
// instruction files (CLAUDE.md, the files it imports, MEMORY.md) with it: 130k tokens in a big
// project. If the conversation, those files and this much room for the ping and its reply do not
// fit in the window's free space (before the compaction reserve), the turn would fail ("Prompt is
// too long") or be compacted, which a ping must never cause: keep-warm then waits for the
// person's own message instead.
const VISIBLE_PING_ROOM = 30_000
// Only where Claude Code gives no breakdown of the window: wait above this share of it.
const VISIBLE_PING_MAX_FILL = 0.75
const NEARLY_FULL_TEXT = 'диалог почти заполнен: ждём ваше сообщение'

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
const live: {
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
} = {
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
  const saved: KeepWarmSaved = { lastRequestAt, keepWarm, stopAt, ttl, onSince, choice, own, appliedAt, savedAt: await $.clock.now() }
  await $.store.set(live.storeKey, saved)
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
  $.ui.toast(`Общие настройки применены. Открытые сессии подхватят их за ${TICK_MS / 1000} секунд.`)
}

async function obeyAll($: EngineInterface) {
  const at = await $.store.get(APPLY_KEY)
  const { value: applied = 0 } = await $.state.get(APPLIED)
  if (typeof at !== 'number' || at <= applied) return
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
  const { value: restored = false } = await $.state.get(RESTORED)
  if (restored) await save($)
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
    if (!match) note = mark && `Приложение не назвало сессию${found.deny ? `: ${found.deny}` : '.'}`
    else {
      const title: string = JSON.parse(`"${match[1]}"`)
      // A typed title gets one mark, which then stays as it is until keep-warm is off: each change is a question.
      const isTyped = !FREE_TITLE.test(found.text ?? '')
      if (isTyped && s.isOn && mark && TITLE_MARKS.test(title)) return
      const wanted = (isTyped && !s.isOn ? '' : mark) + title.replace(TITLE_MARKS, '')
      if (isTyped && !s.isOn && mark) note = 'Это название набрали вы. Мод ставит метку, только когда вы сами включаете прогрев.'
      if (title !== wanted && live.titleRefused) return
      if (title !== wanted) {
        const renamed = await $.tool.call({ tool: SET_TITLE_TOOL, session_id: 'self', title: wanted })
        live.titleRefused = Boolean(renamed.deny)
        if (renamed.deny) note = `Приложение не дало переименовать: ${renamed.deny}`
      }
    }
  } catch (error) {
    // No session tools here: a terminal session.
    note = mark && `Списка сессий здесь нет: ${String(error)}`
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
      $.ui.toast(`Пинг не прошёл (HTTP ${status}), кэш остынет как обычно.`)
      return
    }
    $.ui.toast(`Пинг не прошёл (HTTP ${status || '?'}), повторим через ${PING_RETRY_MS / 1000} с.`)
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
    $.ui.toast(`Кэш пропал раньше срока, хотя до этого держался ${span(gapMs)}. Пинг записал его заново, греем дальше.`)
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
  const r = await $.prompt.submit({ text: VISIBLE_PING_TEXT })
  if (typeof r.drop === 'string') {
    live.visiblePingAt = 0
    $.ui.toast(`Пинг не отправлен: ${r.drop}`)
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
    $.ui.toast(`Время прогрева вышло в ${clockTime(stopAt)}, как вы просили.`)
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
    $.ui.toast(`Прогрев выключился сам: ${pingCount(MAX_PINGS)} подряд без вас. Кэш остынет.`)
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
  const { value: known } = await $.state.get(PREFS)
  if (JSON.stringify(known) !== JSON.stringify(prefs)) await $.state.set(PREFS, prefs)
  const totals = readTotals(await $.store.get(TOTALS_KEY))
  const { value: knownTotals } = await $.state.get(TOTALS)
  if (JSON.stringify(knownTotals) !== JSON.stringify(totals)) await $.state.set(TOTALS, totals)
  return prefs
}

async function setPrefs($: EngineInterface, change: Partial<KeepWarmPrefs>) {
  const prefs = { ...readPrefs(await $.store.get(PREFS_KEY)), ...change }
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
    $.ui.toast(`Настройка не изменилась: ${deny}`)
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
    await $.ui.open({ id: WIDGET, title: PANE_TITLE, placement: 'widget' })
  } catch (error) {
    $.ui.log(`keep-warm: виджет не открылся: ${String(error)}`)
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
  await $.ui.open({ id: PANE, title: PANE_TITLE, focus: true, closeOnEscape: true, columns: PANE_COLUMNS, rows: PANE_ROWS })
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
  const status = isPaused ? 'прогрев на паузе' : mode === 'timer' ? `греем до ${clockTime(stopAt)}` : mode === 'open' ? 'греем без срока' : SMART_NAME[smart]
  const main = last === 0 ? 'кэша пока нет' : isWarm ? span(remaining) : `остыл в ${clockTime(expiresAt)}`
  const until = isWarm ? ` до ${clockTime(expiresAt)}` : ''
  const nextPing = isWarm && isGuarded ? `${clockTime(expiresAt - leadMs)}${isNextVisible ? SHOWS_IN_CHAT : ''}` : ''

  // What needs the person's eye, shown even in the short line.
  const alerts: string[] = []
  if (isWaiting && isWarm) alerts.push('Claude ждёт ваш ответ')
  if (ttl && !canKeepWarm) {
    if (ttl.reason === 'observed') alerts.push(`кэш пропал через ${span(shortAfter)}, раньше срока`)
    else if (ttl.reason === 'overage') alerts.push(`лимит плана исчерпан, кэш живёт ${cacheLength(ttl.ms)}`)
    else alerts.push(`кэш живёт ${cacheLength(ttl.ms)} (${ttl.reason === 'api' ? 'API-ключ' : 'ваши настройки'}), для прогрева нужен час`)
  } else if (isActive) {
    if (pingError) alerts.push(`пинг не прошёл: ${pingError}`)
    else if (!ttl) alerts.push(WAITS_TEXT)
    else if (isBlocked) alerts.push(NEARLY_FULL_TEXT)
  }

  const details: string[] = []
  const lastPing = pings[pings.length - 1]
  if (nextPing) details.push(`пинг в ${nextPing}`)
  if (isOn && onSince > 0 && t - onSince >= 60_000) details.push(`включён ${span(t - onSince)}`)
  if (lastPing) details.push(`${pingCount(pings.length)} ${lastPing.isHit ? '✓' : '✗'}`)
  if (contextTokens > 0 && last > 0) {
    if (!isWarm) details.push(`следующее сообщение перезапишет ${tokens(contextTokens)}`)
    else if (!isGuarded && remaining < EXPIRING_MS) details.push(`потом перезапись ${tokens(contextTokens)}`)
    else details.push(`в кэше ${tokens(contextTokens)}`)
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

const TTL_REASON = { subscription: 'подписка', api: 'API-ключ', overage: 'лимит плана исчерпан', setting: 'ваши настройки', observed: 'остывал раньше срока' } as const

function pingLine(p: KeepWarmPing) {
  return `${clockTime(p.at)} · ${p.isHit ? `прочитано ${tokens(p.read)} из кэша` : 'кэш уже остыл'}`
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>

function modeName(mode: Mode) {
  return MODES.find(m => m.id === mode)?.name ?? ''
}

function hoursName(prefs: KeepWarmPrefs) {
  return (SMART_HOURS.find(h => h.id === prefs.smartHours)?.name ?? '').toLowerCase()
}

// What the chosen mode does, right now and next, in plain words.
function modeText(s: Snapshot): string[] {
  if (s.mode === 'timer') {
    return [`Греет до ${clockTime(s.stopAt)}, потом ${s.isAutoNext ? 'вернётся в «Авто»' : 'выключится'}.`, priceOf(Math.max(1, Math.floor((s.hours * HOUR_MS) / s.pingEvery)))]
  }
  if (s.mode === 'open') {
    return ['Греет, пока вы сами не нажмёте «Выкл».', `Страховка: остановится после ${pingsOf(MAX_PINGS)} подряд без ваших сообщений, это около ${Math.round((MAX_PINGS * s.pingEvery) / HOUR_MS)} часов.`]
  }
  if (s.mode === 'off') return [s.isWarm ? `Не греет. Кэш остынет в ${clockTime(s.expiresAt)}.` : 'Не греет.']
  const rule = 'Сам решает, греть или нет, пока вы отошли.'
  if (s.smart === 'ready') return [rule, `Сейчас греет. Не вернётесь: ${pingCount(s.prefs.smartPings)}, и кэш остынет в ${clockTime(s.autoUntil)}.`]
  if (s.smart === 'short') return [rule, `Сейчас не греет: в диалоге ${tokens(s.contextTokens)}, а нужно от ${tokens(s.prefs.smartMin)} Короткий дешевле записать заново.`]
  if (s.smart === 'hours') return [rule, `Сейчас не греет: вы выбрали ${hoursName(s.prefs)}.`]
  if (s.smart === 'spent') return [rule, 'Перерыв затянулся, пинги закончились. Начнёт снова после вашего сообщения.']
  return [rule, 'Начнёт после первого ответа Claude.']
}

function signed(n: number) {
  return `${n >= 0 ? '+' : '-'}${tokens(Math.abs(n))}`
}

function totalRows(totals: KeepWarmTotals): [string, string][] {
  return [
    ['Пинги', `${totals.pings}, потрачено ${tokens(totals.spent)}`],
    ['Возвраты в тёплый кэш', `${totals.returns}, сбережено ${tokens(totals.saved)}`],
  ]
}

function balanceText(totals: KeepWarmTotals) {
  return `${pingCount(totals.pings)} за ${tokens(totals.spent)}, возвратов в тёплый кэш ${totals.returns}, баланс ${signed(totals.saved - totals.spent)}`
}

// The samples in the panel: a cache two thirds full, and the colours from hot to nearly lost.
const SAMPLE_MOODS = ['warm', 'cooling', 'urgent'] as const

function sampleColor(palette: KeepWarmPrefs['palette']) {
  return colorOf(palette, 'warm', true)
}

export const register: Register = (on, options) => {
  live.titleMark = options[TITLE_MARK_OPTION] !== false
  live.defaultOn = options[DEFAULT_ON_OPTION] === true

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: 'Прогрев кэша этой сессии: 3ч, до 18:00, без срока, авто, выкл, как у всех. Для всех сессий: все авто, все выкл, применить всем. Панель: настройки',
      argumentHint: '[3ч | до 18:00 | без срока | авто | выкл | как у всех | все авто | все выкл | применить всем | настройки]',
      immediate: true,
    })

    live.storeKey = STORE_PREFIX + (await $.session.id())
    live.isFirstRequest = true
    await $.state.set(TITLE_MARKED, live.titleMark)
    const plan = (await $.store.get(PLAN_TTL_KEY)) as KeepWarmTtl | undefined
    if (plan && typeof plan.ms === 'number') live.planTtl = plan

    // After an app relaunch the session's values are gone; the store keeps them per session id.
    // A reopened session may already have its last answer's time from Claude Code (the
    // classic.SessionStart hook below, which can run before or after this one): keep the later.
    const { value: restored = false } = await $.state.get(RESTORED)
    if (!restored) {
      const saved = (await $.store.get(live.storeKey)) as KeepWarmSaved | undefined
      if (saved) {
        if (saved.ttl && typeof saved.ttl.ms === 'number') live.savedTtl = saved.ttl
        const { value: last = 0 } = await $.state.get(LAST)
        if (saved.lastRequestAt > last) await $.state.set(LAST, saved.lastRequestAt)
        await $.state.set(KEEP_WARM, saved.keepWarm)
        await $.state.set(STOP_AT, saved.stopAt ?? 0)
        await $.state.set(ON_SINCE, saved.onSince ?? 0)
        const choice: KeepWarmChoice = saved.choice ?? (saved.isMuted ? 'off' : 'default')
        await $.state.set(CHOICE, choice)
        await $.state.set(OWN, readOwn(saved.own))
        await $.state.set(APPLIED, saved.appliedAt ?? 0)
      } else {
        live.isUnseen = true
        const at = await $.store.get(APPLY_KEY)
        await $.state.set(APPLIED, typeof at === 'number' ? at : 0)
      }
      await $.state.set(RESTORED, true)
      await save($)
      await switchOnIfNew($)
    }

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

    await tick($)
    $.clock.every(TICK_MS, () => void tick($))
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
  // message. After /clear the conversation starts over: no cache to count down yet. Its
  // 'compact' is not used: it also comes when a subagent compacts its own conversation, with
  // nothing saying so (no agent_id), which reset the main countdown. session.compact says whose.
  on('classic.SessionStart', async ($, e, next) => {
    if (e.source === 'startup') {
      live.startedNew = true
      await switchOnIfNew($)
    } else if (e.source === 'clear') await startOver($)
    else if ((e.source === 'resume' || e.source === 'fork') && typeof e.seconds_since_last_response === 'number') {
      const t = await $.clock.now()
      const lastAt = t - e.seconds_since_last_response * 1000 - RESUME_MARGIN_MS
      const { value: last = 0 } = await $.state.get(LAST)
      if (lastAt > last) await $.state.set(LAST, lastAt)
      if (e.context_tokens) await $.state.set(CONTEXT, e.context_tokens)
      await $.state.set(NOW, t)
      // At a relaunch this can run before session.start has restored the saved values: saving
      // now would write the defaults (keep-warm off) over them. session.start saves after it.
      const { value: restored = false } = await $.state.get(RESTORED)
      if (restored) await save($)
    }
    return next(e)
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
          const why = e.answer.trim() || 'ошибка API'
          await $.state.set(PING_ERROR, why)
          $.ui.toast(`Пинг не прошёл: ${why}. Кэш остынет как обычно.`)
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
      return { text: 'Не понял. Примеры: /keepwarm 3ч, /keepwarm до 18:00, /keepwarm без срока, /keepwarm авто, /keepwarm выкл, /keepwarm как у всех, /keepwarm настройки. Для всех сессий: /keepwarm все авто, /keepwarm все выкл, /keepwarm применить всем' }
    }
    if (asked.kind === 'panel') {
      await openPanel($)
      return { text: 'Панель настроек открыта.' }
    }
    if (asked.kind === 'off') await chooseMode($, 'off')
    if (asked.kind === 'smart') await chooseMode($, 'auto')
    if (asked.kind === 'common') await followAll($)
    if (asked.kind === 'apply') await applyToAll($)
    const isForAll = asked.kind === 'all-off' || asked.kind === 'all-smart'
    if (isForAll) await setPrefs($, { smart: asked.kind === 'all-smart' })
    if (asked.kind === 'on') await setKeepWarm($, true, asked.stopAt)

    const s = await snapshot($)
    const lines = [`Эта сессия: ${modeName(s.mode)}, ${s.isOwnMode ? 'выбрано здесь' : 'как у всех'}. ${modeText(s).join(' ')}`]
    const forAll = `Все сессии: ${modeName(s.shared.smart ? 'auto' : 'off')}.`
    if (isForAll) lines.unshift(`${forAll} Действует везде, где режим не выбран отдельно. Чтобы сбросить и там: /keepwarm применить всем.`)
    else if (s.isOwnMode) lines.push(`${forAll} Вернуться к общему: /keepwarm как у всех.`)
    if (s.nextPing) lines.push(`Следующий пинг в ${s.nextPing}, за ${s.prefs.leadMin} мин до остывания.`)
    if (s.isOn && s.isNextVisible) lines.push('После запуска приложения первый пинг будет коротким сообщением в чате, следующие незаметны.')
    if (s.ttl) lines.push(`Кэш этой сессии живёт ${cacheLength(s.ttl.ms)} (${TTL_REASON[s.ttl.reason]}).`)
    if (s.ttl && s.ttl.ms < KEEP_WARM_MIN_TTL_MS) lines.push(`Прогрев работает, только если кэш живёт от ${span(KEEP_WARM_MIN_TTL_MS)}.`)
    for (const p of s.pings.slice(-HISTORY_SHOWN)) lines.push(pingLine(p))
    if (s.totals.pings > 0) lines.push(`Итог по всем сессиям: ${balanceText(s.totals)}.`)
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
    const cells = columns < SCALE_COLUMNS ? 0 : columns < NARROW_COLUMNS ? NARROW_CELLS : LINE_CELLS
    const hasSettings = columns >= SETTINGS_COLUMNS
    const toggle = s.mode === 'off' ? 'Включить' : 'Выключить'
    const buttons = [...(s.canToggle ? [toggle] : []), ...(hasSettings ? [CROSS] : [])]
    const { time: hasTime, details: hasNotes } = s.prefs
    const fixed = 2 + scaleCells(s.prefs.design, cells) + LINE_GAP + (hasTime ? s.main.length + s.until.length : 0)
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
            <Button key="settings" label={s.isPanelOpen ? 'Закрыть настройки' : 'Настройки'} plain dimColor onPress={() => togglePanel($)}>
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
        <Text color="warning">Прогрев кэша: строка не нарисовалась ({reason.slice(0, 80)})</Text>
        <Button key="settings" label="Настройки" onPress={() => togglePanel($)} />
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
    const cells = Math.min(PANEL_CELLS, Math.max(NARROW_CELLS, e.props.bodyColumns - 4))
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
          {s.nextPing !== '' && <Text dimColor size="footnote">Пинг в {s.nextPing}</Text>}
        </Box>
      )
    }

    const facts: [string, string][] = [
      ['Осталось', s.isWarm ? `${s.main},${s.until}` : s.main],
      ['Следующий пинг', s.nextPing ? `в ${s.nextPing}` : 'не будет'],
      ...(s.contextTokens > 0 ? [['Размер диалога', `${tokens(s.contextTokens)} токенов`] as [string, string]] : []),
    ]
    const lineToggles = [
      { key: 'time', name: 'Время', hint: 'Сколько осталось до сброса кэша', isOn: s.prefs.time, flip: () => setPrefs($, { time: !s.prefs.time }) },
      { key: 'details', name: 'Пояснение', hint: 'Режим, время пинга, размер', isOn: s.prefs.details, flip: () => setPrefs($, { details: !s.prefs.details }) },
    ]
    const toggles = [
      { key: 'widget', name: 'Виджет сбоку', hint: 'В правой колонке приложения', isOn: s.prefs.sideWidget, flip: () => setWidget($, !s.prefs.sideWidget) },
      { key: 'title', name: 'Метка в списке сессий', hint: titleNote && !isTerminal ? titleNote : 'Сколько осталось кэшу', isOn: hasTitleMark, flip: () => setTitleMark($, !hasTitleMark) },
    ]
    const switchRow = (row: (typeof toggles)[number]) => (
      <Box justifyContent="space-between" alignItems="center" columnGap={DETAIL_GAP}>
        <Box flexDirection="column" flexShrink={1}>
          <Text>{row.name}</Text>
          <Text dimColor size="footnote">{row.hint}</Text>
        </Box>
        <Button key={`switch-${row.key}`} label={row.isOn ? 'Вкл' : 'Выкл'} variant={row.isOn ? 'primary' : 'secondary'} onPress={() => row.flip()} />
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
            ...(isAll ? [] : [{ value: AS_ALL, label: `как у всех (${values.find(v => v.value === shared)?.name ?? shared})` }]),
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
        <Text dimColor>{tab === 'look' ? 'Вид один для всех сессий и меняется сразу везде.' : isAll ? 'Общие правила. Действуют там, где не выбрано своё.' : 'Меняется только здесь, другие сессии не затронет.'}</Text>
      </Box>
    )
    const rules = (
      <Box flexDirection="column" gap="md">
        <Box flexDirection="column" gap="xs">
          <Text weight="semibold">Когда слать пинг</Text>
          {picker('leadMin', 'До остывания', LEADS.map(min => ({ value: String(min), name: `за ${min} мин`, ...(min === DEFAULT_PREFS.leadMin && { note: ', обычно' }) })))}
        </Box>
        <Box flexDirection="column" gap="xs">
          <Text weight="semibold">Правила режима «Авто»</Text>
          {picker('smartMin', 'Размер диалога', SMART_SIZES.map(n => ({ value: String(n), name: `от ${tokens(n)}`, ...(n === DEFAULT_PREFS.smartMin && { note: ', выгодно' }) })))}
          {picker('smartHours', 'Когда', SMART_HOURS.map(h => ({ value: h.id, name: h.name })))}
          {picker('smartPings', 'Ждать вас', SMART_PINGS.map(n => ({ value: String(n), name: `${span(n * pingEvery + ttlMs)}, ${pingCount(n)}` })))}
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
            <Text weight="semibold">Режим этой сессии</Text>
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
                  label="Греть"
                  options={Array.from({ length: MAX_HOURS }, (_, i) => ({ value: String(i + 1), label: `${i + 1} ч` }))}
                  value={String(s.hours)}
                  onSelect={value => void chooseHours($, Number(value))}
                />
                <Button key="hours-more" label="+" onPress={() => chooseHours($, s.hours + 1)} />
              </Box>
            )}
            {modeText(s).map(line => <Text dimColor>{line}</Text>)}
            <Box justifyContent="space-between" alignItems="center" columnGap={DETAIL_GAP}>
              <Text dimColor>{s.isOwnMode ? 'Выбрано для этой сессии' : 'Взято из общих настроек'}</Text>
              {s.isOwnMode && <Button key="mode-common" label={`Как у всех: ${modeName(s.shared.smart ? 'auto' : 'off')}`} dimColor onPress={() => followAll($)} />}
            </Box>
          </Box>
        )}

        {rules}

        {s.pings.length > 0 && (
          <Box flexDirection="column">
            <Text weight="semibold">Последние пинги</Text>
            {s.pings.slice(-HISTORY_SHOWN).map(p => <Text dimColor tabular>{pingLine(p)}</Text>)}
          </Box>
        )}
      </Box>
    )

    if (tab === 'look') return (
      <Box flexDirection="column" gap="md">
        {tabs}

        <Box flexDirection="column" gap="xs">
          <Text weight="semibold">Вид шкалы</Text>
          <Box gap="sm" flexWrap="wrap">
            {DESIGNS.map(design => {
              const isChosen = design.id === s.prefs.design
              return (
                <Button key={`design-${design.id}`} plain label={`Вид: ${design.name}${isChosen ? ', выбран' : ''}`} onPress={() => setPrefs($, { design: design.id })}>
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
          <Text weight="semibold">Цвета</Text>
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
                <Button key={`palette-${palette.id}`} label={isChosen ? 'Выбрано' : 'Выбрать'} dimColor={!isChosen} onPress={() => setPrefs($, { palette: palette.id })} />
              </Box>
            )
          })}
        </Box>

        <Box flexDirection="column" gap="xs">
          <Text weight="semibold">Строка над полем ввода</Text>
          {lineToggles.map(switchRow)}
          <Text>Проценты последнего запроса</Text>
          <Box gap="xs" flexWrap="wrap">
            {SHARES.map(part => {
              const isShown = s.shared.shares.includes(part.id)
              const shares = isShown ? s.shared.shares.filter(id => id !== part.id) : [...s.shared.shares, part.id]
              return <Button key={`share-${part.id}`} label={isShown ? `✓ ${part.name}` : part.name} variant={isShown ? 'primary' : 'secondary'} onPress={() => setPrefs($, { shares })} />
            })}
          </Box>
        </Box>

        <Box flexDirection="column" gap="xs">
          <Text weight="semibold">Сбоку</Text>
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
          {hasTitleMark && s.shared.titleStyle === 'color' && <Text dimColor size="footnote">Меньше цветной не бывает: в названии сессии цветные только эмодзи.</Text>}
        </Box>
      </Box>
    )

    return (
      <Box flexDirection="column" gap="md">
        {tabs}

        <Box flexDirection="column" gap="xs">
          <Text weight="semibold">Режим по умолчанию</Text>
          <Box gap="xs" flexWrap="wrap">
            {MODES.filter(m => m.id === 'off' || m.id === 'auto').map(m => {
              const isChosen = s.shared.smart === (m.id === 'auto')
              return <Button key={`all-${m.id}`} label={isChosen ? `✓ ${m.name}` : m.name} variant={isChosen ? 'primary' : 'secondary'} onPress={() => setPrefs($, { smart: m.id === 'auto' })} />
            })}
          </Box>
          <Text dimColor>{s.shared.smart
            ? `Греет диалоги от ${tokens(s.shared.smartMin)}, пока вы отошли. Когда: ${hoursName(s.shared)}. Хватит на ${span(s.shared.smartPings * pingEvery + ttlMs)} после вашего сообщения.`
            : 'Сессия греется, только если включить прогрев в ней самой.'}</Text>
          {live.defaultOn && <Text color="warning">В настройках мода включено «Греть все новые сессии».</Text>}
          <Select
            key="timerHours"
            label="«На время» начинать с"
            options={Array.from({ length: MAX_HOURS }, (_, i) => ({ value: String(i + 1), label: `${i + 1} ч` }))}
            value={String(s.shared.timerHours)}
            onSelect={value => void setPrefs($, readOwn({ timerHours: Number(value) }))}
          />
        </Box>

        {rules}

        <Box flexDirection="column" gap="xs">
          <Button key="apply-all" label="Применить ко всем сессиям сейчас" variant="primary" onPress={() => applyToAll($)} />
          <Text dimColor>Сбросит всё, что выбрано в отдельных сессиях, и остановит их таймеры.</Text>
        </Box>

        {s.totals.pings > 0 && (
          <Box flexDirection="column">
            <Text weight="semibold">Выгода по всем сессиям</Text>
            {totalRows(s.totals).map(([name, value]) => (
              <Box justifyContent="space-between" columnGap={DETAIL_GAP}>
                <Text dimColor>{name}</Text>
                <Text tabular>{value}</Text>
              </Box>
            ))}
            <Box justifyContent="space-between" columnGap={DETAIL_GAP}>
              <Text>Итог</Text>
              <Text bold tabular color={s.totals.saved >= s.totals.spent ? 'success' : 'warning'}>{signed(s.totals.saved - s.totals.spent)}</Text>
            </Box>
            <Text dimColor size="footnote">Оценка в условных входных токенах</Text>
          </Box>
        )}
      </Box>
    )
  })
}
