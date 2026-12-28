import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Tile } from '../types'
import { bytesOf, fileOf, drawingFor, layOut, readPpm, tagsIn, toCells } from './picture'
import type { Pixels } from './picture'

const tiles = atom({ plugin: 'image-peek', key: 'tiles' } as const, [] as Tile[], { shape: 'tiles-1' })

// A paste raises no event, so the prompt is looked at on a timer.
const LOOK_MS = 250
const CONVERT_MS = 10_000
// The file may still be on its way to the disk at the first look.
const MOST_TRIES = 4
const NO_CONVERTER = 3

// Both write a small PPM, whatever came in: PNG, WebP, JPEG, GIF, AVIF, HEIC.
const THUMBNAIL = `
im=$(command -v magick || command -v convert)
if [ -n "$im" ]; then
  "$im" "$1[0]" -auto-orient -background black -flatten -thumbnail '384x144>' -unsharp 0x1 -depth 8 ppm:- | base64 | tr -d '\\n'
elif command -v ffmpeg >/dev/null; then
  ffmpeg -v error -i "$1" -frames:v 1 -vf 'scale=384:144:force_original_aspect_ratio=decrease,unsharp=5:5:0.8' -f image2pipe -c:v ppm - | base64 | tr -d '\\n'
else
  exit ${NO_CONVERTER}
fi`

// A terminal that draws pictures reads the file itself, and reads only PNG.
const TO_PNG = `
im=$(command -v magick || command -v convert)
if [ -n "$im" ]; then "$im" "$1[0]" -auto-orient -thumbnail '1200x1200>' "png:$2"
else ffmpeg -v error -y -i "$1" -frames:v 1 "$2"; fi`

// The viewer outlives the session, and keeps none of its output open.
const OPEN = `
if command -v xdg-open >/dev/null; then setsid -f xdg-open "$1" </dev/null >/dev/null 2>&1
else open "$1"; fi`

const run = ($: EngineInterface, script: string, ...args: string[]) =>
  $.process.run(['sh', '-c', script, 'sh', ...args], { timeoutMs: CONVERT_MS })

let folder: { session: string; path: string } | undefined
let drawing: ReturnType<typeof drawingFor> | undefined
let isLooking = false
let last = ''
/** The small copies, by file. Too big for the state, and quick to make again. */
const pixels = new Map<string, Pixels>()
const done = new Map<string, Tile>()
const tries = new Map<string, number>()

/** Where Claude Code keeps this session's pastes: `<tmp>/claude-<uid>/<project>/<session>/images`. */
const cacheFolder = async ($: EngineInterface): Promise<string | undefined> => {
  const session = await $.session.id()
  if (folder?.session === session) return folder.path
  const base = ((await $.env.get('CLAUDE_CODE_TMPDIR')) || '/tmp').replace(/\/+$/, '')
  const uid = (await $.process.run(['id', '-u'])).stdout.trim()
  const root = `${base}/claude-${uid}`
  // The project's folder is named after a path that may have moved: the session names it better.
  for (const entry of await $.fs.list(root).catch(() => [])) {
    const path = `${root}/${entry.name}/${session}/images`
    if (entry.kind === 'dir' && (await $.fs.exists(path))) {
      folder = { session, path }
      return path
    }
  }
  return undefined
}

const namesIn = async ($: EngineInterface, path: string | undefined): Promise<string[]> =>
  path === undefined ? [] : (await $.fs.list(path).catch(() => [])).filter(entry => entry.kind === 'file').map(entry => entry.name)

const howToDraw = async ($: EngineInterface): Promise<ReturnType<typeof drawingFor>> => {
  drawing ??= drawingFor({
    IMAGE_PEEK_PICTURES: await $.env.get('IMAGE_PEEK_PICTURES'),
    CLAUDE_CODE_FORCE_TERMINAL_IMAGES: await $.env.get('CLAUDE_CODE_FORCE_TERMINAL_IMAGES'),
    CLAUDE_CODE_IMAGE_THUMBNAILS: await $.env.get('CLAUDE_CODE_IMAGE_THUMBNAILS'),
    CLAUDE_CODE_USE_BEDROCK: await $.env.get('CLAUDE_CODE_USE_BEDROCK'),
    CLAUDE_CODE_USE_VERTEX: await $.env.get('CLAUDE_CODE_USE_VERTEX'),
    CLAUDE_CODE_USE_FOUNDRY: await $.env.get('CLAUDE_CODE_USE_FOUNDRY'),
    TMUX: await $.env.get('TMUX'),
    STY: await $.env.get('STY'),
    CLAUDE_CODE_SESSION_KIND: await $.env.get('CLAUDE_CODE_SESSION_KIND'),
    KITTY_WINDOW_ID: await $.env.get('KITTY_WINDOW_ID'),
    GHOSTTY_RESOURCES_DIR: await $.env.get('GHOSTTY_RESOURCES_DIR'),
    TERM: await $.env.get('TERM'),
    TERM_PROGRAM: await $.env.get('TERM_PROGRAM'),
  })
  return drawing
}

const tileFor = async ($: EngineInterface, n: number, path: string): Promise<Tile> => {
  const held = done.get(path)
  if (held !== undefined) return held
  const tile: Tile = { n, path, png: '', size: null, note: '' }
  const made = await run($, THUMBNAIL, path).catch(() => undefined)
  if (made?.exitCode === NO_CONVERTER) tile.note = 'install imagemagick'
  else {
    const small = made === undefined ? null : readPpm(bytesOf(made.stdout))
    if (small === null) {
      const tried = (tries.get(path) ?? 0) + 1
      tries.set(path, tried)
      if (tried < MOST_TRIES) return { ...tile, note: 'loading' }
      tile.note = 'no preview'
    } else {
      pixels.set(path, small)
      tile.size = { width: small.width, height: small.height }
      if ((await howToDraw($)) === 'pictures') tile.png = await pngOf($, path)
    }
  }
  done.set(path, tile)
  return tile
}

const pngOf = async ($: EngineInterface, path: string): Promise<string> => {
  if (/\.png$/i.test(path)) return path
  const to = path.replace(/\/images\/([^/]+)$/, '/image-peek-$1.png')
  const made = await run($, TO_PNG, path, to).catch(() => undefined)
  // Without it the tile falls back to blocks.
  return made?.exitCode === 0 ? to : ''
}

const look = async ($: EngineInterface): Promise<void> => {
  if (isLooking) return
  isLooking = true
  try {
    const tags = tagsIn((await $.prompt.read()).text)
    const key = tags.join()
    if (key === last) return
    const cache = tags.length === 0 ? undefined : await cacheFolder($)
    const names = await namesIn($, cache)
    const shown: Tile[] = []
    for (const n of tags) {
      const name = fileOf(names, n)
      shown.push(
        name === undefined
          ? { n, path: '', png: '', size: null, note: 'not found' }
          : await tileFor($, n, `${cache}/${name}`),
      )
    }
    // A tile still on its way is looked for again; the rest stand until the tags change.
    last = shown.some(tile => tile.path === '' || tile.note === 'loading') ? '' : key
    if (JSON.stringify(shown) !== JSON.stringify(await read($, tiles))) await update($, tiles, () => shown)
  } catch (error) {
    $.ui.log(`image-peek: ${error instanceof Error ? error.message : String(error)}`, { to: 'debug' })
  } finally {
    isLooking = false
  }
}

const open = async ($: EngineInterface, path: string): Promise<boolean> =>
  (await run($, OPEN, path).catch(() => undefined))?.exitCode === 0

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    if (!e.isInteractive || e.surface !== 'terminal') return started
    last = ''
    await update($, tiles, () => [])
    await $.command.register({
      name: 'peek',
      description: 'Open a pasted image full size: the latest, or the one with that number',
      argumentHint: '[number]',
      immediate: true,
      isTerminalOnly: true,
    })
    // Where Claude Code shows the pastes itself, only `/peek` is left to do.
    if ((await howToDraw($)) !== 'none') $.clock.every(LOOK_MS, () => void look($))
    return started
  })

  on('command.run', { command: 'peek' }, async ($, e) => {
    const asked = e.args.trim().replace(/^#/, '')
    if (asked !== '' && !/^\d+$/.test(asked)) return { text: 'Give the number of an image, such as /peek 2.' }
    const cache = await cacheFolder($)
    const names = await namesIn($, cache)
    const numbers = names.map(name => Number.parseInt(name, 10)).filter(n => n > 0)
    if (numbers.length === 0) return { text: 'No image was pasted in this session yet.' }
    const n = asked === '' ? Math.max(...numbers) : Number(asked)
    const name = fileOf(names, n)
    if (name === undefined) return { text: `There is no image #${n}. This session has ${numbers.sort((a, b) => a - b).map(one => `#${one}`).join(', ')}.` }
    return { text: (await open($, `${cache}/${name}`)) ? `Opened image #${n}.` : `No image viewer opened. The file is ${cache}/${name}` }
  })

  on('ui.render', { component: 'AbovePrompt', surface: 'terminal' }, async ($, e, next) => {
    const shown = await read($, tiles)
    if (shown.length === 0 || e.props.hasSurvey) return next(e)
    const boxes = layOut(shown.map(tile => tile.size), e.props.maxRows, e.props.bodyColumns)
    if (boxes.length === 0) return next(e)
    const { Box, Button, Image, Raster, Text } = $.ui.resolve(e)

    const picture = (tile: Tile, at: { columns: number; rows: number }) => {
      if (tile.png !== '') return <Image key={`picture:${tile.n}`} source={{ file: tile.png, format: 'png' }} {...at} alt={`Image ${tile.n}`} />
      const small = pixels.get(tile.path)
      if (small !== undefined) return <Raster key={`blocks:${tile.n}`} {...at} cells={toCells(small, at)} />
      return (
        <Box width={at.columns} height={at.rows} alignItems="center" justifyContent="center">
          <Text dimColor wrap="truncate-end">{tile.note}</Text>
        </Box>
      )
    }

    return (
      <Box flexDirection="column">
        <Box columnGap={1}>
          {boxes.map((at, i) => {
            const tile = shown[i]!
            return (
              <Box key={`tile:${tile.n}`} flexDirection="column" alignItems="center" borderStyle="round" borderDimColor>
                {picture(tile, at)}
                {tile.path === '' ? (
                  <Text dimColor>#{tile.n}</Text>
                ) : (
                  <Box width={at.columns} justifyContent="center">
                    <Button
                      key={`open:${tile.n}`}
                      plain
                      onPress={async () => {
                        if (!(await open($, tile.path))) $.ui.toast('No image viewer opened.')
                      }}
                    >
                      <Text dimColor>#{tile.n} ↗</Text>
                    </Button>
                  </Box>
                )}
              </Box>
            )
          })}
          {shown.length > boxes.length && <Text dimColor>+{shown.length - boxes.length}</Text>}
        </Box>
        {await next(e)}
      </Box>
    )
  })
}
