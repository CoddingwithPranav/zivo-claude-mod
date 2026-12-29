import { expect, test } from 'claude-code/testing'

import { rank } from '../hooks/fuzzy'
import { typeKey } from '../hooks/typing'

const FILES = [
  'app/Http/Controllers/CartController.php',
  'app/Models/Cart.php',
  'docs/cart-rules.md',
  'src/cat/art.ts',
  'src/total.ts',
]
const best = (query: string) => rank(FILES, query, 10).matches.map(match => match.path)

test('letters match in order, the name before the folders', () => {
  expect(best('cart')[0]).toBe('app/Models/Cart.php')
  expect(best('cartcon')).toEqual(['app/Http/Controllers/CartController.php'])
  expect(best('cc')[0]).toBe('app/Http/Controllers/CartController.php')
  expect(best('srctotal')).toEqual(['src/total.ts'])
  expect(best('zzz')).toEqual([])
})

test('words match in any order, and a capital makes case count', () => {
  expect(best('php models')).toEqual(['app/Models/Cart.php'])
  expect(best('Cart').includes('docs/cart-rules.md')).toBe(false)
})

test('an empty query lists the files as they come, up to the limit', () => {
  expect(rank(FILES, ' ', 2)).toEqual({ matches: FILES.slice(0, 2).map(path => ({ path, at: [] })), total: 5 })
})

test('says which letters matched', () => {
  expect(rank(['src/total.ts'], 'tot', 1).matches[0]?.at).toEqual([4, 5, 6])
  // The start of a word before the middle of one.
  expect(rank(['restart_art.ts'], 'art', 1).matches[0]?.at).toEqual([8, 9, 10])
})

test('keys edit the query and move the selection', () => {
  const at = (query: string, index = 0) => ({ query, at: index })
  expect(typeKey(at('ca', 3), { key: 'r' }, 9)).toEqual(at('car'))
  expect(typeKey(at('ca'), { key: 'r', shift: true }, 9)).toEqual(at('caR'))
  expect(typeKey(at('ca'), { key: 'space' }, 9)).toEqual(at('ca '))
  expect(typeKey(at('ca'), { key: 'backspace' }, 9)).toEqual(at('c'))
  expect(typeKey(at('one two'), { key: 'w', ctrl: true }, 9)).toEqual(at('one '))
  expect(typeKey(at('one two'), { key: 'u', ctrl: true }, 9)).toEqual(at(''))
  // The best match is at the bottom, so up goes to the next best.
  expect(typeKey(at('c'), { key: 'up' }, 2)).toEqual(at('c', 1))
  expect(typeKey(at('c', 1), { key: 'p', ctrl: true }, 2)).toEqual(at('c', 1))
  expect(typeKey(at('c'), { key: 'down' }, 2)).toEqual(at('c'))
  expect(typeKey(at('c'), { key: 'up' }, 0)).toEqual(at('c'))
  expect(typeKey(at('c', 1), { key: 'return' }, 2)).toEqual({ ...at('c', 1), act: 'preview' })
  expect(typeKey(at('c'), { key: 'e', ctrl: true }, 2)).toEqual({ ...at('c'), act: 'edit' })
  expect(typeKey(at('c'), { key: 'escape' }, 2)).toBe(undefined)
  expect(typeKey(at('c'), { key: 'x', meta: true }, 2)).toBe(undefined)
})
