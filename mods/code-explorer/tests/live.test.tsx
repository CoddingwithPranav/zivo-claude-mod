import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { holdsImage, joined } from '../hooks/draft'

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
type Disk = {
  files: Record<string, readonly string[]>
  status: string
  numstat: string
  diff: string
  /** What the finder's window answers. */
  found: string
  /** What ran in a floating window. */
  windows: string[]
  /** Whether the last window holds unsaved changes. */
  isUnsaved: boolean
  /** Whether the explorer is on the screen. */
  isShown: boolean
  prompt: { text: string; cursor: number }
}

const said = (stdout: string, exitCode = 0) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

/** A repository on a disk the test can change: names ending in `/` are folders. `panes` hears what opens and closes. */
const project = (on: On, panes: string[] = [], stored: Record<string, boolean> = {}): Disk => {
  const disk: Disk = {
    files: { '': ['app.ts', 'docs/', 'src/'], docs: ['a.md'], src: ['deep/'], 'src/deep': ['cart.ts'] },
    status: '## main\0',
    numstat: '',
    diff: '',
    found: '',
    isShown: true,
    windows: [],
    isUnsaved: false,
    prompt: { text: '', cursor: 0 },
  }
  mock.store(on, stored)
  on('session.root', () => ({ value: '/work' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'explorer' } }))
  on('ui.panes', () => ({ value: disk.isShown ? [{ id: 'explorer', isPlaced: true, isShown: true }] : [] }) as never)
  on('ui.open', (_, e) => {
    panes.push(`open ${e.id} ${e.placement ?? 'dock'}`)
    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    panes.push(`close ${e.id}`)
    return { value: undefined } as never
  })
  on('ui.scroll', () => ({}))
  on('fs.list', (_, e) => ({
    value: (disk.files[e.path.replace(/^\/work\/?/, '')] ?? []).map(name => ({
      name: name.replace('/', ''), kind: name.endsWith('/') ? 'dir' as const : 'file' as const, size: 1, mtimeMs: 0, isLink: false,
    })),
  }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 3, mtimeMs: 0, isLink: false, version: 1 } }))
  on('fs.read', (_, e) => ({ value: e.path.endsWith('.zip') ? 'PK\0\0' : 'const a = 1\n' }))
  on('ui.log', () => ({ value: undefined }) as never)
  on('prompt.read', () => ({ value: disk.prompt }))
  on('prompt.fill', (_, { text, cursor }) => {
    disk.prompt = { text, cursor: cursor ?? text.length }
    return { isFilled: true }
  })
  on('process.run', (_, e) => {
    if (e.argv.some(arg => arg.includes('TUI.find'))) {
      // systemd rewrites what stands on this line, so only the names of plain files may.
      expect(e.argv[2]).toContain('--title="$1" bash "$dir/run" "$dir" </dev/null')
      if (disk.isUnsaved) return said('', 4)
      disk.windows.push(e.argv.slice(-4, -1).join(' '))
      return said(disk.found)
    }
    if (e.argv[1]?.endsWith('/scripts/viewer.sh')) return said(`Zip archive\n${e.argv[2]}: a.txt\n`)
    if (e.argv[0] === 'rg') return said(['src/deep/cart.ts', 'docs/a.md', 'app.ts'].map(path => `${path}\0`).join(''))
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
  mock.env(on, {})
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

test('the tree opens with the project name, and the files take every row left', async ($, on) => {
  const clock = mock.clock(on)
  const disk = project(on)
  disk.files[''] = Array.from({ length: 40 }, (_, i) => `f${i + 10}.ts`)
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane())
  expect(await ui.find({ type: 'Text', text: 'EXPLORER' })).toBe(undefined)
  expect(await ui.find({ type: 'Text', text: 'WORK' })).toBeDefined()
  // 20 rows, less the name, the branch and the keys.
  expect(await ui.findAll({ type: 'Button', text: '.ts' })).toHaveLength(17)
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

test('what changes outside Claude Code shows by itself', async ($, on) => {
  const clock = mock.clock(on)
  const disk = project(on)
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane())
  disk.files[''] = [...disk.files['']!, 'made-elsewhere.ts']
  disk.status = '## other\0'
  expect(await ui.find({ key: 'open:made-elsewhere.ts' })).toBe(undefined)
  await clock.advance(3000)
  expect(await ui.find({ key: 'open:made-elsewhere.ts' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /other/ })).toBeDefined()
  // And again, not only once.
  disk.files[''] = ['app.ts']
  await clock.advance(3000)
  expect(await ui.find({ key: 'open:made-elsewhere.ts' })).toBe(undefined)
  await ui.unmount()
})

test('/ finds a file in a closed folder, and goes to it in the tree', async ($, on) => {
  const clock = mock.clock(on)
  const panes: string[] = []
  mock.env(on, {})
  project(on, panes)
  await $.session.start(start)
  await clock.advance(1000)
  const tree = await $.ui.mount(pane(true))
  await tree.press({ key: 'find' })
  expect(panes.at(-1)).toBe('open finder full')
  await clock.advance(100)

  const wide = { ...pane(true), requestId: 'finder' }
  const ui = await $.ui.mount({
    ...wide,
    props: { ...wide.props, title: 'Find Files', placement: 'full', bodyColumns: 120 },
  })
  const drawn = async () => (await ui.findAll({ type: 'Text', in: 'results' })).map(one => one.text).join('')
  expect(await drawn()).toContain('3/3')

  for (const key of 'crt') await ui.key({ key })
  await clock.advance(100)
  expect(await drawn()).toContain('1/3')
  expect(await drawn()).toContain('src/deep/')
  expect((await ui.find({ type: 'Code' }))?.text).toContain('const a = 1')

  await ui.key({ key: 'return' })
  await clock.advance(100)
  expect(panes.filter(one => one !== 'open explorer dock').at(-1)).toBe('close finder')
  expect(panes.at(-1)).toBe('open explorer dock')
  await ui.unmount()
  expect(await tree.find({ key: 'open:src/deep/cart.ts' })).toBeDefined()
  expect(await tree.find({ type: 'Code' })).toBe(undefined)
  await tree.unmount()
})

test('on a desktop / opens a window, and the explorer goes to the file picked there', async ($, on) => {
  const clock = mock.clock(on)
  mock.env(on, { WAYLAND_DISPLAY: 'wayland-1', EDITOR: 'nvim' })
  const panes: string[] = []
  const disk = project(on, panes)
  disk.found = '\0src/deep/cart.ts'
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane(true))
  await ui.press({ key: 'find' })
  await clock.advance(100)
  expect(await ui.find({ type: 'Code' })).toBe(undefined)
  // The explorer stays where it is.
  expect(panes.some(one => one.includes('finder') || one.startsWith('close'))).toBe(false)
  expect(await ui.find({ key: 'open:src/deep/cart.ts' })).toBeDefined()
  const under = (await ui.findAll({ type: 'Text' })).filter(one => one.props.inverse === true)
  expect(under.map(one => one.text).join('')).toContain('cart.ts')

  // Put in the prompt: the cursor goes to the file all the same, and shows with the keys elsewhere.
  disk.found = 'ctrl-a\0docs/a.md'
  await ui.press({ key: 'find' })
  await clock.advance(100)
  expect(disk.prompt.text).toBe('@docs/a.md ')
  await ui.redraw(pane(false).props)
  const marked = (await ui.findAll({ type: 'Text' })).filter(one => one.props.backgroundColor !== undefined)
  expect(marked.map(one => one.text).join('')).toContain('a.md')

  // Closed with nothing picked.
  disk.found = ''
  await ui.press({ key: 'find' })
  await clock.advance(100)
  expect(await ui.find({ type: 'Code' })).toBe(undefined)
  await ui.unmount()
})

test('text at the prompt steps aside for the explorer, and comes back with what was added', async ($, on) => {
  const clock = mock.clock(on)
  mock.env(on, { WAYLAND_DISPLAY: 'wayland-1' })
  const disk = project(on)
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane(true))
  disk.prompt = { text: 'fix  please', cursor: 4 }
  // Found from the prompt: the explorer asks for the keys to show the file.
  disk.found = '\0app.ts'
  await ui.press({ key: 'find' })
  await clock.advance(10)
  expect(disk.prompt.text).toBe('')
  expect(await ui.find({ type: 'Text', text: /brings your text back/ })).toBeDefined()
  // Here no pane ever has the keys, so it comes back.
  await clock.advance(300)
  expect(disk.prompt).toEqual({ text: 'fix  please', cursor: 4 })
  expect(['[Image #1] hi', '[Pasted text #2 +39 lines] hi', 'see [1] #2'].map(holdsImage)).toEqual([true, false, false])
  expect(joined({ text: 'fix  please', cursor: 4 }, '@app.ts')).toEqual({ text: 'fix @app.ts please', cursor: 11 })
  await ui.unmount()
})

for (const key of ['', 'ctrl-a', 'ctrl-e']) {
  test(`a file found before the explorer was ever open is there when it opens (${key || 'enter'})`, async ($, on) => {
    const clock = mock.clock(on)
    mock.env(on, { WAYLAND_DISPLAY: 'wayland-1' })
    const disk = project(on, [], { isClosed: true })
    disk.isShown = false
    disk.found = `${key}\0src/deep/cart.ts`
    await $.session.start(start)
    const ui = await $.ui.mount(pane(true))
    expect(await ui.find({ key: 'open:app.ts' })).toBe(undefined)
    await ui.press({ key: 'find' })
    await clock.advance(100)
    expect(await ui.find({ key: 'open:src/deep/cart.ts' })).toBeDefined()
    await ui.unmount()
  })
}

test('on a desktop a file is viewed and edited in a floating window, and the tree stays', async ($, on) => {
  const clock = mock.clock(on)
  mock.env(on, { WAYLAND_DISPLAY: 'wayland-1', EDITOR: 'nvim' })
  const disk = project(on)
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane(true))
  await ui.press({ key: 'open:app.ts' })
  await clock.advance(100)
  expect(disk.windows).toEqual(['view nvim /work/app.ts'])
  expect(await ui.find({ type: 'Code' })).toBe(undefined)
  expect(await ui.find({ key: 'open:docs' })).toBeDefined()
  await ui.unmount()
})

test('without a desktop a file is viewed in the explorer', async ($, on) => {
  const clock = mock.clock(on)
  mock.env(on, {})
  const disk = project(on)
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane(true))
  await ui.press({ key: 'open:app.ts' })
  await clock.advance(100)
  expect(disk.windows).toEqual([])
  expect((await ui.find({ type: 'Code' }))?.text).toContain('const a = 1')
  await ui.unmount()
})

test('a Markdown file shows as it reads, and m switches to its source and back', async ($, on) => {
  const clock = mock.clock(on)
  mock.env(on, {})
  const disk = project(on)
  disk.files[''] = ['app.ts', 'NOTES.md']
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane(true))
  await ui.press({ key: 'open:NOTES.md' })
  expect(await ui.find({ type: 'Markdown' })).toBeDefined()
  expect(await ui.find({ type: 'Code' })).toBe(undefined)
  await ui.press({ key: 'markdown' })
  expect(await ui.find({ type: 'Markdown' })).toBe(undefined)
  expect(await ui.find({ type: 'Code' })).toBeDefined()
  await ui.press({ key: 'markdown' })
  expect(await ui.find({ type: 'Markdown' })).toBeDefined()

  await ui.press({ key: 'back' })
  await ui.press({ key: 'open:app.ts' })
  expect(await ui.find({ key: 'markdown' })).toBe(undefined)
  expect(await ui.find({ type: 'Code' })).toBeDefined()
  await ui.unmount()
})

test('a window with unsaved changes keeps another from opening, and the person is told', async ($, on) => {
  const clock = mock.clock(on)
  mock.env(on, { WAYLAND_DISPLAY: 'wayland-1' })
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(JSON.stringify(e))
    return { value: undefined } as never
  })
  const disk = project(on)
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane(true))
  disk.isUnsaved = true
  await ui.press({ key: 'open:app.ts' })
  await ui.press({ key: 'find' })
  await clock.advance(100)
  expect(disk.windows).toEqual([])
  expect(toasts.length).toBe(2)
  expect(toasts[0]).toContain('Save it or close it first')
  await ui.unmount()
})

test('without a desktop a binary file says what is in it', async ($, on) => {
  const clock = mock.clock(on)
  mock.env(on, {})
  const disk = project(on)
  disk.files[''] = ['app.ts', 'pack.zip']
  await $.session.start(start)
  await clock.advance(1000)
  const ui = await $.ui.mount(pane(true))
  await ui.press({ key: 'open:pack.zip' })
  expect((await ui.find({ type: 'Code' }))?.text).toContain('/work/pack.zip: a.txt')
  expect(await ui.find({ type: 'Text', text: /Binary file/ })).toBeDefined()
  await ui.unmount()
})
