#!/usr/bin/env node
// Prepares a video so an AI agent can "watch" it: captions or a transcript, plus timestamped frames to look at.
//
//   node watch.mjs <url-or-local-file> [--out DIR] [--max-frames 16] [--lang en] [--keep-video]
//                  [--cookies cookies.txt | --cookies-from-browser firefox]
//
// Prints a JSON manifest on stdout. Needs yt-dlp and ffmpeg (and optionally whisper-ctranslate2 for videos without captions).
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { promisify, parseArgs } from "node:util";
import { explainYtDlpError, formatTime, frameInterval, looksLikeVideo, parseVtt, pickFrames, pickSubtitles, slug, subLangPattern, transcriptText } from "./lib.mjs";

const run = promisify(execFile);
const MB = 1024 * 1024;

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    "max-frames": { type: "string", default: "16" },
    lang: { type: "string", default: "en" },
    "keep-video": { type: "boolean", default: false },
    cookies: { type: "string" },
    "cookies-from-browser": { type: "string" },
  },
});

function fail(message, code = 1) {
  console.log(JSON.stringify({ ok: false, error: message }, null, 2));
  process.exit(code);
}

async function need(cmd, versionFlag, install) {
  try {
    await run(cmd, [versionFlag], { timeout: 30_000 });
  } catch {
    fail(`${cmd} isn't installed. ${install}`);
  }
}

async function main() {
  const target = positionals[0];
  if (!target) fail("Usage: node watch.mjs <url-or-local-file> [--out DIR] [--max-frames 16] [--lang en] [--keep-video] [--cookies FILE | --cookies-from-browser firefox]");
  await need("ffmpeg", "-version", "Windows: winget install Gyan.FFmpeg · macOS: brew install ffmpeg · Linux: sudo apt install ffmpeg");

  const isFile = existsSync(target) && statSync(target).isFile();
  const cookieArgs = opts.cookies ? ["--cookies", resolve(opts.cookies)] : opts["cookies-from-browser"] ? ["--cookies-from-browser", opts["cookies-from-browser"]] : [];
  let info = { title: isFile ? basename(target) : null };

  if (!isFile) {
    await need("yt-dlp", "--version", "Windows: winget install yt-dlp.yt-dlp · macOS: brew install yt-dlp · Linux: pipx install yt-dlp");
    try {
      const { stdout } = await run("yt-dlp", ["--dump-single-json", "--no-warnings", "--no-playlist", ...cookieArgs, target], { timeout: 120_000, maxBuffer: 64 * MB });
      info = JSON.parse(stdout);
    } catch (err) {
      fail(explainYtDlpError(err.stderr ?? err.message));
    }
    if (!looksLikeVideo(info)) fail("This link isn't a video yt-dlp can read. If it's an article, read the page instead.", 2);
  }

  const dir = resolve(opts.out ?? join(tmpdir(), "watch-video", `${slug(info.id ?? info.title)}-${Date.now().toString(36)}`));
  mkdirSync(join(dir, "frames"), { recursive: true });

  let video = isFile ? resolve(target) : null;
  if (!isFile) {
    // One caption track, chosen from the metadata (see pickSubtitles), instead of every match for the language.
    const track = pickSubtitles(info, opts.lang);
    const subArgs = track ? ["--write-subs", "--write-auto-subs", "--sub-langs", subLangPattern(track), "--sub-format", "vtt"] : [];
    const download = (withSubs) =>
      run(
        "yt-dlp",
        ["--no-warnings", "--no-playlist", ...cookieArgs, ...(withSubs ? subArgs : []),
          "--max-filesize", "1G", "-f", "b[height<=720]/bv*[height<=720]+ba/b", "--merge-output-format", "mp4", "-o", join(dir, "video.%(ext)s"), target],
        { timeout: 15 * 60_000, maxBuffer: 16 * MB },
      );
    try {
      await download(true);
    } catch (err) {
      const stderr = String(err.stderr ?? err.message);
      // Captions failing (YouTube answers HTTP 429 to caption requests at times) shouldn't stop the frames.
      if (!track || !/subtitle/i.test(stderr)) fail(explainYtDlpError(stderr));
      try {
        await download(false);
      } catch (retryErr) {
        fail(explainYtDlpError(retryErr.stderr ?? retryErr.message));
      }
    }
    const file = readdirSync(dir).find((f) => /^video\.(mp4|webm|mkv|mov)$/.test(f));
    video = file ? join(dir, file) : null;
  }
  if (!video) fail("The download finished but no video file was found.");

  let duration = Number(info.duration) || 0;
  if (!duration) {
    const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", video], { timeout: 60_000 });
    duration = Number.parseFloat(stdout) || 60;
  }

  // Transcript: the platform's captions first, then local speech-to-text if it's installed.
  const captions = readdirSync(dir).find((f) => f.endsWith(".vtt"));
  let segments = captions ? parseVtt(readFileSync(join(dir, captions), "utf8")) : [];
  let transcriptSource = captions && segments.length ? "platform captions" : "none";
  if (!segments.length) {
    try {
      await run("whisper-ctranslate2", ["--help"], { timeout: 30_000 });
      await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", video, "-vn", "-ac", "1", "-ar", "16000", join(dir, "audio.wav")], { timeout: 10 * 60_000 });
      await run("whisper-ctranslate2", [join(dir, "audio.wav"), "--model", "small", "--output_format", "vtt", "--output_dir", dir], { timeout: 60 * 60_000, maxBuffer: 16 * MB });
      if (existsSync(join(dir, "audio.vtt"))) segments = parseVtt(readFileSync(join(dir, "audio.vtt"), "utf8"));
      if (segments.length) transcriptSource = "speech-to-text (whisper)";
    } catch {
      /* no speech-to-text available: frames and description only */
    }
  }
  if (segments.length) writeFileSync(join(dir, "transcript.txt"), transcriptText(segments));

  // Frames: one every few seconds, then drop blanks and near-duplicates.
  const every = frameInterval(duration);
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", video, "-vf", `fps=1/${every},scale=640:-2`, "-q:v", "4", join(dir, "frames", "f_%03d.jpg")], { timeout: 15 * 60_000 });
  const all = readdirSync(join(dir, "frames"))
    .sort()
    .map((file, i) => ({ file: join(dir, "frames", file), at: i * every, bytes: statSync(join(dir, "frames", file)).size }));
  const frames = pickFrames(all, Number(opts["max-frames"]) || 16);
  const keep = new Set(frames.map((f) => f.file));
  for (const f of all) if (!keep.has(f.file)) rmSync(f.file);

  for (const f of readdirSync(dir)) if (/\.(vtt|wav)$/.test(f)) rmSync(join(dir, f));
  if (!opts["keep-video"] && !isFile) rmSync(video);

  const context = [
    `# ${info.title ?? "Video"}`,
    `- Source: ${isFile ? resolve(target) : target}`,
    `- Creator: ${info.uploader ?? info.channel ?? "unknown"}`,
    `- Length: ${formatTime(duration)}`,
    `- Transcript: ${transcriptSource}`,
    "",
    "## Description",
    String(info.description ?? "(none)").slice(0, 4000),
    "",
    "## Frames (look at every one)",
    ...frames.map((f) => `- ${f.file} at about ${formatTime(f.at)}`),
  ].join("\n");
  writeFileSync(join(dir, "context.md"), context);

  console.log(
    JSON.stringify(
      {
        ok: true,
        folder: dir,
        title: info.title ?? null,
        creator: info.uploader ?? info.channel ?? null,
        length: formatTime(duration),
        context: join(dir, "context.md"),
        transcript: segments.length ? join(dir, "transcript.txt") : null,
        transcriptSource,
        frames: frames.map((f) => ({ file: f.file, at: formatTime(f.at) })),
        video: opts["keep-video"] || isFile ? video : null,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
