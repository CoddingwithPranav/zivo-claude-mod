// The pictures' plain logic: nothing here touches the engine.
export type Size = { width: number; height: number }
export type Cells = { columns: number; rows: number }
export type Pixels = Size & { rgb: Uint8Array }

const TALLEST = 8
const WIDEST = 40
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
    if (widthOf(boxes, 0) <= maxColumns) return boxes
  }
  const boxes = sizes.map(size => boxFor(size, Math.min(2, tallest)))
  let count = boxes.length
  while (count > 0 && widthOf(boxes.slice(0, count), boxes.length - count) > maxColumns) count -= 1
  return boxes.slice(0, count)
}

/**
 * A `Raster`'s cells: each is an upper half block, so it shows two pixels, the
 * top one as its color and the bottom one as its background.
 */
export const toCells = ({ width, height, rgb }: Pixels, { columns, rows }: Cells): string => {
  const span = (at: number, of: number, size: number): [number, number] => {
    const from = Math.min(size - 1, Math.floor((at * size) / of))
    return [from, Math.max(from + 1, Math.floor(((at + 1) * size) / of))]
  }
  const colorAt = (column: number, line: number): number => {
    const [left, right] = span(column, columns, width)
    const [top, bottom] = span(line, rows * 2, height)
    const sum = [0, 0, 0]
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        for (let c = 0; c < 3; c += 1) sum[c]! += rgb[(y * width + x) * 3 + c]!
      }
    }
    const count = (right - left) * (bottom - top)
    return sum.reduce((color, one) => color * 256 + Math.round(one / count), 0)
  }
  const words = new Uint32Array(columns * rows * 3)
  for (let i = 0; i < columns * rows; i += 1) {
    const line = Math.floor(i / columns) * 2
    words.set([0x2580, colorAt(i % columns, line), colorAt(i % columns, line + 1)], i * 3)
  }
  return base64Of(new Uint8Array(words.buffer))
}

type Env = {
  IMAGE_PEEK_PICTURES?: string | undefined
  CLAUDE_CODE_FORCE_TERMINAL_IMAGES?: string | undefined
  TMUX?: string | undefined
  STY?: string | undefined
  CLAUDE_CODE_SESSION_KIND?: string | undefined
  KITTY_WINDOW_ID?: string | undefined
  GHOSTTY_RESOURCES_DIR?: string | undefined
  TERM?: string | undefined
  TERM_PROGRAM?: string | undefined
}

/**
 * Whether Claude Code draws real pictures here. It does not say, so this goes by
 * the terminal: Ghostty and kitty, but not inside tmux or screen, nor in a
 * background session. `IMAGE_PEEK_PICTURES` set to `on` or `off` decides instead.
 */
export const hasPictures = (env: Env): boolean => {
  if (env.IMAGE_PEEK_PICTURES === 'on') return true
  if (env.IMAGE_PEEK_PICTURES === 'off') return false
  if (env.CLAUDE_CODE_FORCE_TERMINAL_IMAGES) return true
  if (env.TMUX || env.STY || env.CLAUDE_CODE_SESSION_KIND === 'bg') return false
  return Boolean(env.KITTY_WINDOW_ID || env.GHOSTTY_RESOURCES_DIR) || /kitty|ghostty/i.test(`${env.TERM} ${env.TERM_PROGRAM}`)
}
