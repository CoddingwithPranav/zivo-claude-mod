import { describe, expect, test } from 'claude-code/testing'

import { changedSince, fadeAt, glowOnRows, mix, newIn, parseNumstat, relativeTo, shimmerAt, splitDiff } from '../hooks/activity'

describe('paths', () => {
  test('a file inside the root is named from it; one outside is not followed', () => {
    expect(relativeTo('/work/shop', '/work/shop/src/a.ts')).toBe('src/a.ts')
    expect(relativeTo('/work/shop/', '/work/shop/a.ts')).toBe('a.ts')
    expect(relativeTo('/work/shop', '/work/shopping/a.ts')).toBe(undefined)
    expect(relativeTo('/work/shop', '/work/shop')).toBe(undefined)
    expect(relativeTo('', '/a.ts')).toBe(undefined)
    expect(relativeTo('C:\\shop', 'C:\\shop\\src\\a.ts')).toBe('src/a.ts')
  })
})

describe('glow', () => {
  test('a file in a closed folder lights the nearest folder on show', () => {
    const lit = glowOnRows({ 'src/deep/a.ts': { tone: 'write', isLeaving: false } }, new Set(['src', 'b.ts']))
    expect([...lit]).toEqual([['src', { tone: 'write', isLeaving: false }]])
  })

  test('a file on show lights the folder it is in too, and no folder further up', () => {
    const glow = { tone: 'read', isLeaving: false } as const
    const lit = glowOnRows({ 'src/deep/a.ts': glow }, new Set(['src', 'src/deep', 'src/deep/a.ts', 'src/deep/b.ts']))
    expect([...lit]).toEqual([['src/deep/a.ts', glow], ['src/deep', glow]])
  })

  test('a folder with several files at work shows the edit over the read', () => {
    const read = { tone: 'read', isLeaving: false } as const
    const write = { tone: 'write', isLeaving: false } as const
    const shown = new Set(['src', 'src/a.ts', 'src/b.ts'])
    expect(glowOnRows({ 'src/a.ts': read, 'src/b.ts': write }, shown).get('src')).toEqual(write)
    expect(glowOnRows({ 'src/b.ts': write, 'src/a.ts': read }, shown).get('src')).toEqual(write)
    expect(glowOnRows({ 'src/b.ts': write, 'src/a.ts': read }, shown).get('src/a.ts')).toEqual(read)
  })

  test('work still running wins over work that is done', () => {
    const lit = glowOnRows(
      { 'src/a.ts': { tone: 'read', isLeaving: false }, 'src/b.ts': { tone: 'write', isLeaving: true } },
      new Set(['src']),
    )
    expect(lit.get('src')).toEqual({ tone: 'read', isLeaving: false })
  })
})

describe('git', () => {
  test('line counts are read by path, a binary file has none', () => {
    expect(parseNumstat('12\t3\tsrc/a b.ts\0-\t-\tlogo.png\0' + '0\t9\tb.ts\0')).toEqual({
      'src/a b.ts': { added: 12, removed: 3 },
      'b.ts': { added: 0, removed: 9 },
    })
    expect(parseNumstat('')).toEqual({})
  })

  test('what changed between two looks: a new mark, or new counts', () => {
    const before = { marks: { 'a.ts': 'M', 'b.ts': 'M' }, stats: { 'a.ts': { added: 1, removed: 0 }, 'b.ts': { added: 1, removed: 0 } } } as const
    const after = {
      marks: { 'a.ts': 'M', 'b.ts': 'M', 'new.ts': 'U', 'gone.ts': 'D' },
      stats: { 'a.ts': { added: 5, removed: 0 }, 'b.ts': { added: 1, removed: 0 } },
    } as const
    expect(changedSince(before, after)).toEqual([
      { path: 'new.ts', tone: 'new' },
      { path: 'gone.ts', tone: 'write' },
      { path: 'a.ts', tone: 'write' },
    ])
    expect(changedSince(after, after)).toEqual([])
  })

  test('new files of a folder are named, since a diff leaves them out', () => {
    const marks = { 'src/a.ts': 'U', 'src/b.ts': 'M', 'srcs/c.ts': 'U', 'lib/': 'U' } as const
    expect(newIn(marks, 'src')).toEqual(['a.ts'])
    expect(newIn(marks, 'lib/deep')).toEqual(['everything'])
    expect(newIn(marks, 'docs')).toEqual([])
  })

  test('a diff is cut into one part a file, headers off', () => {
    const text = [
      'diff --git a/a.ts b/a.ts', 'index 1..2 100644', '--- a/a.ts', '+++ b/a.ts', '@@ -1 +1 @@', '-old', '+new',
      'diff --git a/x.png b/x.png', 'Binary files a/x.png and b/x.png differ',
      'diff --git a/gone.ts b/gone.ts', 'deleted file mode 100644', '--- a/gone.ts', '+++ /dev/null', '@@ -1 +0,0 @@', '-bye', '',
    ].join('\n')
    expect(splitDiff(text, 1000)).toEqual([
      { path: 'a.ts', source: '@@ -1 +1 @@\n-old\n+new', note: '' },
      { path: 'x.png', source: '', note: 'Binary file.' },
      { path: 'gone.ts', source: '@@ -1 +0,0 @@\n-bye', note: '' },
    ])
  })

  test('a file whose diff is too long is named, not cut mid-hunk', () => {
    const text = `diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n+${'x'.repeat(200)}`
    expect(splitDiff(text, 100)).toEqual([{ path: 'a.ts', source: '', note: 'Too long to show here.' }])
  })
})

describe('motion', () => {
  test('colors mix from one end to the other', () => {
    expect(mix('#000000', '#ffffff', 0)).toBe('#000000')
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080')
    expect(mix('#000000', '#ffffff', 2)).toBe('#ffffff')
  })

  test('the bright band moves along the name', () => {
    const bright = (tick: number) => [0, 1, 2, 3, 4, 5, 6, 7].map(i => shimmerAt(i, tick, 8)).indexOf(1)
    expect(bright(4)).toBeGreaterThan(-1)
    expect(bright(8)).toBeGreaterThan(bright(4))
  })

  test('a row fades in after the rows above it, and arrives', () => {
    expect(fadeAt(0, 0)).toBe(0)
    expect(fadeAt(3, 0)).toBeGreaterThan(fadeAt(3, 4))
    expect(fadeAt(12, 30)).toBe(1)
  })
})
