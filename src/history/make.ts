// From a checked script to a finished history video: the narrator's voice shot by shot, the timing, the sound
// effects from the engine's own cues, the music, the frames, and the checks on the result (Thomas, 2026-12-01:
// "time minimums of 5 minutes AND lots of sound effects throughout the video that tie into animations").
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser } from "playwright";
import { check, type Check } from "../pipeline/gates.ts";
import { MIN_SECONDS, type EpisodeData } from "./episode.ts";
import { buildPage, cueList, decodeAudio, openPage, pageErrors, probeSeconds, renderVideo, textProblems, type Timing } from "./render.ts";
import { mixSoundtrack, RATE, wav, type Cue } from "./sfx.ts";

/** The narrator's audio for one line (any format ffmpeg reads). */
export type Voice = (text: string) => Promise<Buffer>;

/** Sound effects a minute, at least: "lots of sound effects throughout the video". */
export const MIN_CUES_PER_MINUTE = 12;
/** And no stretch longer than this without one. */
export const MAX_SILENT_GAP = 8;
const LEAD = 0.35; // the picture comes in before the voice
const TAIL = 0.45; // and stays a moment after

/** Timing from the length of each shot's voice. The title and end cards get room for their music stings. */
export function timingFrom(ep: EpisodeData, voiceSeconds: number[]): Timing {
  let t = 0;
  return ep.shots.map((s, i) => {
    const min = s.scene.type === "title" ? 4.5 : s.scene.type === "end" ? 6 : 2.6;
    const len = Math.max(min, LEAD + (voiceSeconds[i] ?? 0) + TAIL);
    const row = { start: +t.toFixed(3), len: +len.toFixed(3), vo: +(t + LEAD).toFixed(3) };
    t += len;
    return row;
  });
}

/** A first guess at the timing from the words (2.5 a second), for the layout check before anything is voiced. */
export const estimateTiming = (ep: EpisodeData) => timingFrom(ep, ep.shots.map((s) => s.text.split(/\s+/).filter(Boolean).length / 2.5));

export const lengthOf = (t: Timing) => (t.length ? t.at(-1)!.start + t.at(-1)!.len : 0);

/** The sound checks: enough of them, none of the shots silent, no long gap. */
export function soundChecks(cues: Cue[], timing: Timing): Check[] {
  const seconds = lengthOf(timing);
  const perMin = cues.length / (seconds / 60);
  const quiet = timing.map((_, i) => i).filter((i) => !cues.some((c) => c.shot === i && c.kind !== "swish"));
  let gap = 0, last = 0;
  for (const c of [...cues].sort((a, b) => a.t - b.t)) { gap = Math.max(gap, c.t - last); last = c.t; }
  gap = Math.max(gap, seconds - last);
  return [
    check(`At least ${MIN_CUES_PER_MINUTE} sound effects a minute, each one fired by an animation`, perMin >= MIN_CUES_PER_MINUTE, `${cues.length} sounds, ${perMin.toFixed(1)} a minute`),
    check("Every shot has its own sound effects", quiet.length === 0, quiet.length ? `silent shots: ${quiet.slice(0, 8).map((i) => i + 1).join(", ")}` : undefined),
    check(`No stretch over ${MAX_SILENT_GAP} seconds without a sound effect`, gap <= MAX_SILENT_GAP, `longest gap ${gap.toFixed(1)} s`),
  ];
}

/** Draws every shot once, with estimated timing, and reports overlapping or cut-off text and page errors. */
export async function layoutCheck(browser: Browser, ep: EpisodeData, dir: string, timing = estimateTiming(ep)): Promise<{ check: Check; problems: string[] }> {
  const file = await buildPage(dir, ep, timing);
  const page = await openPage(browser, file);
  try {
    const problems = [...(await textProblems(page, timing)), ...pageErrors(page).map((e) => `the page failed: ${e}`)];
    return { check: check("No text overlaps other text or runs off the frame", problems.length === 0, problems.slice(0, 6).join("; ") || undefined), problems };
  } finally {
    await page.close();
  }
}

export type Made = { file: string; seconds: number; cues: number; perMinute: number; checks: Check[]; timing: Timing };

/** Voices, times, mixes and draws the episode into `dir`/video.mp4, then measures the result. */
export async function makeVideo(ep: EpisodeData, d: { browser: Browser; voice: Voice; dir: string; log: (m: string) => void; workers?: number; fps?: number }): Promise<Made> {
  await mkdir(d.dir, { recursive: true });
  d.log(`  voicing ${ep.shots.length} shots`);
  const clips: Float32Array[] = new Array(ep.shots.length);
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < ep.shots.length) {
      const i = next++;
      const s = ep.shots[i]!;
      clips[i] = await decodeAudio(await d.voice(s.say?.trim() || s.text), RATE);
    }
  }));
  const timing = timingFrom(ep, clips.map((c) => c.length / RATE));
  const seconds = lengthOf(timing);
  d.log(`  narration done: ${(seconds / 60).toFixed(1)} minutes`);

  const file = await buildPage(join(d.dir, "page"), ep, timing);
  const page = await openPage(d.browser, file);
  let cues: Cue[];
  let text: string[];
  try {
    cues = await cueList(page);
    text = await textProblems(page, timing);
  } finally {
    await page.close();
  }
  const voiceTrack = new Float32Array(Math.ceil((seconds + 1) * RATE));
  clips.forEach((c, i) => { const at = Math.round(timing[i]!.vo * RATE); voiceTrack.set(c.subarray(0, Math.max(0, voiceTrack.length - at)), at); });
  const mix = mixSoundtrack(voiceTrack, cues, seconds);
  const soundtrack = join(d.dir, "soundtrack.wav");
  await writeFile(soundtrack, wav(mix.audio));
  d.log(`  ${cues.length} sound effects (${mix.perMinute.toFixed(1)} a minute); drawing the frames`);
  const out = await renderVideo({ browser: d.browser, file, seconds, soundtrack, out: join(d.dir, "video.mp4"), workers: d.workers, fps: d.fps, log: d.log });
  const measured = await probeSeconds(out);
  const checks = [
    check(`At least ${MIN_SECONDS / 60} minutes long (measured by ffprobe)`, measured >= MIN_SECONDS, `${measured.toFixed(1)} s`),
    check("The video is as long as its narration", Math.abs(measured - seconds) < 1.5, `${measured.toFixed(1)} s for ${seconds.toFixed(1)} s of shots`),
    ...soundChecks(cues, timing),
    check("No text overlaps other text or runs off the frame", text.length === 0, text.slice(0, 6).join("; ") || undefined),
  ];
  return { file: out, seconds: measured, cues: cues.length, perMinute: mix.perMinute, checks, timing };
}
