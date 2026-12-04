// The Reels already on Instagram, onto YouTube as Shorts (Thomas, 2026-11-21:
// "all the reels that the ai has posted besides the two pinned posts on
// instagram need to be uploaded and posted as youtube shorts"). His request is
// the approval for these. Each Reel goes up once: an upload, or a refusal, is
// recorded against its Instagram id, and a recorded one is never sent again.
// Run without "go" it only lists what it would upload. "test: <id or link>"
// uploads that one Reel, even while YOUTUBE_CROSSPOST is off (Thomas, 2026-11-27,
// chose "Test one Short now" after Google said public uploads may no longer need
// the API audit), so we can see whether YouTube shows it public.
import { pageText } from "./facebook.ts";
import type { InstagramClient, Media } from "./instagram.ts";
import { SITE_URL } from "./site.ts";
import type { Vault } from "./vault.ts";
import { YouTubeError, type YouTubeClient } from "./youtube.ts";

type Fetch = typeof fetch;

export const igTarget = (mediaId: string) => `ig:${mediaId}`;

/** A Short's title from an Instagram caption: its first line, without hashtags. */
export function titleFromCaption(caption: string | null): string {
  const line = (caption ?? "").split("\n").map((l) => l.replace(/#[\p{L}\p{N}_]+/gu, "").trim()).find((l) => l.length > 0);
  return line || "Wright AI Solutions";
}

export const hashtagsIn = (caption: string | null): string[] => [...new Set((caption ?? "").match(/#[\p{L}\p{N}_]+/gu) ?? [])];

/** Whether a skip entry (an id, a permalink, or its shortcode) names this Reel. */
export function skipped(m: Media, skip: string[]): boolean {
  return skip.some((s) => {
    const t = s.trim().replace(/\/+$/, "");
    if (!t) return false;
    if (t === m.id) return true;
    const code = t.split("/").pop()!;
    return Boolean(m.permalink && code && m.permalink.replace(/\/+$/, "").endsWith(`/${code}`));
  });
}

/** The Reels on the account, oldest first. */
export const reelsOf = (media: Media[]) => media.filter((m) => m.mediaType === "VIDEO" && (m.productType ?? "REELS") === "REELS").sort((a, b) => a.timestamp.localeCompare(b.timestamp));

/** YouTube's daily allowance or its per-channel upload limit: nothing went up, so the rest wait for a later run. */
export const UPLOAD_LIMIT = /quota|uploadLimitExceeded|exceeded the number of videos|rateLimitExceeded|too many/i;

export type BackfillResult = { planned: Media[]; uploaded: { media: Media; url: string }[]; failed: { media: Media; error: string }[]; already: number; stoppedForQuota: boolean };

export async function backfillYouTube(d: { vault: Vault; ig: InstagramClient; yt: YouTubeClient; log: (m: string) => void; skip: string[]; go: boolean; only?: string[]; max?: number; fetchImpl?: Fetch; now?: Date }): Promise<BackfillResult> {
  if (!d.ig.listMedia) throw new Error("This Instagram client can't list the account's posts.");
  const f = d.fetchImpl ?? fetch;
  const reels = reelsOf(await d.ig.listMedia(500));
  // Already sent: by this backfill (target ig:<id>), or by publishDue (target the Vault post that holds this Instagram id).
  const actions = await d.vault.actions(5000);
  // The quoted title is left out: a Reel called "YouTube may pay schools" isn't on YouTube.
  const ytDone = new Set(actions.filter((a) => /YouTube/.test(a.summary.replace(/"[^"]*"/g, "")) && (a.kind === "posted" || a.kind === "post_failed") && a.target).map((a) => a.target!));
  const posts = await d.vault.posts(`"igMediaId" IS NOT NULL`);
  const postByMedia = new Map(posts.map((p) => [p.igMediaId!, p.id]));
  // The pipeline's own Reels (src/pipeline/reel.ts) log both the Instagram post and the YouTube upload against
  // the Reel's subject, with the Instagram link (or id) as the Instagram post's detail. Without this, every Reel
  // the hourly runs had already sent to YouTube since 2026-11-29 waited here to go up a second time.
  const subjectByMedia = new Map<string, string>();
  for (const a of actions) {
    if (a.kind !== "posted" || !a.target || !a.detail || !/\bto Instagram\b/.test(a.summary.replace(/"[^"]*"/g, ""))) continue;
    subjectByMedia.set(a.detail.trim().replace(/\/+$/, ""), a.target);
  }
  const subjectOf = (m: Media) => subjectByMedia.get(m.id) ?? (m.permalink ? subjectByMedia.get(m.permalink.trim().replace(/\/+$/, "")) : undefined);
  const done = (m: Media) => {
    if (ytDone.has(igTarget(m.id)) || (postByMedia.has(m.id) && ytDone.has(postByMedia.get(m.id)!))) return true;
    const subject = subjectOf(m);
    return subject !== undefined && ytDone.has(subject);
  };

  const result: BackfillResult = { planned: [], uploaded: [], failed: [], already: 0, stoppedForQuota: false };
  for (const m of reels) {
    if (skipped(m, d.skip)) continue;
    if (d.only?.length && !skipped(m, d.only)) continue;
    if (done(m)) {
      result.already++;
      continue;
    }
    result.planned.push(m);
  }
  if (d.only?.length) result.planned = result.planned.slice(0, 1);
  const skippedCount = reels.length - result.planned.length - result.already;
  // Paced (Thomas, 2026-11-29: "post all the content ... without hitting its post limit"): at most max a run.
  const waiting = d.max && d.max > 0 && result.planned.length > d.max ? result.planned.length - d.max : 0;
  if (waiting) result.planned = result.planned.slice(0, d.max);
  d.log(`${reels.length} Reels on Instagram; ${result.planned.length + waiting} to upload to YouTube, ${result.already} already there, ${skippedCount} skipped as asked.`);
  for (const m of result.planned) d.log(`  ${m.timestamp.slice(0, 10)}  ${m.id}  ${m.permalink ?? ""}  "${titleFromCaption(m.caption).slice(0, 70)}"`);
  if (waiting) d.log(`At most ${d.max} this run; ${waiting} more wait for the next one.`);
  if (!d.go) return result;
  // The Vault's Pause stops this too (security check, 2026-11-21).
  if ((await d.vault.settings()).paused) {
    d.log("Paused on the Vault page, so nothing was uploaded. Resume it there first.");
    result.planned = [];
    return result;
  }

  for (const m of result.planned) {
    const title = titleFromCaption(m.caption);
    try {
      if (!m.mediaUrl) throw new Error("Instagram gave no video address for it.");
      const res = await f(m.mediaUrl, { signal: AbortSignal.timeout(5 * 60_000) });
      if (!res.ok) throw new Error(`Instagram's video address answered ${res.status}.`);
      const video = new Uint8Array(await res.arrayBuffer());
      const r = await d.yt.uploadShort(video, { title, description: pageText(m.caption ?? "", SITE_URL()), tags: hashtagsIn(m.caption) });
      result.uploaded.push({ media: m, url: r.url });
      const locked = r.privacy && r.privacy !== "public" ? ` YouTube kept it ${r.privacy} until Google's API audit passes.` : "";
      if (d.only?.length) d.log(`YouTube says it is ${r.privacy ?? "unknown"}${r.privacy === "public" ? ": public uploads work without the audit." : "."}`);
      d.log(`Uploaded "${title}" to YouTube: ${r.url}.${locked}`);
      await d.vault.logAction({ kind: "posted", summary: `Posted the Instagram Reel "${title.slice(0, 80)}" to YouTube as a Short (${d.only?.length ? "a one-Short test you chose" : "you asked for all past Reels"}).${locked}`, detail: `${r.url} (from ${m.permalink ?? m.id})`, target: igTarget(m.id), onInstagram: true }, d.now);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      // Out of YouTube's daily allowance: nothing went up, so the rest wait for the next run.
      if (err instanceof YouTubeError && UPLOAD_LIMIT.test(error)) {
        result.stoppedForQuota = true;
        d.log(`YouTube's daily upload allowance is used up; ${result.planned.length - result.uploaded.length - result.failed.length} Reels wait for the next run.`);
        break;
      }
      result.failed.push({ media: m, error });
      d.log(`YouTube refused "${title}": ${error}`);
      await d.vault.logAction({ kind: "post_failed", summary: `Tried to post the Instagram Reel "${title.slice(0, 80)}" to YouTube; it was refused, and it won't be tried again on its own.`, detail: error.slice(0, 500), target: igTarget(m.id), onInstagram: true, ok: false }, d.now);
    }
  }
  return result;
}
