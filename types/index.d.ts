export type Block = {
  /** Number shown on the card and used by /cb N. */
  n: number
  /** Kind after `cb-` in the fence (bash, env, msg...), empty for plain `cb`. */
  kind: string
  /** Optional title from the first `title:` line. */
  title: string
  /** Exactly what gets copied. */
  text: string
  /** How many times /cb copied it; 0 until the first copy. */
  copies: number
  /** True once /cb open N showed the whole body of a tall card. */
  isExpanded?: boolean
}

declare module 'claude-code' {
  interface PluginState {
    copyblock: { blocks: Shaped<Block[]> }
  }
}
