import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { PageInfo, Picture, Render, Screen, Service, Step } from '../types'
import {
  SERVER, clip, isBrowserTool, isSecure, pageOf, refsIn, shortUrl, summarize, tabsIn, toolOf, withoutRemote,
} from './activity'
import { MAIN_PORT, openControl } from './control'
import { startWatcher, stopWatcher, tell } from './feed'
import type { WatchEvent } from './feed'
import { DEFAULT_CELL, fit, pixelsFor } from './fit'
import type { Cell } from './fit'
import { INSTALL_HINT, START_HINT, ensure, firefoxVersion, hasDisplayTools } from './service'
import type { SpinnerProps } from './spinner'

const PANE = 'browser'
const TITLE = 'Browser'
const PLUGIN = 'browser-view'
/** How the engine names this mod's own MCP server at `mcp.connect`. */
const MCP_NAME = `plugin:${PLUGIN}:${SERVER}`
const WIDTH = 82 // columns asked for: a dock stops at 45% of the terminal anyway
const INLINE_ROWS = 22
const MOST_STEPS = 40
const SHOWN_STEPS = 3
// Rows the pane draws around the picture: three of header, the doing line, the steps, the footer.
const CHROME_ROWS = 3 + 1 + SHOWN_STEPS + 1

const LIVE = '#f14c4c'
const DIM = '#6e7681'
const ACCENT = '#d97757' // Claude orange, as the watcher's click ring
const OK = '#73c991'
const BUSY = '#ffb454'
const WARN = '#cca700'

const EMPTY_PAGE: PageInfo = { tab: '', title: '', url: '', profile: '', tabs: 0 }
const NO_SCREEN: Screen = { state: 'idle', reason: '', width: 0, height: 0, name: '', port: 0, isBlank: true, at: 0 }

// Change a tag when its value's fields change: it declines what an earlier version stored.
const steps = atom({ plugin: 'browser-view', key: 'steps' } as const, [] as Step[], { shape: 'steps-1' })
const page = atom({ plugin: 'browser-view', key: 'page' } as const, EMPTY_PAGE, { shape: 'page-1' })
const service = atom({ plugin: 'browser-view', key: 'service' } as const, { state: 'checking', detail: '', version: '' } as Service, {
  shape: 'service-1',
})
const screen = atom({ plugin: 'browser-view', key: 'screen' } as const, NO_SCREEN, { shape: 'screen-1' })
const picture = atom({ plugin: 'browser-view', key: 'picture' } as const, null as Picture | null, { shape: 'picture-1' })
const browser = atom({ plugin: 'browser-view', key: 'browser' } as const, 'Firefox')

type Options = {
  zivoDir: string
  port: number
  autoStart: boolean
  autoOpen: boolean
  fps: number
  render: 'auto' | Render
  showTypedText: boolean
  hideRemoteBrowser: boolean
}

const optionsOf = (raw: Readonly<Record<string, unknown>> | undefined): Options => {
  const value = raw ?? {}
  const text = (key: string, fallback: string) => (typeof value[key] === 'string' && value[key] !== '' ? (value[key] as string) : fallback)
  const flag = (key: string, fallback: boolean) => (typeof value[key] === 'boolean' ? (value[key] as boolean) : fallback)
  const number = (key: string, fallback: number) => (typeof value[key] === 'number' && Number.isFinite(value[key]) ? (value[key] as number) : fallback)
  const render = text('render', 'auto')
  return {
    zivoDir: text('zivoDir', '~/Documents/zivo-connectors'),
    port: Math.round(number('port', 8765)),
    autoStart: flag('autoStart', true),
    autoOpen: flag('autoOpen', true),
    fps: Math.max(1, Math.min(15, number('fps', 10))),
    render: render === 'file' || render === 'png' || render === 'cells' ? render : 'auto',
    showTypedText: flag('showTypedText', false),
    hideRemoteBrowser: flag('hideRemoteBrowser', true),
  }
}

/** The pane's own memory, outside `$.state`: what was drawn last, so a frame is a blit and not a redraw. */
const live = {
  /** The newest picture the watcher sent; the render draws it, a blit replaces it. */
  latest: null as WatchEvent | null,
  /** The box the picture was last drawn in, to tell the watcher how big a PNG or how many cells to make. */
  box: { columns: 0, rows: 0, render: 'file' as Render },
  render: 'file' as Render,
  cell: DEFAULT_CELL as Cell,
  refs: new Map<string, string>(),
  isAutoOpened: false,
  /** The person closed the pane: it stays closed until they ask for it, Claude's calls or not. */
  isClosedByPerson: false,
  restarts: 0,
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** How this terminal can show a picture: a raw file read by kitty or Ghostty, PNG bytes through tmux, or cells. */
const renderFor = async ($: EngineInterface, wanted: Options['render']): Promise<Render> => {
  if (wanted !== 'auto') return wanted
  const program = ((await $.env.get('TERM_PROGRAM')) ?? '').toLowerCase()
  const term = ((await $.env.get('TERM')) ?? '').toLowerCase()
  if ((await $.env.get('TMUX')) !== undefined) {
    // tmux passes pictures on only with allow-passthrough, and then only as bytes.
    const ran = await $.process.run(['tmux', 'show', '-gv', 'allow-passthrough'], { timeoutMs: 3000 }).catch(() => null)
    return ran !== null && /^(on|all)$/.test(ran.stdout.trim()) ? 'png' : 'cells'
  }
  if (program.includes('ghostty') || program.includes('kitty') || term.includes('ghostty') || term.includes('kitty')) return 'file'
  if (program.includes('iterm')) return 'png'
  return 'cells'
}

const cellOf = async ($: EngineInterface): Promise<Cell> => {
  try {
    const state = await $.state.get({ plugin: 'engine', key: 'cellPixels' })
    const value = 'value' in state ? (state.value as Cell | undefined) : undefined
    return value !== undefined && value.width > 0 && value.height > 0 ? value : DEFAULT_CELL
  } catch {
    return DEFAULT_CELL
  }
}

const isPaneOpen = async ($: EngineInterface): Promise<boolean> => (await $.ui.panes()).some(pane => pane.id === PANE)

// -- the watcher ----------------------------------------------------------------------------

const onWatch = async ($: EngineInterface, event: WatchEvent): Promise<void> => {
  const now = await $.clock.now()
  switch (event.type) {
    case 'hello':
      live.restarts = 0
      await update($, screen, (was): Screen => ({
        ...was, state: 'live', reason: '', width: event.width, height: event.height, name: event.name, port: event.port, at: now,
      }))
      return
    case 'down': {
      const hasTools = await hasDisplayTools($)
      await update($, screen, (was): Screen => ({
        ...was,
        state: hasTools ? 'down' : 'missing',
        reason: hasTools ? event.reason : `Xvfb and x11vnc are not installed, so Zivo runs without a screen. Install: ${INSTALL_HINT}`,
        port: event.port,
      }))
      return
    }
    case 'error':
      $.ui.log(`browser-view watcher: ${event.reason}`, { to: 'debug' })
      return
    case 'exited':
      await update($, screen, (was): Screen => ({ ...was, state: 'down', reason: event.reason }))
      // Back again unless it keeps failing (python missing, a crash at start).
      if ((await isPaneOpen($)) && live.restarts < 5) {
        live.restarts += 1
        await $.clock.sleep(1000 * live.restarts)
        await watch($).catch(() => undefined)
      }
      return
    default:
      await showPicture($, event, now)
  }
}

/** A new picture: a blit when it fits what is drawn, else a redraw at its new shape. */
const showPicture = async ($: EngineInterface, event: WatchEvent, now: number): Promise<void> => {
  if (event.type !== 'frame' && event.type !== 'png' && event.type !== 'cells') return
  live.latest = event
  const render: Render = event.type === 'frame' ? 'file' : event.type
  const width = event.type === 'cells' ? event.cols : event.width
  const height = event.type === 'cells' ? event.rows : event.height
  const drawn = await read($, picture)
  const wasBlank = (await read($, screen)).isBlank
  if (wasBlank !== event.blank || now - (await read($, screen)).at > 1000) {
    await update($, screen, (was): Screen => ({ ...was, state: 'live', isBlank: event.blank, at: now }))
  }
  if (drawn === null || drawn.render !== render || drawn.width !== width || drawn.height !== height || event.blank !== wasBlank) {
    await update($, picture, (): Picture => ({ render, width, height, columns: live.box.columns, rows: live.box.rows }))
    return
  }
  if (event.blank) return
  const done = await (event.type === 'cells'
    ? $.ui.blit({ requestId: PANE, key: 'view', cells: event.data })
    : $.ui.blit({ requestId: PANE, key: 'view', source: sourceOf(event) }))
  if (done !== undefined && typeof done === 'object' && 'deny' in done && done.deny !== undefined) {
    // Not what is mounted (a resize on its way): draw it again instead.
    await update($, picture, (): Picture => ({ render, width, height, columns: 0, rows: 0 }))
  }
}

const sourceOf = (event: Extract<WatchEvent, { type: 'frame' | 'png' }>) =>
  event.type === 'frame'
    ? { file: event.path, format: 'rgb' as const, width: event.width, height: event.height, generation: event.gen }
    : { png: event.data }

const watch = async ($: EngineInterface): Promise<void> => {
  const options = optionsOf(registered)
  const env = await $.process.hookEnv()
  const root = env['CLAUDE_PLUGIN_ROOT'] ?? ''
  live.render = await renderFor($, options.render)
  live.cell = await cellOf($)
  await update($, screen, (was): Screen => ({ ...was, state: was.state === 'live' ? 'live' : 'connecting' }))
  await startWatcher($, ['python3', '-I', `${root}/hooks/watch.py`, '--fps', String(options.fps)], event => onWatch($, event))
  await tellSize($)
  const { profile } = await read($, page)
  if (profile !== '') await tell($, { profile })
}

/** The watcher makes PNGs and cells at the pane's size; a raw file the terminal scales itself. */
const tellSize = async ($: EngineInterface): Promise<void> => {
  const { columns, rows } = live.box
  if (columns <= 0 || rows <= 0) return
  if (live.render === 'png') await tell($, { mode: 'png', ...pixelsFor({ columns, rows }, live.cell) })
  else if (live.render === 'cells') await tell($, { mode: 'cells', cols: columns, rows })
  else await tell($, { mode: 'file' })
}

// -- the pane ------------------------------------------------------------------------------------

const open = async ($: EngineInterface, isAsked: boolean) => {
  const opened = await $.ui.open({ id: PANE, title: TITLE, columns: WIDTH, rows: INLINE_ROWS })
  if (isAsked) {
    live.isAutoOpened = false
    live.isClosedByPerson = false
  }
  void watch($).catch(error => $.ui.log(`browser-view: ${reasonOf(error)}`, { to: 'debug' }))
  return opened
}

/** The VNC port of a profile's screen: the watcher reads it from that profile's Firefox. */
const portOf = async ($: EngineInterface, profile: string): Promise<number | undefined> => {
  const root = (await $.process.hookEnv())['CLAUDE_PLUGIN_ROOT'] ?? ''
  const ran = await $.process.run(['python3', '-I', `${root}/hooks/watch.py`, '--port-of', profile], { timeoutMs: 5000 }).catch(() => null)
  const port = ran !== null && ran.exitCode === 0 ? Number.parseInt(ran.stdout.trim(), 10) : Number.NaN
  return Number.isInteger(port) && port > 0 ? port : undefined
}

/** `/browser control [profile]`: TigerVNC on the screen the pane shows, or on that profile's. */
const control = async ($: EngineInterface, profile: string): Promise<string> => {
  const inUse = (await read($, page)).profile
  let port: number
  if (profile !== '') {
    const found = await portOf($, profile)
    // The profile in use draws on the main screen; one opened alongside has a screen of its own.
    if (found === undefined && profile !== inUse) {
      return `Profile ${profile} has no screen open. Claude opens one with profiles(action="open", name="${profile}").`
    }
    port = found ?? MAIN_PORT
  } else {
    const watched = (await read($, screen)).port
    port = watched > 0 ? watched : MAIN_PORT
  }
  const done = await openControl($, port)
  const where = `screen :${99 + port - MAIN_PORT} (VNC ${port})`
  if (done.state === 'failed') return `Could not open the controls for ${where}: ${done.detail}`
  const lead = done.state === 'already'
    ? `TigerVNC is already open on ${where}: switch to its window.`
    : `TigerVNC is opening on ${where}. Click, type and paste there; Claude's own calls still go through Zivo.`
  return [lead, 'Copying from the browser reaches your clipboard about 15 s after the window opens. Close the window when you are done.', done.note]
    .filter(part => part !== '')
    .join('\n')
}

const close = async ($: EngineInterface): Promise<void> => {
  await $.ui.close({ id: PANE })
  await stopWatcher($)
}

let registered: Readonly<Record<string, unknown>> | undefined

export const register: Register = (on, options) => {
  registered = options as Readonly<Record<string, unknown>> | undefined
  const settings = optionsOf(registered)

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'browser', description: 'Watch Zivo Browser live beside the chat: /browser [on|off|status|control [profile]]' })
    void (async () => {
      await update($, browser, () => 'Firefox')
      const version = await firefoxVersion($)
      await update($, browser, () => version)
    })().catch(() => undefined)
    return next(e)
  })

  // Zivo has to be up before Claude Code connects to it: start it here, inside the connect.
  on('mcp.connect', async ($, e, next) => {
    if (e.server === MCP_NAME || e.server === SERVER) {
      await update($, service, (was): Service => ({ ...was, state: 'starting', detail: '' }))
      const ensured = await ensure($, settings).catch(error => ({ state: 'down' as const, detail: reasonOf(error), version: '' }))
      await update($, service, () => ensured)
    }
    return next(e)
  }).catch(($, e, next) => next(e)) // a fault of the pane never stands between Claude and the browser

  on('command.run', { command: 'browser' }, async ($, e) => {
    const [first = '', ...rest] = e.args.trim().split(/\s+/)
    const word = first.toLowerCase()
    if (word === 'control') return { text: await control($, rest.join(' ')) }
    if (word === 'off' || (word === '' && (await isPaneOpen($)))) {
      await close($)
      return { text: 'Browser pane closed. /browser opens it again.' }
    }
    if (word === 'status') {
      const s = await read($, service)
      const v = await read($, screen)
      const p = await read($, page)
      return {
        text: [
          `Zivo Browser: ${s.state}${s.version ? ` ${s.version}` : ''}${s.detail ? ` (${s.detail})` : ''}`,
          `Screen: ${v.state}${v.port ? ` on VNC ${v.port}` : ''}${v.reason ? ` (${v.reason})` : ''}`,
          `Picture: ${live.render}${v.width ? `, ${v.width}×${v.height}` : ''}`,
          `Page: ${p.url === '' ? 'none yet' : `${p.tab} ${p.url}`}`,
        ].join('\n'),
      }
    }
    if (word !== '' && word !== 'on') return { text: 'Usage: /browser, /browser on, /browser off, /browser status, /browser control [profile]' }
    // Make sure the service runs: the person may have stopped it since the session began.
    const s = await read($, service)
    if (s.state !== 'up') {
      void (async () => {
        await update($, service, (was): Service => ({ ...was, state: 'starting' }))
        const ensured = await ensure($, settings)
        await update($, service, () => ensured)
      })().catch(() => undefined)
    }
    const opened = await open($, true)
    return { text: opened.isPlaced ? 'Watching the browser. It is view only: Claude drives, you watch. /browser control opens it in TigerVNC for you to use.' : `Browser pane is waiting: ${opened.reason}` }
  })

  // Claude's hands on the browser: listed as they happen, the page they land on read from the reply.
  on('tool.call', async ($, e, next) => {
    if (!isBrowserTool(e.tool)) return next(e)
    const tool = toolOf(e.tool)
    const args = e as unknown as Readonly<Record<string, unknown>>
    const started = await $.clock.now()
    const step: Step = { id: e.tool_use_id, tool, summary: summarize(tool, args, live.refs, settings.showTypedText), phase: 'running', at: started, ms: 0 }
    await update($, steps, list => [...list, step].slice(-MOST_STEPS))
    if (settings.autoOpen && !live.isClosedByPerson && !(await isPaneOpen($))) {
      live.isAutoOpened = true
      void open($, false).catch(() => undefined)
    }
    if (typeof args['profile'] === 'string' && args['profile'] !== '') void tell($, { profile: args['profile'] })
    if (tool === 'profiles' && args['action'] === 'use' && typeof args['name'] === 'string') void tell($, { profile: args['name'] })
    if (tool === 'click' && typeof args['x'] === 'number' && typeof args['y'] === 'number') {
      void tell($, { mark: { x: args['x'], y: args['y'] } })
    }
    $.ui.status(`🌐 Claude › ${clip(step.summary, 60)}`)

    const ran = await next(e)

    const finished = await $.clock.now()
    const isError = ran.deny !== undefined || ran.isError === true
    await update($, steps, list =>
      list.map(one => (one.id === step.id ? { ...one, phase: isError ? 'error' : 'ok', ms: finished - started } : one)),
    )
    const text = typeof ran.text === 'string' ? ran.text : ''
    const landed = pageOf(text)
    if (landed !== null) {
      const profile = typeof args['profile'] === 'string' ? args['profile'] : undefined
      await update($, page, was => ({ ...was, ...landed, profile: profile ?? was.profile }))
    }
    if (tool === 'tabs') {
      const count = tabsIn(text)
      if (count > 0) await update($, page, was => ({ ...was, tabs: count }))
    }
    if (tool === 'profiles' && args['action'] === 'use' && !isError && typeof args['name'] === 'string') {
      const name = args['name']
      await update($, page, was => ({ ...was, profile: name }))
    }
    const refs = refsIn(text)
    if (refs !== null) live.refs = refs
    $.ui.status(undefined)
    return ran
  }).catch(($, e, next) => next(e)) // a fault of the pane never stands between Claude and the browser

  // The same browser on the remote server, through claude.ai, would act where this pane cannot see.
  on('tool.list', async ($, e, next) => {
    const listed = await next(e)
    if (!settings.hideRemoteBrowser || !('value' in listed) || listed.value === undefined) return listed
    return { ...listed, value: withoutRemote(listed.value) }
  }).catch(($, e, next) => next(e)) // a fault of the pane never stands between Claude and the browser

  on('ui.close', async ($, e, next) => {
    const closed = await next(e)
    if (e.id === PANE) {
      if (e.origin.kind === 'person') live.isClosedByPerson = true
      await stopWatcher($)
    }
    return closed
  }).catch(($, e, next) => next(e)) // a fault of the pane never stands between Claude and the browser

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text, Image } = elements
    // Only the terminal draws character cells, and only some surfaces run a Client module.
    const Raster = 'Raster' in elements ? elements.Raster : undefined
    const Client = 'Client' in elements ? elements.Client : undefined
    const width = Math.max(20, e.props.bodyColumns)
    const room = Math.max(6, e.props.scroll.bodyRows)
    const s = await read($, service)
    const v = await read($, screen)
    const p = await read($, page)
    const list = await read($, steps)
    const name = await read($, browser)
    const drawn = await read($, picture)
    const line = (text: string) => clip(text, width)

    // header
    const isLive = s.state === 'up' && v.state === 'live'
    const badge = isLive ? (v.isBlank ? '◌ IDLE' : '● LIVE') : s.state === 'starting' || v.state === 'connecting' ? '◌ STARTING' : '○ OFF'
    const badgeColor = isLive ? (v.isBlank ? DIM : LIVE) : WARN
    const where = [
      p.profile === '' ? 'profile in use' : `profile ${p.profile}`,
      p.tab === '' ? '' : p.tabs > 0 ? `tab ${p.tab} of ${p.tabs}` : `tab ${p.tab}`,
      v.port > 0 ? `screen :${99 + v.port - 5900}` : '',
    ].filter(part => part !== '')
    const address = p.url === '' ? 'No page yet' : `${isSecure(p.url) ? '🔒 ' : ''}${shortUrl(p.url)}`

    // the picture's box
    const pictureRows = Math.max(3, room - CHROME_ROWS)
    const box = fit(v.width, v.height, width, pictureRows, live.cell)
    const render = live.render
    if (box.columns !== live.box.columns || box.rows !== live.box.rows || render !== live.box.render) {
      live.box = { ...box, render }
      void tellSize($).catch(() => undefined)
    }
    const message = (text: string, color: string = DIM, hint = '') => (
      <Box flexDirection="column" height={pictureRows} width={width} justifyContent="center" alignItems="center">
        <Text color={color} wrap="truncate-end">{line(text)}</Text>
        {hint !== '' && <Text dimColor wrap="truncate-end">{line(hint)}</Text>}
      </Box>
    )
    const frame = live.latest
    let view
    if (s.state === 'checking' || s.state === 'starting') view = message('Starting Zivo Browser…', BUSY)
    else if (s.state === 'down' || s.state === 'off') view = message('Zivo Browser is not running.', WARN, s.detail || START_HINT)
    else if (v.state === 'missing') view = message('No screen to watch.', WARN, INSTALL_HINT)
    else if (v.state === 'down') view = message('Reconnecting to the browser screen…', WARN, clip(v.reason, width))
    else if (v.state !== 'live' || frame === null || drawn === null) view = message('Waiting for the first frame…', BUSY)
    else if (v.isBlank) view = message('No browser window yet.', DIM, 'It opens on Claude’s next browser call, and closes itself after 15 idle minutes.')
    else if (frame.type === 'cells' && Raster !== undefined) {
      view = frame.cols === box.columns && frame.rows === box.rows
        ? <Raster key="view" columns={frame.cols} rows={frame.rows} cells={frame.data} />
        : message('Resizing…')
    } else if ((frame.type === 'frame' || frame.type === 'png') && Image !== undefined) {
      view = <Image key="view" source={sourceOf(frame)} columns={box.columns} rows={box.rows} alt="The browser, live (this terminal cannot draw pictures: /browser status)" />
    } else view = message('This surface cannot draw the picture.', WARN)

    // what Claude is doing
    const running = list.findLast(step => step.phase === 'running')
    const done = list.filter(step => step.phase !== 'running').slice(-SHOWN_STEPS).reverse()
    const clock = (at: number) => new Date(at).toTimeString().slice(0, 8)
    const doing = running !== undefined ? `Claude › ${running.summary}` : done.length > 0 ? 'Claude is not using the browser right now' : 'Waiting for Claude to use the browser'
    const pictureLine = v.width > 0 ? `${v.width}×${v.height}` : ''

    return (
      <Box flexDirection="column" width={width}>
        <Box gap={1}>
          <Text color={badgeColor} bold wrap="truncate-end">{badge}</Text>
          <Text wrap="truncate-end">{line(`Zivo Browser · ${name}`)}</Text>
        </Box>
        <Text dimColor wrap="truncate-end">{line(where.join(' · '))}</Text>
        <Box gap={1}>
          <Text color={p.url === '' ? DIM : ACCENT} wrap="truncate-end">{line(address)}</Text>
          {p.title !== '' && <Text dimColor wrap="truncate-end">{line(`— ${p.title}`)}</Text>}
        </Box>
        {view}
        {Client !== undefined ? (
          <Client key="doing" module="./spinner.tsx" props={{ text: line(doing), isBusy: running !== undefined, color: running !== undefined ? BUSY : OK } satisfies SpinnerProps} />
        ) : (
          <Text color={running !== undefined ? BUSY : OK} wrap="truncate-end">{line(doing)}</Text>
        )}
        {done.map(step => (
          <Text key={step.id} dimColor={step.phase === 'ok'} color={step.phase === 'error' ? LIVE : undefined} wrap="truncate-end">
            {line(`  ${clock(step.at)} ${step.phase === 'error' ? '✗' : '✓'} ${step.summary}${step.ms >= 1000 ? ` · ${(step.ms / 1000).toFixed(1)}s` : ''}`)}
          </Text>
        ))}
        <Text color={DIM} wrap="truncate-end">
          {line(['view only', isLive && !v.isBlank ? `${settings.fps} fps` : '', pictureLine, render === 'file' ? '' : render, '/browser off'].filter(part => part !== '').join(' · '))}
        </Text>
      </Box>
    )
  })
}
