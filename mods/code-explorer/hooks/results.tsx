// The finder's results and prompt. It holds the query itself, so letters show at
// once; the hooks module sifts the files and hands the matches back.
import type { ClientModule, RenderElement } from 'claude-code'

import type { Match, Typed } from '../types'
import { BORDER, TITLE, around } from './frame'
import { iconFor } from './tree'
import { typeKey } from './typing'

export type ResultsProps = {
  query: string
  at: number
  matches: Match[]
  total: number
  all: number
  note: string
  width: number
  height: number
  hasGlyphs: boolean
  /** True where the keys come here; else the hooks module has them, and `query` and `at` are all there is. */
  isTyping: boolean
}

const SELECTED = '#37373d'
const HINTS = ' ⏎ go to file  ^e edit  ^a add to prompt '

type Held = Typed & { hasActed?: boolean }
const held = new WeakMap<object, Held>()

/** The path's letters in runs, those that matched apart; the start gives way, as the name matters most. */
const runsOf = ({ path, at }: Match, room: number): { text: string; isHit: boolean }[] => {
  const cut = path.length > room ? path.length - room + 1 : 0
  const hits = new Set(at)
  const runs = cut > 0 ? [{ text: '…', isHit: false }] : []
  for (let i = cut; i < path.length; i += 1) {
    const isHit = hits.has(i)
    const last = runs.at(-1)
    if (last?.isHit === isHit) last.text += path[i]
    else runs.push({ text: path[i]!, isHit })
  }
  return runs
}

const Results: ClientModule<ResultsProps, number> = (props, surface) => {
  const { Box, Text } = surface.elements
  const { matches, width, height } = props
  if (!props.isTyping) held.delete(surface)
  const { query, at }: Typed = held.get(surface) ?? props
  const mine = held.get(surface)
  if (mine !== undefined) mine.hasActed = false

  const inner = Math.max(1, width - 2)
  const room = Math.max(1, height - 5)
  const here = Math.max(0, Math.min(matches.length - 1, at))
  const first = Math.max(0, here - room + 1)
  const shown = matches.slice(first, first + room)
  const blank = room - shown.length

  const take = (typed: Typed): void => {
    const now = held.get(surface)
    // Of two posts in one frame the later wins, so nothing may follow an act.
    if (now?.hasActed) return
    held.set(surface, { query: typed.query, at: typed.at, hasActed: typed.act !== undefined })
    surface.post(typed)
    surface.setState((surface.state ?? 0) + 1)
  }
  surface.onKey(pressed => {
    if (!props.isTyping) return
    const typed = typeKey(held.get(surface) ?? { query: props.query, at: props.at }, pressed, matches.length)
    if (typed !== undefined) take(typed)
  })
  surface.onPointer(({ type, button, y }) => {
    if (type !== 'down' || (button ?? 'left') !== 'left') return
    const index = first + room - y
    if (y <= blank || y > room || matches[index] === undefined) return
    take({ query, at: index, ...(index === here ? { act: 'preview' as const } : {}) })
  })

  const edge = (corners: readonly [string, string], label: string, color: string): RenderElement => {
    const [left, right] = around(label, width)
    return (
      <Text color={BORDER} wrap="truncate-end">
        {corners[0]}{left}<Text color={color}>{label}</Text>{right}{corners[1]}
      </Text>
    )
  }
  const line = (key: string, body: RenderElement[], used: number, background?: string): RenderElement => (
    <Box key={key} height={1}>
      <Text color={BORDER}>│</Text>
      {body}
      <Text {...(background === undefined ? {} : { backgroundColor: background })}>{' '.repeat(Math.max(0, inner - used))}</Text>
      <Text color={BORDER}>│</Text>
    </Box>
  )

  const draw = (match: Match, index: number): RenderElement => {
    const isHere = index === here
    const background = isHere ? { backgroundColor: SELECTED } : {}
    const icon = iconFor(match.path.split('/').at(-1) ?? match.path)
    const picture = props.hasGlyphs ? `${icon.glyph} ` : `${icon.tag.padEnd(2)} `
    const lead = 2 + [...picture].length
    const runs = runsOf(match, Math.max(4, inner - lead - 1))
    return line(`match:${index}`, [
      <Text bold color="#ffb454" {...background}>{isHere ? '> ' : '  '}</Text>,
      <Text color={icon.color} {...background}>{picture}</Text>,
      ...runs.map(run => (
        <Text bold={run.isHit} color={run.isHit ? '#4daafc' : isHere ? '#ffffff' : '#cccccc'} {...background}>{run.text}</Text>
      )),
    ], lead + runs.reduce((sum, run) => sum + run.text.length, 0), isHere ? SELECTED : undefined)
  }

  const count = `${props.total}/${props.all} `
  const letters = [...query]
  const most = Math.max(1, inner - 4 - count.length)
  const typed = letters.length > most ? `…${letters.slice(1 - most).join('')}` : query
  const gap = Math.max(0, inner - 3 - [...typed].length - count.length)
  const hints = HINTS.length <= inner ? HINTS : ''

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      {edge(['╭', '╮'], ' Results ', TITLE)}
      {Array.from({ length: blank }, (_, i) =>
        i === blank - 1 && props.note !== ''
          ? line(`blank:${i}`, [<Text dimColor wrap="truncate-end">  {props.note.slice(0, inner - 2)}</Text>], 2 + Math.min(inner - 2, props.note.length))
          : line(`blank:${i}`, [], 0),
      )}
      {shown.map((match, i) => draw(match, first + i)).reverse()}
      {edge(['╰', '╯'], '', TITLE)}
      {edge(['╭', '╮'], ' Find Files ', TITLE)}
      <Box height={1}>
        <Text color={BORDER}>│</Text>
        <Text bold color="#ffb454">{'> '}</Text>
        <Text color="#ffffff">{typed}</Text>
        <Text color="#ffb454">▏</Text>
        <Text>{' '.repeat(gap)}</Text>
        <Text dimColor>{count}</Text>
        <Text color={BORDER}>│</Text>
      </Box>
      {edge(['╰', '╯'], hints, BORDER)}
    </Box>
  )
}

export default Results
