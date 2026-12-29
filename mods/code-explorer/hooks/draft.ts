// Claude Code gives a pane the keys only over an empty prompt, and writing in the
// prompt takes them back. So what the person typed steps aside while they are in a pane.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Timer } from 'claude-code'

import type { Draft } from '../types'
import { FINDER, PANE, reasonOf, seen } from './state'

const draft = atom({ plugin: 'code-explorer', key: 'draft' } as const, null, { shape: 'draft-1' })

const WATCH_MS = 100

/** Whether the text stands for more than itself. Written back, `[Image #1]` has lost its image; pasted text comes through. */
export const holdsImage = (text: string): boolean => /\[(?!Pasted text)[A-Z][A-Za-z ]* #\d+[^\]]*\]/.test(text)

/** The draft with what was typed since, or put in by the explorer, where its cursor was. */
export const joined = (held: Draft, since: string): Draft => ({
  text: held.text.slice(0, held.cursor) + since + held.text.slice(held.cursor),
  cursor: held.cursor + since.length,
})

/** Brings the draft back. Where the prompt takes no text just now, it stays held for the next try. */
export async function putBack($: EngineInterface): Promise<void> {
  let held: Draft | null = null
  // Taken in one step: of two calls at once, only one has it.
  await update($, draft, now => {
    held = now
    return null
  })
  if (held === null) return
  const { text } = await $.prompt.read()
  const { isFilled } = await $.prompt.fill(joined(held, text))
  if (!isFilled) await update($, draft, now => now ?? held)
}

/** Empties the prompt for a pane that is about to ask for the keys. */
export async function setAside($: EngineInterface): Promise<void> {
  const { text } = await $.prompt.read()
  if (text === '') return
  if (holdsImage(text)) {
    $.ui.toast('The keys stay in the prompt: moving its image aside would lose it.')
    return
  }
  await putBack($)
  const box = await $.prompt.read()
  await update($, draft, () => box)
  await $.prompt.fill({ text: '' })
}

let watching: Timer | undefined

async function look($: EngineInterface): Promise<void> {
  if ((await read($, draft)) === null) return
  const panes = await $.ui.panes()
  if (!seen.isMoving && !panes.some(({ id, isFocused }) => id === FINDER || (id === PANE && isFocused))) await putBack($)
  watchDraft($, WATCH_MS)
}

/**
 * Brings the draft back once neither pane has the keys: Esc, a click, a letter the pane has no use
 * for, or keys refused. It looks, as no event tells, and a drawing, which could, may not write.
 * The first look waits longer: a pane has the keys only some time after it was opened.
 */
export function watchDraft($: EngineInterface, wait = 250): void {
  watching?.cancel()
  watching = $.clock.after(wait, () => void look($).catch(error => $.ui.log(`explorer: ${reasonOf(error)}`, { to: 'debug' })))
}
