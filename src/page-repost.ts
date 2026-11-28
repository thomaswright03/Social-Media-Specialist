// Reposts the Page's older Reels (Thomas, 2026-11-28: "Do a repost of all facebook posts that were posted more than
// 48 hours ago from this moment right now."). Until 2026-11-27 the Meta app was in Development mode, so everything
// it put on the Page was shown only to Thomas and every post sat at 0 views. His request is the approval for these.
// Each Reel posted before the cutoff goes up again once, as a new Page Reel with its own description, oldest first.
// A repost, or a refusal, is recorded against the old Reel's id and never sent again; the old Reels are left as
// they are (deleting them is his to do). Run without "go" it only lists what it would repost.
import type { FacebookPageClient, PageReelFile } from "./facebook.ts";
import { InstagramError } from "./instagram.ts";
import type { Vault } from "./vault.ts";

type Fetch = typeof fetch;

export const repostTarget = (videoId: string) => `fb-repost:${videoId}`;
export const RATE_LIMITED = /limit how often/i;
export const REPOST_AGE_MS = 48 * 3600_000;

/** The cutoff from the subject box ("go before 2026-11-26T18:52Z"), else 48 hours before now. */
export function repostCutoff(arg: string, now: Date): Date {
  const m = /before[:\s]+(\S+)/i.exec(arg);
  if (m) {
    const t = Date.parse(m[1]!);
    if (Number.isFinite(t)) return new Date(t);
  }
  return new Date(now.getTime() - REPOST_AGE_MS);
}

const title = (r: PageReelFile) => ((r.description ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "Reel").slice(0, 80);

export type RepostResult = { planned: PageReelFile[]; reposted: { reel: PageReelFile; permalink: string | null }[]; failed: { reel: PageReelFile; error: string }[]; already: number; newer: number };

export async function repostPage(d: { vault: Vault; page: FacebookPageClient; log: (m: string) => void; go: boolean; cutoff: Date; fetchImpl?: Fetch; now?: Date }): Promise<RepostResult> {
  if (!d.page.reelFiles || !d.page.publishReelFile) throw new Error("This Facebook Page client can't list or upload Reels.");
  const f = d.fetchImpl ?? fetch;
  const reels = (await d.page.reelFiles(500)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  // Facebook's spam limit ("We limit how often you can post") refuses before anything goes out, so those can run again.
  const final = (a: { kind: string; detail: string | null }) => a.kind === "posted" || (a.kind === "post_failed" && !RATE_LIMITED.test(a.detail ?? ""));
  const done = new Set((await d.vault.actions(5000)).filter((a) => a.target?.startsWith("fb-repost:") && final(a)).map((a) => a.target!));
  const result: RepostResult = { planned: [], reposted: [], failed: [], already: 0, newer: 0 };
  for (const r of reels) {
    if (!(Date.parse(r.createdAt) < d.cutoff.getTime())) result.newer++;
    else if (done.has(repostTarget(r.id))) result.already++;
    else result.planned.push(r);
  }
  d.log(`${reels.length} Reels on the Page; ${result.planned.length} posted before ${d.cutoff.toISOString()} to repost, ${result.already} already reposted, ${result.newer} newer (left alone).`);
  for (const r of result.planned) d.log(`  ${r.createdAt.slice(0, 16)}  ${r.id}  ${r.permalink ?? ""}  "${title(r)}"`);
  if (!d.go) return result;
  if ((await d.vault.settings()).paused) {
    d.log("Paused on the Vault page, so nothing was reposted. Resume it there first.");
    result.planned = [];
    return result;
  }

  for (const r of result.planned) {
    try {
      if (!r.source) throw new InstagramError("Facebook gave no video file for it.", null, null);
      const res = await f(r.source, { signal: AbortSignal.timeout(5 * 60_000) });
      if (!res.ok) throw new Error(`Facebook's video address answered ${res.status}.`);
      const video = new Uint8Array(await res.arrayBuffer());
      const out = await d.page.publishReelFile(video, r.description ?? "");
      result.reposted.push({ reel: r, permalink: out.permalink });
      d.log(`Reposted "${title(r)}": ${out.permalink ?? out.videoId}.`);
      await d.vault.logAction({ kind: "posted", summary: `Reposted the Page Reel "${title(r)}" to the Facebook Page (you asked to repost everything older than 48 hours, hidden while the app was in Development mode).`, detail: `${out.permalink ?? out.videoId} (old: ${r.permalink ?? r.id})`, target: repostTarget(r.id), onInstagram: false }, d.now);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      result.failed.push({ reel: r, error });
      if (RATE_LIMITED.test(error)) {
        d.log(`Facebook's posting limit was hit; "${title(r)}" and the rest wait for the next run.`);
        await d.vault.logAction({ kind: "post_failed", summary: `Facebook's posting limit held back the repost of "${title(r)}"; it goes on the next run.`, detail: error.slice(0, 500), target: repostTarget(r.id), onInstagram: false, ok: false }, d.now);
        break;
      }
      d.log(`Facebook refused the repost of "${title(r)}": ${error}`);
      await d.vault.logAction({ kind: "post_failed", summary: `Tried to repost the Page Reel "${title(r)}"; it was refused, and it won't be tried again on its own.`, detail: error.slice(0, 500), target: repostTarget(r.id), onInstagram: false, ok: false }, d.now);
    }
  }
  return result;
}
