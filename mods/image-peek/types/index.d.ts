export type Tile = {
  /** The number in the prompt's `[Image #n]` tag. */
  n: number
  /** The cached paste; empty while it cannot be found. */
  path: string
  /** A PNG of it, where the terminal draws real pictures; else empty. */
  png: string
  /** Pixel size, for the tile's shape; null until it is known. */
  size: { width: number; height: number } | null
  /** Why there is no picture; empty when there is one. */
  note: string
}

declare module 'claude-code' {
  interface PluginState {
    'image-peek': { tiles: Shaped<Tile[]> }
  }
}
