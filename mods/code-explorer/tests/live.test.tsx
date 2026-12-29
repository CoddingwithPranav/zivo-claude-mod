import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const pane = (isFocused = false) =>
  ({
    plugin: 'code-explorer',
    component: 'Pane',
    requestId: 'explorer',
    surface: 'terminal',
    props: {
      title: 'Explorer', isFocused, bodyColumns: 36, placement: 'dock',
      scroll: { offset: 0, bodyRows: 20 }, view: {},
    },
  }) as const

type On = Parameters<TestBody>[1]
type Disk = { files: Record<string, readonly string[]>; status: string; numstat: string; diff: string }

const said = (stdout: string, exitCode = 0) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

/** A repository on a disk the test can change: names ending in `/` are folders. */
const project = (on: On): Disk => {
  const disk: Disk = {
    files: { '': ['app.ts', 'docs/', 'src/'], docs: ['a.md'], src: ['deep/'], 'src/deep': ['cart.ts'] },
    status: '## main\0',
    numstat: '',
    diff: '',
  }
  mock.store(on)
  on('session.root', () => ({ value: '/work' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'explorer' } }))
  on('ui.panes', () => ({ value: [{ id: 'explorer', isPlaced: true, isShown: true }] }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.scroll', () => ({}))
  on('fs.list', (_, e) => ({
    value: (disk.files[e.path.replace(/^\/work\/?/, '')] ?? []).map(name => ({
      name: name.replace('/', ''), kind: name.endsWith('/') ? 'dir' as const : 'file' as const, size: 1, mtimeMs: 0, isLink: false,
    })),
  }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 3, mtimeMs: 0, isLink: false, version: 1 } }))
  on('fs.read', () => ({ value: 'const a = 1\n' }))
  on('process.run', (_, e) => {
    if (e.argv.includes('check-ignore')) return said('', 1)
    if (e.argv.includes('status')) return said(disk.status)
    if (e.argv.includes('--numstat')) return said(disk.numstat)
    if (e.argv.includes('diff')) return said(e.argv.includes('--src-prefix=a/') ? disk.diff : '')
    return said('')
  })
  return disk
}

const start = { surface: 'terminal', isInteractive: true, cwd: '/work' } as const
const CART = '/work/src/deep/cart.ts'
const GLOW = 'glow:src/deep/cart.ts'

test('a file Claude reads shimmers in its opened folder, fades, and the folder closes again', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  let answer: () => void = () => undefined
  on('tool.call', async () => {
    await new Promise<void>(resolve => { answer = resolve })
    return { result: {} } as never
  })
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane())
  expect(await ui.find({ key: 'open:src' })).toBeDefined()
  expect(await ui.find({ key: 'open:src/deep/cart.ts' })).toBe(undefined)

  const reading = $.tool.call({ tool: 'Read', file_path: CART })
  await clock.advance(1000)
  expect((await ui.find({ key: GLOW }))?.props).toMatchObject({ props: { mode: 'live', name: 'cart.ts' } })
  expect((await ui.find({ type: 'Text', in: 'doing' }))?.text).toContain('Reading cart.ts')

  const colors = async () => (await ui.findAll({ type: 'Text', in: GLOW })).map(one => one.props.color).join()
  const first = await colors()
  await ui.advance(300)
  expect(await colors()).not.toBe(first)

  // A click on the moving row still opens the file.
  await ui.pointer({ type: 'down', x: 5, y: 0, button: 'left', in: GLOW })
  expect((await ui.find({ type: 'Code' }))?.text).toContain('const a = 1')
  await ui.press({ key: 'back' })

  answer()
  await reading
  await clock.advance(100)
  expect((await ui.find({ key: GLOW }))?.props).toMatchObject({ props: { mode: 'leaving' } })
  expect((await ui.find({ type: 'Text', in: 'doing' }))?.text).toContain('Read cart.ts')
  await clock.advance(2500)
  expect(await ui.find({ key: GLOW })).toBe(undefined)
  expect(await ui.find({ key: 'doing' })).toBe(undefined)
  await ui.unmount()
})

test('the open folder of the file shimmers with it, and a click still closes it', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  let answer: () => void = () => undefined
  on('tool.call', async () => {
    await new Promise<void>(resolve => { answer = resolve })
    return { result: {} } as never
  })
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane())
  const editing = $.tool.call({ tool: 'Edit', file_path: CART, old_string: 'a', new_string: 'b' })
  await clock.advance(1000)
  const FOLDER = 'glow:src/deep'
  expect((await ui.find({ key: FOLDER }))?.props).toMatchObject({ props: { mode: 'live', name: 'deep', tone: '#ffb454' } })
  expect(await ui.find({ key: 'glow:src' })).toBe(undefined)

  const colors = async () => (await ui.findAll({ type: 'Text', in: FOLDER })).map(one => one.props.color).join()
  const first = await colors()
  await ui.advance(300)
  expect(await colors()).not.toBe(first)

  answer()
  await editing
  await clock.advance(100)
  expect((await ui.find({ key: FOLDER }))?.props).toMatchObject({ props: { mode: 'leaving' } })
  await ui.pointer({ type: 'down', x: 5, y: 0, button: 'left', in: FOLDER })
  await clock.advance(100)
  expect(await ui.find({ key: GLOW })).toBe(undefined)
  await clock.advance(2500)
  expect(await ui.find({ key: 'open:src/deep' })).toBeDefined()
  await ui.unmount()
})

test('folders opened for Claude close after ten seconds; one the person opened stays', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane())
  await ui.press({ key: 'open:docs' })
  await $.tool.call({ tool: 'Read', file_path: CART })
  await clock.advance(5000)
  expect(await ui.find({ key: 'open:src/deep/cart.ts' })).toBeDefined()
  await clock.advance(6000)
  expect(await ui.find({ key: 'open:src/deep/cart.ts' })).toBe(undefined)
  expect(await ui.find({ key: 'open:docs/a.md' })).toBeDefined()
  await ui.unmount()
})

test('a file that is made lights up as new; a failed edit leaves no light', async ($, on) => {
  const clock = mock.clock(on)
  const disk = project(on)
  on('tool.call', (_, e) => {
    if (e.tool === 'Edit') return { isError: true, result: 'no match' } as never
    disk.files.src = ['deep/', 'new.ts']
    return { result: { type: 'create' } } as never
  })
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane())
  await $.tool.call({ tool: 'Write', file_path: '/work/src/new.ts', content: 'x' })
  await clock.advance(100)
  expect((await ui.find({ key: 'glow:src/new.ts' }))?.props).toMatchObject({ props: { mode: 'leaving', tone: '#73c991' } })
  expect((await ui.find({ type: 'Text', in: 'doing' }))?.text).toContain('Created new.ts')
  await clock.advance(3000)

  await $.tool.call({ tool: 'Edit', file_path: '/work/app.ts', old_string: 'a', new_string: 'b' })
  await clock.advance(100)
  expect(await ui.find({ key: 'glow:app.ts' })).toBe(undefined)
  await ui.unmount()
})

test('a command lights the files it changed, with their line counts', async ($, on) => {
  const clock = mock.clock(on)
  const disk = project(on)
  on('tool.call', () => {
    disk.status = '## main\0 M app.ts\0'
    disk.numstat = '12\t3\tapp.ts\0'
    return { result: { stdout: '' } } as never
  })
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane())
  await $.tool.call({ tool: 'Bash', command: 'sed -i s/a/b/ app.ts' })
  await clock.advance(100)
  expect(await ui.find({ key: 'glow:app.ts' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '+12' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '-3' })).toBeDefined()
  await ui.unmount()
})

test('with less motion asked for, a lit row holds still', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane())
  await $.tool.call({ tool: 'Read', file_path: '/work/app.ts' })
  await clock.advance(100)
  await ui.setMotionReduced(true)
  const drawn = async () => JSON.stringify(await ui.drawn({ in: 'glow:app.ts' }))
  const first = await drawn()
  await ui.advance(500)
  expect(await drawn()).toBe(first)
  await ui.unmount()
})

test('files outside the project and in node_modules open nothing', async ($, on) => {
  const clock = mock.clock(on)
  const disk = project(on)
  disk.files[''] = ['app.ts', 'node_modules/']
  disk.files.node_modules = ['x.js']
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane())
  await $.tool.call({ tool: 'Read', file_path: '/etc/hosts' })
  await clock.advance(100)
  expect(await ui.findAll({ type: 'Client' })).toHaveLength(0)
  await $.tool.call({ tool: 'Read', file_path: '/work/node_modules/x.js' })
  await clock.advance(100)
  expect(await ui.find({ key: 'glow:node_modules' })).toBeDefined()
  expect(await ui.find({ key: 'glow:node_modules/x.js' })).toBe(undefined)
  await ui.unmount()
})

test('a file on show turns into what changed in it', async ($, on) => {
  const clock = mock.clock(on)
  const disk = project(on)
  disk.diff = 'diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -1 +1 @@\n-old\n+new\n'
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane(true))
  await ui.press({ key: 'open:app.ts' })
  await ui.press({ key: 'changes' })
  const code = await ui.find({ type: 'Code' })
  expect(code?.props.format).toBe('diff')
  expect(code?.text).toContain('+new')
  await ui.unmount()
})

test('the tree opens with the project name, and the files take every row left', async ($, on) => {
  const clock = mock.clock(on)
  const disk = project(on)
  disk.files[''] = Array.from({ length: 40 }, (_, i) => `f${i + 10}.ts`)
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane())
  expect(await ui.find({ type: 'Text', text: 'EXPLORER' })).toBe(undefined)
  expect(await ui.find({ type: 'Text', text: 'WORK' })).toBeDefined()
  // 20 rows, less the name, the branch, the keys and the buttons.
  expect(await ui.findAll({ type: 'Button', text: '.ts' })).toHaveLength(16)
  await ui.unmount()
})

test('the rows of an opened folder stand there at once, with nothing moving', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane())
  await ui.press({ key: 'open:docs' })
  expect(await ui.find({ key: 'open:docs/a.md' })).toBeDefined()
  expect(await ui.findAll({ type: 'Client' })).toHaveLength(0)
  await ui.unmount()
})
