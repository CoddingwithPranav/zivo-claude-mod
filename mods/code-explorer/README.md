# code-explorer

A VS Code style file explorer inside Claude Code's terminal. It docks beside the chat and shows, live, which files Claude reads and edits. It has git colors, previews, diffs and a dark theme to match.

```
EXPLORER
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
- New rows fade in when a folder opens.

Nothing moves while the window is in the background or when you asked Claude Code for less motion; the colors stay.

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
| `/` then `n` `N` | Find by name; next, previous | |
| `u` | | Page up |
| `d` | Changes since the last commit, of a file or a whole folder | Page down |
| `c` | Collapse all | Switch between the file and its changes |
| `e` | Edit in `$VISUAL` or `$EDITOR` | Same |
| `a` | Put `@path` in the prompt | Same |
| `r` `i` | Refresh, Nerd Font icons | |
| `q` | Normal mode | Back to the tree |

The mouse works too: click a folder or a file, and scroll with the wheel. `/` looks through the rows on show, so a closed folder is not searched.

For the colors, run `/theme` and pick **Code Dark**. The font and the window background belong to your terminal.

## Limits

- 300 entries a folder and 1000 rows in all; previews stop at 64 KB.
- The animations are for the terminal.
- Claude Code hands the keys to a pane only while the prompt is empty. With text or an image in it, `ctrl+x` `e` opens the tree but you keep typing in the prompt.
- Edit needs macOS or Linux. The rest works on Windows too.

## Credits

The live activity follows the idea of [claude-code-filetree](https://github.com/data-goblin/claude-code-filetree) by Kurt Buhler.
