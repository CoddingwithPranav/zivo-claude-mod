import { describe, expect, test } from 'claude-code/testing'

import { byKindThenName, fit, iconFor, markFor, mention, parseStatus, printable, spreadMarks } from '../hooks/tree'

describe('git status', () => {
  test('reads the branch and each kind of change', () => {
    const out = '## main...origin/main [ahead 1]\0 M a.ts\0?? new/\0A  b.ts\0R  to.ts\0from.ts\0UU c.ts\0 D d.ts\0'
    const { marks, branch } = parseStatus(out, '')
    expect(branch).toBe('main')
    expect(marks).toEqual({ 'a.ts': 'M', 'new/': 'U', 'b.ts': 'A', 'to.ts': 'R', 'c.ts': 'C', 'd.ts': 'D' })
  })

  test('a session below the top of the repository drops the prefix', () => {
    const { marks } = parseStatus('## x\0 M app/src/a.ts\0 M other/b.ts\0', 'app/')
    expect(marks).toEqual({ 'src/a.ts': 'M' })
  })

  test('a repository with no commit yet still has a branch', () => {
    expect(parseStatus('## No commits yet on main\0', '').branch).toBe('main')
  })

  test('folders carry the strongest mark, and untracked folders mark what they hold', () => {
    const marks = { 'src/new.ts': 'U', 'src/a.ts': 'M', 'docs/': 'U' } as const
    const spread = spreadMarks(marks)
    expect(markFor('src', marks, spread)).toBe('M')
    expect(markFor('docs/deep/x.md', marks, spread)).toBe('U')
    expect(markFor('readme.md', marks, spread)).toBe(undefined)
  })
})

test('names', () => {
  const rows = [
    { kind: 'file', name: 'a10' },
    { kind: 'file', name: 'a2' },
    { kind: 'dir', name: 'z' },
  ].sort(byKindThenName)
  expect(rows.map(row => row.name)).toEqual(['z', 'a2', 'a10'])
  expect(fit('abcdef', 4)).toBe('abc…')
  expect(mention('a b.ts')).toBe('@"a b.ts" ')
  expect(printable('a\r\n\u001b[31mb\tc')).toBe('a\n[31mb\tc')
  expect(iconFor('x.TSX').tag).toBe('⚛')
  expect(iconFor('constructor').tag).toBe('≡')
})
