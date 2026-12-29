// Floating windows over Claude, the way the lazygit mod opens: the finder, fzf dressed as Telescope, and a file to view or edit.
import type { EngineInterface } from 'claude-code'

import type { Found } from '../types'

const NO_POPUP = 3
// As long as Claude Code lets a program run. A window left open longer still closes, unheard.
const WAIT_MS = 600_000

// Shows a file, or edits it in the terminal. The editor runs the way git runs it, so that one set with arguments works.
// `e` leaves less with that letter's code, 101; an older less has no such key. LESS could hold -F, which closes at once.
const SHOW = `
edit() {
  local editor=$1 name=$1 one
  [[ $name != omarchy-launch-editor* ]] || name=$(cat ~/.local/state/omarchy/defaults/editor 2>/dev/null)
  name=\${name%% *}
  case \${name##*/} in
    # These open a window of their own, and this one would close at once.
    '' | code | code-insiders | codium | cursor | zed | zeditor | subl | sublime_text | plain | gedit | kate)
      for one in nvim vim vi nano; do command -v $one >/dev/null && editor=$one && break; done ;;
  esac
  exec sh -c "$editor \\"\\$1\\"" sh "$2"
}
view() {
  export LESS= LESSKEY_CONTENT='#command;e quit e'
  if command -v bat >/dev/null; then
    bat --color=always --decorations=always --style=header-filename,numbers --paging=never --wrap=never --file-name="\${2#"$PWD/"}" -- "$2" | less -R '-Ps q close   e edit   / search '
  else
    less -N '-Ps q close   e edit   / search ' -- "$2"
  fi
  [ $? != 101 ] || edit "$1" "$2"
}
`

// Runs in the window. $1 is the pipe to answer on, $2 the project, $3 the editor.
// The pipe is held open from the start, so however the window closes, its reader hears the end.
const PICK = `${SHOW}
exec 3>"$1"
cd "$2" || exit
if command -v bat >/dev/null; then show='bat --color=always --decorations=always --style=numbers --line-range=:500 -- {}'; else show='head -n 500 -- {}'; fi
mapfile -d '' -t picked < <(
  rg --files --hidden --no-messages --null -g '!.git' | sort -z | fzf --read0 --print0 --expect=ctrl-a,ctrl-e \\
    --scheme=path --style=full --info=inline-right --prompt='> ' --pointer='>' --with-shell='sh -c' \\
    --list-label=' Results ' --input-label=' Find Files ' --preview-label=' File Preview ' \\
    --preview="$show" --preview-window='right,55%,<50(hidden)' \\
    --bind='ctrl-d:preview-half-page-down,ctrl-u:preview-half-page-up' \\
    --footer='enter view  ^e edit  ^a add to prompt  ^d ^u scroll'
)
[ -n "\${picked[1]}" ] || exit
printf '%s\\0%s' "\${picked[0]}" "\${picked[1]}" >&3
exec 3>&-
case "\${picked[0]}" in
  ctrl-e) edit "$3" "\${picked[1]}" ;;
  '') view "$3" "\${picked[1]}" ;;
esac
`

// Opens the window and waits for its answer. It is let go of, so that closing Claude leaves it be.
const OPEN = `
dir=$(mktemp -d) || exit 1
trap 'rm -rf "$dir"' EXIT
mkfifo "$dir/answer" || exit 1
setsid -f omarchy-launch-tui --app-id=TUI.find --title='Find Files' bash -c "$1" find "$dir/answer" "$2" "$3" </dev/null >/dev/null 2>&1
cat "$dir/answer"
`

// $1 is `view` or `edit`, $2 the editor, $3 the file.
const FILE = `${SHOW}
"$1" "$2" "$3"
`
const OPEN_FILE = `setsid -f omarchy-launch-tui --app-id=TUI.find --title="\${4##*/}" bash -c "$1" file "$2" "$3" "$4" </dev/null >/dev/null 2>&1`

/** Whether a window can open here: on an Omarchy desktop, with the programs it runs. Not over ssh, say. */
export async function canPopUp($: EngineInterface, programs: readonly string[]): Promise<boolean> {
  if (!(await $.env.get('WAYLAND_DISPLAY'))) return false
  const need = `${['omarchy-launch-tui', ...programs].map(one => `command -v ${one}`).join(' && ')} || exit ${NO_POPUP}`
  return $.process.run(['sh', '-c', need]).then(({ exitCode }) => exitCode === 0, () => false)
}

/** Resolves once the person has picked a file, or `undefined` where they closed the window. */
export async function pickInPopup($: EngineInterface, root: string, editor: string): Promise<Found | undefined> {
  const { stdout } = await $.process.run(['bash', '-c', OPEN, 'bash', PICK, root, editor], { cwd: root, timeoutMs: WAIT_MS })
  const [key = '', path = ''] = stdout.split('\0')
  if (path === '') return undefined
  // The window goes on to show the file, or to run the editor, itself.
  return { path, act: key === 'ctrl-a' ? 'attach' : key === 'ctrl-e' ? 'edited' : 'preview' }
}

/** Opens a file in a window and lets go of it: what is changed there shows in the tree by itself. */
export async function fileInPopup($: EngineInterface, root: string, how: 'view' | 'edit', editor: string, file: string): Promise<void> {
  await $.process.run(['bash', '-c', OPEN_FILE, 'bash', FILE, how, editor, file], { cwd: root })
}
