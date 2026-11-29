// How each account is doing, for Thomas's "how each account is doing and where
// we are on the path to monetization" (2026-11-29). Reads only: Instagram and
// Page insights, the channel's videos and its Analytics. Never posts or
// changes anything. A number a platform won't give stays null with the reason.
import type { FacebookPageClient } from "./facebook.ts";
import { call, type InstagramClient } from "./instagram.ts";
import { YT_API, type YouTubeClient } from "./youtube.ts";

const DAY = 86_400_000;
const why = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 200);
const within = (iso: string, days: number, now: number) => Date.parse(iso) >= now - days * DAY;
type Item = { when: string; link: string | null; views: number | null; title: string };
const rank = (items: Item[]) => {
  const scored = items.filter((x) => typeof x.views === "number").sort((a, b) => b.views! - a.views!);
  return { best: scored.slice(0, 3), worst: scored.slice(-3).reverse() };
};
const sum = (xs: (number | null)[]) => (xs.some((x) => typeof x === "number") ? xs.reduce<number>((a, x) => a + (x ?? 0), 0) : null);
const short = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").slice(0, 70);

export async function instagramStats(ig: InstagramClient, token: string, now = Date.now()) {
  const errors: string[] = [];
  const a = await ig.account();
  const media = (await ig.listMedia?.(200).catch((err) => (errors.push(`media: ${why(err)}`), []))) ?? [];
  const recent = media.filter((m) => within(m.timestamp, 28, now));
  const items: Item[] = [];
  for (const m of recent) {
    const i = await ig.reelInsights?.(m.id).catch(() => null);
    items.push({ when: m.timestamp, link: m.permalink, views: i?.views ?? null, title: short(m.caption) });
  }
  const account = async (days: number) => {
    const until = Math.floor(now / 1000);
    const since = until - days * 86_400;
    const out: Record<string, number | null> = {};
    for (const metric of ["views", "reach", "accounts_engaged", "total_interactions", "follows_and_unfollows"]) {
      try {
        const r = await call(fetch, "GET", `${a.id}/insights`, token, { metric, period: "day", metric_type: "total_value", since: String(since), until: String(until) });
        const v = (r.data as { total_value?: { value?: number } }[] | undefined)?.[0]?.total_value?.value;
        out[metric] = typeof v === "number" ? v : null;
      } catch (err) {
        out[metric] = null;
        errors.push(`${metric} ${days}d: ${why(err)}`);
      }
    }
    return out;
  };
  const last7 = items.filter((x) => within(x.when, 7, now));
  return {
    username: a.username,
    followers: a.followers,
    postsInAll: a.posts,
    posts7: last7.length,
    posts28: items.length,
    postViews7: sum(last7.map((x) => x.views)),
    postViews28: sum(items.map((x) => x.views)),
    account7: await account(7),
    account28: await account(28),
    ...rank(items),
    errors,
  };
}

export async function pageStats(page: FacebookPageClient, now = Date.now()) {
  const errors: string[] = [];
  const audit = await page.audit?.().catch((err) => (errors.push(`audit: ${why(err)}`), null));
  const p7 = await page.performance?.(7).catch((err) => (errors.push(`7d: ${why(err)}`), null));
  const p28 = await page.performance?.(28).catch((err) => (errors.push(`28d: ${why(err)}`), null));
  const reels = audit?.reels ?? [];
  const items: Item[] = reels.map((r) => ({ when: r.createdAt, link: r.permalink, views: r.views, title: short(r.description) }));
  return {
    name: p28?.info.name ?? null,
    followers: p28?.info.followers ?? null,
    likes: p28?.info.likes ?? null,
    last7: p7 && { posts: p7.posts, reels: p7.reels, reelPlays: p7.reelViews, reactions: p7.reactions, comments: p7.comments },
    last28: p28 && { posts: p28.posts, reels: p28.reels, reelPlays: p28.reelViews, reactions: p28.reactions, comments: p28.comments, reach: p28.reach, engagements: p28.engagements },
    insights28: audit?.insights ?? null,
    reelsRead: reels.length,
    reelsReadSince: reels.length ? reels.map((r) => r.createdAt).sort()[0] : null,
    ...rank(items.filter((x) => within(x.when, 28, now))),
    errors: [...errors, ...(audit?.errors ?? [])],
  };
}

export async function youtubeStats(yt: YouTubeClient, now = Date.now()) {
  const errors: string[] = [];
  const c = await yt.channel();
  const items: Item[] = [];
  let videosRead = 0;
  try {
    const ch = await yt.read!(`${YT_API}/channels?part=contentDetails&mine=true`);
    const uploads = (ch.items as { contentDetails?: { relatedPlaylists?: { uploads?: string } } }[] | undefined)?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    let pageToken = "";
    const ids: string[] = [];
    for (let i = 0; uploads && i < 4; i++) {
      const pl = await yt.read!(`${YT_API}/playlistItems?part=contentDetails&maxResults=50&playlistId=${uploads}${pageToken ? `&pageToken=${pageToken}` : ""}`);
      for (const it of (pl.items as { contentDetails?: { videoId?: string } }[] | undefined) ?? []) if (it.contentDetails?.videoId) ids.push(it.contentDetails.videoId);
      pageToken = typeof pl.nextPageToken === "string" ? pl.nextPageToken : "";
      if (!pageToken) break;
    }
    for (let i = 0; i < ids.length; i += 50) {
      const v = await yt.read!(`${YT_API}/videos?part=snippet,statistics,status&id=${ids.slice(i, i + 50).join(",")}`);
      for (const x of (v.items as { id: string; snippet?: { title?: string; publishedAt?: string }; statistics?: { viewCount?: string }; status?: { privacyStatus?: string } }[] | undefined) ?? []) {
        videosRead++;
        if (x.status?.privacyStatus !== "public") continue;
        items.push({ when: x.snippet?.publishedAt ?? "", link: `https://www.youtube.com/shorts/${x.id}`, views: x.statistics?.viewCount ? Number(x.statistics.viewCount) : null, title: short(x.snippet?.title) });
      }
    }
  } catch (err) {
    errors.push(`videos: ${why(err)}`);
  }
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const analytics = async (days: number) => {
    try {
      const r = await yt.read!(`https://youtubeanalytics.googleapis.com/v2/reports?ids=channel==MINE&startDate=${day(now - days * DAY)}&endDate=${day(now)}&metrics=views,estimatedMinutesWatched,subscribersGained,subscribersLost`);
      const row = (r.rows as number[][] | undefined)?.[0];
      const cols = ((r.columnHeaders as { name: string }[] | undefined) ?? []).map((h) => h.name);
      return row ? Object.fromEntries(cols.map((n, i) => [n, row[i]])) : { note: "no rows (no activity in the window)" };
    } catch (err) {
      errors.push(`analytics ${days}d: ${why(err)}`);
      return null;
    }
  };
  const recent = items.filter((x) => within(x.when, 28, now));
  return {
    channel: c.handle ?? c.title,
    subscribers: c.subscribers,
    videos: c.videos,
    viewsInAll: c.views ?? null,
    videosRead,
    publicVideos: items.length,
    uploaded7: items.filter((x) => within(x.when, 7, now)).length,
    uploaded28: recent.length,
    viewsOnPublicVideos: sum(items.map((x) => x.views)),
    analytics7: await analytics(7),
    analytics28: await analytics(28),
    analytics90: await analytics(90),
    ...rank(items),
    errors,
  };
}
