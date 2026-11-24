# For AI coding agents

When a user shares a video link (TikTok, YouTube, Instagram, X and most other sites) or a video file and wants you to watch, summarise or explain it, follow [`skills/watch/SKILL.md`](skills/watch/SKILL.md).

In short: run `node skills/watch/scripts/watch.mjs "<link>"`, read the `context.md` and `transcript.txt` it creates, look at every frame it lists, then answer. It needs `yt-dlp` and `ffmpeg`. Only use the cookie options when the user explicitly agrees.
