import type { EngineInterface } from 'claude-code'

/** The local Zivo Browser service: found, or started as a systemd user unit that outlives this session. */

export const UNIT = 'zivo-browser'
export const START_HINT = `systemctl --user start ${UNIT}`
export const INSTALL_HINT = 'sudo pacman -S xorg-server-xvfb x11vnc'
/** Makes x11vnc take the clipboard at once; with no window manager it waits 45 s (see `ensure`). */
export const CLIPBOARD_ENV = 'X11VNC_AVOID_WINDOWS=never'

export type Options = {
  zivoDir: string
  port: number
  autoStart: boolean
}

export type Health = { kind: 'zivo'; version: string } | { kind: 'other' } | { kind: 'none' }

/** What answers on the port: Zivo Browser, something else, or nothing. */
export async function health($: EngineInterface, port: number): Promise<Health> {
  try {
    const answer = await $.http.fetch(`http://127.0.0.1:${port}/health`, { timeoutMs: 1500 })
    if (!answer.ok) return { kind: 'other' }
    const body = JSON.parse(answer.text) as { name?: unknown; version?: unknown }
    return body.name === 'zivo-browser' ? { kind: 'zivo', version: String(body.version ?? '') } : { kind: 'other' }
  } catch {
    return { kind: 'none' }
  }
}

async function run($: EngineInterface, argv: readonly string[], timeoutMs = 10_000) {
  try {
    return await $.process.run(argv, { timeoutMs })
  } catch (error) {
    return { exitCode: -1, stdout: '', stderr: error instanceof Error ? error.message : String(error) }
  }
}

/** `~/x` as an absolute path. */
export const expand = (path: string, home: string): string => (path === '~' ? home : path.startsWith('~/') ? `${home}${path.slice(1)}` : path)

/** Whether Xvfb and x11vnc are installed: Zivo runs headless without them, and there is then no screen to watch. */
export async function hasDisplayTools($: EngineInterface): Promise<boolean> {
  return (await run($, ['sh', '-c', 'command -v Xvfb >/dev/null && command -v x11vnc >/dev/null'])).exitCode === 0
}

/** "Firefox 162.0.2": the Firefox Zivo picks (its own build first, then ESR, then the usual one). */
export async function firefoxVersion($: EngineInterface): Promise<string> {
  const script = 'for b in zivo-firefox firefox-esr firefox; do command -v "$b" >/dev/null 2>&1 && exec "$b" --version; done; exit 1'
  const ran = await run($, ['sh', '-c', script], 15_000)
  const found = /Firefox\s+([\d.a-z]+)/i.exec(ran.stdout)
  return ran.exitCode === 0 && found !== null ? `Firefox ${found[1]}` : 'Firefox'
}

/** Waits for Zivo to answer on the port, up to `ms`. */
async function waitFor($: EngineInterface, port: number, ms: number): Promise<Health> {
  const until = (await $.clock.now()) + ms
  let seen: Health = { kind: 'none' }
  while ((await $.clock.now()) < until) {
    seen = await health($, port)
    if (seen.kind !== 'none') return seen
    await $.clock.sleep(500)
  }
  return seen
}

export type Ensured = { state: 'up' | 'down' | 'off'; detail: string; version: string }

/**
 * Zivo answering on the port, started if it is not: the user's own unit if they made one, else a
 * transient one (`systemd-run --user`) so one browser serves every Claude Code session and stays
 * up after this one ends. Never more than one: a unit already running is waited for, not doubled.
 */
export async function ensure($: EngineInterface, options: Options): Promise<Ensured> {
  const now = await health($, options.port)
  if (now.kind === 'zivo') return { state: 'up', detail: '', version: now.version }
  if (now.kind === 'other') {
    return { state: 'down', detail: `Port ${options.port} answers, but not as Zivo Browser: free it or set the port option.`, version: '' }
  }
  if (!options.autoStart) return { state: 'off', detail: `Not running. Start it: ${START_HINT}`, version: '' }

  const active = (await run($, ['systemctl', '--user', 'is-active', UNIT])).stdout.trim()
  if (active === 'active' || active === 'activating' || active === 'reloading') {
    const seen = await waitFor($, options.port, 25_000)
    if (seen.kind === 'zivo') return { state: 'up', detail: '', version: seen.version }
    return { state: 'down', detail: `The ${UNIT} unit runs but does not answer on port ${options.port}: journalctl --user -u ${UNIT}`, version: '' }
  }

  const home = (await $.env.get('HOME')) ?? ''
  const dir = expand(options.zivoDir, home)
  const isUnitFile = (await run($, ['systemctl', '--user', 'cat', UNIT])).exitCode === 0
  if (isUnitFile) {
    await run($, ['systemctl', '--user', 'start', UNIT], 20_000)
  } else {
    const hasZivo = (await run($, ['test', '-f', `${dir}/packages/zivo-browser/pyproject.toml`])).exitCode === 0
    if (!hasZivo) {
      return { state: 'down', detail: `No Zivo checkout at ${dir}: set the zivoDir option to your zivo-connectors folder.`, version: '' }
    }
    const uv = (await run($, ['sh', '-c', 'command -v uv'])).stdout.trim()
    if (uv === '') return { state: 'down', detail: 'uv is not installed (it runs Zivo): sudo pacman -S uv', version: '' }
    const path = (await $.env.get('PATH')) ?? '/usr/bin:/bin'
    // A failed transient unit of an earlier start would block the name.
    await run($, ['systemctl', '--user', 'reset-failed', UNIT])
    const started = await run($, [
      'systemd-run', '--user', `--unit=${UNIT}`, '--collect', '--quiet',
      '--description=Zivo Browser, local (started by the browser-view mod)',
      '--property=Restart=on-failure', '--property=RestartSec=3',
      // The desktop's Wayland would draw Firefox on the person's own screen, where they could click it, and
      // x11vnc refuses to start at all under it: Zivo's virtual X screen is the only display it may see.
      '--property=UnsetEnvironment=WAYLAND_DISPLAY XDG_SESSION_TYPE',
      '--setenv=MOZ_ENABLE_WAYLAND=0',
      // x11vnc takes no clipboard until it believes a desktop login is over: 45 s after the latest viewer
      // connects when no window manager runs, as on Zivo's screens. Until then a paste from /browser control
      // is dropped. Zivo hands its environment to x11vnc.
      `--setenv=${CLIPBOARD_ENV}`,
      `--working-directory=${dir}`,
      `--setenv=PATH=${path}`,
      '--setenv=ZIVO_HOST=127.0.0.1',
      `--setenv=ZIVO_PORT=${options.port}`,
      '--setenv=ZIVO_BROWSER_DISPLAY=xvfb',
      '--setenv=ZIVO_LOG=INFO',
      uv, 'run', '--package', 'zivo-browser', 'zivo-browser', 'serve',
    ], 20_000)
    if (started.exitCode !== 0) {
      return { state: 'down', detail: `Could not start ${UNIT}: ${started.stderr.trim().split('\n')[0] ?? ''}`, version: '' }
    }
  }
  // Inside the 40 s a hook has: a first start that builds the virtual environment may need /mcp to reconnect.
  const seen = await waitFor($, options.port, 25_000)
  if (seen.kind === 'zivo') return { state: 'up', detail: '', version: seen.version }
  return { state: 'down', detail: `Started, but no answer on port ${options.port} yet: journalctl --user -u ${UNIT}`, version: '' }
}
