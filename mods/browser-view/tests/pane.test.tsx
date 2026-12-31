import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type On = Parameters<TestBody>[1]

const PREFIX = 'mcp__plugin_browser-view_zivo__'
const QUIET = { autoOpen: false, autoStart: false }

const pane = (surface: 'terminal' | 'desktop' = 'terminal') =>
  ({
    plugin: 'browser-view',
    component: 'Pane',
    requestId: 'browser',
    surface,
    props: {
      title: 'Browser', isFocused: false, bodyColumns: 70, placement: 'dock',
      scroll: { offset: 0, bodyRows: 36 }, view: {},
    },
  }) as const

const ran = (stdout: string, exitCode = 0) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

/** The engine beneath the mod: a session, a clock, an environment, and Zivo answering on its port (or not). */
const world = (on: On, isZivoUp: boolean) => {
  mock.clock(on, { now: Date.UTC(2026, 11, 29, 9, 30) })
  mock.env(on, { HOME: '/home/me', PATH: '/usr/bin', TERM_PROGRAM: 'ghostty' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'browser' } }))
  on('ui.panes', () => ({ value: [] }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }) as never)
  on('http.fetch', () =>
    isZivoUp
      ? { value: { status: 200, ok: true, headers: {}, text: '{"ok":true,"name":"zivo-browser","version":"0.1.0"}' } }
      : { deny: 'connection refused' },
  )
  on('process.run', (_, e) => {
    if (e.argv[0] === 'sh' && String(e.argv[2]).includes('--version')) return ran('Mozilla Firefox 162.0.2\n')
    if (e.argv[0] === 'systemctl') return ran('inactive\n', 3)
    return ran('', 1)
  })
}

/** Zivo's reply to a call, as the engine hands it to the mod. */
const answers = (on: On, replies: Record<string, string>) => {
  on('tool.call', (_, e) => {
    const text = replies[e.tool.slice(PREFIX.length)] ?? 'ok'
    return { result: { content: [{ type: 'text', text }] }, text } as never
  })
}

test('Claude’s calls are listed, typed text masked, and the page read from the reply', { options: QUIET }, async ($, on) => {
  world(on, true)
  answers(on, {
    browse: '[t1] Sign in to GitHub - https://github.com/login\n- textbox "Username or email address" [ref=e12]\n- button "Sign in" [ref=e14]',
    fill: '[t1] Sign in to GitHub - https://github.com/login',
    click: '[t1] GitHub - https://github.com/',
  })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: `${PREFIX}browse`, url: 'https://github.com/login' } as never)
  await $.tool.call({ tool: `${PREFIX}fill`, target: 'e12', text: 'hunter2' } as never)
  await $.tool.call({ tool: `${PREFIX}click`, target: 'e14' } as never)

  const ui = await $.ui.mount(pane())
  expect((await ui.find({ type: 'Text', text: /github\.com/ }))?.text).toBe('🔒 github.com')
  expect((await ui.find({ type: 'Text', text: /— GitHub/ }))?.text).toBe('— GitHub')
  expect((await ui.find({ type: 'Text', text: /Firefox 162\.0\.2/ }))?.text).toBe('Zivo Browser · Firefox 162.0.2')
  const typed = await ui.find({ type: 'Text', text: /type •+/ })
  // the time is the person's own; the line is cut to the pane's 70 columns
  expect(typed?.text).toMatch(/^\d\d:\d\d:\d\d ✓ type ••••••• \(7 chars\) into textbox "Username or email add…$/)
  expect(await ui.find({ type: 'Text', text: /hunter2/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /click button "Sign in" \(e14\)/ })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /view only/ }))?.text.startsWith('view only')).toBe(true)
  await ui.unmount()
})

test('with Zivo down and no start allowed, /browser says how to start it', { options: QUIET }, async ($, on) => {
  world(on, false)
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/mods/browser-view' } }))
  on('process.open', () => ({ value: { token: 'watcher' } }) as never)
  on('process.read', () => ({ value: { exit: { code: 0, signal: null } } }) as never)
  on('process.send', () => ({ value: undefined }) as never)
  on('process.close', () => ({ value: undefined }) as never)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const said = await $.command.run({ command: 'browser', args: '' } as never)
  expect('text' in said && typeof said.text === 'string' && said.text.startsWith('Watching the browser')).toBe(true)

  const ui = await $.ui.mount(pane())
  expect((await ui.find({ type: 'Text', text: /not running/ }))?.text).toBe('Zivo Browser is not running.')
  expect(await ui.find({ type: 'Text', text: /systemctl --user start zivo-browser/ })).toBeDefined()
  await ui.unmount()
})

test('a failing browser call is marked, and the call’s own answer reaches Claude unchanged', { options: QUIET }, async ($, on) => {
  world(on, true)
  on('tool.call', () => ({ isError: true, result: 'Timeout', text: 'Timeout 15000ms: e99' }) as never)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const answer = await $.tool.call({ tool: `${PREFIX}click`, target: 'e99' } as never)
  expect('isError' in answer && answer.isError).toBe(true)

  const ui = await $.ui.mount(pane())
  expect(await ui.find({ type: 'Text', text: /✗ click e99/ })).toBeDefined()
  await ui.unmount()
})

test('the desktop app gets the same pane, words and all', { options: QUIET }, async ($, on) => {
  world(on, true)
  answers(on, { browse: '[t3] Example Domain - https://example.com/' })
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: `${PREFIX}browse`, url: 'https://example.com' } as never)
  const ui = await $.ui.mount(pane('desktop'))
  expect((await ui.find({ type: 'Text', text: /example\.com/ }))?.text).toBe('🔒 example.com')
  await ui.unmount()
})
