import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { launchArgs, viewerArgs, viewerUnit } from '../hooks/control'

type On = Parameters<TestBody>[1]

const QUIET = { autoOpen: false, autoStart: false }

const ran = (stdout: string, exitCode = 0, stderr = '') => ({
  value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false },
})

type Machine = {
  hasViewer?: boolean
  isListening?: boolean
  isViewerOpen?: boolean
  zivoEnv?: string
  profiles?: Record<string, number>
  display?: string
}

/** The host as the mod sees it through `process.run`; every command it runs is kept in `runs`. */
const machine = (on: On, m: Machine = {}) => {
  const runs: string[][] = []
  mock.clock(on, { now: Date.UTC(2026, 11, 31, 9, 30) })
  mock.env(on, { HOME: '/home/me', PATH: '/usr/bin', TERM_PROGRAM: 'ghostty', ...(m.display === '' ? {} : { DISPLAY: m.display ?? ':0' }) })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'browser' } }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/mods/browser-view' } }))
  on('process.run', (_, e) => {
    const argv = [...e.argv]
    runs.push(argv)
    const line = argv.join(' ')
    if (line === 'sh -c command -v vncviewer') return m.hasViewer === false ? ran('', 1) : ran('/usr/bin/vncviewer\n')
    if (argv[0] === 'python3' && argv[2] === '-c') return ran('', m.isListening === false ? 1 : 0)
    if (argv[0] === 'python3' && argv.includes('--port-of')) {
      const port = (m.profiles ?? {})[argv[argv.length - 1] ?? '']
      return port === undefined ? ran('', 1) : ran(`${port}\n`)
    }
    if (line.startsWith('systemctl --user is-active zivo-browser-control-')) return m.isViewerOpen === true ? ran('active\n') : ran('inactive\n', 3)
    if (line.startsWith('systemctl --user show zivo-browser')) return ran(`${m.zivoEnv ?? ''}\n`)
    if (argv[0] === 'systemd-run') return ran('')
    if (argv[0] === 'sh' && String(argv[2]).includes('--version')) return ran('Mozilla Firefox 162.0.2\n')
    return ran('', 1)
  })
  return runs
}

const said = (answer: unknown): string =>
  typeof answer === 'object' && answer !== null && 'text' in answer && typeof answer.text === 'string' ? answer.text : ''

test('TigerVNC joins the screen shared, so the pane and Zivo’s live view stay connected', () => {
  const args = viewerArgs(5901)
  expect(args[0]).toBe('127.0.0.1::5901')
  expect(args).toContain('-Shared=1')
  expect(args).toContain('-ViewOnly=0')
  expect(args).toContain('-RemoteResize=0')
  expect(args).toContain('-SendPrimary=0')
  expect(viewerUnit(5901)).toBe('zivo-browser-control-5901')
})

test('the viewer runs as a unit of its own, on the person’s desktop', () => {
  const argv = launchArgs('/usr/bin/vncviewer', 5900, { display: ':0', xauthority: '' })
  expect(argv.slice(0, 3)).toEqual(['systemd-run', '--user', '--unit=zivo-browser-control-5900'])
  expect(argv).toContain('--setenv=DISPLAY=:0')
  expect(argv.some(arg => arg.startsWith('--setenv=XAUTHORITY'))).toBe(false)
  expect(argv).toContain('--description=Zivo Browser screen :99 in TigerVNC (browser-view)')
  expect(argv.slice(argv.indexOf('/usr/bin/vncviewer') + 1)).toEqual(viewerArgs(5900))
  expect(launchArgs('/usr/bin/vncviewer', 5900, { display: ':0', xauthority: '/run/x' })).toContain('--setenv=XAUTHORITY=/run/x')
})

test('/browser control opens TigerVNC on the main screen, and says when paste will be late', { options: QUIET }, async ($, on) => {
  const runs = machine(on, { zivoEnv: 'ZIVO_PORT=8765 MOZ_ENABLE_WAYLAND=0' })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const text = said(await $.command.run({ command: 'browser', args: 'control' } as never))
  expect(text).toMatch(/^TigerVNC is opening on screen :99 \(VNC 5900\)/)
  expect(text).toContain('X11VNC_AVOID_WINDOWS=never')
  const launch = runs.find(argv => argv[0] === 'systemd-run')
  expect(launch).toBeDefined()
  expect(launch).toContain('--unit=zivo-browser-control-5900')
  expect(launch).toContain('127.0.0.1::5900')
})

test('with the clipboard fix in Zivo, no warning; an open viewer is not opened twice', { options: QUIET }, async ($, on) => {
  const runs = machine(on, { zivoEnv: 'ZIVO_PORT=8765 X11VNC_AVOID_WINDOWS=never', isViewerOpen: true })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const text = said(await $.command.run({ command: 'browser', args: 'control' } as never))
  expect(text).toMatch(/^TigerVNC is already open on screen :99/)
  expect(text).not.toContain('X11VNC_AVOID_WINDOWS')
  expect(runs.some(argv => argv[0] === 'systemd-run')).toBe(false)
})

test('/browser control <profile> goes to that profile’s own screen, and refuses one with none', { options: QUIET }, async ($, on) => {
  const runs = machine(on, { zivoEnv: 'X11VNC_AVOID_WINDOWS=never', profiles: { work: 5901 } })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  expect(said(await $.command.run({ command: 'browser', args: 'control work' } as never))).toMatch(/^TigerVNC is opening on screen :100 \(VNC 5901\)/)
  expect(runs.find(argv => argv[0] === 'systemd-run')).toContain('127.0.0.1::5901')
  expect(said(await $.command.run({ command: 'browser', args: 'control shop' } as never))).toMatch(/^Profile shop has no screen open/)
})

test('without TigerVNC, a desktop, or a screen, /browser control says what is missing', { options: QUIET }, async ($, on) => {
  machine(on, { hasViewer: false })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  expect(said(await $.command.run({ command: 'browser', args: 'control' } as never))).toContain('sudo pacman -S tigervnc')
})

test('no screen answering: nothing is launched', { options: QUIET }, async ($, on) => {
  const runs = machine(on, { isListening: false })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  expect(said(await $.command.run({ command: 'browser', args: 'control' } as never))).toContain('Nothing answers on VNC port 5900')
  expect(runs.some(argv => argv[0] === 'systemd-run')).toBe(false)
})

test('no desktop: nothing is launched', { options: QUIET }, async ($, on) => {
  const runs = machine(on, { display: '' })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  expect(said(await $.command.run({ command: 'browser', args: 'control' } as never))).toContain('DISPLAY is not set')
  expect(runs.some(argv => argv[0] === 'systemd-run')).toBe(false)
})

test('the Zivo unit the mod starts hands x11vnc the clipboard fix', { options: { autoOpen: false, autoStart: true } }, async ($, on) => {
  const runs: string[][] = []
  const clock = mock.clock(on, { now: Date.UTC(2026, 11, 31, 9, 30) })
  mock.env(on, { HOME: '/home/me', PATH: '/usr/bin' })
  let isStarted = false
  on('http.fetch', () =>
    isStarted
      ? { value: { status: 200, ok: true, headers: {}, text: '{"name":"zivo-browser","version":"0.1.0"}' } }
      : { deny: 'connection refused' },
  )
  on('process.run', (_, e) => {
    const argv = [...e.argv]
    runs.push(argv)
    if (argv[0] === 'systemctl' && argv[2] === 'is-active') return ran('inactive\n', 3)
    if (argv[0] === 'systemctl' && argv[2] === 'cat') return ran('', 1)
    if (argv[0] === 'test') return ran('')
    if (argv[0] === 'sh') return ran('/usr/bin/uv\n')
    if (argv[0] === 'systemd-run') {
      isStarted = true
      return ran('')
    }
    return ran('')
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'browser' } }))
  on('ui.panes', () => ({ value: [] }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/mods/browser-view' } }))
  on('process.open', () => ({ value: { token: 'watcher' } }) as never)
  on('process.read', () => ({ value: { exit: { code: 0, signal: null } } }) as never)
  on('process.send', () => ({ value: undefined }) as never)
  on('process.close', () => ({ value: undefined }) as never)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  // /browser starts Zivo in the background when it is not up, as Claude Code's connect does.
  await $.command.run({ command: 'browser', args: 'on' } as never)
  await clock.advance(5000)
  expect(isStarted).toBe(true)
  expect(runs.find(argv => argv[0] === 'systemd-run')).toContain('--setenv=X11VNC_AVOID_WINDOWS=never')
})
