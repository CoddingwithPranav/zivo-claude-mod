import type { EngineInterface } from 'claude-code'

/** The watcher (`hooks/watch.py`): started while the pane is open, read line by line, told what to show. */

export type WatchEvent =
  | { type: 'hello'; width: number; height: number; name: string; port: number }
  | { type: 'frame'; path: string; width: number; height: number; gen: number; blank: boolean }
  | { type: 'png'; data: string; width: number; height: number; gen: number; blank: boolean }
  | { type: 'cells'; data: string; cols: number; rows: number; gen: number; blank: boolean }
  | { type: 'down'; reason: string; port: number }
  | { type: 'error'; reason: string }
  | { type: 'exited'; reason: string }

export type Command =
  | { mode: 'file' }
  | { mode: 'png'; width: number; height: number }
  | { mode: 'cells'; cols: number; rows: number }
  | { fps: number }
  | { profile: string }
  | { mark: { x: number; y: number } }

type Child = Awaited<ReturnType<EngineInterface['process']['open']>>['token']

let child: Child | null = null
// Each start's number: a loop from an earlier start sees it changed and ends.
let run = 0

export const isWatching = (): boolean => child !== null

const PICTURES = new Set(['frame', 'png', 'cells'])

/**
 * Of the lines that came together, the ones worth acting on: every status line, in order, and of the
 * pictures only the newest, since an older one would only be painted over (and its file may be gone).
 */
export const newestFirst = (lines: readonly string[]): WatchEvent[] => {
  const events: WatchEvent[] = []
  for (const line of lines) {
    try {
      events.push(JSON.parse(line) as WatchEvent)
    } catch {
      // a line cut by a crash: the next frame carries the picture anyway
    }
  }
  const last = events.findLastIndex(event => PICTURES.has(event.type))
  return events.filter((event, at) => !PICTURES.has(event.type) || at === last)
}

/** Starts the watcher once; `onEvent` hears it, and `exited` when it ends for any reason but `stopWatcher`. */
export async function startWatcher(
  $: EngineInterface,
  argv: readonly string[],
  onEvent: (event: WatchEvent) => Promise<void>,
): Promise<void> {
  if (child !== null) return
  const mine = ++run
  const { token } = await $.process.open({ argv })
  child = token
  void (async () => {
    let buffer = ''
    let reason = 'the watcher ended'
    try {
      while (mine === run) {
        const piece = await $.process.read({ token })
        if ('exit' in piece) {
          reason = `the watcher ended (exit ${piece.exit.code ?? piece.exit.signal ?? '?'})`
          break
        }
        if (!('text' in piece)) continue
        if (piece.stream === 'stderr') {
          $.ui.log(`browser-view watcher: ${piece.text.trimEnd()}`, { to: 'debug' })
          continue
        }
        buffer += piece.text
        const cut = buffer.lastIndexOf('\n')
        if (cut < 0) continue
        const lines = buffer.slice(0, cut).split('\n').filter(line => line !== '')
        buffer = buffer.slice(cut + 1)
        for (const event of newestFirst(lines)) {
          if (mine !== run) break
          await onEvent(event).catch(error => $.ui.log(`browser-view: ${String(error)}`, { to: 'debug' }))
        }
      }
    } catch (error) {
      reason = `the watcher stopped: ${error instanceof Error ? error.message : String(error)}`
    } finally {
      if (mine === run) {
        child = null
        await onEvent({ type: 'exited', reason }).catch(() => undefined)
      }
    }
  })()
}

/** Tells the watcher something; nothing happens while none runs. */
export async function tell($: EngineInterface, command: Command): Promise<void> {
  const token = child
  if (token === null) return
  await $.process.send({ token, text: `${JSON.stringify(command)}\n` }).catch(() => undefined)
}

/** Ends the watcher (it removes its frames as it goes). */
export async function stopWatcher($: EngineInterface): Promise<void> {
  const token = child
  child = null
  run += 1
  if (token !== null) await $.process.close({ token }).catch(() => undefined)
}
