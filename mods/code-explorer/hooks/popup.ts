// The finder as a floating window over Claude, the way the lazygit mod opens: fzf dressed as Telescope.
import type { EngineInterface } from 'claude-code'

import type { Found } from '../types'

const NO_POPUP = 3
// As long as Claude Code lets a program run. A window left open longer still closes, unheard.
const WAIT_MS = 600_000

// Runs in the window. $1 is the pipe to answer on, $2 the project, $3 the editor.
// The pipe is held open from the start, so however the window closes, its reader hears the end.
const PICK = `
exec 3>"$1"
cd "$2" || exit
if command -v bat >/dev/null; then show='bat --color=always --decorations=always --style=numbers --line-range=:500 -- {}'; else show='head -n 500 -- {}'; fi
mapfile -d '' -t picked < <(
  rg --files --hidden --no-messages --null -g '!.git' | sort -z | fzf --read0 --print0 --expect=ctrl-a,ctrl-e \\
    --scheme=path --style=full --info=inline-right --prompt='> ' --pointer='>' --with-shell='sh -c' \\
    --list-label=' Results ' --input-label=' Find Files ' --preview-label=' File Preview ' \\
    --preview="$show" --preview-window='right,55%,<50(hidden)' \\
    --bind='ctrl-d:preview-half-page-down,ctrl-u:preview-half-page-up' \\
    --footer='enter go to file  ^e edit  ^a add to prompt  ^d ^u scroll'
)
[ -n "\${picked[1]}" ] || exit
printf '%s\\0%s' "\${picked[0]}" "\${picked[1]}" >&3
exec 3>&-
[ "\${picked[0]}" != ctrl-e ] || exec sh -c "$3 \\"\\$1\\"" sh "\${picked[1]}"
`

// Opens the window and waits for its answer. It is let go of, so that closing Claude leaves it be.
const OPEN = `
dir=$(mktemp -d) || exit 1
trap 'rm -rf "$dir"' EXIT
mkfifo "$dir/answer" || exit 1
setsid -f omarchy-launch-tui --app-id=TUI.find --title='Find Files' bash -c "$1" find "$dir/answer" "$2" "$3" </dev/null >/dev/null 2>&1
cat "$dir/answer"
`

/** Whether a window can open here: on an Omarchy desktop, with fzf and ripgrep. Not over ssh, say. */
export async function canPopUp($: EngineInterface): Promise<boolean> {
  if (!(await $.env.get('WAYLAND_DISPLAY'))) return false
  const need = `command -v omarchy-launch-tui && command -v fzf && command -v rg || exit ${NO_POPUP}`
  return $.process.run(['sh', '-c', need]).then(({ exitCode }) => exitCode === 0, () => false)
}

/** Resolves once the person has picked a file, or `undefined` where they closed the window. */
export async function pickInPopup($: EngineInterface, root: string, editor: string): Promise<Found | undefined> {
  const { stdout } = await $.process.run(['bash', '-c', OPEN, 'bash', PICK, root, editor], { cwd: root, timeoutMs: WAIT_MS })
  const [key = '', path = ''] = stdout.split('\0')
  if (path === '') return undefined
  // The window runs the editor itself.
  return { path, act: key === 'ctrl-a' ? 'attach' : key === 'ctrl-e' ? 'edited' : 'preview' }
}
