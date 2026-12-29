// Finds files the way Telescope does: lists them once, sifts them on every key, previews the one selected.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Finder, Typed } from '../types'
import { readFile } from './files'
import { rank } from './fuzzy'
import { FINDER, reasonOf } from './state'

export const NO_FINDER: Finder = { query: '', at: 0, matches: [], total: 0, all: 0, note: '', preview: null }

const finder = atom({ plugin: 'code-explorer', key: 'finder' } as const, NO_FINDER, { shape: 'finder-1' })

const MOST_MATCHES = 200
const PREVIEW_BYTES = 16 * 1024
const LIST_TIMEOUT_MS = 15_000

// Read when the finder opens; a reload forgetting it shows an empty finder until the next open.
let files: readonly string[] = []
let selected: string | undefined

/** Every file git does not ignore. ripgrep also sees repositories inside a folder that is not one itself. */
async function listFiles($: EngineInterface, root: string): Promise<string[] | undefined> {
  const ways = [
    ['rg', '--files', '--hidden', '--no-messages', '--null', '-g', '!.git'],
    ['git', '--no-optional-locks', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  ]
  for (const argv of ways) {
    try {
      const ran = await $.process.run(argv, { cwd: root, timeoutMs: LIST_TIMEOUT_MS })
      // ripgrep ends with 1 where there is no file, and with 2 where it could not read them all.
      if (ran.exitCode !== 0 && !(argv[0] === 'rg' && (ran.exitCode === 1 || ran.stdout !== ''))) continue
      const paths = ran.stdout.split('\0')
      // What follows the last NUL is nothing, or a path cut short.
      paths.pop()
      // eslint-disable-next-line no-control-regex
      return paths.filter(path => !/[\u0000-\u001f\u007f-\u009f]/.test(path)).map(path => path.replace(/\\/g, '/')).sort()
    } catch {
      // Not installed: the next way.
    }
  }
  return undefined
}

async function lookAt($: EngineInterface, path: string | undefined): Promise<void> {
  if (path === selected) return
  selected = path
  const shown = path === undefined ? null : await readFile($, await $.session.root(), path, PREVIEW_BYTES)
  // The selection may have moved on meanwhile.
  if (selected === path) await update($, finder, now => ({ ...now, preview: shown }))
}

/** Shows what the query comes to, and answers the path of the file selected. */
export async function sift($: EngineInterface, { query, at }: Typed): Promise<string | undefined> {
  const held = await read($, finder)
  const isSame = held.query === query && held.all === files.length && held.matches.length > 0
  const { matches, total } = isSame ? held : rank(files, query, MOST_MATCHES)
  const index = Math.max(0, Math.min(matches.length - 1, at))
  const path = matches[index]?.path
  await update($, finder, now => ({
    ...now, query, at: index, matches, total, all: files.length,
    note: files.length === 0 ? now.note : total === 0 ? 'No file matches.' : '',
  }))
  void lookAt($, path).catch(error => $.ui.log(`explorer: ${reasonOf(error)}`, { to: 'debug' }))
  return path
}

async function load($: EngineInterface): Promise<void> {
  const found = await listFiles($, await $.session.root())
  files = found ?? []
  const note = found === undefined ? 'Install ripgrep to find files outside a git repository.' : 'There are no files here.'
  // Letters typed while the list was read count.
  await sift($, await update($, finder, now => ({ ...now, note })))
}

/**
 * Waited for only until the pane is open; the files follow. A press or a command has to
 * call it: Claude Code gives the whole window to those, and not to a `ui.key` hook.
 */
export async function openFinder($: EngineInterface): Promise<void> {
  files = []
  selected = undefined
  await update($, finder, () => ({ ...NO_FINDER, note: 'Looking for files…' }))
  await $.ui.open({ id: FINDER, title: 'Find Files', placement: 'full', closeOnEscape: true })
  void load($).catch(error => $.ui.log(`explorer: ${reasonOf(error)}`, { to: 'debug' }))
}
