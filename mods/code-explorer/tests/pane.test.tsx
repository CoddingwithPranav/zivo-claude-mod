import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const PANE = {
  plugin: 'code-explorer',
  component: 'Pane',
  requestId: 'explorer',
  props: {
    title: 'Explorer',
    isFocused: false,
    bodyColumns: 36,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const entry = (name: string, kind: 'file' | 'dir') => ({ name, kind, size: 3, mtimeMs: 0, isLink: false })

type On = Parameters<TestBody>[1]

/** Stands for the engine: a small repository on a disk. */
const project = (on: On, filled: string[] = []): void => {
  on('session.root', () => ({ value: '/work/shop' }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.scroll', () => ({}))
  on('fs.list', (_, e) => ({
    value: e.path === '/work/shop'
      ? [entry('app.ts', 'file'), entry('.git', 'dir'), entry('src', 'dir')]
      : [entry('deep.py', 'file')],
  }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 3, mtimeMs: 0, isLink: false, version: 1 } }))
  on('fs.read', () => ({ value: 'const a = 1\n' }))
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })
  on('process.run', (_, e) => {
    const said = e.argv.includes('status') ? '## main\0 M app.ts\0' : ''
    const exitCode = e.argv.includes('check-ignore') ? 1 : 0
    return { value: { exitCode, stdout: said, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
}

test('lists files, opens a folder, previews a file and adds it to the prompt', async ($, on) => {
  const clock = mock.clock(on)
  const filled: string[] = []
  project(on, filled)

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'collapse' })
    // New rows fade in first, in the terminal.
    await clock.advance(700)

    expect((await ui.find({ key: 'open:app.ts' }))?.text).toContain('app.ts')
    expect(await ui.find({ key: 'open:.git' })).toBe(undefined)
    expect(await ui.find({ type: 'Text', text: /^M$/ })).toBeDefined()

    await ui.press({ key: 'open:src' })
    await clock.advance(700)
    expect(await ui.find({ key: 'open:src/deep.py' })).toBeDefined()

    await ui.press({ key: 'open:app.ts' })
    expect((await ui.find({ type: 'Code' }))?.text).toContain('const a = 1')
    await ui.press({ key: 'attach' })
    expect(filled.at(-1)).toBe('@app.ts ')
    await ui.press({ key: 'back' })
    expect(await ui.find({ key: 'open:app.ts' })).toBeDefined()
    await ui.unmount()
  }
})

test('a tool call passes through unchanged', async ($, on) => {
  project(on)
  on('tool.call', () => ({ result: { stdout: 'hi' } }))
  const ran = await $.tool.call({ tool: 'Bash', command: 'echo hi' })
  expect(ran).toMatchObject({ result: { stdout: 'hi' } })
})

test('the prompt row keeps what the engine draws', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  const ui = await $.ui.mount({
    plugin: 'code-explorer',
    component: 'UserMessage',
    requestId: 'm1',
    surface: 'terminal',
    props: { text: 'hello', origin: { kind: 'composer' }, isExpanded: false },
  })
  expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
  // Normal mode, as here before the explorer opens, is Claude Code's own look.
  expect(await ui.find({ type: 'Box' })).toBe(undefined)
  await ui.unmount()
})
