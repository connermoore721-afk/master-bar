export type Limit = { percentUsed: number; resetsAt?: string }

export type Meters = {
  /** Context window fill, 0-100; null before the first response. */
  context: number | null
  /** Tokens in the window and the window's size, as that figure counts them; null before a reading. */
  contextTokens?: { used: number; of: number } | null
  fiveHour: Limit | null
  sevenDay: Limit | null
  /** When the prompt cache expires, in clock ms; null when cold or unknown. */
  cacheExpiresAt: number | null
  /** How long the cache lives after a request, in ms (1 hour or 5 minutes). */
  cacheTtlMs?: number
}

export type Rewrite =
  | { status: 'idle' }
  | { status: 'busy' }
  | { status: 'done'; original: string; rewritten: string }

declare module 'claude-code' {
  interface PluginState {
    'master-bar': {
      meters: Meters
      /** The clock in 15-second ticks, so the countdowns redraw as they move. */
      tick: number
      rewrite: Rewrite
    }
  }
}
