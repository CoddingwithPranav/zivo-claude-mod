# zivo-claude-mod

Mods for [Claude Code](https://code.claude.com) in the terminal.

| Mod | What it does |
| --- | --- |
| [image-peek](mods/image-peek) | Shows the images you paste as thumbnails above the prompt, and opens any of them full size |
| [code-explorer](mods/code-explorer) | A file explorer beside the chat that shows, live, which files Claude reads and edits |
| [lazygit](mods/lazygit) | `/lg` opens lazygit on the repository you are in |
| [browser-view](mods/browser-view) | Watch Zivo Browser live beside the chat while Claude drives it, view only |

## Install

At the prompt of Claude Code, one line for each mod you want:

```
/plugin install image-peek --marketplace CoddingwithPranav/zivo-claude-mod
/plugin install code-explorer --marketplace CoddingwithPranav/zivo-claude-mod
/plugin install lazygit --marketplace CoddingwithPranav/zivo-claude-mod
/plugin install browser-view --marketplace CoddingwithPranav/zivo-claude-mod
```

Or from a shell, `claude plugin install image-peek --marketplace CoddingwithPranav/zivo-claude-mod`.

Made and tested with Claude Code 2.1.358 on Linux.

## Work on a mod

```bash
git clone https://github.com/CoddingwithPranav/zivo-claude-mod
cd zivo-claude-mod
claude --plugin-dir mods/image-peek      # try it for one session
claude plugin validate mods/image-peek
claude plugin test mods/image-peek
```

## Credits

- `image-peek` follows the idea of [claude-image-view](https://github.com/jarrodwatts/claude-image-view) by Jarrod Watts. On a Mac, use that one: it needs nothing installed.
- The live activity in `code-explorer` follows the idea of [claude-code-filetree](https://github.com/data-goblin/claude-code-filetree) by Kurt Buhler, which does a good deal more.

## License

[MIT](LICENSE)
