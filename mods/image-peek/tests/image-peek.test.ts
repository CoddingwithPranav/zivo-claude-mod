import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { drawingFor, fileOf, layOut, readPpm, tagsIn, toCells } from '../hooks/picture'

const ppm = (width: number, height: number, rgb: number[]) =>
  Uint8Array.from([...[...`P6\n${width} ${height}\n255\n`].map(letter => letter.charCodeAt(0)), ...rgb])
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const SQUARE = { width: 64, height: 64 }

test('tags are read in order, each once', () => {
  expect(tagsIn('see [Image #2], [Image #1] and [Image #2]')).toEqual([2, 1])
  expect(tagsIn('[image #1] #2 [Image 3]')).toEqual([])
})

test('image 1 is not mistaken for image 10', () => {
  expect(fileOf(['10.png', '1.webp'], 1)).toBe('1.webp')
  expect(fileOf(['10.png'], 1)).toBe(undefined)
})

test('a PPM is read whole or not at all', () => {
  expect(readPpm(ppm(2, 1, [255, 0, 0, 0, 0, 255]))).toMatchObject({ width: 2, height: 1 })
  // A pixel that reads as white space or a comment is still a pixel.
  expect([...(readPpm(ppm(1, 1, [10, 35, 32]))?.rgb ?? [])]).toEqual([10, 35, 32])
  expect(readPpm(ppm(2, 2, [1, 2, 3]))).toBeNull()
  expect(readPpm(new Uint8Array())).toBeNull()
})

test('a cell shows two pixels, one above the other', () => {
  const bytes = Uint8Array.from(atob(toCells({ width: 1, height: 2, rgb: Uint8Array.of(255, 0, 0, 0, 0, 255) }, { columns: 1, rows: 1 })), one => one.charCodeAt(0))
  expect([...new Uint32Array(bytes.buffer)]).toEqual([0x2580, 0xff0000, 0x0000ff])
})

/** The cells of a one-cell raster: glyph, color, background. */
const cellOf = (rgb: number[], width: number, height: number) =>
  [...new Uint32Array(Uint8Array.from(atob(toCells({ width, height, rgb: Uint8Array.from(rgb) }, { columns: 1, rows: 1 })), one => one.charCodeAt(0)).buffer)]

test('a cell shows four pixels, split where two colors fit them best', () => {
  const [w, k] = [[255, 255, 255], [0, 0, 0]] as const
  // Left and right halves, a corner, and a diagonal.
  expect(cellOf([...w, ...k, ...w, ...k], 2, 2)).toEqual([0x258c, 0xffffff, 0])
  expect(cellOf([...w, ...k, ...k, ...k], 2, 2)).toEqual([0x2598, 0xffffff, 0])
  expect(cellOf([...k, ...w, ...w, ...k], 2, 2)).toEqual([0x259e, 0xffffff, 0])
  expect(cellOf([...w, ...w, ...w, ...k], 2, 2)).toEqual([0x259b, 0xffffff, 0])
  // One color all over.
  expect(cellOf([...w, ...w, ...w, ...w], 2, 2)).toEqual([0x2580, 0xffffff, 0xffffff])
})

test('tiles keep their shape, shrink to fit, and then leave some out', () => {
  expect(layOut([SQUARE], 20, 100)).toEqual([{ columns: 24, rows: 12 }])
  expect(layOut([{ width: 4000, height: 100 }], 20, 100)).toEqual([{ columns: 64, rows: 1 }])
  expect(layOut([SQUARE, SQUARE, SQUARE], 20, 40).map(box => box.rows)).toEqual([5, 5, 5])
  expect(layOut(Array(10).fill(SQUARE), 20, 40)).toHaveLength(4)
  expect(layOut([SQUARE], 3, 100)).toEqual([])
})

test('all tiles together stay within the colors a terminal paints exactly', () => {
  const boxes = layOut(Array(4).fill({ width: 1920, height: 1080 }), 40, 400)
  expect(boxes).toHaveLength(4)
  expect(boxes.reduce((sum, box) => sum + box.columns * box.rows, 0)).toBeLessThan(1025)
})

test('the drawing goes by the terminal, and leaves Claude Code its own previews', () => {
  expect(drawingFor({ TERM: 'foot' })).toBe('blocks')
  expect(drawingFor({ TERM_PROGRAM: 'ghostty', TMUX: '/tmp/x' })).toBe('blocks')
  expect(drawingFor({ TERM: 'xterm-kitty' })).toBe('none')
  expect(drawingFor({ TERM_PROGRAM: 'ghostty' })).toBe('none')
  expect(drawingFor({ TERM_PROGRAM: 'ghostty', CLAUDE_CODE_IMAGE_THUMBNAILS: '0' })).toBe('pictures')
  expect(drawingFor({ TERM_PROGRAM: 'ghostty', CLAUDE_CODE_USE_BEDROCK: '1' })).toBe('pictures')
  expect(drawingFor({ TERM_PROGRAM: 'ghostty', IMAGE_PEEK_PICTURES: 'on' })).toBe('pictures')
  expect(drawingFor({ TERM_PROGRAM: 'ghostty', IMAGE_PEEK_PICTURES: 'off' })).toBe('blocks')
})

type On = Parameters<TestBody>[1]
const BAND = {
  plugin: 'image-peek', component: 'AbovePrompt', requestId: 'above-prompt', surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: 100, scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

/** A session with a prompt and an image cache the test can change. */
const session = (on: On, id: string, env: Record<string, string> = {}) => {
  const state = { draft: '', files: [] as string[], ran: [] as string[][], thumbnail: { exitCode: 0, stdout: base64(ppm(2, 1, [255, 0, 0, 0, 0, 255])) } }
  const file = { size: 1, mtimeMs: 0, isLink: false }
  mock.env(on, env)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: id }))
  on('command.register', () => ({ value: { command: 'peek' } }))
  on('prompt.read', () => ({ value: { text: state.draft, cursor: 0 } }))
  on('fs.exists', (_, e) => ({ value: e.path === `/tmp/claude-1000/-work/${id}/images` }))
  on('fs.list', (_, e) => ({
    value: e.path.endsWith('/images')
      ? state.files.map(name => ({ name, kind: 'file' as const, ...file }))
      : [{ name: '-other', kind: 'dir' as const, ...file }, { name: '-work', kind: 'dir' as const, ...file }],
  }))
  on('process.run', (_, e) => {
    state.ran.push([...e.argv])
    const said = e.argv[0] === 'id' ? { exitCode: 0, stdout: '1000\n' } : e.argv[2]?.includes('ppm:') ? state.thumbnail : { exitCode: 0, stdout: '' }
    return { value: { stderr: '', isStdoutTruncated: false, isStderrTruncated: false, ...said } }
  })
  return state
}
const START = { surface: 'terminal', isInteractive: true, cwd: '/work' } as const

test('a paste shows without another key, opens on a click, and goes with its tag', async ($, on) => {
  const clock = mock.clock(on)
  const state = session(on, 's1')
  await $.session.start(START)
  const ui = await $.ui.mount(BAND)
  state.draft = 'why [Image #1]'
  state.files = ['1.webp']
  await clock.advance(300)
  expect(await ui.find({ key: 'blocks:1' })).toBeDefined()

  await ui.press({ key: 'open:1' })
  expect(state.ran.at(-1)?.at(-1)).toBe('/tmp/claude-1000/-work/s1/images/1.webp')

  const count = state.ran.length
  await clock.advance(2000)
  expect(state.ran).toHaveLength(count)

  state.draft = ''
  await clock.advance(300)
  expect(await ui.find({ key: 'tile:1' })).toBe(undefined)
  await ui.unmount()
})

test('a file that comes late is still found', async ($, on) => {
  const clock = mock.clock(on)
  const state = session(on, 's2')
  await $.session.start(START)
  const ui = await $.ui.mount(BAND)
  state.draft = '[Image #1]'
  await clock.advance(300)
  expect(await ui.find({ type: 'Text', text: 'not found' })).toBeDefined()
  state.files = ['1.png']
  await clock.advance(300)
  expect(await ui.find({ key: 'blocks:1' })).toBeDefined()
  await ui.unmount()
})

test('a picture that cannot be read is tried a few times, then left', async ($, on) => {
  const clock = mock.clock(on)
  const state = session(on, 's3')
  state.thumbnail = { exitCode: 0, stdout: '' }
  await $.session.start(START)
  const ui = await $.ui.mount(BAND)
  state.draft = '[Image #1]'
  state.files = ['1.png']
  await clock.advance(5000)
  expect(await ui.find({ type: 'Text', text: 'no preview' })).toBeDefined()
  expect(state.ran.filter(argv => argv[2]?.includes('ppm:'))).toHaveLength(4)
  await ui.unmount()
})

test('without a converter the tile says what to install', async ($, on) => {
  const clock = mock.clock(on)
  const state = session(on, 's4')
  state.thumbnail = { exitCode: 3, stdout: '' }
  await $.session.start(START)
  const ui = await $.ui.mount(BAND)
  state.draft = '[Image #1]'
  state.files = ['1.png']
  await clock.advance(300)
  expect(await ui.find({ type: 'Text', text: 'install imagemagick' })).toBeDefined()
  await ui.unmount()
})

test('in Ghostty a paste is not drawn a second time', async ($, on) => {
  const clock = mock.clock(on)
  const state = session(on, 's5', { TERM_PROGRAM: 'ghostty' })
  await $.session.start(START)
  const ui = await $.ui.mount(BAND)
  state.draft = '[Image #1]'
  state.files = ['1.webp']
  await clock.advance(300)
  expect(await ui.find({ key: 'tile:1' })).toBe(undefined)
  await ui.unmount()
})

test("with Claude Code's previews off, a WebP is drawn from a PNG copy", async ($, on) => {
  const clock = mock.clock(on)
  const state = session(on, 's7', { TERM_PROGRAM: 'ghostty', CLAUDE_CODE_IMAGE_THUMBNAILS: '0' })
  await $.session.start(START)
  const ui = await $.ui.mount(BAND)
  state.draft = '[Image #1]'
  state.files = ['1.webp']
  await clock.advance(300)
  expect((await ui.find({ type: 'Image' }))?.props.source).toEqual({ file: '/tmp/claude-1000/-work/s7/image-peek-1.webp.png', format: 'png' })
  await ui.unmount()
})

const PEEK = { command: 'peek', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } } as const
test('/peek opens the latest image or the one asked for', async ($, on) => {
  const state = session(on, 's6')
  const peek = async (args: string) => (await $.command.run({ ...PEEK, args } as never)) as { text?: string }
  expect((await peek('')).text).toContain('No image')
  state.files = ['1.png', '2.webp', '10.png']
  expect((await peek('')).text).toBe('Opened image #10.')
  expect((await peek('#2')).text).toBe('Opened image #2.')
  expect(state.ran.at(-1)?.at(-1)).toContain('/images/2.webp')
  expect((await peek('7')).text).toBe('There is no image #7. This session has #1, #2, #10.')
  expect((await peek('cat')).text).toContain('/peek 2')
})
