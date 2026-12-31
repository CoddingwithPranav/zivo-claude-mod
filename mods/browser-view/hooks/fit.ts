/** Fitting the browser's screen into the pane's cells, its aspect kept. */

export type Cell = { width: number; height: number }

/** Where the terminal does not say how big a cell is (tmux), a cell is about twice as tall as it is wide. */
export const DEFAULT_CELL: Cell = { width: 9, height: 18 }
/** An Image is at most 255 cells a side; a Raster 512 by 256. */
const MOST_IMAGE = 255

export type Fit = { columns: number; rows: number }

/**
 * The biggest box of whole cells within `columns` by `rows` that shows a `width` by `height` screen
 * without stretching it.
 */
export const fit = (width: number, height: number, columns: number, rows: number, cell: Cell = DEFAULT_CELL): Fit => {
  const maxColumns = Math.max(1, Math.min(MOST_IMAGE, Math.floor(columns)))
  const maxRows = Math.max(1, Math.min(MOST_IMAGE, Math.floor(rows)))
  if (width <= 0 || height <= 0) return { columns: maxColumns, rows: Math.min(maxRows, Math.max(1, Math.round(maxColumns / 3))) }
  // rows the full width would take
  const byWidth = Math.max(1, Math.round((maxColumns * cell.width * height) / (width * cell.height)))
  if (byWidth <= maxRows) return { columns: maxColumns, rows: byWidth }
  const byHeight = Math.max(1, Math.round((maxRows * cell.height * width) / (height * cell.width)))
  return { columns: Math.min(maxColumns, byHeight), rows: maxRows }
}

/** The pixels a PNG for that box needs: no more than the terminal shows, and under the 2 MiB a tree may hold. */
export const pixelsFor = (box: Fit, cell: Cell = DEFAULT_CELL): { width: number; height: number } => {
  let width = box.columns * cell.width
  let height = box.rows * cell.height
  // An uncompressed RGB frame of 1.2 MB leaves room under 2 MiB even for a PNG that hardly compresses.
  const most = 400_000
  if (width * height > most) {
    const scale = Math.sqrt(most / (width * height))
    width = Math.floor(width * scale)
    height = Math.floor(height * scale)
  }
  return { width: Math.max(1, width), height: Math.max(1, height) }
}
