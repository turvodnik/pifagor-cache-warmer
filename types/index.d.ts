/**
 * What the mod remembers per session id in `$.store`, so a relaunch keeps it. `ttl` is the cache
 * length in effect when it was saved (absent before 1.0.3); `savedAt` when it was saved, which
 * ages the entry for the weekly clean-up (absent before 1.0.4).
 */
export type KeepWarmSaved = { lastRequestAt: number; keepWarm: boolean; stopAt: number; ttl?: KeepWarmTtl; savedAt?: number; onSince?: number; isMuted?: boolean }

/** How the cache's life is drawn, and in which colours. */
export type KeepWarmDesign = 'blocks' | 'line' | 'dots' | 'mini'
export type KeepWarmPalette = 'traffic' | 'heat' | 'calm'

/** What the person chose in the settings panel; kept in `$.store` under `prefs`, shared by every session. */
export type KeepWarmPrefs = {
  design: KeepWarmDesign
  palette: KeepWarmPalette
  /** Whether the line above the prompt names the details (next ping, size) or only the time and the switch. */
  details: boolean
  /** Whether the desktop app's side column gets the small widget by itself. */
  sideWidget: boolean
  /** Whether long conversations are kept warm by themselves through short daytime breaks. */
  smart: boolean
  smartHours: KeepWarmSmartHours
  /** How many pings the smart mode spends on one absence. */
  smartPings: 1 | 2 | 3
}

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
      /** The "mark the session title" plugin setting, which the panel also switches. */
      titleMark: boolean
      /** The sums over every session, as last read from the store. */
      totals: KeepWarmTotals
      /** True once the person stopped keep-warm here by hand: the smart mode leaves the session alone. */
      isMuted: boolean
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
