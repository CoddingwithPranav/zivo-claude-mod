// What Claude is doing to the files, as plain logic: nothing here touches the engine.
import type { Counts, DiffPart, Glow, Mark, Tone } from '../types'

export const TONE_COLOR: Record<Tone, string> = { read: '#4daafc', write: '#ffb454', new: '#73c991' }

/** How long a file stays lit once Claude is done with it. */
export const LEAVE_MS = 2400
/** How long rows take to fade in, the last of them included. */
export const ENTER_MS = 600
/** One frame of every animation. */
export const TICK_MS = 50

/** A path as the tree names it, or `undefined` outside the root. */
export const relativeTo = (root: string, path: string): string | undefined => {
  const slashed = (one: string) => one.replace(/\\/g, '/')
  const top = slashed(root).replace(/\/$/, '')
  if (top === '' || !slashed(path).startsWith(`${top}/`)) return undefined
  return slashed(path).slice(top.length + 1) || undefined
}

/** The folders above a path, the topmost first. */
export const foldersOf = (path: string): string[] =>
  path.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'))

/** Which light a folder shows when several files in it are lit: work under way first, then a change over a read. */
const weightOf = ({ tone, isLeaving }: Glow): number => (isLeaving ? 0 : 2) + (tone === 'read' ? 0 : 1)

/** The glow each row on show gets: a file's own, and that of the nearest folder on show above it. */
export const glowOnRows = (glow: Readonly<Record<string, Glow>>, shown: ReadonlySet<string>): Map<string, Glow> => {
  const lit = new Map<string, Glow>()
  for (const [path, one] of Object.entries(glow)) {
    const folder = foldersOf(path).reverse().find(at => shown.has(at))
    for (const row of [path, folder]) {
      if (row === undefined || !shown.has(row)) continue
      const held = lit.get(row)
      if (held === undefined || weightOf(one) > weightOf(held)) lit.set(row, one)
    }
  }
  return lit
}

/** Reads `git diff --numstat -z --no-renames`. */
export const parseNumstat = (out: string): Record<string, Counts> => {
  const stats: Record<string, Counts> = {}
  for (const part of out.split('\0')) {
    const found = /^(\d+)\t(\d+)\t([\s\S]+)$/.exec(part)
    if (found) stats[found[3]!] = { added: Number(found[1]), removed: Number(found[2]) }
  }
  return stats
}

export type Look = { marks: Readonly<Record<string, Mark>>; stats: Readonly<Record<string, Counts>> }

/** The files whose mark or line counts differ between two looks at git. */
export const changedSince = (before: Look, after: Look): { path: string; tone: Tone }[] => {
  const changed = new Map<string, Tone>()
  for (const [path, mark] of Object.entries(after.marks)) {
    if (before.marks[path] !== mark) changed.set(path.replace(/\/$/, ''), mark === 'U' || mark === 'A' ? 'new' : 'write')
  }
  for (const [path, { added, removed }] of Object.entries(after.stats)) {
    const was = before.stats[path]
    if ((was?.added !== added || was.removed !== removed) && !changed.has(path)) changed.set(path, 'write')
  }
  return [...changed].map(([path, tone]) => ({ path, tone }))
}

/** The files in a folder that git does not track yet, or `everything` where it tracks none of it. */
export const newIn = (marks: Readonly<Record<string, Mark>>, folder: string): string[] => {
  const all = Object.keys(marks).filter(path => marks[path] === 'U')
  if (all.some(path => path.endsWith('/') && `${folder}/`.startsWith(path))) return ['everything']
  return all.filter(path => path.startsWith(`${folder}/`)).map(path => path.slice(folder.length + 1))
}

/** One part a file of `git diff`, from its first hunk on. `most` bounds what is drawn in all. */
export const splitDiff = (text: string, most: number): DiffPart[] => {
  let left = most
  return text.split(/^diff --git /m).slice(1).map(part => {
    const lines = part.replace(/\n$/, '').split('\n')
    const at = lines.findIndex(line => line.startsWith('@@'))
    const head = at < 0 ? lines : lines.slice(0, at)
    const named = (mark: string) => head.find(line => line.startsWith(mark))?.slice(mark.length).replace(/\t$/, '')
    const path = named('+++ b/') ?? named('--- a/') ?? /^a\/(.+) b\/\1$/.exec(lines[0] ?? '')?.[1] ?? lines[0] ?? ''
    if (at < 0) return { path, source: '', note: head.some(line => line.startsWith('Binary')) ? 'Binary file.' : 'Empty, or only its mode changed.' }
    const source = lines.slice(at).join('\n')
    if (source.length > left) return { path, source: '', note: 'Too long to show here.' }
    left -= source.length
    return { path, source, note: '' }
  })
}

/** A `#rrggbb` color between two others: `part` 0 is the first, 1 the second. */
export const mix = (from: string, to: string, part: number): string => {
  const at = Math.min(1, Math.max(0, part))
  const channel = (color: string, i: number) => Number.parseInt(color.slice(1 + i * 2, 3 + i * 2), 16)
  return `#${[0, 1, 2]
    .map(i => Math.round(channel(from, i) + (channel(to, i) - channel(from, i)) * at).toString(16).padStart(2, '0'))
    .join('')}`
}

/** How bright letter `i` of `length` is, 0 to 1, as the band sweeps over the name. */
export const shimmerAt = (i: number, tick: number, length: number): number => {
  const band = (Math.round(tick * 0.75) % (length + 8)) - 3
  return Math.max(0, 1 - Math.abs(i - band) / 3)
}

/** How far a new row has faded in, 0 to 1; each starts a little after the one above. */
export const fadeAt = (tick: number, order: number): number =>
  Math.min(1, Math.max(0, (tick - Math.min(order, 16) * 0.4) / 5))
