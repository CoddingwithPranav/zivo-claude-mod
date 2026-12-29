# code-explorer

A VS Code style file explorer inside Claude Code's terminal. It docks beside the chat and shows, live, which files Claude reads and edits. It has git colors, previews, diffs, a file finder in the style of Telescope, and a dark theme to match.

```
SHOP
› docs
⌄ src                             •
  ⌄ api                           •
      TS health.ts                U
  ⌄ cart                          •
      TS total.ts          +12 -3 M
  M↓ README.md
⎇ main
⠹ Editing total.ts
```

## Install

```
/plugin install code-explorer --marketplace CoddingwithPranav/zivo-claude-mod
```

It is a plugin that uses Claude Code's public plugin API. It changes no file of Claude Code, does not alter tool calls, prompts or answers, and only reads your project. If a future Claude Code cannot draw one of its parts, Claude Code skips that part and draws its own.

## Watching Claude work

- The file Claude is on shimmers: blue while it reads, amber while it edits, green when it made the file. The light fades once it is done.
- The folder that file is in shimmers with it, in the same color. With several files at work in one folder, an edit shows over a read.
- Files a command changed light up too, when git sees the change and there are at most 12.
- Closed folders open to show the file, and close again 10 seconds after Claude's last touch. A folder you open yourself stays open.
- The tree scrolls to the file, unless the keyboard is in the tree.
- The line at the foot says what Claude is doing.

Nothing moves while the window is in the background or when you asked Claude Code for less motion; the colors stay.

## Finding a file

`/` in the explorer, or `/find` at the prompt, opens a finder: the results, the prompt under them, and a preview of the file selected.

On an [Omarchy](https://omarchy.org) desktop with [fzf](https://github.com/junegunn/fzf) and ripgrep it is a floating window of its own, with the app id `TUI.find`. Hyprland tiles it until you add a rule to `~/.config/hypr/hyprland.lua`:

```lua
o.window("TUI.find", { float = true, center = true, size = { "(monitor_w*9/10)", "(monitor_h*9/10)" } })
```

Anywhere else, such as over ssh, it takes the whole of Claude Code's window until you close it.

Type any letters of the path, in order: `cartcon` finds `app/Http/Controllers/CartController.php`. Words apart by a space match in any order, and a capital makes case count.

| Key | In the finder |
| --- | --- |
| `Up` `Down`, or `ctrl+p` `ctrl+n` | Select |
| `Enter`, or a second click | View it in the same window (inside Claude Code: go to it in the explorer) |
| `ctrl+e` | Edit in `$VISUAL` or `$EDITOR` |
| `ctrl+a` | Put `@path` in the prompt |
| `ctrl+d` `ctrl+u` | Scroll the preview, in the floating window |
| `Esc` | Close |

Whichever way you pick a file, the explorer opens the folders above it and puts its cursor there.

On an Omarchy desktop, viewing and editing a file from the explorer opens the same floating window: `q` closes the viewer, `e` goes on to edit. A Markdown file shows as it reads, and `m` switches to its source and back; in the window that needs [glow](https://github.com/charmbracelet/glow) (`sudo pacman -S glow`). The editor is `$VISUAL` or `$EDITOR`; where that is one with a window of its own, such as VS Code, it is Neovim, Vim or vi instead. 

A binary file is shown there too, as what it is:

| File | Shown as | `m` shows |
| --- | --- | --- |
| Images, icons, SVG | The picture | Its bytes, or the source of an SVG |
| PDF | Its pages, `n` and `p` turn them | Its text |
| Video, audio | A frame of the video | Length, codecs, tags |
| Fonts | A sample | Name, style, languages |
| Archives, Office files | The files in it | Its bytes |
| SQLite databases | Tables, with the first 20 rows, read only | Its bytes |
| Programs, libraries | Headers | Its bytes |
| Anything else | Its bytes | |

`o` opens any file in its own app. Pictures need Ghostty, Kitty or foot, and ImageMagick; PDF pages need poppler, video ffmpeg. What is missing falls back to words, as it does inside Claude Code.

There is one window at a time: a new one closes the last, unless that has unsaved changes, or an editor other than Neovim; then it comes to the front. Anywhere else the file shows in the explorer and the editor takes over the terminal.

It lists what git does not ignore, with [ripgrep](https://github.com/BurntSushi/ripgrep) where that is installed and with git where it is not. Outside a git repository it needs ripgrep.

For a key at the prompt too, add this to `~/.claude/keybindings.json`:

```json
{
  "bindings": [
    { "context": "Chat", "bindings": { "ctrl+f": "command:find" } }
  ]
}
```

## Two modes

- **Normal**: Claude Code exactly as Anthropic draws it.
- **Explorer**: the file tree beside the chat, driven with Neovim keys.

`/explorer` switches between them, and the last one is remembered. Both keep the prompt at the bottom of the window; that needs fullscreen rendering (`/tui fullscreen`). In a window narrower than 110 columns or so, the tree sits just above the prompt instead of beside the chat.

## Keys

| Key | In the tree | In a preview |
| --- | --- | --- |
| `ctrl+x` `e` | From the prompt: go to the explorer, opening it if needed | |
| `Esc` | Back to the prompt | Back to the prompt |
| `j` `k` | Down, up | Scroll |
| `gg` `G` | First, last | Top, bottom |
| `l` or `Enter` | Open a folder, preview a file | |
| `h` | Close the folder, or go to the one above | Back to the tree |
| `/` | Find a file | Same |
| `u` | | Page up |
| `d` | Changes since the last commit, of a file or a whole folder | Page down |
| `c` | Collapse all | |
| `e` | Edit in `$VISUAL` or `$EDITOR` | Same |
| `a` | Put `@path` in the prompt | Same |
| `i` | Nerd Font icons | |
| `q` | Normal mode | Back to the tree |

The mouse works too: click a folder or a file, and scroll with the wheel. The tree and the file on show refresh by themselves every few seconds.

For the colors, run `/theme` and pick **Code Dark**. The font and the window background belong to your terminal.

## Limits

- 300 entries a folder and 1000 rows in all; previews stop at 64 KB.
- The animations are for the terminal.
- Claude Code hands the keys to a pane only while the prompt is empty, so `ctrl+x` `e` sets your text aside and brings it back when you leave the explorer. With an image in the prompt it cannot, and you keep typing there.
- Edit needs macOS or Linux. The rest works on Windows too.

## Credits

The live activity follows the idea of [claude-code-filetree](https://github.com/data-goblin/claude-code-filetree) by Kurt Buhler.
