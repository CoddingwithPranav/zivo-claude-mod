// The Explorer's plain logic: nothing here touches the engine.
import type { Mark, Tree } from '../types'

export const EMPTY: Tree = { root: '', rows: [], open: [], marks: {}, ignored: [], branch: '' }

const HIDDEN = new Set(['.git', '.svn', '.hg', '.DS_Store', 'Thumbs.db'])
export const isHidden = (name: string): boolean => HIDDEN.has(name)

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** Folders first, then by name, as VS Code sorts. */
export const byKindThenName = (
  a: { kind: string; name: string },
  b: { kind: string; name: string },
): number => (a.kind === b.kind ? names.compare(a.name, b.name) : a.kind === 'dir' ? -1 : 1)

const markOf = (xy: string): Mark => {
  if (xy === '??') return 'U'
  if (xy.includes('U') || xy === 'AA' || xy === 'DD') return 'C'
  if (xy.includes('D')) return 'D'
  if (xy.includes('R')) return 'R'
  if (xy.includes('A')) return 'A'
  return 'M'
}

/**
 * Reads `git status --porcelain=v1 -z --branch`. Its paths are relative to the
 * repository's top, so `prefix` (`git rev-parse --show-prefix`) is taken off.
 */
export const parseStatus = (
  out: string,
  prefix: string,
): { marks: Record<string, Mark>; branch: string } => {
  const marks: Record<string, Mark> = {}
  let branch = ''
  const parts = out.split('\0')

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i] ?? ''
    if (part.startsWith('## ')) {
      branch = part.slice(3).replace(/^No commits yet on /, '').split('...')[0]?.split(' ')[0] ?? ''
      continue
    }
    if (part.length < 4) continue
    const xy = part.slice(0, 2)
    const path = part.slice(3)
    // A rename or a copy is followed by the path it came from.
    if (xy.includes('R') || xy.includes('C')) i += 1
    if (path.startsWith(prefix) && path !== prefix) marks[path.slice(prefix.length)] = markOf(xy)
    // The whole root is inside an untracked folder.
    else if (path.endsWith('/') && prefix.startsWith(path)) marks['/'] = 'U'
  }

  return { marks, branch }
}

const RANK: readonly Mark[] = ['C', 'M', 'R', 'A', 'U', 'D']

/** Each marked path's mark, and for every folder above one the strongest. */
export const spreadMarks = (marks: Record<string, Mark>): Map<string, Mark> => {
  const spread = new Map<string, Mark>()
  const put = (path: string, mark: Mark): void => {
    const held = spread.get(path)
    if (held === undefined || RANK.indexOf(mark) < RANK.indexOf(held)) spread.set(path, mark)
  }

  for (const [path, mark] of Object.entries(marks)) {
    const bare = path.replace(/\/$/, '')
    put(bare, mark)
    // A deleted file is not in the tree; its folders still show the change.
    for (let cut = bare.lastIndexOf('/'); cut > 0; cut = bare.lastIndexOf('/', cut - 1)) {
      put(bare.slice(0, cut), mark)
    }
  }

  return spread
}

/** The nearest untracked folder's mark stands for all it holds. */
export const markFor = (
  path: string,
  marks: Record<string, Mark>,
  spread: Map<string, Mark>,
): Mark | undefined => {
  const own = spread.get(path)
  if (own !== undefined) return own
  if (marks['/'] !== undefined) return marks['/']
  for (let cut = path.lastIndexOf('/'); cut > 0; cut = path.lastIndexOf('/', cut - 1)) {
    const above = marks[path.slice(0, cut + 1)]
    if (above !== undefined) return above
  }
  return undefined
}

export const MARK_COLOR: Record<Mark, string> = {
  M: '#e2c08d',
  A: '#81b88b',
  U: '#73c991',
  D: '#c74e39',
  R: '#73c991',
  C: '#e4676b',
}

export type Icon = { glyph: string; tag: string; color: string }

const FILE: Icon = { glyph: '\uf15b', tag: '≡', color: '#9d9d9d' }
const icon = (glyph: string, tag: string, color: string): Icon => ({ glyph, tag, color })

const TS = icon('\ue628', 'TS', '#519aba')
const JS = icon('\ue74e', 'JS', '#cbcb41')
const REACT = icon('\ue7ba', '⚛', '#519aba')
const SHELL = icon('\uf489', '$', '#8dc149')
const IMAGE = icon('\uf1c5', '▣', '#a074c4')
const CONFIG = icon('\ue615', '⚙', '#6d8086')
const JSON_ICON = icon('\ue60b', '{}', '#cbcb41')
const GIT = icon('\ue702', '◆', '#e37933')
const LOCK = icon('\uf023', '⚿', '#6d8086')

const BY_NAME: Record<string, Icon> = {
  '.gitignore': GIT,
  '.gitattributes': GIT,
  '.gitmodules': GIT,
  dockerfile: icon('\uf308', '◫', '#519aba'),
  makefile: icon('\ue673', 'M', '#e37933'),
  license: icon('\uf0a3', '§', '#cbcb41'),
  'package-lock.json': LOCK,
  'pnpm-lock.yaml': LOCK,
  'yarn.lock': LOCK,
  'composer.lock': LOCK,
}

const BY_EXTENSION: Record<string, Icon> = {
  ts: TS, mts: TS, cts: TS,
  js: JS, mjs: JS, cjs: JS,
  tsx: REACT, jsx: REACT,
  json: JSON_ICON, jsonc: JSON_ICON,
  md: icon('\ue73e', 'M↓', '#519aba'), mdx: icon('\ue73e', 'M↓', '#519aba'),
  py: icon('\ue73c', 'PY', '#519aba'),
  php: icon('\ue73d', 'PH', '#a074c4'),
  rb: icon('\ue739', 'RB', '#cc3e44'),
  go: icon('\ue627', 'GO', '#519aba'),
  rs: icon('\ue7a8', 'RS', '#e37933'),
  java: icon('\ue738', 'JV', '#cc3e44'),
  c: icon('\ue61e', 'C', '#519aba'), h: icon('\ue61e', 'H', '#a074c4'),
  cpp: icon('\ue61d', 'C+', '#519aba'), hpp: icon('\ue61d', 'H+', '#a074c4'),
  cs: icon('\ue648', 'C#', '#519aba'),
  lua: icon('\ue620', 'LU', '#519aba'),
  vue: icon('\ue6a0', 'V', '#8dc149'), svelte: icon('\ue697', 'S', '#cc3e44'),
  html: icon('\ue736', '<>', '#e37933'), xml: icon('\ue736', '<>', '#e37933'), qml: icon('\ue736', '<>', '#8dc149'),
  css: icon('\ue749', '#', '#519aba'), scss: icon('\ue749', '#', '#f55385'), less: icon('\ue749', '#', '#519aba'),
  sh: SHELL, bash: SHELL, zsh: SHELL, fish: SHELL, ps1: SHELL,
  yml: icon('\ue615', '!', '#a074c4'), yaml: icon('\ue615', '!', '#a074c4'),
  toml: CONFIG, ini: CONFIG, conf: CONFIG, cfg: CONFIG, env: CONFIG,
  sql: icon('\ue706', '▤', '#f55385'), db: icon('\ue706', '▤', '#f55385'), sqlite: icon('\ue706', '▤', '#f55385'),
  png: IMAGE, jpg: IMAGE, jpeg: IMAGE, gif: IMAGE, webp: IMAGE, svg: IMAGE, ico: IMAGE, avif: IMAGE,
  zip: icon('\uf1c6', '▦', '#6d8086'), gz: icon('\uf1c6', '▦', '#6d8086'), tar: icon('\uf1c6', '▦', '#6d8086'),
  pdf: icon('\uf1c1', '▥', '#cc3e44'),
  lock: LOCK,
}

export const iconFor = (name: string): Icon => {
  const lower = name.toLowerCase()
  const dot = lower.lastIndexOf('.')
  const extension = lower.slice(dot + 1)
  if (lower.startsWith('.env')) return CONFIG
  // Own keys alone: a file may be called `constructor`.
  const named = Object.hasOwn(BY_NAME, lower) ? BY_NAME[lower] : undefined
  const typed = dot >= 0 && Object.hasOwn(BY_EXTENSION, extension) ? BY_EXTENSION[extension] : undefined
  return named ?? typed ?? FILE
}

/** Cuts a name to its room, one cell of it the ellipsis. */
export const fit = (name: string, room: number): string => {
  const letters = [...name]
  if (letters.length <= room) return name
  return room <= 1 ? '…' : `${letters.slice(0, room - 1).join('')}…`
}

/** What a terminal can draw as code: no control characters but tab and newline. */
export const printable = (text: string): string =>
  // eslint-disable-next-line no-control-regex
  text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')

/** An `@` mention of a path, quoted where it holds a space. */
export const mention = (path: string): string => (/\s/.test(path) ? `@"${path}" ` : `@${path} `)

