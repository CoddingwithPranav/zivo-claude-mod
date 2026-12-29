// Floating windows over Claude, the way the lazygit mod opens: the finder, fzf dressed as Telescope, and a file to view or edit.
import type { EngineInterface } from 'claude-code'

import type { Found } from '../types'

const NO_POPUP = 3
const IS_UNSAVED = 4
// As long as Claude Code lets a program run. A window left open longer still closes, unheard.
const WAIT_MS = 600_000

// One window at a time, over all of the person's sessions: a new one closes the last. Not where that would lose
// what they typed: then the last one stays. $mark names the window's process, when it started, as numbers are
// used again, and what it edits with: `-` nothing, a path Neovim answers on, `?` an editor that cannot be asked.
const ONE = `
mark=$XDG_RUNTIME_DIR/code-explorer-popup
born() { local stat; stat=$(cat "/proc/$1/stat" 2>/dev/null) || return; set -- \${stat##*) }; echo "\${20}"; }
note() { echo "$$ $(born $$) $1" >"$mark"; }
other() { read -r pid since editing 2>/dev/null <"$mark" && [ "$pid" != $$ ] && [ -n "$since" ] && [ "$(born "$pid")" = "$since" ]; }
# In the foreground, without the keyboard: a program in the background that reaches for the terminal is halted.
ask() { timeout --foreground 1 nvim --server "$editing" --remote-expr "$1" </dev/null 2>/dev/null; }
unsaved() {
  [ -e "$mark" ] && other || return 1
  case $editing in
    -) return 1 ;;
    # Files alone: plugins keep scratch buffers that count as changed.
    /*) [ "$(ask 'len(filter(getbufinfo({"bufmodified":1}), {_, b -> index(["", "acwrite"], getbufvar(b.bufnr, "&buftype")) >= 0}))')" != 0 ] ;;
  esac
}
# Two opened at the same moment take turns.
take_over() {
  exec 9>"$mark.lock"
  flock -w 3 9
  ! unsaved || exit 0
  if [ -e "$mark" ] && other; then
    [[ $editing != /* ]] || ask 'execute("qa")' >/dev/null
    pkill -s "$pid"
    for _ in {1..20}; do kill "$pid" 2>/dev/null || break; sleep .05; done
  fi
  note -
  exec 9>&-
}
`

// Reads the arguments the window was started with.
const ARGS = `dir=$1
mapfile -d '' -t args <"$dir/args"
set -- "\${args[@]}"
`

// Runs in the window. $1 is the project, $2 the editor, $3 scripts/viewer.sh, $dir/answer the pipe to answer on.
// The pipe is held open from the start, so however the window closes, its reader hears the end.
const PICK = `${ARGS}${ONE}
. "$3"
exec 3>"$dir/answer"
take_over
cd "$1" || exit
if command -v bat >/dev/null; then show='bat --color=always --decorations=always --style=numbers --line-range=:500 -- {}'; else show='head -n 500 -- {}'; fi
# A picture or a program says what it is, in place of its bytes.
! have file || show="if head -c 8000 -- {} | LC_ALL=C grep -qaP '\\\\x00'; then file -bL -- {} | fold -s -w \\$FZF_PREVIEW_COLUMNS; else $show; fi"
mapfile -d '' -t picked < <(
  rg --files --hidden --no-messages --null -g '!.git' | sort -z | fzf --read0 --print0 --expect=ctrl-a,ctrl-e \\
    --scheme=path --style=full --info=inline-right --prompt='> ' --pointer='>' --with-shell='sh -c' \\
    --list-label=' Results ' --input-label=' Find Files ' --preview-label=' File Preview ' \\
    --preview="$show" --preview-window='right,55%,<50(hidden)' \\
    --bind='ctrl-d:preview-half-page-down,ctrl-u:preview-half-page-up' \\
    --footer='enter view  ^e edit  ^a add to prompt  ^d ^u scroll'
)
[ -n "\${picked[1]}" ] || exit 0
printf '%s\\0%s' "\${picked[0]}" "\${picked[1]}" >&3
exec 3>&-
case "\${picked[0]}" in
  ctrl-e) edit "$2" "\${picked[1]}" ;;
  '') view "$2" "\${picked[1]}" ;;
esac
`

// Starts the script $1 in a window titled $2, with the arguments after those. They go in a file: Omarchy
// starts windows through systemd, which takes every \${...} out of a command and makes one $ of two.
// The window is let go of, so that closing Claude leaves it be.
const LAUNCH = `${ONE}
if unsaved; then
  hyprctl dispatch 'hl.dsp.focus({ window = "class:TUI.find" })' >/dev/null 2>&1
  exit ${IS_UNSAVED}
fi
dir=$(mktemp -d) || exit 1
printf '%s' "$1" >"$dir/run"
printf '%s\\0' "\${@:3}" >"$dir/args"
launch() { setsid -f omarchy-launch-tui --app-id=TUI.find --title="$1" bash "$dir/run" "$dir" </dev/null >/dev/null 2>&1; }
`

// Waits for the window's answer.
const OPEN = `${LAUNCH}
trap 'rm -rf "$dir"' EXIT
mkfifo "$dir/answer" || exit 1
launch "$2"
cat "$dir/answer"
`

// $1 is `view` or `edit`, $2 the editor, $3 the file, $4 scripts/viewer.sh. Nobody waits for this window: it clears up itself.
const FILE = `${ARGS}
rm -rf "$dir"
${ONE}
. "$4"
take_over
"$1" "$2" "$3"
`
const OPEN_FILE = `${LAUNCH}
launch "$2"
`

/** Whether a window can open here: on an Omarchy desktop, with the programs it runs. Not over ssh, say. */
export async function canPopUp($: EngineInterface, programs: readonly string[]): Promise<boolean> {
  if (!(await $.env.get('WAYLAND_DISPLAY'))) return false
  const need = `${['omarchy-launch-tui', 'flock', 'pkill', ...programs].map(one => `command -v ${one}`).join(' && ')} || exit ${NO_POPUP}`
  return $.process.run(['sh', '-c', need]).then(({ exitCode }) => exitCode === 0, () => false)
}

function viewer($: EngineInterface): string {
  return `${$.plugin.root}/scripts/viewer.sh`
}

function sayUnsaved($: EngineInterface): void {
  $.ui.toast('A file is still open in the editor window. Save it or close it first.')
}

/** Resolves once the person has picked a file, or `undefined` where they closed the window. */
export async function pickInPopup($: EngineInterface, root: string, editor: string): Promise<Found | undefined> {
  const { stdout, exitCode } = await $.process.run(['bash', '-c', OPEN, 'bash', PICK, 'Find Files', root, editor, viewer($)], { cwd: root, timeoutMs: WAIT_MS })
  if (exitCode === IS_UNSAVED) sayUnsaved($)
  const [key = '', path = ''] = stdout.split('\0')
  if (path === '') return undefined
  // The window goes on to show the file, or to run the editor, itself.
  return { path, act: key === 'ctrl-a' ? 'attach' : key === 'ctrl-e' ? 'edited' : 'preview' }
}

/** Opens a file in a window and lets go of it: what is changed there shows in the tree by itself. */
export async function fileInPopup($: EngineInterface, root: string, how: 'view' | 'edit', editor: string, file: string): Promise<void> {
  const { exitCode } = await $.process.run(['bash', '-c', OPEN_FILE, 'bash', FILE, how === 'view' ? 'View File' : 'Edit File', how, editor, file, viewer($)], { cwd: root })
  if (exitCode === IS_UNSAVED) sayUnsaved($)
}
