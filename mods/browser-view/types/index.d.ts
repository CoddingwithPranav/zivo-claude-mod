/** What Claude's browser call is doing. */
export type Phase = 'running' | 'ok' | 'error'

/** One browser call of Claude's, as the pane lists it. */
export type Step = {
  id: string
  /** The Zivo tool, without its `mcp__…__` prefix: `click`, `browse`. */
  tool: string
  /** One line for people: `click "Sign in" (e14)`; typed text masked unless the option says otherwise. */
  summary: string
  phase: Phase
  /** When it started, ms since the epoch. */
  at: number
  /** How long it took, once done. */
  ms: number
}

/** The page Claude last acted on, read from the first line of Zivo's replies: `[t2] Title - https://…`. */
export type PageInfo = {
  tab: string
  title: string
  url: string
  profile: string
  /** How many tabs the last `tabs` listing showed; 0 while unknown. */
  tabs: number
}

/** The local Zivo Browser service. */
export type Service = {
  state: 'checking' | 'starting' | 'up' | 'down' | 'off'
  /** For people: why it is down, or what to run. */
  detail: string
  version: string
}

/** The screen the pane shows, as the watcher reports it. */
export type Screen = {
  state: 'idle' | 'connecting' | 'live' | 'down' | 'missing'
  reason: string
  width: number
  height: number
  /** The VNC desktop's name, e.g. `host:99`. */
  name: string
  port: number
  /** True while the screen is one colour: no Firefox window on it (asleep, or not open yet). */
  isBlank: boolean
  /** When the last frame came, ms since the epoch. */
  at: number
}

/** How the picture reaches the terminal: a raw file it reads, PNG bytes, or character cells. */
export type Render = 'file' | 'png' | 'cells'

/** The shape of the picture last drawn; a change redraws the pane, anything else is a blit. */
export type Picture = { render: Render; width: number; height: number; columns: number; rows: number }

declare module 'claude-code' {
  interface PluginState {
    'browser-view': {
      steps: Shaped<Step[]>
      page: Shaped<PageInfo>
      service: Shaped<Service>
      screen: Shaped<Screen>
      picture: Shaped<Picture | null>
      browser: string
    }
  }
}
