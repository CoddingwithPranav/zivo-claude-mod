// The line under the picture that says what Claude is doing in the browser.
import type { ClientModule } from 'claude-code'

export type SpinnerProps = { text: string; isBusy: boolean; color: string }

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
const stops = new WeakMap<object, () => void>()

const Spinner: ClientModule<SpinnerProps, number> = (props, surface) => {
  const { Text } = surface.elements
  const isTurning = props.isBusy && !surface.isMotionReduced && surface.isWindowFocused
  const stop = stops.get(surface)
  if (isTurning && stop === undefined) {
    let frame = 0
    stops.set(surface, surface.every(80, () => surface.setState((frame += 1))))
  } else if (!isTurning && stop !== undefined) {
    stop()
    stops.delete(surface)
  }
  const mark = !props.isBusy ? '✓' : isTurning ? FRAMES[(surface.state ?? 0) % FRAMES.length] : '•'

  return <Text color={props.color} wrap="truncate-end">{mark} {props.text}</Text>
}

export default Spinner
