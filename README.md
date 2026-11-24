# watch-video

**Give your AI agent eyes and ears for video.** Paste a TikTok, YouTube, Instagram or X link, or type `/watch <link>`, and your agent reads the captions, looks at timestamped frames (including on-screen code and slides), then summarises, explains or pulls out the steps.

```
You:   /watch https://vt.tiktok.com/ZSsFxBd92/ what does this teach?
Agent: (fetches captions + 16 frames, reads them)
       Takeaway: automate "copy link → laptop → AI" with a share-sheet shortcut, a web inbox and a polling laptop job.
       0:14  He taps Share → "Breakdown", an iPhone Shortcut in the share sheet
       0:20  The laptop checks the inbox every 2 minutes and runs a Claude Code skill
       ...
```

## Install

### Claude Code

```
/plugin marketplace add mb1720827-ui/watch-video
/plugin install watch-video@watch-video
```

Then paste any video link and ask about it, or use **`/watch <link> [question]`**. If another command already uses that name, type `/watch` and pick watch-video's from the menu.

### Other agents (Codex, Cursor, Gemini CLI…)

Clone the repo and tell your agent: *"Follow AGENTS.md in this repo whenever I share a video."*

### Requirements

- Node.js 20+
- [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) and [`ffmpeg`](https://ffmpeg.org). On Windows: `winget install yt-dlp.yt-dlp Gyan.FFmpeg`. On macOS: `brew install yt-dlp ffmpeg`.
- Optional: `pip install whisper-ctranslate2` adds speech-to-text for videos without captions.

## How it works

1. **Metadata.** `yt-dlp` reads the link. It works with TikTok, YouTube (including Shorts), Instagram Reels, X, Vimeo, Facebook and [many more sites](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md). Local video files work too.
2. **Transcript.** The platform's own captions come first: they're fast and free. When there are none, the script uses local Whisper if it's installed. Otherwise the agent works from the frames and the description.
3. **Frames.** One frame every few seconds, scaled to 640 px. Black or transition frames and near-duplicates are dropped, and the rest are spread across the video (16 by default).
4. **The agent watches.** It reads `context.md` and `transcript.txt`, then looks at every frame.

The script has **no dependencies** and only prepares files; the agent does the understanding.

## Private and login-only posts

Some posts need a logged-in account. The script says so, and the agent **asks you first**. If you agree, it can use your Firefox login (`--cookies-from-browser firefox`) or a `cookies.txt` you export for that site (`--cookies <file>`).

A cookies file is your logged-in session: anyone who has it can act as you on that site. Use a secondary account if you can, keep the file out of git (this repo ignores `cookies*.txt`), and delete it when you're done. The agent is told never to look for cookies on its own.

## Use the script directly

```bash
node skills/watch/scripts/watch.mjs "https://youtu.be/…" --max-frames 24
```

It prints JSON with the folder, transcript path, transcript source and frames with timestamps.

## Tests

```bash
npm test
```

Seven tests cover caption parsing (repeated auto-caption lines, Windows line endings), frame picking, video detection (including Instagram's missing duration) and the plain-English error messages. The script was also checked end to end on real TikTok and Instagram links.

## Notes

For personal study. Respect each platform's terms and the creator's rights.

## License

MIT
