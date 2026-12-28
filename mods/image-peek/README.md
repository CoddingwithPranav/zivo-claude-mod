# image-peek

Shows the images you paste into Claude Code as thumbnails above the prompt, so `[Image #1]` is no longer a guess, and opens any of them full size.

```
╭────────────────────────╮ ╭──────────╮
│                        │ │          │
│      (screenshot)      │ │ (photo)  │
│          #1 ↗          │ │   #2 ↗   │
╰────────────────────────╯ ╰──────────╯
❯ why is the header misaligned here [Image #1] vs [Image #2]
```

## Install

```
/plugin install image-peek --marketplace CoddingwithPranav/zivo-claude-mod
```

It needs ImageMagick or ffmpeg to read the pictures, and draws in the terminal only.

## Use

- Paste an image. Its thumbnail appears right away, and goes when you send the prompt or delete the tag.
- Click `#1 ↗` to open the image in your default viewer.
- `/peek` opens the latest image of the session, also after it was sent. `/peek 2` opens image 2.

PNG, WebP, JPEG and whatever else your converter reads all work.

## In your terminal

- **Ghostty and kitty:** Claude Code (2.1.353 and later) shows real pictures of your pastes itself, so image-peek draws nothing there and only adds `/peek`. For image-peek's larger tiles instead, start Claude Code with `CLAUDE_CODE_IMAGE_THUMBNAILS=0`, which also turns off the pictures in the conversation.
- **Everywhere else, foot and tmux included:** the thumbnail is made of colored blocks, four pixels to a character: enough to recognise a screenshot, not to read it. That is what the `↗` is for. No mod can do better there, because Claude Code only sends real pictures to terminals it knows.

If the guess is wrong for your terminal, `IMAGE_PEEK_PICTURES=on` draws real pictures and `off` draws blocks.

## What it touches

It makes no network requests. Four times a second it reads the prompt for `[Image #n]` tags. For each one it reads the file Claude Code cached and runs the converter on it. Where it draws real pictures it also writes a PNG copy of other formats beside the cache, in the session's temporary folder.

## Credits

The idea comes from [claude-image-view](https://github.com/jarrodwatts/claude-image-view) by Jarrod Watts. The code here is written anew.
