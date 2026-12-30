/**
 * What the mod remembers per session id in `$.store`, so a relaunch keeps it. `ttl` is the cache
 * length in effect when it was saved (absent before 1.0.3); `savedAt` when it was saved, which
 * ages the entry for the weekly clean-up (absent before 1.0.4); `since` when a process last took the
 * session up (absent before 1.7.0). `isMuted` is 1.1.0's word for the choice "off".
 */
export type KeepWarmSaved = { lastRequestAt: number; keepWarm: boolean; stopAt: number; ttl?: KeepWarmTtl; savedAt?: number; onSince?: number; choice?: KeepWarmChoice; own?: KeepWarmOwn; appliedAt?: number; since?: number; isMuted?: boolean }

/** What a session does while it is not kept warm by hand: `default` follows the person's setting for every session. */
export type KeepWarmChoice = 'default' | 'auto' | 'off'

/** How the cache's life is drawn, and in which colours. */
export type KeepWarmDesign = 'blocks' | 'line' | 'dots' | 'mini'
export type KeepWarmPalette = 'traffic' | 'heat' | 'calm'

/** Where the input of a request came from: read out of the cache, newly written into it, or sent past it. */
export type KeepWarmShare = 'read' | 'written' | 'fresh'
export type KeepWarmUsage = Record<KeepWarmShare, number> | null

/** The language the person chose for the mod: Russian, English, or the computer's own. */
export type KeepWarmLang = 'auto' | 'ru' | 'en'

/** What the person chose in the settings panel; kept in `$.store` under `prefs`, shared by every session. */
export type KeepWarmPrefs = {
  /** The language of every text; `auto` is the computer's. */
  lang: KeepWarmLang
  design: KeepWarmDesign
  palette: KeepWarmPalette
  /** Whether the line above the prompt says how long the cache has left. */
  time: boolean
  /** Whether that line explains itself: the mode, the next ping, the size. What needs the person's eye shows anyway. */
  details: boolean
  /** Which parts of the last request that line gives in percent. */
  shares: KeepWarmShare[]
  /** Whether the desktop app's side column gets the small widget by itself. */
  sideWidget: boolean
  /**
   * The mark before the session's title: a small dot, hollow once the cache is cold, a narrow column of
   * four rows that empties from the top, or a bigger circle in the palette's colours.
   */
  titleStyle: 'dot' | 'bars' | 'color'
  /** How many minutes before the cache's end the ping goes out. */
  leadMin: number
  /** The hours "for a time" starts with, 1 to 24. */
  timerHours: number
  /** Whether sessions with no choice of their own are in the automatic mode. */
  smart: boolean
  smartHours: KeepWarmSmartHours
  /** How many pings the automatic mode spends on one absence. */
  smartPings: number
  /** The automatic mode leaves conversations smaller than this many tokens alone. */
  smartMin: number
}

/**
 * What one session has of its own; anything absent follows the shared settings. `onMode` is the
 * mode last picked here, which the line's "on" button brings back.
 */
export type KeepWarmOwn = Partial<Pick<KeepWarmPrefs, 'leadMin' | 'timerHours' | 'smartHours' | 'smartPings' | 'smartMin'>> & { onMode?: 'auto' | 'timer' | 'open' }

export type KeepWarmSmartHours = 'workdays' | 'days' | 'always'

/**
 * What the pings of every session cost and saved, in input tokens weighted by price; kept in
 * `$.store` under `totals`. A return counts when the person came back to a cache only pings had kept.
 */
export type KeepWarmTotals = { since: number; pings: number; spent: number; returns: number; saved: number }

/** One keep-warm ping: when it started, whether the cache still held the conversation, how much it read. */
export type KeepWarmPing = { at: number; isHit: boolean; read: number }

/**
 * How long the main conversation's cache lives, and why: from a setting, from the plan, or
 * corrected by what the cache actually did. Null until it can be told. The last one the plan
 * showed is also kept in `$.store` under `plan-ttl`, shared by every session.
 */
export type KeepWarmTtl = { ms: number; reason: 'subscription' | 'api' | 'overage' | 'setting' | 'observed' } | null

/** One thing the person asked for in Orca. `id` grows; `at` is when it was asked (ms since epoch). */
export type KeepWarmOrder = { id: number; at: number } & (
  | { kind: 'mode'; mode: 'off' | 'auto' | 'timer' | 'open' | 'common' }
  | { kind: 'hours'; hours: number }
  | { kind: 'own' | 'prefs'; change: Record<string, unknown> }
  | { kind: 'apply' }
)

/** An order from Orca that was not carried out, and why, in words for the person. */
export type KeepWarmFailure = { id: number; text: string }

/** What Orca shows of a session; kept in `$.store` under `orca-view:<session id>`. Times are ms since epoch, 0 = none. */
export type KeepWarmView = {
  v: number
  at: number
  /** The language in force, for Orca to speak too (absent before 1.8.0, which spoke Russian). */
  lang?: 'ru' | 'en'
  /** Orca's own number of the chat; '' in a terminal. */
  chat: string
  /** The last order this session has dealt with. */
  done: number
  /** The last order that failed; absent once a later one succeeds. */
  failed?: KeepWarmFailure
  mode: 'off' | 'auto' | 'timer' | 'open'
  isOwnMode: boolean
  isGuarded: boolean
  canToggle: boolean
  status: string
  explain: string[]
  alerts: string[]
  lastRequestAt: number
  expiresAt: number
  ttl: KeepWarmTtl
  stopAt: number
  nextPingAt: number
  isNextVisible: boolean
  contextTokens: number
  usage: KeepWarmUsage
  pings: KeepWarmPing[]
  pingCount: number
  prefs: KeepWarmPrefs
  own: KeepWarmOwn
  totals: KeepWarmTotals
}

declare module 'claude-code' {
  interface PluginState {
    'pifagor-cache-warmer': {
      /** When the main conversation's last model request started (ms since epoch); 0 = unknown. */
      lastRequestAt: number
      /** Whether this session keeps its cache warm. */
      keepWarm: boolean
      /** When keep-warm switches itself off (ms since epoch); 0 = after the ping limit. */
      stopAt: number
      /** When keep-warm was switched on (ms since epoch); 0 = off, or on since before this was kept. */
      onSince: number
      /** The look and the side widget, as last read from the store. */
      prefs: KeepWarmPrefs
      /** Why the title has no mark although one is due; '' = it has it, or needs none. */
      titleNote: string
      /** The "mark the session title" plugin setting, which the panel also switches. */
      titleMark: boolean
      /** The sums over every session, as last read from the store. */
      totals: KeepWarmTotals
      /** What this session does while it is not kept warm by hand. */
      choice: KeepWarmChoice
      /** The settings this session has of its own, over the shared ones. */
      own: KeepWarmOwn
      /** The last "apply to every session" this session has obeyed (ms since epoch). */
      appliedAt: number
      /** Which part of the panel shows: this session's settings, those shared by every session, or the look. */
      panelTab: 'session' | 'all' | 'look'
      /** Whether the settings panel is open (the small widget is not the panel). */
      panelOpen: boolean
      /** When the conversation was last really used, the mod's own pings apart (ms since epoch); 0 = not in this run. */
      lastUse: number
      /** True once the person closed the side widget by hand: this session does not open it again by itself. */
      widgetClosed: boolean
      /** The clock as the band last showed it. */
      now: number
      /** Pings since keep-warm was last switched on, oldest first. */
      pings: KeepWarmPing[]
      /** The cache lifetime as last worked out. */
      ttl: KeepWarmTtl
      /** The tokens of the last request that was not the mod's own ping, by where they came from. */
      lastUsage: KeepWarmUsage
      /** Tokens the last request sent: what a cold cache would make the next message re-write. */
      contextTokens: number
      /** True while Claude waits on an answer to its question. */
      isWaiting: boolean
      /**
       * True once this process has seen a main-thread response: the ping can then be invisible (a
       * fork), and an empty plan list then means an API key. Reset by /clear.
       */
      sawResponse: boolean
      /** The idle gap after which the cache was found cold although it should have lasted; 0 = none seen. */
      shortAfterMs: number
      /**
       * The longest idle gap the cache was seen to outlive since it last went cold too soon; 0 = none.
       * One cold request after a gap no longer than this is the cache dropped early, not a shorter cache.
       */
      survivedMs: number
      /** True when the invisible ping found nothing to repeat, so the visible one is used, until the next request. */
      waitsForMessage: boolean
      /** True once this process has restored the session's saved values from the store. */
      restored: boolean
      /** Why the last ping did not reach the model (Claude Code's words or the HTTP status); '' = none. */
      pingError: string
      /** True while the conversation fills too much of the context window for a visible ping. */
      nearlyFull: boolean
    }
  }
}
