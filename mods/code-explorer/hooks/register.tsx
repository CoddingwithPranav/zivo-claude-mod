import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Preview, Row } from '../types'
import { TONE_COLOR, foldersOf, glowOnRows, newIn, splitDiff } from './activity'
import { MAX_ROWS, refresh } from './files'
import type { GlowProps } from './glow'
import { NO_SEARCH, cursorAt, scrolledBy, stepFor } from './keys'
import type { Act } from './keys'
import { afterCommand, begin, claim, finish, forget, isOpen, lookAtGit } from './live'
import type { SpinnerProps } from './spinner'
import { IDLE, PANE, absolute, reasonOf, seen } from './state'
import { EMPTY, MARK_COLOR, fit, iconFor, markFor, mention, printable, spreadMarks } from './tree'

const tree = atom({ plugin: 'code-explorer', key: 'tree' } as const, EMPTY, { shape: 'tree-1' })
const preview = atom({ plugin: 'code-explorer', key: 'preview' } as const, null, { shape: 'preview-2' })
const isOn = atom({ plugin: 'code-explorer', key: 'isOn' } as const, false)
const hasGlyphs = atom({ plugin: 'code-explorer', key: 'hasGlyphs' } as const, false)
const cursor = atom({ plugin: 'code-explorer', key: 'cursor' } as const, { path: '', top: 0 }, { shape: 'cursor-1' })
const search = atom({ plugin: 'code-explorer', key: 'search' } as const, NO_SEARCH, { shape: 'search-1' })
const live = atom({ plugin: 'code-explorer', key: 'live' } as const, IDLE, { shape: 'live-1' })
const stats = atom({ plugin: 'code-explorer', key: 'stats' } as const, {}, { shape: 'stats-1' })
const entering = atom({ plugin: 'code-explorer', key: 'entering' } as const, [] as string[])

const TREE_COLUMNS = 36
const PREVIEW_COLUMNS = 90
// Asked for where the window is too narrow to dock and the pane sits above the prompt.
const INLINE_ROWS = 16
const PREVIEW_BYTES = 64 * 1024
const DIFF_LETTERS = 80_000
const DIFF_TIMEOUT_MS = 8000
// Each animated row is a drawing of its own; the rest of a long list just appears.
const MOST_ANIMATED = 40

const show = ($: EngineInterface, columns: number, hasKeys = false) =>
  $.ui.open({
    id: PANE,
    title: 'Explorer',
    columns,
    rows: INLINE_ROWS,
    ...(hasKeys ? { focus: true as const } : {}),
  })

/** Puts the cursor on a row and brings the row into view. */
const moveTo = async ($: EngineInterface, path: string): Promise<void> => {
  const { rows } = await read($, tree)
  await update($, cursor, now => cursorAt(rows, path, now.top, seen.height))
}

/** Opens the tree with the keyboard in it. */
const enter = async ($: EngineInterface) => {
  const opened = await show($, TREE_COLUMNS, true)
  void (async () => {
    await update($, preview, () => null)
    await update($, search, () => NO_SEARCH)
    await setMode($, true)
    await refresh($)
  })().catch(() => undefined)
  return opened
}

/** Which mode it is, for this session's drawing and for the next session. */
const setMode = async ($: EngineInterface, on: boolean): Promise<void> => {
  await update($, isOn, () => on)
  await $.store.set('isClosed', !on)
}

const hide = async ($: EngineInterface): Promise<void> => {
  await $.ui.close({ id: PANE })
  await setMode($, false)
}

const toggleFolder = async ($: EngineInterface, path: string): Promise<void> => {
  claim(path)
  await update($, tree, now => ({
    ...now,
    open: now.open.includes(path) ? now.open.filter(one => one !== path) : [...now.open, path],
  }))
  await refresh($)
}

const readFile = async ($: EngineInterface, root: string, path: string): Promise<Preview> => {
  const file = absolute(root, path)
  try {
    const { size } = await $.fs.stat(file)
    const text = await $.fs.read(file, { length: PREVIEW_BYTES })
    if (text.includes('\0')) return { path, text: '', isDiff: false, note: 'Binary file, no preview.' }
    const note = size === 0 ? 'Empty file.' : size > PREVIEW_BYTES ? 'Showing the first 64 KB.' : ''
    return { path, text: printable(text), isDiff: false, note }
  } catch (error) {
    return { path, text: '', isDiff: false, note: `Cannot read it: ${reasonOf(error)}` }
  }
}

/** What changed in a file or a folder since the last commit. */
const readDiff = async ($: EngineInterface, root: string, path: string): Promise<Preview> => {
  const diff = (args: readonly string[]) =>
    $.process.run(
      [
        'git', '--no-optional-locks', '-c', 'core.quotePath=false', 'diff', '--no-ext-diff', '--no-color',
        // A person's git may be set to other prefixes, or none.
        '--src-prefix=a/', '--dst-prefix=b/', ...args,
      ],
      { cwd: root, timeoutMs: DIFF_TIMEOUT_MS },
    )
  try {
    const { marks, rows } = await read($, tree)
    const isDir = rows.find(row => row.path === path)?.kind === 'dir'
    // Git does not know a new file yet, so it is held against an empty one.
    const isNew = !isDir && markFor(path, marks, spreadMarks(marks)) === 'U'
    const ran = await diff(isNew ? ['--no-index', '--', '/dev/null', path] : ['--relative', 'HEAD', '--', path])
    // `--no-index` ends with 1 where the two differ.
    if (ran.exitCode !== 0 && !(isNew && ran.exitCode === 1)) {
      return { path, text: '', isDiff: true, note: 'Git has no earlier version to compare with.' }
    }
    const fresh = isDir ? newIn(marks, path) : []
    const note = fresh.length > 0 ? `New, not in git yet: ${fresh.join(', ')}` : ran.stdout === '' ? 'No changes since the last commit.' : ''
    return { path, text: printable(ran.stdout), isDiff: true, note }
  } catch (error) {
    return { path, text: '', isDiff: true, note: `Cannot ask git: ${reasonOf(error)}` }
  }
}

const openPreview = async ($: EngineInterface, root: string, path: string, isDiff = false): Promise<void> => {
  const shown = isDiff ? await readDiff($, root, path) : await readFile($, root, path)
  await update($, preview, () => shown)
  await show($, PREVIEW_COLUMNS)
  // Only a nicety: a surface that cannot scroll still shows the preview.
  await $.ui.scroll({ in: PANE, to: 'start' }).catch(() => undefined)
}

/** Reads the file on show again, where it is scrolled to. */
const reloadPreview = async ($: EngineInterface): Promise<void> => {
  const held = await read($, preview)
  if (held === null) return
  const { root } = await read($, tree)
  const shown = held.isDiff ? await readDiff($, root, held.path) : await readFile($, root, held.path)
  // The person may have gone back, or on to another file, meanwhile.
  await update($, preview, now => (now?.path === held.path && now.isDiff === held.isDiff ? shown : now))
}

const openRow = async ($: EngineInterface, path: string): Promise<void> => {
  const { root, rows } = await read($, tree)
  await moveTo($, path)
  const isDir = rows.find(row => row.path === path)?.kind === 'dir'
  await (isDir ? toggleFolder($, path) : openPreview($, root, path))
}

const closePreview = async ($: EngineInterface): Promise<void> => {
  await update($, preview, () => null)
  await show($, TREE_COLUMNS)
}

const edit = async ($: EngineInterface, root: string, path: string): Promise<void> => {
  const editor = (await $.env.get('VISUAL')) || (await $.env.get('EDITOR')) || 'vi'
  try {
    // The way git runs an editor, so one set with arguments works.
    const ran = await $.process.run(['sh', '-c', `${editor} "$1"`, 'sh', absolute(root, path)], {
      cwd: root,
      terminal: true,
    })
    if (ran.exitCode !== 0) $.ui.toast(`Editor ended with code ${ran.exitCode}. Is $EDITOR set?`)
  } catch (error) {
    $.ui.toast(`Cannot open the editor: ${reasonOf(error)}`)
  }
  await refresh($)
  if ((await read($, preview))?.path === path) await reloadPreview($)
}

const attach = async ($: EngineInterface, path: string): Promise<void> => {
  const filled = await $.prompt.fill({ text: mention(path), mode: 'insert' })
  if (!filled.isFilled) $.ui.toast('The prompt cannot take text right now.')
}

const perform = async ($: EngineInterface, act: Exclude<Act, { do: 'scroll' }>): Promise<void> => {
  const { root } = await read($, tree)
  switch (act.do) {
    case 'toggle': return toggleFolder($, act.path)
    case 'preview': return openPreview($, root, act.path)
    case 'diff': return openPreview($, root, act.path, true)
    case 'edit': return edit($, root, act.path)
    case 'attach': return attach($, act.path)
    case 'back': return closePreview($)
    case 'hide': return hide($)
  }
}

// True right after a first `g`; a reload forgetting it costs nothing.
let isPending = false

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    if (!e.isInteractive) return started

    try {
      await $.command.register({
        name: 'explorer',
        description: 'Switch between normal mode and explorer mode',
        immediate: true,
      })
      const glyphs = await $.store.get('hasGlyphs')
      await update($, hasGlyphs, () => glyphs === true)
      await forget($)
      await update($, entering, () => [])
      // Start on the tree: a reload may have left a preview up.
      await update($, preview, () => null)
      // The desktop app and VS Code have a file tree of their own.
      if (e.surface === 'terminal' && (await $.store.get('isClosed')) !== true) {
        await show($, TREE_COLUMNS)
        await update($, isOn, () => true)
        void refresh($)
      }
    } catch (error) {
      $.ui.log(`explorer: ${reasonOf(error)}`, { to: 'debug' })
    }

    return started
  })

  on('command.run', { command: 'explorer' }, async $ => {
    if (await isOpen($)) {
      const placed = (await $.ui.panes()).find(pane => pane.id === PANE)?.isPlaced
      if (placed === true) {
        await hide($)
        return { text: 'Normal mode. /explorer brings the explorer back.' }
      }
    }
    const opened = await enter($)

    return { text: opened.isPlaced ? 'Explorer mode. Esc returns to the prompt.' : `Explorer is waiting: ${opened.reason}` }
  })

  // From the prompt, as a leader key: into the explorer, opening it if need be.
  on('ui.key', { component: 'Prompt', key: 'ctrl+x e' }, async $ => {
    await enter($)
    return {}
  })

  on('ui.key', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    const [{ rows, open }, file, at, found] = await Promise.all([
      read($, tree),
      read($, preview),
      read($, cursor),
      read($, search),
    ])
    const step = stepFor({ rows, open, cursor: at.path, search: found, file: file?.path, isPending }, e)
    isPending = step?.isPending === true
    if (step === undefined) return next(e)

    const { search: sought, cursor: path, act } = step
    if (sought !== undefined) await update($, search, () => sought)
    if (path !== undefined) await moveTo($, path)
    if (act?.do === 'scroll') return next({ ...e, action: act.action })
    // Not waited for: a key is held 50 ms at most, and git may take longer.
    if (act !== undefined) {
      void perform($, act).catch(error => $.ui.log(`explorer: ${reasonOf(error)}`, { to: 'debug' }))
    }
    return {}
  })

  // A click moves the cursor. The engine's own focus mark stays off the rows,
  // so there is one highlight, not two.
  on('ui.focus', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (!e.element?.startsWith('open:')) return next(e)
    await moveTo($, e.element.slice('open:'.length))
    return {}
  })

  // Only the rows on show are drawn, so the wheel moves them here.
  on('ui.scroll', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (e.origin.kind !== 'person' || (await read($, preview)) !== null) return next(e)
    const { rows } = await read($, tree)
    await update($, cursor, now => scrolledBy(rows, now, e.by, seen.height))
    return {}
  })

  // The person's own close is remembered, so the next session starts without it.
  on('ui.close', async ($, e, next) => {
    const closed = await next(e)
    if (e.id === PANE && e.origin.kind === 'person') {
      await setMode($, false).catch(() => undefined)
    }
    return closed
  })

  // Claude may have changed files. The tool's own call and answer pass untouched.
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (await isOpen($)) void refresh($)
    return done
  })
  on('tool.call', { tool: ['Read', 'Write', 'Edit', 'NotebookEdit'] }, async ($, e, next) => {
    const file = e.tool === 'NotebookEdit' ? e.notebook_path : e.file_path
    const tone = e.tool === 'Read' ? 'read' : 'write'
    // Never waited for: the tool runs as fast as it does without the explorer.
    const begun = begin($, file, tone).catch(() => undefined)
    let isDone = false
    let isNew = false
    try {
      const ran = await next(e)
      isDone = ran.deny === undefined && ran.isError !== true
      isNew = isDone && e.tool === 'Write' && (ran.result as { type?: unknown } | undefined)?.type === 'create'
      return ran
    } finally {
      void begun
        .then(async path => {
          if (path === undefined) return
          await finish($, path, isNew ? 'new' : tone, isDone)
          const held = await read($, preview)
          if (tone === 'read' || held === null) return
          if (path === held.path || path.startsWith(`${held.path}/`)) await reloadPreview($)
        })
        .catch(error => $.ui.log(`explorer: ${reasonOf(error)}`, { to: 'debug' }))
    }
  })
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const before = isOpen($).then(is => (is ? lookAtGit($) : undefined)).catch(() => undefined)
    const ran = await next(e)
    void before.then(look => (look === undefined ? undefined : afterCommand($, look))).catch(() => undefined)
    return ran
  })

  // A click on a row while it is animated, when it is not a Button.
  on('ui.message', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (!e.element.startsWith('glow:')) return next(e)
    await openRow($, e.element.slice('glow:'.length))
    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Code, Text } = $.ui.resolve(e)
    // Only the terminal animates: elsewhere the lit rows change color alone.
    const Client = e.surface === 'terminal' ? $.ui.resolve(e).Client : undefined
    const { root, rows, open, marks, ignored, branch } = await read($, tree)
    const file = await read($, preview)
    const width = Math.max(12, e.props.bodyColumns)

    if (file !== null) {
      const icon = iconFor(file.path)
      return (
        <Box flexDirection="column">
          <Text color="#ffffff" weight="bold" wrap="truncate-start">
            <Text color={icon.color}>{icon.tag} </Text>
            {file.path}{file.isDiff ? '  changes' : ''}
          </Text>
          <Box gap={1} flexWrap="wrap">
            <Button key="back" plain hotkey="b" label="Back" onPress={() => closePreview($)} />
            <Button key="edit" plain hotkey="e" label="Edit" onPress={() => edit($, root, file.path)} />
            {rows.find(row => row.path === file.path)?.kind !== 'dir' && (
              <Button
                key="changes"
                plain
                hotkey="c"
                label={file.isDiff ? 'Whole file' : 'Changes'}
                onPress={() => openPreview($, root, file.path, !file.isDiff)}
              />
            )}
            <Button key="attach" plain hotkey="a" label="Add to prompt" onPress={() => attach($, file.path)} />
          </Box>
          {file.note !== '' && <Text dimColor>{file.note}</Text>}
          <Box overflowY="scroll" flexDirection="column" paddingRight={1}>
            {file.isDiff && splitDiff(file.text, DIFF_LETTERS).map(part => (
              <Box key={`diff:${part.path}`} flexDirection="column">
                {part.path !== file.path && <Text bold color="#cccccc" wrap="truncate-start">{part.path}</Text>}
                {part.note !== '' && <Text dimColor>{part.note}</Text>}
                {part.source !== '' && <Code source={part.source} path={part.path} format="diff" wrap="truncate-end" />}
              </Box>
            ))}
            {!file.isDiff && file.text !== '' && (
              <Code source={file.text} path={file.path} startLine={1} wrap="truncate-end" />
            )}
          </Box>
        </Box>
      )
    }

    const glyphs = await read($, hasGlyphs)
    const sought = await read($, search)
    const isSought = sought.isTyping || sought.text !== ''
    const held = await read($, cursor)
    // Drawing every row of a big folder on each key falls behind a held key,
    // and the keys then spill into the prompt. So: the rows on show alone.
    const isWindowed = e.surface === 'terminal'
    const { glow, doing, isBusy } = await read($, live)
    const counts = await read($, stats)
    const fresh = await read($, entering)
    if (isWindowed) {
      seen.isFocused = e.props.isFocused
      const others = 4 + (isSought ? 1 : 0) + (branch === '' ? 0 : 1) + (rows.length >= MAX_ROWS ? 1 : 0)
      seen.height = Math.max(1, e.props.scroll.bodyRows - others)
    }
    const { path: here, top } = isWindowed ? cursorAt(rows, held.path, held.top, seen.height) : held
    const shown = isWindowed ? rows.slice(top, top + seen.height) : rows
    const place = rows.findIndex(row => row.path === here) + 1
    const isDirOpen = new Set(open)
    const isIgnored = new Set(ignored)
    const spread = spreadMarks(marks)
    const lit = glowOnRows(glow, new Set(rows.map(row => row.path)))
    const isFresh = new Set(fresh)
    // Rows fade in from the top one down, whichever are on show.
    const order = new Map(shown.filter(row => isFresh.has(row.path)).slice(0, MOST_ANIMATED).map((row, i) => [row.path, i]))
    const rootName = root.split(/[\\/]/).filter(Boolean).at(-1) ?? root

    const draw = (row: Row) => {
      const indent = '  '.repeat(row.depth)
      if (row.kind === 'note') {
        return (
          <Text dimColor italic wrap="truncate-end">
            {indent}  {row.name}
          </Text>
        )
      }

      const isDir = row.kind === 'dir'
      const isHere = isWindowed && e.props.isFocused && row.path === here
      const isDim = isIgnored.has(row.path) || foldersOf(row.path).some(path => isIgnored.has(path))
      const mark = isDim ? undefined : markFor(row.path, marks, spread)
      const color = isDim ? '#6e7681' : mark === undefined ? '#cccccc' : MARK_COLOR[mark]
      const icon = iconFor(row.name)
      const chevron = !isDir ? '  ' : isDirOpen.has(row.path) ? '⌄ ' : '› '
      const picture = isDir
        ? glyphs ? (isDirOpen.has(row.path) ? '\uf07c ' : '\uf07b ') : ''
        : glyphs ? `${icon.glyph} ` : `${icon.tag.padEnd(2)} `
      const count = isDir || isDim ? undefined : counts[row.path]
      const added = count !== undefined && count.added > 0 ? `+${count.added} ` : ''
      const removed = count !== undefined && count.removed > 0 ? `-${count.removed} ` : ''
      // What is left of the row once the mark and the scrollbar have theirs. The counts give way to a long name.
      const whole = width - indent.length - chevron.length - [...picture].length - 4
      const hasCounts = whole - added.length - removed.length >= Math.min([...row.name].length, 12)
      const room = hasCounts ? whole - added.length - removed.length : whole
      const name = fit(row.name, room)
      const pad = Math.max(0, room - [...name].length)
      const lead = [
        { text: indent + chevron, color: '#8c8c8c' },
        { text: picture, color: isDim ? '#6e7681' : isDir ? '#90a4ae' : icon.color },
      ]
      const light = lit.get(row.path)
      const tone = light === undefined ? undefined : TONE_COLOR[light.tone]
      const place = order.get(row.path)

      return (
        <Box key={`row:${row.path}`} justifyContent="space-between" paddingRight={1}>
          {Client !== undefined && (tone !== undefined || place !== undefined) ? (
            <Client
              key={`glow:${row.path}`}
              module="./glow.tsx"
              props={{
                lead, name, color, pad, isHere,
                mode: light === undefined ? 'enter' : light.isLeaving ? 'leaving' : 'live',
                tone: tone ?? color,
                order: place ?? 0,
              } satisfies GlowProps}
            />
          ) : (
            <Button key={`open:${row.path}`} plain onPress={() => openRow($, row.path)}>
              {lead.map(part => <Text inverse={isHere} color={part.color}>{part.text}</Text>)}
              <Text inverse={isHere} color={tone ?? color}>{name + ' '.repeat(pad)}</Text>
            </Button>
          )}
          <Box>
            {hasCounts && added !== '' && <Text color="#73c991">{added}</Text>}
            {hasCounts && removed !== '' && <Text color="#c74e39">{removed}</Text>}
            <Text color={color}>{mark === undefined ? ' ' : isDir ? '•' : mark}</Text>
          </Box>
        </Box>
      )
    }

    return (
      <Box flexDirection="column">
        <Text color="#9d9d9d">EXPLORER</Text>
        <Box justifyContent="space-between" paddingRight={1}>
          <Text color="#cccccc" weight="bold" wrap="truncate-end">
            {fit(rootName.toUpperCase(), Math.max(4, width - 12))}
          </Text>
          {isWindowed && rows.length > seen.height && <Text dimColor>{place}/{rows.length}</Text>}
        </Box>
        <Box overflowY="scroll" flexDirection="column">
          {rows.length === 0 && <Text dimColor>{root === '' ? 'Loading…' : 'This folder is empty.'}</Text>}
          {shown.map(draw)}
          {rows.length >= MAX_ROWS && <Text dimColor>Close a folder to see more.</Text>}
        </Box>
        {isSought && (
          <Text color="#e2c08d" wrap="truncate-start">
            /{sought.text}{sought.isTyping ? '▏' : ''}
          </Text>
        )}
        {branch !== '' && (
          <Text color="#4daafc" wrap="truncate-end">
            {glyphs ? '\ue725' : '⎇'} {branch}
          </Text>
        )}
        {Client !== undefined && doing !== '' ? (
          <Client
            key="doing"
            module="./spinner.tsx"
            props={{ text: doing, isBusy, color: isBusy ? '#ffb454' : '#73c991' } satisfies SpinnerProps}
          />
        ) : (
          <Text dimColor wrap="truncate-end">jk hl move  d diff  / find  q quit</Text>
        )}
        <Box gap={1}>
          <Button key="refresh" plain hotkey="r" label="Refresh" onPress={() => refresh($)} />
          <Button
            key="collapse"
            plain
            hotkey="c"
            label="Collapse"
            onPress={async () => {
              for (const folder of open) claim(folder)
              await update($, tree, now => ({ ...now, open: [] }))
              await refresh($)
            }}
          />
          <Button
            key="icons"
            plain
            hotkey="i"
            label="Icons"
            onPress={async () => {
              await update($, hasGlyphs, is => !is)
              await $.store.set('hasGlyphs', await read($, hasGlyphs))
            }}
          />
        </Box>
      </Box>
    )
  })

  // The extension's bordered prompt. The engine's own row stays inside it.
  on('ui.render', { component: 'UserMessage', surface: 'terminal' }, async ($, e, next) => {
    if (e.props.isExpanded || e.props.origin.kind !== 'composer' || !(await read($, isOn))) return next(e)
    const { Box } = $.ui.resolve(e)

    return (
      <Box borderStyle="round" borderColor="#3c3c3c" flexDirection="column" marginTop={1}>
        {/* The engine's row opens with a blank line, which belongs outside the border. */}
        <Box flexDirection="column" marginTop={-1}>
          {await next(e)}
        </Box>
      </Box>
    )
  })
}
