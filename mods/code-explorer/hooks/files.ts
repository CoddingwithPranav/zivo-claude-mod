// Reads the folder and git's view of it into the tree.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Counts, Row, Tree } from '../types'
import { ENTER_MS, parseNumstat } from './activity'
import { absolute, reasonOf } from './state'
import { EMPTY, byKindThenName, isHidden, parseStatus } from './tree'

const tree = atom({ plugin: 'code-explorer', key: 'tree' } as const, EMPTY, { shape: 'tree-1' })
const stats = atom({ plugin: 'code-explorer', key: 'stats' } as const, {}, { shape: 'stats-1' })
const entering = atom({ plugin: 'code-explorer', key: 'entering' } as const, [] as string[])

export const MAX_ROWS = 1000
const MAX_PER_FOLDER = 300
const GIT_TIMEOUT_MS = 8000

/** One folder's rows, and those of each open folder in it. */
async function listRows(
  $: EngineInterface,
  root: string,
  open: ReadonlySet<string>,
): Promise<Row[]> {
  const rows: Row[] = []

  const walk = async (folder: string, depth: number): Promise<void> => {
    const path = folder === '' ? root : absolute(root, folder)
    const found = await $.fs.list(path).catch(() => undefined)
    if (found === undefined) {
      rows.push({ path: `${folder}/?`, name: 'Cannot read this folder', depth, kind: 'note' })
      return
    }

    const entries = await Promise.all(
      found
        .filter(entry => !isHidden(entry.name))
        .map(async entry => {
          // A link says what it is only when asked where it leads.
          const kind = entry.isLink
            ? await $.fs.stat(`${path}/${entry.name}`).then(stat => stat.kind, () => 'file' as const)
            : entry.kind
          return { name: entry.name, kind: kind === 'dir' ? ('dir' as const) : ('file' as const) }
        }),
    )
    entries.sort(byKindThenName)

    for (const entry of entries.slice(0, MAX_PER_FOLDER)) {
      if (rows.length >= MAX_ROWS) return
      const child = folder === '' ? entry.name : `${folder}/${entry.name}`
      rows.push({ path: child, name: entry.name, depth, kind: entry.kind })
      if (entry.kind === 'dir' && open.has(child)) await walk(child, depth + 1)
    }
    if (entries.length > MAX_PER_FOLDER) {
      const more = entries.length - MAX_PER_FOLDER
      rows.push({ path: `${folder}/+`, name: `${more} more not shown`, depth, kind: 'note' })
    }
  }

  await walk('', 0)
  return rows
}

/** Git's view of the folder. Read-only: `--no-optional-locks` leaves the index alone. */
async function readGit(
  $: EngineInterface,
  root: string,
  rows: readonly Row[],
): Promise<Pick<Tree, 'marks' | 'ignored' | 'branch'> & { counts: Record<string, Counts> }> {
  const none = { marks: {}, ignored: [], branch: '', counts: {} }
  const git = (args: readonly string[], stdin?: string) =>
    $.process.run(['git', '--no-optional-locks', ...args], {
      cwd: root,
      timeoutMs: GIT_TIMEOUT_MS,
      ...(stdin === undefined ? {} : { stdin }),
    })

  try {
    const where = await git(['rev-parse', '--show-prefix'])
    if (where.exitCode !== 0) return none
    const paths = rows.filter(row => row.kind !== 'note').map(row => row.path)
    const [status, ignored, counted] = await Promise.all([
      git(['status', '--porcelain=v1', '-z', '--branch', '--untracked-files=normal']),
      paths.length === 0 ? undefined : git(['check-ignore', '-z', '--stdin'], paths.join('\0')),
      git(['diff', '--numstat', '-z', '--no-renames', '--no-ext-diff', '--relative', 'HEAD']),
    ])
    if (status.exitCode !== 0) return none

    return {
      ...parseStatus(status.stdout, where.stdout.replace(/\r?\n$/, '')),
      ignored: ignored?.exitCode === 0 ? ignored.stdout.split('\0').filter(Boolean) : [],
      // Before the first commit there is nothing to count from.
      counts: counted.exitCode === 0 ? parseNumstat(counted.stdout) : {},
    }
  } catch {
    // No git, or a repository too slow to ask: the files show without colors.
    return none
  }
}

let loading: Promise<void> | undefined
let isStale = false
let settled: { cancel: () => void } | undefined

/** Marks the rows that were not there before, for as long as they fade in. */
async function fadeIn($: EngineInterface, before: readonly Row[], rows: readonly Row[]): Promise<void> {
  const had = new Set(before.map(row => row.path))
  const fresh = rows.filter(row => row.kind !== 'note' && !had.has(row.path)).map(row => row.path)
  if (fresh.length === 0) return
  await update($, entering, () => fresh)
  settled?.cancel()
  settled = $.clock.after(ENTER_MS, () => void update($, entering, () => []))
}

async function load($: EngineInterface): Promise<void> {
  try {
    do {
      isStale = false
      const root = await $.session.root()
      const held = await read($, tree)
      const base = held.root === root ? held : { ...EMPTY, root }
      const rows = await listRows($, root, new Set(base.open))
      await fadeIn($, base.rows, rows)
      // The files first; git's colors when git has answered.
      await update($, tree, now => ({ ...(now.root === root ? now : base), rows }))
      const { counts, ...git } = await readGit($, root, rows)
      await update($, tree, now => (now.root === root ? { ...now, ...git } : now))
      await update($, stats, () => counts)
    } while (isStale)
  } catch (error) {
    $.ui.log(`explorer: ${reasonOf(error)}`, { to: 'debug' })
  } finally {
    loading = undefined
  }
}

/** Reads the folder again. Calls made while one runs fold into one more, and wait for it. */
export function refresh($: EngineInterface): Promise<void> {
  if (loading !== undefined) isStale = true
  else loading = load($)
  return loading
}
