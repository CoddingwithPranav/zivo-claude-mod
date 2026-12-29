/** A git decoration, as VS Code letters it. */
export type Mark = 'M' | 'A' | 'U' | 'D' | 'R' | 'C'

export type Row = {
  /** Relative to the root, with `/` between names. */
  path: string
  name: string
  depth: number
  kind: 'dir' | 'file' | 'note'
}

export type Tree = {
  root: string
  rows: Row[]
  /** The relative paths of the folders that are open. */
  open: string[]
  /** Marks by relative path; an untracked folder ends in `/`. */
  marks: Record<string, Mark>
  ignored: string[]
  branch: string
}

/** What Claude does to a file: looks at it, changes it, or makes it. */
export type Tone = 'read' | 'write' | 'new'

export type Glow = {
  tone: Tone
  /** True once Claude is done with the file, while the light fades. */
  isLeaving: boolean
}

export type Live = {
  /** The files Claude works on, or just did, by relative path. */
  glow: Record<string, Glow>
  /** The line under the tree, such as `Editing app.ts`; empty when idle. */
  doing: string
  isBusy: boolean
}

export type Counts = { added: number; removed: number }

export type DiffPart = {
  path: string
  /** The file's hunks, from the first `@@` on. */
  source: string
  /** Why there are no hunks to show. */
  note: string
}

export type Preview = {
  path: string
  text: string
  /** True where `text` is a `git diff` of the path. */
  isDiff: boolean
  /** Why there is no text to show, or that it was cut. */
  note: string
}

export type Cursor = {
  /** The path of the row the keys act on. */
  path: string
  /** The first row on show, as an index into the rows. */
  top: number
}

/** A file the finder found, and the places in its path of the letters that matched. */
export type Match = { path: string; at: number[] }

/** What the person typed in the finder. `at` counts from the best match, 0. */
export type Typed = { query: string; at: number; act?: 'preview' | 'edit' | 'attach' }

/** What the person typed at the prompt, and where the cursor was in it. */
export type Draft = { text: string; cursor: number }

/** What came of the finder's own window. `edited`: the window runs the editor. */
export type Found = { path: string; act: 'preview' | 'attach' | 'edited' }

export type Finder = {
  query: string
  at: number
  matches: Match[]
  /** How many files match, and how many there are. */
  total: number
  all: number
  /** Why there are no matches to show. */
  note: string
  /** The start of the file selected. */
  preview: Preview | null
}

declare module 'claude-code' {
  interface PluginState {
    'code-explorer': {
      tree: Shaped<Tree>
      preview: Shaped<Preview | null>
      hasGlyphs: boolean
      /** A Markdown file shows as written, not as it reads. */
      isSource: boolean
      /** Explorer mode. Off, Claude Code looks as it does without the mod. */
      isOn: boolean
      /** What Claude is doing to the files right now. */
      live: Shaped<Live>
      /** Changed lines by relative path. */
      stats: Shaped<Record<string, Counts>>
      cursor: Shaped<Cursor>
      finder: Shaped<Finder>
      /** The prompt's text while the keys are in a pane. */
      draft: Shaped<Draft | null>
    }
  }
}
