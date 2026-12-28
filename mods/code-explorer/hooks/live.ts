// Follows Claude through the tree: lights the files it works on, opens the
// folders that hide them, and closes those again.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Timer } from 'claude-code'

import type { Glow, Tone } from '../types'
import { LEAVE_MS, changedSince, foldersOf, relativeTo } from './activity'
import type { Look } from './activity'
import { refresh } from './files'
import { NO_SEARCH, cursorAt } from './keys'
import { IDLE, PANE, seen } from './state'
import { EMPTY } from './tree'

const tree = atom({ plugin: 'code-explorer', key: 'tree' } as const, EMPTY, { shape: 'tree-1' })
const cursor = atom({ plugin: 'code-explorer', key: 'cursor' } as const, { path: '', top: 0 }, { shape: 'cursor-1' })
const search = atom({ plugin: 'code-explorer', key: 'search' } as const, NO_SEARCH, { shape: 'search-1' })
const live = atom({ plugin: 'code-explorer', key: 'live' } as const, IDLE, { shape: 'live-1' })
const stats = atom({ plugin: 'code-explorer', key: 'stats' } as const, {}, { shape: 'stats-1' })

const COLLAPSE_MS = 10_000
// A command may touch thousands of files; past this many the light says nothing.
const MOST_LIT = 12
const NEVER_OPENED = /(^|\/)(node_modules|\.git)(\/|$)/

const DOING: Record<Tone, readonly [busy: string, done: string]> = {
  read: ['Reading', 'Read'],
  write: ['Editing', 'Edited'],
  new: ['Writing', 'Created'],
}

type Held = Glow & { running: number }
const held = new Map<string, Held>()
/** The folders opened for Claude, each with the time it closes at. */
const opened = new Map<string, number>()
let collapsing: Timer | undefined

export async function isOpen($: EngineInterface): Promise<boolean> {
  return (await $.ui.panes()).some(pane => pane.id === PANE)
}

async function publish($: EngineInterface): Promise<void> {
  await update($, live, () => {
    const all = [...held]
    const [path, last] = all.findLast(([, one]) => !one.isLeaving) ?? all.at(-1) ?? []
    if (path === undefined || last === undefined) return IDLE
    return {
      glow: Object.fromEntries(all.map(([at, { tone, isLeaving }]) => [at, { tone, isLeaving }])),
      doing: `${DOING[last.tone][last.isLeaving ? 1 : 0]} ${path.split('/').at(-1)}`,
      isBusy: !last.isLeaving,
    }
  })
}

const light = (path: string, tone: Tone): void => {
  const running = (held.get(path)?.running ?? 0) + 1
  // Taken out first, so the newest is last.
  held.delete(path)
  held.set(path, { tone, isLeaving: false, running })
}

function letGo($: EngineInterface, path: string, tone: Tone, hasWorked: boolean): void {
  const one = held.get(path)
  if (one === undefined) return
  if (one.running > 1) {
    held.set(path, { ...one, running: one.running - 1 })
    return
  }
  held.delete(path)
  if (!hasWorked) return
  const leaving: Held = { tone, isLeaving: true, running: 0 }
  held.set(path, leaving)
  $.clock.after(LEAVE_MS, () => {
    // Lit again since: that light has its own end.
    if (held.get(path) !== leaving) return
    held.delete(path)
    void publish($)
  })
}

/** Folders the person opens, closes or stands in are theirs: they stay as they are. */
export const claim = (path: string): void => {
  for (const folder of [...foldersOf(path), path]) opened.delete(folder)
}

/** A session starts, or `/clear` ran: nothing of the last one counts. */
export async function forget($: EngineInterface): Promise<void> {
  held.clear()
  opened.clear()
  collapsing?.cancel()
  collapsing = undefined
  await update($, live, () => IDLE)
}

async function collapse($: EngineInterface): Promise<void> {
  collapsing = undefined
  const now = await $.clock.now()
  if (seen.isFocused) claim((await read($, cursor)).path)
  for (const [path, one] of held) if (!one.isLeaving) keepOpen(path, now)
  const due = new Set([...opened].filter(([, at]) => at <= now).map(([folder]) => folder))
  for (const folder of due) opened.delete(folder)
  if (due.size > 0) {
    await update($, tree, was => ({ ...was, open: was.open.filter(folder => !due.has(folder)) }))
    await refresh($)
  }
  await scheduleCollapse($)
}

async function scheduleCollapse($: EngineInterface): Promise<void> {
  if (opened.size === 0 || collapsing !== undefined) return
  const wait = Math.max(50, Math.min(...opened.values()) - (await $.clock.now()))
  collapsing ??= $.clock.after(wait, () => void collapse($))
}

const keepOpen = (path: string, now: number): void => {
  for (const folder of foldersOf(path)) if (opened.has(folder)) opened.set(folder, now + COLLAPSE_MS)
}

/** Opens the folders above a file, and brings it into view unless the person is using the tree. */
async function follow($: EngineInterface, path: string): Promise<void> {
  const { open, ignored } = await read($, tree)
  const above = foldersOf(path)
  const isLeftShut = NEVER_OPENED.test(path) || above.some(folder => ignored.includes(folder))
  const shut = isLeftShut ? [] : above.filter(folder => !open.includes(folder))
  const now = await $.clock.now()
  keepOpen(path, now)
  if (shut.length > 0) {
    for (const folder of shut) opened.set(folder, now + COLLAPSE_MS)
    await update($, tree, was => ({ ...was, open: [...new Set([...was.open, ...shut])] }))
    await refresh($)
  }
  await scheduleCollapse($)
  if (seen.isFocused || (await read($, search)).isTyping) return
  const { rows } = await read($, tree)
  await update($, cursor, was => cursorAt(rows, path, was.top, seen.height))
}

/** Claude starts on a file. Answers its path in the tree, or `undefined` where there is nothing to show. */
export async function begin($: EngineInterface, file: string, tone: Tone): Promise<string | undefined> {
  if (!(await isOpen($))) return undefined
  const path = relativeTo((await read($, tree)).root, file)
  if (path === undefined) return undefined
  light(path, tone)
  await publish($)
  await follow($, path)
  return path
}

/** Claude is done with it. */
export async function finish($: EngineInterface, path: string, tone: Tone, hasWorked: boolean): Promise<void> {
  letGo($, path, tone, hasWorked)
  await publish($)
  if (tone === 'read' || !hasWorked) return
  await refresh($)
  // A new file has its row only now.
  await follow($, path)
}

export async function lookAtGit($: EngineInterface): Promise<Look> {
  return { marks: (await read($, tree)).marks, stats: await read($, stats) }
}

/** After a command: reads the folder again and lights what changed in it. */
export async function afterCommand($: EngineInterface, before: Look): Promise<void> {
  await refresh($)
  const changed = changedSince(before, await lookAtGit($)).filter(({ path }) => !held.has(path))
  if (changed.length === 0 || changed.length > MOST_LIT) return
  for (const { path, tone } of changed) {
    light(path, tone)
    letGo($, path, tone, true)
  }
  await publish($)
}
