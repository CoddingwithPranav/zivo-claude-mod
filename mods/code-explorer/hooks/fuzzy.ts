// The finder's matching, as plain logic: letters in order, the way fzf and Telescope match.
import type { Match } from '../types'

const EDGES = '/_-. '

const isEdge = (text: string, i: number): boolean => {
  if (i === 0) return true
  const before = text[i - 1]!
  if (EDGES.includes(before)) return true
  const here = text[i]!
  return before === before.toLowerCase() && here !== here.toLowerCase()
}

/** Where `term` sits in `text` from `from` on: in one piece if it can, else its letters in order. */
const placesOf = (text: string, term: string, from: number): number[] | undefined => {
  let whole = -1
  for (let at = text.indexOf(term, from); at >= 0; at = text.indexOf(term, at + 1)) {
    if (whole < 0) whole = at
    // The start of a word beats an earlier place inside one.
    if (at === 0 || EDGES.includes(text[at - 1]!)) {
      whole = at
      break
    }
  }
  if (whole >= 0) return Array.from({ length: term.length }, (_, i) => whole + i)

  let end = from - 1
  for (let i = 0; i < term.length; i += 1) {
    end = text.indexOf(term[i]!, end + 1)
    if (end < 0) return undefined
  }
  // Back from the end, which drops a first letter found too early.
  const places: number[] = []
  for (let i = term.length - 1, at = end; i >= 0; i -= 1, at -= 1) {
    at = text.lastIndexOf(term[i]!, at)
    places.unshift(at)
  }
  return places
}

const scoreOf = (path: string, places: readonly number[], nameAt: number): number => {
  let score = 0
  places.forEach((at, i) => {
    const gap = i === 0 ? 0 : at - places[i - 1]! - 1
    score += 16 - Math.min(12, gap * 2)
    if (i > 0 && gap === 0) score += 8
    if (isEdge(path, at)) score += i === 0 ? 16 : 8
    if (at >= nameAt) score += 6
  })
  return score
}

type Scored = Match & { score: number; nameLength: number }

const matchOf = (path: string, terms: readonly string[]): Scored | undefined => {
  const lower = path.toLowerCase()
  const nameAt = path.lastIndexOf('/') + 1
  const at = new Set<number>()
  let score = 0
  for (const term of terms) {
    // As vim's smartcase: a capital in a word makes case count for it.
    const text = term === term.toLowerCase() ? lower : path
    // The name first: that is what a person remembers of a file.
    const places = placesOf(text, term, nameAt) ?? placesOf(text, term, 0)
    if (places === undefined) return undefined
    score += scoreOf(path, places, nameAt)
    for (const place of places) at.add(place)
  }
  return { path, at: [...at].sort((a, b) => a - b), score, nameLength: path.length - nameAt }
}

/** The files that hold every word of the query, the best first, and how many there are in all. */
export const rank = (files: readonly string[], query: string, most: number): { matches: Match[]; total: number } => {
  const terms = query.split(' ').filter(Boolean)
  if (terms.length === 0) return { matches: files.slice(0, most).map(path => ({ path, at: [] })), total: files.length }
  const found: Scored[] = []
  for (const path of files) {
    const match = matchOf(path, terms)
    if (match !== undefined) found.push(match)
  }
  // The shorter name is the closer match. The sort is stable, so equals stay in the order of the list.
  found.sort((a, b) => b.score - a.score || a.nameLength - b.nameLength || a.path.length - b.path.length)
  return { matches: found.slice(0, most).map(({ path, at }) => ({ path, at })), total: found.length }
}
