// Long videos for the YouTube channel (Thomas, 2026-11-29: "lets shift to longer content for my youtube channel",
// then a Hundred Years' War series; 2026-11-30, on the 5 minute pilot: "its good to post on youtube as a video not a
// short"). A video he approved sits in posts/youtube/ with an entry in videos.json. Run without "go: <id>" it only
// lists them; "go: <id>" uploads that one, once, as a normal public video. An upload or a refusal is recorded
// against its id, and a recorded one is never sent again.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Vault } from "./vault.ts";
import { UPLOAD_LIMIT } from "./youtube-backfill.ts";
import type { YouTubeClient } from "./youtube.ts";

export type LongVideo = { id: string; file: string; title: string; description: string; tags: string[]; categoryId?: string };

export const VIDEO_DIR = "posts/youtube";
export const videoTarget = (id: string) => `yt-video:${id}`;

/** The entries of posts/youtube/videos.json, checked: an id, a .mp4 in that folder, a title and a description each. */
export function parseVideos(json: unknown): LongVideo[] {
  if (!Array.isArray(json)) throw new Error("videos.json must be a list.");
  const seen = new Set<string>();
  return json.map((v, i) => {
    const e = v as Partial<LongVideo>;
    if (!e.id || !/^[a-z0-9-]+$/.test(e.id)) throw new Error(`Entry ${i + 1} needs an id of small letters, digits and dashes.`);
    if (seen.has(e.id)) throw new Error(`The id ${e.id} is used twice.`);
    seen.add(e.id);
    if (!e.file || !/^[\w.-]+\.mp4$/.test(e.file)) throw new Error(`${e.id}: file must be an .mp4 name in ${VIDEO_DIR}.`);
    if (!e.title?.trim()) throw new Error(`${e.id}: no title.`);
    if (!e.description?.trim()) throw new Error(`${e.id}: no description.`);
    return { id: e.id, file: e.file, title: e.title.trim(), description: e.description.trim(), tags: Array.isArray(e.tags) ? e.tags.map(String) : [], categoryId: e.categoryId };
  });
}

/** "go: <id>" from the subject box, or null. */
export const goId = (arg: string) => /^go:\s*([a-z0-9-]+)/i.exec(arg.trim())?.[1]?.toLowerCase() ?? null;

export type VideoResult = { listed: { video: LongVideo; done: boolean }[]; uploaded: string | null; error: string | null };

export async function uploadLongVideo(d: { vault: Vault; yt: YouTubeClient; log: (m: string) => void; arg: string; dir?: string; readBytes?: (path: string) => Promise<Uint8Array>; now?: Date }): Promise<VideoResult> {
  const dir = d.dir ?? VIDEO_DIR;
  const read = d.readBytes ?? (async (p: string) => new Uint8Array(await readFile(p)));
  const videos = parseVideos(JSON.parse(Buffer.from(await read(join(dir, "videos.json"))).toString("utf8")));
  const actions = await d.vault.actions(5000);
  // A refusal for YouTube's upload limit sent nothing, so it doesn't count: that video can go on a later run.
  const done = new Set(actions.filter((a) => a.target?.startsWith("yt-video:") && (a.kind === "posted" || (a.kind === "post_failed" && !UPLOAD_LIMIT.test(a.detail ?? "")))).map((a) => a.target!));
  const result: VideoResult = { listed: videos.map((video) => ({ video, done: done.has(videoTarget(video.id)) })), uploaded: null, error: null };
  for (const l of result.listed) d.log(`  ${l.video.id}  ${l.done ? "already sent" : "waiting"}  "${l.video.title}"`);
  const id = goId(d.arg);
  if (!id) {
    d.log('Nothing uploaded. Put "go: <id>" in the subject box to upload that video.');
    return result;
  }
  const entry = result.listed.find((l) => l.video.id === id);
  if (!entry) throw new Error(`No video with the id ${id} in ${dir}/videos.json.`);
  if (entry.done) {
    d.log(`${id} was already sent to YouTube once, so it isn't sent again.`);
    return result;
  }
  // The Vault's Pause stops this too, like every other upload.
  if ((await d.vault.settings()).paused) {
    d.log("Paused on the Vault page, so nothing was uploaded. Resume it there first.");
    return result;
  }
  if (!d.yt.uploadVideo) throw new Error("This YouTube client can't upload long videos.");
  const v = entry.video;
  try {
    const bytes = await read(join(dir, v.file));
    const r = await d.yt.uploadVideo(bytes, { title: v.title, description: v.description, tags: v.tags, categoryId: v.categoryId });
    result.uploaded = r.url;
    d.log(`Uploaded "${v.title}" to YouTube as a video: ${r.url} (YouTube says ${r.privacy ?? "unknown"}).`);
    await d.vault.logAction({ kind: "posted", summary: `Posted the long video "${v.title.slice(0, 80)}" to YouTube (you approved it).`, detail: r.url, target: videoTarget(v.id) }, d.now);
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    result.error = error;
    const limit = UPLOAD_LIMIT.test(error);
    d.log(`YouTube refused "${v.title}": ${error}${limit ? " Nothing went up; run it again once the channel's upload limit resets." : ""}`);
    await d.vault.logAction({ kind: "post_failed", summary: limit ? `Tried to post the long video "${v.title.slice(0, 80)}" to YouTube; the channel hit its upload limit, so nothing went up and it can be run again later.` : `Tried to post the long video "${v.title.slice(0, 80)}" to YouTube; it was refused, and it won't be tried again on its own.`, detail: error.slice(0, 500), target: videoTarget(v.id), ok: false }, d.now);
  }
  return result;
}
