// The finder's keys, as plain logic. The finder runs it where it is drawn, and
// the hooks module where the pane hands it the keys instead.
import type { Typed } from '../types'
import type { Key } from './keys'

/** What a key makes of the query and the selection; `undefined` leaves the key alone. */
export const typeKey = ({ query, at }: Typed, pressed: Key, count: number): Typed | undefined => {
  const { key } = pressed
  const to = (index: number): Typed => ({ query, at: Math.max(0, Math.min(count - 1, index)) })
  const sought = (text: string): Typed => ({ query: text, at: 0 })
  if (pressed.meta) return undefined
  if (pressed.ctrl) {
    switch (key) {
      case 'p': return to(at + 1)
      case 'n': return to(at - 1)
      case 'u': return sought('')
      case 'w': return sought(query.replace(/\S+\s*$/, ''))
      case 'e': return { query, at, act: 'edit' }
      case 'a': return { query, at, act: 'attach' }
      default: return undefined
    }
  }
  switch (key) {
    // The best match is at the bottom, next to the prompt, so up is the next best.
    case 'up': return to(at + 1)
    case 'down': return to(at - 1)
    case 'return': return { query, at, act: 'preview' }
    case 'backspace': return sought([...query].slice(0, -1).join(''))
    case 'space': return sought(`${query} `)
    default: return [...key].length === 1 ? sought(query + (pressed.shift ? key.toUpperCase() : key)) : undefined
  }
}
