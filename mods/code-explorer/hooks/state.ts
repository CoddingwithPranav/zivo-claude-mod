// What the modules share. The atoms themselves stand in each file that reads them:
// the engine lists a module's values from its source, and does not follow an import.
import type { Live } from '../types'

export const PANE = 'explorer'
export const FINDER = 'finder'
export const IDLE: Live = { glow: {}, doing: '', isBusy: false }

/** What the terminal last drew: how many rows fit, and whether the keys are in the pane. `isMoving` while one pane gives way to the other. */
export const seen = { height: 20, isFocused: false, isMoving: false }

export const absolute = (root: string, path: string): string => `${root.replace(/[\\/]$/, '')}/${path}`
export const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
