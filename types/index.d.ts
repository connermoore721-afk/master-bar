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

/**
 * The Master prompt flow.
 * - `busy`: the model is rewriting `draft`.
 * - `done`: the rewrite is in the prompt box (the terminal); Undo puts `original` back.
 * - `compose`: the bar's own field takes the draft, where the box cannot be read (the Desktop app).
 * - `review`: the rewrite waits in the bar to be sent, edited or copied.
 * - `edit`: the rewrite is open in the bar's field for changes before sending.
 */
export type Rewrite =
  | { status: 'idle' }
  | { status: 'busy'; draft?: string }
  | { status: 'done'; original: string; rewritten: string }
  | { status: 'compose'; draft: string }
  | { status: 'review'; original: string; rewritten: string }
  | { status: 'edit'; original: string; rewritten: string }

declare module 'claude-code' {
  interface PluginState {
    'master-bar': {
      meters: Meters
      /** The clock in ticks of a few seconds, so the countdowns redraw as they move. */
      tick: number
      rewrite: Rewrite
    }
  }
}
