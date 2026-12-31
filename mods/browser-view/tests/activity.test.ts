import { describe, expect, test } from 'claude-code/testing'

import { clip, isBrowserTool, pageOf, refsIn, shortUrl, summarize, tabsIn, toolOf, withoutRemote } from '../hooks/activity'
import { newestFirst } from '../hooks/feed'
import { fit, pixelsFor } from '../hooks/fit'

const refs = new Map([['e12', 'textbox "Email"'], ['e14', 'button "Sign in"']])

describe('what the pane says Claude does', () => {
  test('a click on a ref names the element', () => {
    expect(summarize('click', { target: 'e14' }, refs, false)).toBe('click button "Sign in" (e14)')
  })

  test('a click at a point gives the point', () => {
    expect(summarize('click', { x: 412.4, y: 230.6 }, refs, false)).toBe('click at 412,231')
  })

  test('typed text is masked by default, only its length shows', () => {
    const line = summarize('fill', { target: 'e12', text: 'hunter2' }, refs, false)
    expect(line).toBe('type ••••••• (7 chars) into textbox "Email" (e12)')
    expect(line.includes('hunter2')).toBe(false)
  })

  test('typed text shows when the option says so', () => {
    expect(summarize('fill', { target: 'e12', text: 'zivo', submit: true }, refs, true)).toBe('type "zivo" into textbox "Email" (e12) and submit')
  })

  test('a saved secret is named, never typed out', () => {
    expect(summarize('fill_secret', { target: 'e12', name: 'github' }, refs, true)).toBe('type the saved secret «github» into textbox "Email" (e12)')
  })

  test('browse shows the address short', () => {
    expect(summarize('browse', { url: 'https://www.github.com/login?return=1' }, refs, false)).toBe('open github.com/login')
  })

  test('an unknown tool reads as its name', () => {
    expect(summarize('site_action', {}, refs, false)).toBe('site action')
  })
})

describe('reading Zivo replies', () => {
  test('the page header, with " - " inside the title', () => {
    expect(pageOf('[t2] Sign in - GitHub - https://github.com/login\n- textbox')).toEqual({
      tab: 't2', title: 'Sign in - GitHub', url: 'https://github.com/login',
    })
  })

  test('a reply that is no page', () => {
    expect(pageOf('No tabs open. browse opens one.')).toBe(null)
  })

  test('refs from a snapshot', () => {
    const found = refsIn('- textbox "Email" [ref=e12]\n- button "Sign in" [ref=e14]\n- link [ref=e3]')
    expect(found?.get('e12')).toBe('textbox "Email"')
    expect(found?.get('e14')).toBe('button "Sign in"')
    expect(found?.get('e3')).toBe('link')
  })

  test('tabs in a listing', () => {
    expect(tabsIn('* t1  Home - https://a.test\n  t2 [work]  Mail - https://b.test')).toBe(2)
  })

  test('only this mod’s own browser tools count, not the live view’s app tools', () => {
    expect(isBrowserTool('mcp__plugin_browser-view_zivo__click')).toBe(true)
    expect(isBrowserTool('mcp__plugin_browser-view_zivo__live_frame')).toBe(false)
    expect(isBrowserTool('mcp__claude_ai_Agentic_Browser__click')).toBe(false)
    expect(toolOf('mcp__plugin_browser-view_zivo__fill_secret')).toBe('fill_secret')
  })

  test('the remote browser’s tools are kept from Claude, every other tool stays', () => {
    const tools = [
      { name: 'mcp__claude_ai_Agentic_Browser__browse' },
      { name: 'mcp__plugin_browser-view_zivo__browse' },
      { name: 'mcp__claude_ai_Google_Drive__search_files' },
      { name: 'Bash' },
    ]
    expect(withoutRemote(tools).map(tool => tool.name)).toEqual([
      'mcp__plugin_browser-view_zivo__browse', 'mcp__claude_ai_Google_Drive__search_files', 'Bash',
    ])
  })

  test('addresses and clipping', () => {
    expect(shortUrl('about:blank')).toBe('about:blank')
    expect(shortUrl('not a url')).toBe('not a url')
    expect(clip('a  b\n c', 10)).toBe('a b c')
    expect(clip('🙂🙂🙂🙂', 3)).toBe('🙂🙂…')
  })
})

describe('the watcher’s lines', () => {
  test('of pictures that came together only the newest is drawn; status lines all pass', () => {
    const lines = [
      '{"type":"frame","path":"/a","width":1,"height":1,"gen":1,"blank":false}',
      '{"type":"hello","width":1,"height":1,"name":"x","port":5900}',
      '{"type":"frame","path":"/b","width":1,"height":1,"gen":2,"blank":false}',
      '{"type":"fra',
    ]
    expect(newestFirst(lines).map(event => event.type)).toEqual(['hello', 'frame'])
    expect(newestFirst(lines).find(event => event.type === 'frame')).toEqual(expect.objectContaining({ path: '/b' }))
  })
})

describe('fitting the screen in the pane', () => {
  test('a wide pane: the full width, rows by the aspect', () => {
    // 1280x900 in 80 columns of 9x18 cells: 80*9 = 720 px wide, 506 px tall, 28 rows
    expect(fit(1280, 900, 80, 40, { width: 9, height: 18 })).toEqual({ columns: 80, rows: 28 })
  })

  test('a short pane: the full height, columns by the aspect', () => {
    expect(fit(1280, 900, 80, 10, { width: 9, height: 18 })).toEqual({ columns: 28, rows: 10 })
  })

  test('never past what an Image holds', () => {
    const box = fit(1280, 900, 400, 400)
    expect(box.columns <= 255 && box.rows <= 255).toBe(true)
  })

  test('no screen yet: the width, a third as many rows', () => {
    expect(fit(0, 0, 60, 40)).toEqual({ columns: 60, rows: 20 })
  })

  test('a PNG stays small enough for one drawing', () => {
    const { width, height } = pixelsFor({ columns: 200, rows: 100 }, { width: 10, height: 20 })
    expect(width * height <= 400_000).toBe(true)
  })
})
