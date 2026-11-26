// Pure helpers for watch.mjs. No dependencies, so the skill works anywhere Node.js 20+ runs.

/** 75.4 → "1:15", 3725 → "1:02:05". */
export function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

function toSeconds(stamp) {
  const parts = stamp.split(/[:.,]/).map(Number);
  const [h, m, s, ms] = parts.length === 4 ? parts : [0, ...parts];
  return h * 3600 + m * 60 + s + (ms ?? 0) / 1000;
}

/**
 * WebVTT captions → clean segments: no tags or cue settings, and none of the repeated lines
 * auto-captions produce when each cue re-shows the previous line.
 */
export function parseVtt(vtt) {
  const segments = [];
  for (const block of vtt.replace(/\r\n/g, "\n").split(/\n{2,}/)) {
    const lines = block.split("\n");
    const timing = lines.findIndex((l) => l.includes("-->"));
    if (timing === -1) continue;
    const start = toSeconds(lines[timing].split("-->")[0].trim());
    const text = lines
      .slice(timing + 1)
      .map((l) => l.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim())
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ");
    if (!text || Number.isNaN(start)) continue;
    const previous = segments.at(-1);
    if (previous && (previous.text === text || previous.text.endsWith(text))) continue;
    if (previous && text.startsWith(previous.text)) {
      previous.text = text;
      continue;
    }
    segments.push({ start, text });
  }
  return segments;
}

export const transcriptText = (segments) => segments.map((s) => `[${formatTime(s.start)}] ${s.text}`).join("\n");

/**
 * Chooses which sampled frames to keep. Black or transition frames compress to tiny JPEGs and static screens give
 * near-identical sizes, so both are dropped; if there are still too many, picks are spread across the video.
 */
export function pickFrames(frames, max = 16, minBytes = 8000) {
  const kept = [];
  for (const f of frames) {
    if (f.bytes < minBytes) continue;
    const last = kept.at(-1);
    if (last && Math.abs(f.bytes - last.bytes) / last.bytes < 0.02) continue;
    kept.push(f);
  }
  if (kept.length <= max) return kept;
  return Array.from({ length: max }, (_, i) => kept[Math.round((i * (kept.length - 1)) / (max - 1))]);
}

/** Seconds between sampled frames: dense for short clips, sparse for long videos. */
export const frameInterval = (durationSeconds) => Math.max(2, Math.ceil(durationSeconds / 32));

/** Whether yt-dlp's metadata describes a video. Instagram leaves out "duration", so a video stream also counts. */
export function looksLikeVideo(info) {
  if (!info || info.extractor_key === "Generic") return false;
  return Number(info.duration) > 0 || (info.formats ?? []).some((f) => Boolean(f.vcodec) && f.vcodec !== "none");
}

/**
 * The one caption track to download for `lang`, from yt-dlp's metadata, or null if there is none.
 * Uploaded captions beat automatic ones. On YouTube, "en-orig" is the original automatic captions and "en" is a
 * translated copy that YouTube rate-limits (HTTP 429), so the original comes first. One track also means one request.
 */
export function pickSubtitles(info, lang) {
  const codes = lang === "en" ? ["en", "eng"] : [lang]; // some sites name English "eng"
  const inLang = (tracks) => {
    const names = Object.keys(tracks ?? {});
    for (const code of codes) {
      const hit = names.includes(code) ? code : names.find((n) => n.startsWith(`${code}-`) && n !== `${code}-orig`);
      if (hit) return hit;
    }
    return null;
  };
  const auto = info?.automatic_captions ?? {};
  if (inLang(info?.subtitles)) return inLang(info.subtitles);
  if (`${lang}-orig` in auto) return `${lang}-orig`;
  return inLang(auto);
}

/** An exact --sub-langs pattern for one track name (yt-dlp reads the value as a regex). */
export const subLangPattern = (name) => `^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;

/** A short, filesystem-safe folder name for a video. */
export const slug = (text) =>
  String(text ?? "video")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "video";

/** Turns a yt-dlp error into advice a person can act on. */
export function explainYtDlpError(stderr) {
  const text = String(stderr);
  if (/timed out|Connection timed out|Read timed out|getaddrinfo|Temporary failure|ECONNRESET|Network is unreachable/i.test(text)) {
    return "Couldn't reach the site (network timeout). Check the internet connection and try again.";
  }
  if (/login|log in|private|sign in|cookies|rate-limit|not available/i.test(text)) {
    return "This post needs a logged-in account (it's private, login-only or rate-limited). If the user agrees, re-run with --cookies <cookies.txt> or --cookies-from-browser firefox.";
  }
  if (/Unsupported URL/i.test(text)) return "yt-dlp doesn't recognise this link as a video. If it's an article, read the page instead.";
  if (/HTTP Error 404|does not exist|unavailable/i.test(text)) return "The video wasn't found. It may have been deleted, or the link is wrong.";
  return `yt-dlp failed: ${text.trim().split("\n").filter(Boolean).at(-1) ?? "unknown error"}. Try updating it (yt-dlp -U).`;
}
