import { expect, test } from 'claude-code/testing'

import { NO_SEARCH, cursorAt, rowAt, scrolledBy, stepFor } from '../hooks/keys'
import type { Act, View } from '../hooks/keys'
import type { Row } from '../types'

const row = (path: string, kind: Row['kind']): Row => ({
  path,
  name: path.split('/').at(-1) ?? path,
  depth: path.split('/').length - 1,
  kind,
})
const CLOSED = [row('src', 'dir'), row('app.ts', 'file'), row('zoo.md', 'file')]
const OPEN = [row('src', 'dir'), row('src/deep.py', 'file'), row('src/+', 'note'), row('app.ts', 'file'), row('zoo.md', 'file')]

/** Presses keys in turn, keeping what each one left. */
const play = (start: Partial<View>, ...keys: string[]) => {
  let view: View = { rows: CLOSED, open: [], cursor: '', search: NO_SEARCH, file: undefined, isPending: false, ...start }
  const acts: Act[] = []
  const passed: string[] = []
  for (const key of keys) {
    const step = stepFor(view, { key })
    if (step === undefined) {
      passed.push(key)
      continue
    }
    const { act, ...rest } = step
    if (act !== undefined) acts.push(act)
    view = { ...view, isPending: false, ...rest }
  }
  return { ...view, acts, passed }
}

test('j, k, gg and G move and stop at the ends', () => {
  expect(play({}, 'j').cursor).toBe('app.ts')
  expect(play({}, 'G', 'j').cursor).toBe('zoo.md')
  expect(play({ cursor: 'zoo.md' }, 'up').cursor).toBe('app.ts')
  expect(play({ cursor: 'zoo.md' }, 'g').cursor).toBe('zoo.md')
  expect(play({ cursor: 'zoo.md' }, 'g', 'g', 'k').cursor).toBe('src')
  // A j between them breaks the pair.
  expect(play({ cursor: 'src' }, 'g', 'j', 'g').cursor).toBe('app.ts')
  // Rows that are only notes are stepped over.
  expect(play({ rows: OPEN, open: ['src'], cursor: 'src/deep.py' }, 'j').cursor).toBe('app.ts')
  expect(stepFor({ rows: CLOSED, open: [], cursor: '', search: NO_SEARCH, file: undefined, isPending: false }, { key: 'g', shift: true })).toEqual({ cursor: 'zoo.md' })
})

test('l opens and enters a folder, h climbs out and closes it', () => {
  expect(play({}, 'l').acts).toEqual([{ do: 'toggle', path: 'src' }])
  expect(play({ rows: OPEN, open: ['src'], cursor: 'src' }, 'l')).toMatchObject({ cursor: 'src/deep.py', acts: [] })
  expect(play({ rows: OPEN, open: ['src'], cursor: 'src/deep.py' }, 'h')).toMatchObject({ cursor: 'src', acts: [] })
  expect(play({ rows: OPEN, open: ['src'], cursor: 'src' }, 'h').acts).toEqual([{ do: 'toggle', path: 'src' }])
  // An open folder with nothing in it keeps the cursor.
  expect(play({ open: ['src'], cursor: 'src' }, 'l').cursor).toBe('src')
  expect(play({ cursor: 'app.ts' }, 'l').acts).toEqual([{ do: 'preview', path: 'app.ts' }])
})

test('/ finds as you type, letters are text, and Esc goes back', () => {
  expect(play({}, '/', 'z', 'o')).toMatchObject({ cursor: 'zoo.md', search: { text: 'zo', isTyping: true } })
  expect(play({}, '/', 'z', 'escape')).toMatchObject({ cursor: 'src', search: NO_SEARCH, passed: [] })
  expect(play({}, '/', 'q', 'backspace', 'a', 'return')).toMatchObject({ cursor: 'app.ts', acts: [], search: { text: 'a', isTyping: false } })
  expect(play({}, '/', 'backspace').search).toEqual(NO_SEARCH)
  // A search that finds nothing leaves the cursor where it began.
  expect(play({ cursor: 'app.ts' }, '/', 'x', 'y').cursor).toBe('app.ts')
  // A capital makes case count.
  expect(play({}, '/', 'Z').cursor).toBe('src')
})

test('n and N repeat a search and go around', () => {
  const found = ['/', '.', 'return'] as const
  expect(play({}, ...found).cursor).toBe('app.ts')
  expect(play({}, ...found, 'n').cursor).toBe('zoo.md')
  expect(play({}, ...found, 'n', 'n').cursor).toBe('app.ts')
  expect(play({}, ...found, 'N').cursor).toBe('zoo.md')
  expect(play({}, 'n').cursor).toBe('')
})

test('Enter, e, a and q act on the row; Esc stays Claude Code\'s', () => {
  expect(play({ cursor: 'app.ts' }, 'return', 'e', 'a', 'q', 'escape')).toMatchObject({
    acts: [
      { do: 'preview', path: 'app.ts' },
      { do: 'edit', path: 'app.ts' },
      { do: 'attach', path: 'app.ts' },
      { do: 'hide' },
    ],
    passed: ['escape'],
  })
  expect(play({}, 'e').acts).toEqual([])
  expect(stepFor({ rows: CLOSED, open: [], cursor: '', search: NO_SEARCH, file: undefined, isPending: false }, { key: 'j', ctrl: true })).toBe(undefined)
})

test('in a preview the same keys scroll it', () => {
  expect(play({ file: 'app.ts' }, 'j', 'k', 'd', 'u', 'G', 'g', 'g', 'e', 'a', 'q', 'escape')).toMatchObject({
    acts: [
      { do: 'scroll', action: 'pane:scrollDown' },
      { do: 'scroll', action: 'pane:scrollUp' },
      { do: 'scroll', action: 'pane:pageDown' },
      { do: 'scroll', action: 'pane:pageUp' },
      { do: 'scroll', action: 'pane:bottom' },
      { do: 'scroll', action: 'pane:top' },
      { do: 'edit', path: 'app.ts' },
      { do: 'attach', path: 'app.ts' },
      { do: 'back' },
    ],
    passed: ['escape'],
  })
})

test('a cursor whose row went away lands on the folder above', () => {
  expect(rowAt(CLOSED, 'src/lib/x.ts')?.path).toBe('src')
  expect(rowAt(CLOSED, 'gone.ts')?.path).toBe('src')
  expect(rowAt([], 'x')).toBe(undefined)
})

test('the window follows the cursor and the wheel, and stops at both ends', () => {
  const rows = Array.from({ length: 100 }, (_, i) => row(`f${i}`, 'file'))
  expect(cursorAt(rows, 'f5', 0, 10)).toEqual({ path: 'f5', top: 0 })
  expect(cursorAt(rows, 'f10', 0, 10)).toEqual({ path: 'f10', top: 1 })
  expect(cursorAt(rows, 'f9', 1, 10)).toEqual({ path: 'f9', top: 1 })
  expect(cursorAt(rows, 'f0', 50, 10)).toEqual({ path: 'f0', top: 0 })
  expect(cursorAt(rows, 'f99', 0, 10)).toEqual({ path: 'f99', top: 90 })
  expect(cursorAt(CLOSED, 'zoo.md', 7, 10)).toEqual({ path: 'zoo.md', top: 0 })
  expect(cursorAt([], 'x', 3, 10)).toEqual({ path: '', top: 0 })

  expect(scrolledBy(rows, { path: 'f0', top: 0 }, 3, 10)).toEqual({ path: 'f3', top: 3 })
  expect(scrolledBy(rows, { path: 'f12', top: 3 }, -1, 10)).toEqual({ path: 'f11', top: 2 })
  expect(scrolledBy(rows, { path: 'f95', top: 90 }, 5, 10)).toEqual({ path: 'f95', top: 90 })
  expect(scrolledBy(CLOSED, { path: 'src', top: 0 }, 5, 10)).toEqual({ path: 'src', top: 0 })
})

test('d shows the changes of a file or a folder, and pages down in a preview', () => {
  expect(play({ cursor: 'app.ts' }, 'd').acts).toEqual([{ do: 'diff', path: 'app.ts' }])
  expect(play({ cursor: 'src' }, 'd').acts).toEqual([{ do: 'diff', path: 'src' }])
  expect(play({ file: 'app.ts' }, 'd').acts).toEqual([{ do: 'scroll', action: 'pane:pageDown' }])
})
