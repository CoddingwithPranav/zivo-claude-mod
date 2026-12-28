// The pictures' plain logic: nothing here touches the engine.
export type Size = { width: number; height: number }
export type Cells = { columns: number; rows: number }
export type Pixels = Size & { rgb: Uint8Array }

const TALLEST = 12
const WIDEST = 64
// A terminal paints this many pairs of colors exactly, and each cell is one.
const MOST_CELLS = 1024
const NARROWEST = 6
/** The border's two rows and the label's one. */
export const FRAME_ROWS = 3
const FRAME_COLUMNS = 2
const GAP = 1
const UNKNOWN: Size = { width: 16, height: 10 }

/** The numbers of the `[Image #n]` tags in a draft, each once, in order. */
export const tagsIn = (draft: string): number[] => [
  ...new Set([...draft.matchAll(/\[Image #(\d+)\]/g)].map(found => Number(found[1]))),
]

/** The cached file of image `n` among the names in the cache folder. */
export const fileOf = (names: readonly string[], n: number): string | undefined =>
  names.find(name => name.startsWith(`${n}.`))

export const bytesOf = (base64: string): Uint8Array => Uint8Array.from(atob(base64), letter => letter.charCodeAt(0))

const base64Of = (bytes: Uint8Array): string => {
  let letters = ''
  for (let i = 0; i < bytes.length; i += 0x2000) letters += String.fromCharCode(...bytes.subarray(i, i + 0x2000))
  return btoa(letters)
}

/** Reads a binary PPM (`P6`), the plainest picture both converters write. */
export const readPpm = (bytes: Uint8Array): Pixels | null => {
  // Three numbers after the P6, with comments between them allowed.
  const head = String.fromCharCode(...bytes.subarray(0, 512))
  const found = /^P6(?:\s+#[^\n]*)*\s+(\d+)(?:\s+#[^\n]*)*\s+(\d+)(?:\s+#[^\n]*)*\s+255\s/.exec(head)
  if (found === null) return null
  const width = Number(found[1])
  const height = Number(found[2])
  const rgb = bytes.subarray(found[0].length, found[0].length + width * height * 3)
  return width > 0 && height > 0 && rgb.length === width * height * 3 ? { width, height, rgb } : null
}

/** A box `rows` tall in the picture's shape. A cell is twice as tall as it is wide. */
const boxFor = (size: Size | null, rows: number): Cells => {
  const { width, height } = size ?? UNKNOWN
  const columns = Math.round((rows * 2 * width) / height)
  if (columns <= WIDEST) return { columns: Math.max(NARROWEST, columns), rows }
  return { columns: WIDEST, rows: Math.max(1, Math.min(rows, Math.round((WIDEST * height) / (2 * width)))) }
}

const widthOf = (boxes: readonly Cells[], hidden: number): number =>
  boxes.reduce((sum, box) => sum + box.columns + FRAME_COLUMNS + GAP, 0) - GAP + (hidden > 0 ? `+${hidden}`.length + GAP : 0)

/**
 * The boxes of one row of tiles, as tall as the room allows. Where even the
 * smallest are too wide together, the first ones that fit beside a `+n`.
 */
export const layOut = (sizes: readonly (Size | null)[], maxRows: number, maxColumns: number): Cells[] => {
  const tallest = Math.min(TALLEST, maxRows - FRAME_ROWS)
  if (tallest < 1) return []
  for (let rows = tallest; rows >= 2; rows -= 1) {
    const boxes = sizes.map(size => boxFor(size, rows))
    const cells = boxes.reduce((sum, box) => sum + box.columns * box.rows, 0)
    if (widthOf(boxes, 0) <= maxColumns && cells <= MOST_CELLS) return boxes
  }
  const boxes = sizes.map(size => boxFor(size, Math.min(2, tallest)))
  let count = boxes.length
  while (count > 0 && widthOf(boxes.slice(0, count), boxes.length - count) > maxColumns) count -= 1
  return boxes.slice(0, count)
}

// A cell is four pixels: top left, top right, bottom left, bottom right. Each
// glyph fills some of them with its color and leaves the rest to its background.
// The other splits are these with the two colors swapped. The half block comes
// first, so it also stands for a cell of one color.
const SPLITS: readonly (readonly [glyph: number, filled: readonly boolean[]])[] = [
  [0x2580, [true, true, false, false]],
  [0x258c, [true, false, true, false]],
  [0x259e, [false, true, true, false]],
  [0x2598, [true, false, false, false]],
  [0x259d, [false, true, false, false]],
  [0x2596, [false, false, true, false]],
  [0x259b, [true, true, true, false]],
]

type Color = readonly [number, number, number]

const averageOf = (colors: readonly Color[]): Color => {
  const sum = [0, 0, 0]
  for (const color of colors) for (let c = 0; c < 3; c += 1) sum[c]! += color[c]!
  return [sum[0]! / colors.length, sum[1]! / colors.length, sum[2]! / colors.length]
}
const farFrom = (a: Color, b: Color): number => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
const wordOf = (color: Color): number => color.reduce((word, one) => word * 256 + Math.round(one), 0)

/** The glyph and two colors that come closest to a cell's four pixels. */
const bestSplit = (four: readonly Color[]): [glyph: number, front: number, back: number] => {
  let best: [number, number, number] = [0x2580, 0, 0]
  let least = Infinity
  for (const [glyph, filled] of SPLITS) {
    const front = averageOf(four.filter((_, i) => filled[i]))
    const back = averageOf(four.filter((_, i) => !filled[i]))
    const off = four.reduce((sum, color, i) => sum + farFrom(color, filled[i] ? front : back), 0)
    if (off < least) {
      least = off
      best = [glyph, wordOf(front), wordOf(back)]
    }
  }
  return best
}

/** A `Raster`'s cells for a picture, two pixels wide and two tall each. */
export const toCells = ({ width, height, rgb }: Pixels, { columns, rows }: Cells): string => {
  const span = (at: number, of: number, size: number): [number, number] => {
    const from = Math.min(size - 1, Math.floor((at * size) / of))
    return [from, Math.min(size, Math.max(from + 1, Math.floor(((at + 1) * size) / of)))]
  }
  const colorAt = (column: number, line: number): Color => {
    const [left, right] = span(column, columns * 2, width)
    const [top, bottom] = span(line, rows * 2, height)
    const under: Color[] = []
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        const at = (y * width + x) * 3
        under.push([rgb[at]!, rgb[at + 1]!, rgb[at + 2]!])
      }
    }
    return averageOf(under)
  }
  const words = new Uint32Array(columns * rows * 3)
  for (let i = 0; i < columns * rows; i += 1) {
    const x = (i % columns) * 2
    const y = Math.floor(i / columns) * 2
    words.set(bestSplit([colorAt(x, y), colorAt(x + 1, y), colorAt(x, y + 1), colorAt(x + 1, y + 1)]), i * 3)
  }
  return base64Of(new Uint8Array(words.buffer))
}

type Env = {
  IMAGE_PEEK_PICTURES?: string | undefined
  CLAUDE_CODE_FORCE_TERMINAL_IMAGES?: string | undefined
  CLAUDE_CODE_IMAGE_THUMBNAILS?: string | undefined
  CLAUDE_CODE_USE_BEDROCK?: string | undefined
  CLAUDE_CODE_USE_VERTEX?: string | undefined
  CLAUDE_CODE_USE_FOUNDRY?: string | undefined
  TMUX?: string | undefined
  STY?: string | undefined
  CLAUDE_CODE_SESSION_KIND?: string | undefined
  KITTY_WINDOW_ID?: string | undefined
  GHOSTTY_RESOURCES_DIR?: string | undefined
  TERM?: string | undefined
  TERM_PROGRAM?: string | undefined
}

/**
 * Whether Claude Code can draw real pictures here. It does not say, so this goes
 * by the terminal: Ghostty and kitty, but not inside tmux or screen, nor in a
 * background session.
 */
const hasPictures = (env: Env): boolean => {
  if (env.CLAUDE_CODE_FORCE_TERMINAL_IMAGES) return true
  if (env.TMUX || env.STY || env.CLAUDE_CODE_SESSION_KIND === 'bg') return false
  return Boolean(env.KITTY_WINDOW_ID || env.GHOSTTY_RESOURCES_DIR) || /kitty|ghostty/i.test(`${env.TERM} ${env.TERM_PROGRAM}`)
}

/**
 * What the thumbnails are made of. `none` where Claude Code shows its own, which
 * it does (since 2.1.353) wherever it can draw pictures, or a paste would show
 * twice. `IMAGE_PEEK_PICTURES` set to `on` or `off` decides instead.
 */
export const drawingFor = (env: Env): 'pictures' | 'blocks' | 'none' => {
  if (env.IMAGE_PEEK_PICTURES === 'on') return 'pictures'
  if (env.IMAGE_PEEK_PICTURES === 'off' || !hasPictures(env)) return 'blocks'
  const isOff = /^(0|false|no|off)$/i.test(env.CLAUDE_CODE_IMAGE_THUMBNAILS ?? '')
  const isElsewhere = Boolean(env.CLAUDE_CODE_USE_BEDROCK || env.CLAUDE_CODE_USE_VERTEX || env.CLAUDE_CODE_USE_FOUNDRY)
  return isOff || isElsewhere ? 'pictures' : 'none'
}
