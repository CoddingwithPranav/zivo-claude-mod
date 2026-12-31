import type { PageInfo } from '../types'

/** What the MCP server of this mod is called in its manifest, and so how its tools are spelled. */
export const SERVER = 'zivo'
export const TOOL_PREFIX = `mcp__plugin_browser-view_${SERVER}__`
/** The claude.ai connector of the same browser on the remote server, kept from the CLI by `hideRemoteBrowser`. */
export const REMOTE_PREFIX = 'mcp__claude_ai_Agentic_Browser__'

/** The app-only tools of Zivo's in-chat live view: never Claude's own doing. */
const QUIET = /^live_/

export const isBrowserTool = (tool: string): boolean => tool.startsWith(TOOL_PREFIX) && !QUIET.test(tool.slice(TOOL_PREFIX.length))

/** The session's tools less the remote browser's, which would act where the pane cannot see. */
export const withoutRemote = <T extends { name: string }>(tools: readonly T[]): T[] => tools.filter(tool => !tool.name.startsWith(REMOTE_PREFIX))

export const toolOf = (tool: string): string => tool.slice(TOOL_PREFIX.length)

type Args = Readonly<Record<string, unknown>>

const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)

/** A string cut to `most` characters (by code point, so an emoji is never split), with an ellipsis. */
export const clip = (text: string, most: number): string => {
  const chars = [...text.replace(/\s+/g, ' ').trim()]
  return chars.length <= most ? chars.join('') : `${chars.slice(0, Math.max(0, most - 1)).join('')}…`
}

/** `https://github.com/login?x=1` as `github.com/login`: what a person reads in an address. */
export const shortUrl = (url: string): string => {
  try {
    const at = new URL(url)
    if (at.protocol === 'about:') return url
    const path = at.pathname === '/' ? '' : at.pathname
    return `${at.host.replace(/^www\./, '')}${path}`
  } catch {
    return url
  }
}

export const isSecure = (url: string): boolean => url.startsWith('https://')

/** Typed text, shown or masked. Masked shows only how long it was. */
export const typed = (text: string, show: boolean): string =>
  show ? `"${clip(text, 40)}"` : `${'•'.repeat(Math.min(8, Math.max(1, [...text].length)))} (${[...text].length} chars)`

/** An element as a person reads it: the snapshot's `button "Sign in"` for a ref, else the selector. */
const element = (target: unknown, refs: ReadonlyMap<string, string>): string => {
  const t = str(target).trim()
  if (t === '') return ''
  const label = refs.get(t)
  return label === undefined ? clip(t, 40) : `${clip(label, 44)} (${t})`
}

/** One line for a browser call: what Claude is doing, in plain words. */
export const summarize = (tool: string, args: Args, refs: ReadonlyMap<string, string>, showTyped: boolean): string => {
  const on = element(args['target'], refs)
  const into = on === '' ? '' : ` into ${on}`
  switch (tool) {
    case 'browse':
      return `open ${clip(shortUrl(str(args['url'])), 60)}${args['new_tab'] === true ? ' in a new tab' : ''}`
    case 'click': {
      const x = num(args['x'])
      const y = num(args['y'])
      const how = args['double'] === true ? 'double-click' : str(args['button']) === 'right' ? 'right-click' : 'click'
      return on !== '' ? `${how} ${on}` : x !== undefined && y !== undefined ? `${how} at ${Math.round(x)},${Math.round(y)}` : how
    }
    case 'fill':
      return `type ${typed(str(args['text']), showTyped)}${into}${args['submit'] === true ? ' and submit' : ''}`
    case 'fill_secret':
      return `type the saved secret «${clip(str(args['name']), 30)}»${into}`
    case 'fill_code':
      return `type a 2FA code from «${clip(str(args['name']), 30)}»${into}`
    case 'press':
      return `press ${clip(str(args['key']), 20)}${on === '' ? '' : ` on ${on}`}`
    case 'select_option':
      return `choose "${clip(str(args['option']), 30)}" in ${on}`
    case 'hover':
      return `point at ${on}`
    case 'scroll':
      return `scroll ${str(args['direction']) || 'down'}${on === '' ? '' : ` in ${on}`}`
    case 'drag':
      return 'drag on the page'
    case 'upload':
      return `upload ${clip(str(args['filename']) || 'a file', 30)}${into}`
    case 'snapshot':
      return str(args['find']) === '' ? 'read the page' : `look for "${clip(str(args['find']), 30)}"`
    case 'read_text':
      return 'read the text'
    case 'screenshot':
      return 'take a screenshot'
    case 'evaluate':
      return 'run a script in the page'
    case 'api_get':
      return `call GET ${clip(shortUrl(str(args['url'])), 50)}`
    case 'api_send':
      return `call ${str(args['method']) || 'POST'} ${clip(shortUrl(str(args['url'])), 50)}`
    case 'wait_for':
      return str(args['text']) !== '' ? `wait for "${clip(str(args['text']), 30)}"` : 'wait'
    case 'history':
      return `go ${str(args['action']) || 'back'}`
    case 'tabs':
      return `${str(args['action']) || 'list'} tabs${str(args['tab']) === '' ? '' : ` (${str(args['tab'])})`}`
    case 'profiles':
      return `${str(args['action'])} profile${str(args['name']) === '' ? 's' : ` ${str(args['name'])}`}`
    case 'dialog':
      return `${str(args['action'])} the dialog`
    case 'live_view':
      return 'hand the browser to you (live view)'
    default:
      return tool.replace(/_/g, ' ')
  }
}

/**
 * The page a reply is about: Zivo starts each one that shows a page with `[t2] Title - https://…`.
 * The title may hold ` - ` itself, so the address is what follows the last one.
 */
export const pageOf = (text: string): Pick<PageInfo, 'tab' | 'title' | 'url'> | null => {
  const first = text.split('\n', 1)[0] ?? ''
  const found = /^\[(t\d+)\] (.*)$/.exec(first)
  if (found === null) return null
  const rest = found[2] ?? ''
  const cut = rest.lastIndexOf(' - ')
  if (cut < 0) return { tab: found[1] ?? '', title: '', url: rest.trim() }
  return { tab: found[1] ?? '', title: rest.slice(0, cut).trim(), url: rest.slice(cut + 3).trim() }
}

/** How many tabs a `tabs` listing shows (`* t1  Title - url` a line). */
export const tabsIn = (text: string): number => text.split('\n').filter(line => /^[* ] t\d+\b/.test(line)).length

/** Refs and what they are, from a snapshot in a reply: `- button "Sign in" [ref=e14]`. */
export const refsIn = (text: string): Map<string, string> | null => {
  const found = new Map<string, string>()
  for (const match of text.matchAll(/([a-z][\w-]*)(?: "((?:[^"\\]|\\.){0,80})")?[^\n[]*\[ref=(e\d+)\]/g)) {
    const role = match[1] ?? ''
    const name = match[2] ?? ''
    found.set(match[3] ?? '', name === '' ? role : `${role} "${name}"`)
  }
  return found.size === 0 ? null : found
}
