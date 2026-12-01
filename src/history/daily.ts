// One history video a day on YouTube (Thomas, 2026-12-01: "I want one of the youtube uploads everyday to be a part
// of a longer youtube series uploaded as a video not a short. Just one a day"). The run picks the next episode of
// the series (series.ts), writes and fact-checks it, makes the video and checks it, and uploads it as a normal public
// video only when every check passed. One upload a day at most, each episode once, and the Vault's Pause stops it.
// Every stage and the upload are logged on the History list.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser } from "playwright";
import type { Check } from "../pipeline/gates.ts";
import { arizonaDay } from "../time.ts";
import type { Vault } from "../vault.ts";
import { UPLOAD_LIMIT } from "../youtube-backfill.ts";
import type { YouTubeClient } from "../youtube.ts";
import { checkEpisode, failed, parseEpisode, type EpisodeData } from "./episode.ts";
import { layoutCheck, makeVideo, type Voice } from "./make.ts";
import { countryNames } from "./render.ts";
import { nextUp, scriptPrompt, writeEpisode, type Ask } from "./script.ts";
import { nextEpisode, SERIES, videoTitleOf, type Episode } from "./series.ts";

export const historyTarget = (id: string) => `yt-history:${id}`;
export const YT_EDUCATION = "27";

type Action = { kind: string; target: string | null; detail: string | null; createdAt: string };

/** Episodes that are finished: uploaded, or refused for a reason other than the channel's upload limit. */
export function doneEpisodes(actions: Action[]): Set<string> {
  return new Set(actions.filter((a) => a.target?.startsWith("yt-history:") && (a.kind === "posted" || (a.kind === "post_failed" && !UPLOAD_LIMIT.test(a.detail ?? "")))).map((a) => a.target!.slice("yt-history:".length)));
}

/** True when a history video already went up today (Arizona day). */
export const postedToday = (actions: Action[], now: Date) => actions.some((a) => a.kind === "posted" && a.target?.startsWith("yt-history:") && arizonaDay(new Date(a.createdAt)) === arizonaDay(now));

const summary = (checks: Check[]) => failed(checks).map((c) => `${c.name}${c.detail ? ` (${c.detail})` : ""}`).join("; ").slice(0, 1500);

export type HistoryResult = { episode: Episode | null; file: string | null; uploaded: string | null; checks: Check[]; error: string | null; skipped?: string };

export async function runHistory(d: {
  vault: Vault;
  yt: YouTubeClient | null;
  browser: Browser;
  ask: Ask;
  askCold?: Ask;
  voice: Voice;
  log: (m: string) => void;
  dir: string;
  upload: boolean;
  /** Make this episode instead of the next one (by hand). */
  episodeId?: string;
  /** A script already written (episode.json), to skip the script stage. */
  scriptFile?: string;
  now?: Date;
  workers?: number;
  /** For tests: the layout check and the video stage. */
  layout?: typeof layoutCheck;
  make?: typeof makeVideo;
  countries?: Set<string>;
}): Promise<HistoryResult> {
  const lay = d.layout ?? layoutCheck;
  const mk = d.make ?? makeVideo;
  const now = d.now ?? new Date();
  const res: HistoryResult = { episode: null, file: null, uploaded: null, checks: [], error: null };
  if ((await d.vault.settings()).paused) {
    d.log("Paused on the Vault page, so no history video today.");
    return { ...res, skipped: "paused" };
  }
  const actions = await d.vault.actions(5000);
  if (d.upload && postedToday(actions, now)) {
    d.log("Today's history video is already on YouTube.");
    return { ...res, skipped: "already today" };
  }
  const done = doneEpisodes(actions);
  const e = d.episodeId ? SERIES.find((x) => x.id === d.episodeId) ?? null : nextEpisode(done);
  if (d.episodeId && !e) throw new Error(`No episode ${d.episodeId} in the series (src/history/series.ts).`);
  if (!e) {
    d.log("Every episode in the series is up. Add the next wars to src/history/series.ts.");
    return { ...res, skipped: "series finished" };
  }
  if (d.upload && done.has(e.id)) {
    d.log(`${e.id} was already sent to YouTube once, so it isn't sent again.`);
    return { ...res, episode: e, skipped: "already sent" };
  }
  res.episode = e;
  const target = historyTarget(e.id);
  const title = videoTitleOf(e);
  d.log(`Making "${title}"`);
  const countries = d.countries ?? (await countryNames());

  // Stage 1: the script and its fact-check (or a script given by hand, which still goes through its checks).
  let ep: EpisodeData | null;
  if (d.scriptFile) {
    ep = parseEpisode(await readFile(d.scriptFile, "utf8"));
    res.checks = checkEpisode(ep, { nextTitle: nextUp(e)?.title ?? null, countries });
    if (failed(res.checks).length) ep = null;
  } else {
    const s = await writeEpisode(e, { ask: d.ask, askCold: d.askCold, log: d.log, countries });
    ep = s.episode;
    res.checks = s.checks;
  }
  await d.vault.logAction({ kind: "stage", summary: ep ? `History video "${title}": the script passed its checks and the fact-check.` : `History video "${title}": the script failed its checks, so nothing was made today.`, detail: ep ? null : summary(res.checks), target, ok: Boolean(ep) }, now);
  if (!ep) return res;
  await writeFile(join(d.dir, "episode.json"), JSON.stringify(ep, null, 1));

  // Stage 2: the layout, drawn once with estimated timing; one rewrite of the shots whose text collides.
  let layout = await lay(d.browser, ep, join(d.dir, "layout"));
  if (!layout.check.passed && !d.scriptFile) {
    d.log(`  layout: ${layout.check.detail}; asking for a fix`);
    try {
      const fixed = parseEpisode(await d.ask(scriptPrompt(e, { previous: JSON.stringify(ep), problems: ["On-screen text collides. Shorten or move the text in these shots and change nothing else:", ...layout.problems.slice(0, 20)] })));
      if (!failed(checkEpisode(fixed, { nextTitle: nextUp(e)?.title ?? null, countries })).length) {
        ep = fixed;
        layout = await lay(d.browser, ep, join(d.dir, "layout"));
        await writeFile(join(d.dir, "episode.json"), JSON.stringify(ep, null, 1));
      }
    } catch (err) {
      d.log(`  the layout fix failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  res.checks.push(layout.check);
  if (!layout.check.passed) {
    await d.vault.logAction({ kind: "stage", summary: `History video "${title}": text on screen still collides, so nothing was made today.`, detail: layout.check.detail ?? null, target, ok: false }, now);
    return res;
  }

  // Stage 3: voice, sound, frames, and the checks on the finished file.
  const made = await mk(ep, { browser: d.browser, voice: d.voice, dir: d.dir, log: d.log, workers: d.workers });
  res.file = made.file;
  res.checks.push(...made.checks);
  const bad = failed(made.checks);
  await d.vault.logAction({ kind: "stage", summary: bad.length ? `History video "${title}" was made but failed its checks, so it wasn't uploaded.` : `History video "${title}" was made: ${(made.seconds / 60).toFixed(1)} minutes, ${made.cues} sound effects (${made.perMinute.toFixed(0)} a minute), every check passed.`, detail: bad.length ? summary(bad) : null, target, ok: !bad.length }, now);
  for (const c of made.checks) d.log(`  ${c.passed ? "pass" : "FAIL"}  ${c.name}${c.detail ? ` (${c.detail})` : ""}`);
  if (bad.length) return res;

  if (!d.upload) {
    d.log("Made and checked. Not uploaded (upload is off for this run).");
    return res;
  }
  if (!d.yt?.uploadVideo) {
    res.error = "YouTube isn't set up, so nothing was uploaded.";
    d.log(res.error);
    return res;
  }
  // Paused while it was being made? Check again right before the upload.
  if ((await d.vault.settings()).paused) {
    d.log("Paused on the Vault page while it was being made, so it wasn't uploaded.");
    return { ...res, skipped: "paused" };
  }
  try {
    const r = await d.yt.uploadVideo(new Uint8Array(await readFile(made.file)), { title: ep.title?.trim() || title, description: ep.description, tags: ep.tags, categoryId: YT_EDUCATION });
    res.uploaded = r.url;
    d.log(`Uploaded "${title}" to YouTube: ${r.url} (YouTube says ${r.privacy ?? "unknown"}).`);
    await d.vault.logAction({ kind: "posted", summary: `Posted today's history video "${title.slice(0, 90)}" to YouTube (${(made.seconds / 60).toFixed(1)} min).`, detail: r.url, target }, now);
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    res.error = error;
    const limit = UPLOAD_LIMIT.test(error);
    d.log(`YouTube refused "${title}": ${error}`);
    await d.vault.logAction({ kind: "post_failed", summary: limit ? `Tried to post the history video "${title.slice(0, 80)}"; the channel hit its upload limit, so it goes again tomorrow.` : `Tried to post the history video "${title.slice(0, 80)}"; YouTube refused it, and it won't be tried again on its own.`, detail: error.slice(0, 500), target, ok: false }, now);
  }
  return res;
}
