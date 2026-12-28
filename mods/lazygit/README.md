# lazygit

Adds `/lg` to Claude Code, which opens [lazygit](https://github.com/jesseduffield/lazygit) on the repository you are in.

## Install

```
/plugin install lazygit --marketplace CoddingwithPranav/zivo-claude-mod
```

It needs `lazygit`, and `fzf` to choose between several repositories.

## Use

- `/lg` opens the repository Claude runs in. In a folder that holds several, it lets you pick one.
- `/lg shop` opens the repository whose name matches.
- With the [code-explorer](../code-explorer) mod open, it opens the repository of the selected file, and `ctrl+g` in the tree does the same.

For `ctrl+g` at the prompt too, add this to `~/.claude/keybindings.json`:

```json
{
  "bindings": [
    { "context": "Chat", "bindings": { "ctrl+g": "command:lg" } }
  ]
}
```

## Where it opens

On a Wayland desktop it uses `omarchy-launch-tui`, so it needs [Omarchy](https://omarchy.org), and opens in a window with the app id `TUI.lazygit`. Without a Wayland desktop, such as over ssh, lazygit takes over the terminal until you quit it.
