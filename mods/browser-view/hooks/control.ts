import type { EngineInterface } from 'claude-code'

import { CLIPBOARD_ENV, UNIT } from './service'

/**
 * The person's own hands on the browser: TigerVNC's viewer on the screen the pane shows.
 *
 * The pane stays view only. This opens a separate window that sends the person's clicks, keys and
 * clipboard to the same x11vnc, so they can sign in, solve a captcha, or paste a code themselves.
 */

export const VIEWER_HINT = 'sudo pacman -S tigervnc'
export const MAIN_PORT = 5900

export const viewerUnit = (port: number): string => `${UNIT}-control-${port}`

/**
 * TigerVNC's arguments for one of Zivo's screens.
 *
 * - Shared=1: TigerVNC asks for the screen alone by default, and x11vnc then drops every other
 *   viewer, the pane's watcher and Zivo's own live view among them.
 * - RemoteResize=0: Zivo sizes its windows to its 1280x900 screen; the viewer must not change it.
 * - SendPrimary=0: only what the person copies goes to the browser, not whatever they highlight.
 */
export const viewerArgs = (port: number): string[] => [
  `127.0.0.1::${port}`,
  '-Shared=1',
  '-ViewOnly=0',
  '-RemoteResize=0',
  '-AcceptClipboard=1',
  '-SendClipboard=1',
  '-SendPrimary=0',
]

export type Desktop = { display: string; xauthority: string }

/** `systemd-run` for the viewer: a unit of its own outlives this session, and its name stops a second copy. */
export const launchArgs = (viewer: string, port: number, desktop: Desktop): string[] => [
  'systemd-run', '--user', `--unit=${viewerUnit(port)}`, '--collect', '--quiet',
  `--description=Zivo Browser screen :${99 + port - MAIN_PORT} in TigerVNC (browser-view)`,
  `--setenv=DISPLAY=${desktop.display}`,
  ...(desktop.xauthority === '' ? [] : [`--setenv=XAUTHORITY=${desktop.xauthority}`]),
  viewer, ...viewerArgs(port),
]

export type Controlled =
  | { state: 'opened' | 'already'; port: number; note: string }
  | { state: 'failed'; port: number; detail: string }

async function run($: EngineInterface, argv: readonly string[], timeoutMs = 10_000) {
  try {
    return await $.process.run(argv, { timeoutMs })
  } catch (error) {
    return { exitCode: -1, stdout: '', stderr: error instanceof Error ? error.message : String(error) }
  }
}

async function isActive($: EngineInterface, unit: string): Promise<boolean> {
  const state = (await run($, ['systemctl', '--user', 'is-active', unit])).stdout.trim()
  return state === 'active' || state === 'activating'
}

/** Whether something answers on 127.0.0.1:port, read with Python as the watcher is. */
async function isListening($: EngineInterface, port: number): Promise<boolean> {
  const argv = ['python3', '-I', '-c', `import socket; socket.create_connection(("127.0.0.1", ${port}), 2).close()`]
  return (await run($, argv)).exitCode === 0
}

/** Whether the running Zivo hands x11vnc the clipboard fix; a Zivo started before it lacks it. */
export async function hasClipboardFix($: EngineInterface): Promise<boolean> {
  const shown = await run($, ['systemctl', '--user', 'show', UNIT, '--property=Environment', '--value'])
  return shown.stdout.split(/\s+/).includes(CLIPBOARD_ENV)
}

export const LATE_CLIPBOARD =
  `This Zivo was started without ${CLIPBOARD_ENV}, so its x11vnc may ignore what you paste for up to a minute after a viewer connects. ` +
  `It has the fix from its next start: systemctl --user restart ${UNIT} (it closes Firefox, so not while Claude is using it).`

/** Opens TigerVNC on `port`, or says why not. */
export async function openControl($: EngineInterface, port: number): Promise<Controlled> {
  const viewer = (await run($, ['sh', '-c', 'command -v vncviewer'])).stdout.trim()
  if (viewer === '') return { state: 'failed', port, detail: `TigerVNC is not installed: ${VIEWER_HINT}` }
  const display = (await $.env.get('DISPLAY')) ?? ''
  if (display === '') return { state: 'failed', port, detail: 'No desktop to open a window on (DISPLAY is not set).' }
  if (!(await isListening($, port))) {
    return { state: 'failed', port, detail: `Nothing answers on VNC port ${port}: is Zivo running, with Xvfb and x11vnc? /browser status` }
  }
  const unit = viewerUnit(port)
  const note = (await hasClipboardFix($)) ? '' : LATE_CLIPBOARD
  if (await isActive($, unit)) return { state: 'already', port, note }
  // A viewer that ended badly leaves its unit failed, and the name taken.
  await run($, ['systemctl', '--user', 'reset-failed', unit])
  const desktop: Desktop = { display, xauthority: (await $.env.get('XAUTHORITY')) ?? '' }
  const started = await run($, launchArgs(viewer, port, desktop), 15_000)
  if (started.exitCode !== 0) {
    return { state: 'failed', port, detail: `Could not start TigerVNC: ${started.stderr.trim().split('\n')[0] ?? ''}` }
  }
  return { state: 'opened', port, note }
}
