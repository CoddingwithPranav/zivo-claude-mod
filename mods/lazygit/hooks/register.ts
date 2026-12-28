import { atom, read } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

const NO_REPO = 3
const CANCELLED = 130

// $1 is a repository name to look for, $2 the path selected in the explorer; either may be empty.
// The repository of the selection first, then the one Claude runs in, else pick one from below.
const SCRIPT = `
at=$2
[ -z "$at" ] || [ -d "$at" ] || at=$(dirname "$at")
if [ -z "$1" ]; then
  for dir in "$at" .; do
    [ -n "$dir" ] && top=$(git -C "$dir" rev-parse --show-toplevel 2>/dev/null) && cd "$top" && exec lazygit
  done
fi
repos=$(find . -maxdepth 4 \\( -name node_modules -o -name vendor \\) -prune -o -name .git -print -prune 2>/dev/null | sed 's|/\\.git$||; s|^\\./||' | sort)
[ -n "$repos" ] || exit ${NO_REPO}
repo=$(printf '%s\\n' "$repos" | fzf --select-1 --query "$1" --prompt 'lazygit > ' --height 100% --reverse) || exit ${CANCELLED}
cd "$repo" && exec lazygit
`

// A floating window over Claude. Hyprland sizes it by its app id (~/.config/hypr/hyprland.lua).
// Its output goes nowhere: holding ours open would keep Claude waiting until the popup closes.
const DETACH = 'setsid -f "$@" </dev/null >/dev/null 2>&1'
const LAUNCH = ['omarchy-launch-tui', '--app-id=TUI.lazygit', '--title=lazygit']
const POPUP = ['sh', '-c', DETACH, 'sh', ...LAUNCH]
// The window closes with its program, so the message waits for a key.
const POPUP_SCRIPT = `(${SCRIPT})
[ $? -eq ${NO_REPO} ] && read -rsn1 -p 'No git repository here or in the folders below. Press any key.'`

// The code-explorer mod's own values, read only. Without that mod they stay at these defaults.
const tree = atom({ plugin: 'code-explorer', key: 'tree' } as const, { root: '', rows: [] }, { shape: 'tree-1' })
const cursor = atom({ plugin: 'code-explorer', key: 'cursor' } as const, { path: '', top: 0 }, { shape: 'cursor-1' })
const isOn = atom({ plugin: 'code-explorer', key: 'isOn' } as const, false)

/** The absolute path selected in the explorer, or '' when it is closed or nothing was selected. */
const selected = async ($: EngineInterface): Promise<string> => {
  if (!(await read($, isOn))) return ''
  const [{ root }, { path }] = await Promise.all([read($, tree), read($, cursor)])
  return root === '' || path === '' ? '' : `${root.replace(/\/$/, '')}/${path}`
}

const openLazygit = async ($: EngineInterface, query: string): Promise<void> => {
  try {
    const args = ['lazygit', query, await selected($)]
    if (await $.env.get('WAYLAND_DISPLAY')) {
      await $.process.run([...POPUP, 'bash', '-c', POPUP_SCRIPT, ...args])
      return
    }
    // No desktop, such as over ssh: take over the terminal instead.
    const { exitCode } = await $.process.run(['bash', '-c', SCRIPT, ...args], { terminal: true })
    if (exitCode === NO_REPO) $.ui.toast('No git repository here or in the folders below.')
    else if (exitCode !== 0 && exitCode !== CANCELLED) {
      $.ui.toast(`lazygit ended with code ${exitCode}.`)
    }
  } catch (error) {
    $.ui.toast(`Cannot open lazygit: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'lg',
      description: 'Open lazygit (ctrl+g)',
      argumentHint: '[repo]',
      immediate: true,
      isTerminalOnly: true,
    })

    return next(e)
  })

  on('command.run', { command: 'lg' }, async ($, e) => {
    await openLazygit($, e.args.trim())

    return {}
  })

  // ~/.claude/keybindings.json binds ctrl+g at the prompt; this is the same key inside the explorer.
  on('ui.key', { component: 'Pane', requestId: 'explorer', plugin: '*', key: 'g', ctrl: true }, async $ => {
    // Not waited for: a key is held 50 ms at most.
    void openLazygit($, '')

    return {}
  })
}
