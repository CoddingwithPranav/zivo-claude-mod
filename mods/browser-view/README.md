# browser-view

Watch [Zivo Browser](https://github.com/CoddingwithPranav/zivo-connectors) live in a pane beside the chat while Claude drives it. The pane is view only: Claude clicks and types, and you watch. When a page needs you (a sign-in, a captcha), `/browser control` opens the same screen in TigerVNC, where you can click, type and paste.

```
╭ Browser ───────────────────────────────────────────╮
 ● LIVE Zivo Browser · Firefox 162.0.2
 profile in use · tab t2 of 3 · screen :99
 🔒 github.com/login — Sign in to GitHub
 ┌──────────────────────────────────────────────────┐
 │      the browser's real screen, about 10 fps     │
 │      with an orange ring where Claude clicks      │
 └──────────────────────────────────────────────────┘
 ⠋ Claude › click button "Sign in" (e14)
   11:42:03 ✓ type •••••••• (8 chars) into textbox "Email" (e12)
   11:42:01 ✓ open github.com/login
 view only · 10 fps · 1280×900 · /browser off
```

## What it does

- It runs Zivo Browser on your own computer. When Claude Code connects, the mod starts Zivo as a systemd user unit (`zivo-browser`) if it is not already running. Every Claude Code session then shares one browser with one set of sign-ins, and the browser stays up after a session ends.
- It brings Zivo's MCP server along (`zivo`, at `http://127.0.0.1:8765/mcp`). Nothing to add with `claude mcp add`, and no sign-in: it listens on 127.0.0.1 only.
- It hides the claude.ai *Agentic Browser* connector's tools in the CLI. That connector drives the remote Zivo, which this pane cannot see. Turn `hideRemoteBrowser` off to keep both.
- It shows the real screen. Zivo draws Firefox on a virtual screen (Xvfb) and serves it over VNC on 127.0.0.1. `hooks/watch.py` reads that screen and hands each frame to the terminal as a file in `/dev/shm`. The watcher is a small view-only VNC client written with the Python standard library: it never sends a key or a mouse event, so nothing you do in the pane reaches the browser.
- It follows Claude:
  - The pane opens on Claude's first browser call.
  - Each call is listed in plain words.
  - A click at a point gets an orange ring.
  - The address, title, tab and profile are read from Zivo's own replies.
  - When Claude works in another profile, the pane moves to that profile's screen.
- Typed text is masked by default, shown as `•••• (n chars)`. Saved secrets and 2FA codes show only their vault name.

## Needs

- Linux with systemd, Python 3, and [uv](https://docs.astral.sh/uv/).
- A clone of `zivo-connectors`, at `~/Documents/zivo-connectors` by default (the `zivoDir` option).
- Xvfb and x11vnc, which give Zivo a screen to watch. Without them Zivo still works for Claude, headless, and the pane tells you what to install. On Arch or Omarchy:

  ```bash
  sudo pacman -S xorg-server-xvfb x11vnc
  ```

- A terminal that draws pictures. In kitty or Ghostty the pane shows the real screen. Under tmux it needs `set -g allow-passthrough on` and then uses PNG. Anywhere else it falls back to coloured character cells.

## Install

```
/plugin install browser-view --marketplace CoddingwithPranav/zivo-claude-mod
```

## Use

| | |
| --- | --- |
| `/browser` | open or close the pane |
| `/browser on` / `/browser off` | open it, or close it |
| `/browser status` | what runs: Zivo, the screen, how the picture is drawn, the page |
| `/browser control [profile]` | open the screen the pane shows (or that profile's) in TigerVNC, to click, type and paste yourself |
| `Ctrl+X` then arrows | resize the pane (Claude Code) |

The pane opens by itself the first time Claude uses the browser (the `autoOpen` option). If you close it, it stays closed until you ask for it.

What the pane shows when there is no picture:

| It says | Because |
| --- | --- |
| Starting Zivo Browser… | The unit is starting. The first start builds Zivo's virtual environment. If Claude Code gave up waiting, run `/mcp` to reconnect `plugin:browser-view:zivo` |
| Zivo Browser is not running | `autoStart` is off, or the start failed. The line under it says why, for example `journalctl --user -u zivo-browser` |
| No screen to watch | Xvfb and x11vnc are not installed. Install them, then `systemctl --user restart zivo-browser` |
| No browser window yet | Firefox is closed. It opens on Claude's next browser call, and Zivo closes it after 15 idle minutes |
| Reconnecting to the browser screen… | Zivo restarted. The watcher retries by itself |

## Using the browser yourself

`/browser control` needs TigerVNC (`sudo pacman -S tigervnc`). It opens as its own window and stays open after Claude Code closes; close it when you are done. It joins the screen shared, so the pane keeps watching.

- Paste: copy on your desktop, then Ctrl+V in the TigerVNC window. x11vnc on a screen without a window manager ignores pasted text for 45 s after a viewer connects, unless Zivo was started with `X11VNC_AVOID_WINDOWS=never`. The mod's unit has it; a Zivo started by an older version of the mod gets it at its next restart (`systemctl --user restart zivo-browser`, which closes Firefox).
- Copying from the browser reaches your clipboard about 15 s after the window opens (x11vnc waits that long after a viewer connects).
- Each of Zivo's tabs is a window of its own, and with no window manager they pile up: you see, and type into, the newest one.
- Zivo's screen is 1280×900 and its windows 985 tall, so the bottom 85 px of a page is off screen: scroll to reach it.

## Options

Set them in `/plugin` → browser-view, or under `pluginConfigs` in settings.

| Option | Default | |
| --- | --- | --- |
| `zivoDir` | `~/Documents/zivo-connectors` | the checkout Zivo runs from |
| `port` | `8765` | where Zivo listens; change the MCP address in `plugin.json` with it |
| `autoStart` | `true` | start Zivo when Claude Code connects and it is not running |
| `autoOpen` | `true` | open the pane on Claude's first browser call |
| `fps` | `10` | 1 to 15 |
| `render` | `auto` | `file` (kitty, Ghostty), `png` (tmux with passthrough, iTerm2), `cells` (anything else) |
| `showTypedText` | `false` | show what Claude types into fields |
| `hideRemoteBrowser` | `true` | keep the claude.ai Agentic Browser's tools from Claude in the CLI |

To stop the browser: `systemctl --user stop zivo-browser`. To have it start at login instead of on demand, write your own `~/.config/systemd/user/zivo-browser.service`. The mod starts that unit when it exists.

Your own unit needs `UnsetEnvironment=WAYLAND_DISPLAY XDG_SESSION_TYPE`, `Environment=MOZ_ENABLE_WAYLAND=0` and `Environment=X11VNC_AVOID_WINDOWS=never`, as the mod's unit has. Under a Wayland desktop, x11vnc refuses to start, and Firefox could open on your real screen, where you could click it.

## Work on it

```bash
claude --plugin-dir mods/browser-view
claude plugin validate mods/browser-view
claude plugin test mods/browser-view
python3 -I -m unittest discover -s mods/browser-view/tests -p 'test_*.py'
```
