// The Neovim keys' plain logic: a key and what is on screen in, what to do out.
import type { Cursor, Row } from '../types'

export type View = {
  rows: readonly Row[]
  open: readonly string[]
  cursor: string
  /** The path of the file on show in the preview, if one is. */
  file: string | undefined
  /** True right after a first `g`. */
  isPending: boolean
}

export type Act =
  | { do: 'toggle' | 'preview' | 'diff' | 'edit' | 'attach'; path: string }
  | { do: 'back' | 'hide' | 'collapse' | 'icons' }
  | { do: 'scroll'; action: string }

/** What a key comes to. An empty one takes the key and does nothing. */
export type Step = { cursor?: string; isPending?: boolean; act?: Act }

export type Key = { key: string; shift?: true; ctrl?: true; meta?: true }

/** The row the cursor is on; where it went away, the nearest folder above it. */
export const rowAt = (rows: readonly Row[], cursor: string): Row | undefined => {
  const real = rows.filter(row => row.kind !== 'note')
  for (let path = cursor; path !== ''; path = path.slice(0, Math.max(0, path.lastIndexOf('/')))) {
    const found = real.find(row => row.path === path)
    if (found !== undefined) return found
  }
  return real[0]
}

/** The cursor on a row, the window moved only as far as showing it takes. */
export const cursorAt = (rows: readonly Row[], path: string, top: number, height: number): Cursor => {
  const row = rowAt(rows, path)
  const at = row === undefined ? 0 : rows.indexOf(row)
  const seen = Math.min(at, Math.max(top, at - Math.max(1, height) + 1))
  // No blank rows at the foot while there are some above to show.
  return { path: row?.path ?? '', top: Math.max(0, Math.min(seen, rows.length - height)) }
}

/** The window moved by the wheel, the cursor kept inside it, as vim does. */
export const scrolledBy = (rows: readonly Row[], now: Cursor, by: number, height: number): Cursor => {
  const top = Math.max(0, Math.min(now.top + by, rows.length - height))
  const at = rows.findIndex(row => row.path === now.path)
  const inside = Math.min(top + height - 1, Math.max(top, at))
  const near = at === inside ? rows[at] : rows.slice(top, top + height).filter(row => row.kind !== 'note').at(at < top ? 0 : -1)
  return { path: near?.path ?? now.path, top }
}

const SCROLL: Record<string, string> = {
  j: 'pane:scrollDown', down: 'pane:scrollDown',
  k: 'pane:scrollUp', up: 'pane:scrollUp',
  d: 'pane:pageDown', space: 'pane:pageDown', ' ': 'pane:pageDown',
  u: 'pane:pageUp',
  G: 'pane:bottom',
}

const previewKey = (view: View, path: string, key: string): Step | undefined => {
  if (key === 'g') {
    return view.isPending
      ? { isPending: false, act: { do: 'scroll', action: 'pane:top' } }
      : { isPending: true }
  }
  if (key === 'q' || key === 'h' || key === 'left') return { act: { do: 'back' } }
  if (key === 'e') return { act: { do: 'edit', path } }
  if (key === 'a') return { act: { do: 'attach', path } }
  const action = Object.hasOwn(SCROLL, key) ? SCROLL[key] : undefined
  return action === undefined ? undefined : { act: { do: 'scroll', action } }
}

const treeKey = (view: View, key: string): Step | undefined => {
  const { rows, open } = view
  if (key === 'q') return { act: { do: 'hide' } }
  if (key === 'c') return { act: { do: 'collapse' } }
  if (key === 'i') return { act: { do: 'icons' } }

  const real = rows.filter(row => row.kind !== 'note')
  const row = rowAt(rows, view.cursor)
  if (row === undefined) return undefined
  const at = real.indexOf(row)
  const to = (index: number): Step => ({
    cursor: real[Math.min(real.length - 1, Math.max(0, index))]?.path ?? row.path,
  })
  const isDir = row.kind === 'dir'
  const isOpen = isDir && open.includes(row.path)

  switch (key) {
    case 'j': case 'down': case 'tab': return to(at + 1)
    case 'k': case 'up': return to(at - 1)
    case 'G': return to(real.length - 1)
    case 'g': return view.isPending ? { ...to(0), isPending: false } : { isPending: true }
    case 'h': case 'left': {
      if (isOpen) return { cursor: row.path, act: { do: 'toggle', path: row.path } }
      const cut = row.path.lastIndexOf('/')
      return { cursor: cut < 0 ? row.path : row.path.slice(0, cut) }
    }
    case 'l': case 'right':
      if (isOpen) return real[at + 1]?.path.startsWith(`${row.path}/`) ? to(at + 1) : to(at)
      return { cursor: row.path, act: { do: isDir ? 'toggle' : 'preview', path: row.path } }
    case 'return': case 'o':
      return { cursor: row.path, act: { do: isDir ? 'toggle' : 'preview', path: row.path } }
    case 'e':
      return isDir ? {} : { cursor: row.path, act: { do: 'edit', path: row.path } }
    case 'd':
      return { cursor: row.path, act: { do: 'diff', path: row.path } }
    case 'a':
      return { cursor: row.path, act: { do: 'attach', path: row.path } }
    default: return undefined
  }
}

/** What the key does here; `undefined` leaves it to Claude Code. */
export const stepFor = (view: View, pressed: Key): Step | undefined => {
  if (pressed.ctrl || pressed.meta) return undefined
  const isLetter = [...pressed.key].length === 1
  const key = pressed.shift && isLetter ? pressed.key.toUpperCase() : pressed.key
  if (pressed.shift && !isLetter && key !== 'space') return undefined

  if (view.file !== undefined) return previewKey(view, view.file, key)
  return treeKey(view, key)
}
