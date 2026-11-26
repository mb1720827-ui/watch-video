import assert from "node:assert/strict";
import { test } from "node:test";
import { explainYtDlpError, formatTime, frameInterval, looksLikeVideo, parseVtt, pickFrames, pickSubtitles, slug, subLangPattern, transcriptText } from "../skills/watch/scripts/lib.mjs";

test("parses captions: timings, tags, entities and repeated auto-caption lines", () => {
  const vtt = [
    "WEBVTT",
    "",
    "00:00:00.000 --> 00:00:01.100",
    "This is part 4",
    "",
    "00:00:01.101 --> 00:00:03.741 align:start position:0%",
    "where I build <c>tools</c>",
    "",
    "00:00:03.742 --> 00:00:05.000",
    "where I build tools",
    "",
    "00:01:05.000 --> 00:01:06.000",
    "work &amp; life",
  ].join("\r\n");
  const segments = parseVtt(vtt);
  assert.deepEqual(segments, [
    { start: 0, text: "This is part 4" },
    { start: 1.101, text: "where I build tools" },
    { start: 65, text: "work & life" },
  ]);
  assert.equal(transcriptText(segments), "[0:00] This is part 4\n[0:01] where I build tools\n[1:05] work & life");
});

test("keeps the fuller line when a rolling caption grows", () => {
  assert.deepEqual(parseVtt("WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nhello\n\n00:00:01.000 --> 00:00:02.000\nhello world"), [{ start: 0, text: "hello world" }]);
});

test("drops blank and duplicate frames and spreads picks across long videos", () => {
  const f = (at, bytes) => ({ file: `f${at}.jpg`, at, bytes });
  assert.deepEqual(pickFrames([f(0, 40000), f(4, 40300), f(8, 3000), f(12, 52000)]).map((x) => x.at), [0, 12]);
  const many = Array.from({ length: 30 }, (_, i) => f(i * 2, 20000 + i * 5000));
  assert.deepEqual(pickFrames(many, 5).map((x) => x.at), [0, 14, 30, 44, 58]);
});

test("samples short clips densely and long videos sparsely", () => {
  assert.equal(frameInterval(36), 2);
  assert.equal(frameInterval(3600), 113);
  assert.equal(formatTime(3725), "1:02:05");
});

test("recognises videos, including Instagram metadata without a duration", () => {
  assert.equal(looksLikeVideo({ extractor_key: "Instagram", formats: [{ vcodec: "none" }, { vcodec: "avc1" }] }), true);
  assert.equal(looksLikeVideo({ extractor_key: "TikTok", duration: 36 }), true);
  assert.equal(looksLikeVideo({ extractor_key: "Generic", duration: 99 }), false);
  assert.equal(looksLikeVideo({ extractor_key: "Instagram", formats: [{ vcodec: "none" }] }), false);
  assert.equal(looksLikeVideo(null), false);
});

test("explains yt-dlp errors in plain words", () => {
  assert.match(explainYtDlpError("ERROR: Read timed out. (read timeout=20.0)"), /network timeout/);
  assert.match(explainYtDlpError("ERROR: [Instagram] x: login required to view this post"), /--cookies/);
  assert.match(explainYtDlpError("ERROR: Unsupported URL: https://example.com"), /isn't a video|doesn't recognise/);
  assert.match(explainYtDlpError("ERROR: HTTP Error 404: Not Found"), /wasn't found/);
  assert.match(explainYtDlpError("ERROR: something odd"), /something odd.*yt-dlp -U/);
});

test("makes safe folder names", () => {
  assert.equal(slug("Why queues matter! (Part 2)"), "why-queues-matter-part-2");
  assert.equal(slug(""), "video");
});

test("picks one caption track, preferring the original over YouTube's auto-translated copy", () => {
  // YouTube lists "en-orig" (the original captions) and "en" (a translated copy it rate-limits with HTTP 429).
  const youtube = { subtitles: {}, automatic_captions: { "en-orig": [{}], en: [{}], fr: [{}] } };
  assert.equal(pickSubtitles(youtube, "en"), "en-orig");
  // Captions the creator uploaded beat automatic ones, exact language first.
  assert.equal(pickSubtitles({ subtitles: { "en-GB": [{}], en: [{}] }, automatic_captions: { "en-orig": [{}] } }, "en"), "en");
  assert.equal(pickSubtitles({ subtitles: { "en-US": [{}] }, automatic_captions: {} }, "en"), "en-US");
  // Other sites have no "-orig" track.
  assert.equal(pickSubtitles({ automatic_captions: { en: [{}] } }, "en"), "en");
  assert.equal(pickSubtitles({ subtitles: { fr: [{}] }, automatic_captions: { "fr-orig": [{}], en: [{}] } }, "fr"), "fr");
  // Some sites name English "eng".
  assert.equal(pickSubtitles({ subtitles: { eng: [{}] }, automatic_captions: {} }, "en"), "eng");
  // No captions in that language: let speech-to-text or the frames do the work.
  assert.equal(pickSubtitles({ subtitles: { de: [{}] }, automatic_captions: {} }, "en"), null);
  assert.equal(pickSubtitles({}, "en"), null);
});

test("turns a caption track name into an exact --sub-langs pattern", () => {
  assert.equal(subLangPattern("en-orig"), "^en-orig$");
  assert.equal(subLangPattern("zh-Hans"), "^zh-Hans$");
  assert.equal(subLangPattern("a.b+c"), String.raw`^a\.b\+c$`);
});
