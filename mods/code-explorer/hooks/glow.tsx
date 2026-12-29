// One animated row of the tree. It keeps its own time, so a frame redraws this row alone.
import type { ClientModule, RenderElement } from 'claude-code'

import { LEAVE_MS, TICK_MS, mix, shimmerAt } from './activity'

export type GlowProps = {
  /** Before the name: the indent, the chevron and the icon. */
  lead: { text: string; color: string }[]
  name: string
  color: string
  /** Blank cells after the name, so the whole row takes a click. */
  pad: number
  /** `live` while Claude works on the file, `leaving` after. */
  mode: 'live' | 'leaving'
  tone: string
  isHere: boolean
}

const LEAVE_TICKS = LEAVE_MS / TICK_MS

type Run = { mode: string; tick: number; stop?: () => void }
const runs = new WeakMap<object, Run>()

const Glow: ClientModule<GlowProps, number> = (props, surface) => {
  const { Box, Text } = surface.elements
  const run = runs.get(surface) ?? { mode: props.mode, tick: 0 }
  runs.set(surface, run)
  if (run.mode !== props.mode) {
    run.mode = props.mode
    run.tick = 0
  }

  const isStill = surface.isMotionReduced || !surface.isWindowFocused
  const last = props.mode === 'live' ? Infinity : LEAVE_TICKS
  if (!isStill && run.tick < last && run.stop === undefined) {
    let frame = 0
    run.stop = surface.every(TICK_MS, () => {
      run.tick += 1
      surface.setState((frame += 1))
    })
  } else if ((isStill || run.tick >= last) && run.stop !== undefined) {
    run.stop()
    run.stop = undefined
  }

  surface.onPointer(event => {
    if (event.type === 'down' && (event.button ?? 'left') === 'left') surface.post({ press: true })
  })

  const name = (): RenderElement[] => {
    // The light goes out over the second half of the time it has left.
    const base = props.mode === 'leaving' && !isStill
      ? mix(props.tone, props.color, (run.tick / LEAVE_TICKS) * 2 - 1)
      : props.tone
    if (isStill) return [<Text inverse={props.isHere} bold color={base}>{props.name}</Text>]
    const strength = props.mode === 'leaving' ? Math.max(0, 1 - run.tick / LEAVE_TICKS) : 1
    const letters = [...props.name]
    return letters.map((letter, i) => (
      <Text inverse={props.isHere} bold color={mix(base, '#ffffff', shimmerAt(i, run.tick, letters.length) * strength)}>
        {letter}
      </Text>
    ))
  }

  return (
    <Box flexDirection="row" height={1} overflow="hidden">
      {props.lead.map(part => <Text inverse={props.isHere} color={part.color}>{part.text}</Text>)}
      {name()}
      <Text inverse={props.isHere}>{' '.repeat(props.pad)}</Text>
    </Box>
  )
}

export default Glow
