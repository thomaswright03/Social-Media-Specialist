// `social reel-eval`: a read-only dump for an evaluation of how the Reels did
// (Thomas, 2026-12-24: "why hasn't any of the social media specialist videos
// taken off? we need to do an eval"). Reads Instagram, the Facebook Page,
// YouTube and the Vault; posts, changes and saves nothing. Writes
// eval/reel-eval.json for the run's artifact.
import { mkdir, writeFile } from "node:fs/promises";
import { call, FB_HOST, findPage, instagramClient } from "./instagram.ts";
import { ffprobeSeconds } from "./pipeline/diagnose.ts";
import { YT_API, YT_TOKEN_URL, youtubeCreds } from "./youtube.ts";
import type { Vault } from "./vault.ts";
import { weeklySummary } from "./weekly-eval.ts";

const cut = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : v == null ? null : JSON.stringify(v).slice(0, n));

async function safe<T>(label: string, f: () => Promise<T>, log: (m: string) => void): Promise<T | { error: string }> {
  try {
    return await f();
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    log(`${label}: ${error.slice(0, 200)}`);
    return { error: error.slice(0, 300) };
  }
}

async function instagram(token: string, log: (m: string) => void) {
  const ig = instagramClient(token);
  const account = await ig.account();
  const media = await ig.listMedia!(300);
  log(`Instagram: ${media.length} posts.`);
  const reels = [];
  for (const m of media) {
    if (m.productType === "STORY") continue;
    const isVideo = m.productType === "REELS" || m.mediaType === "VIDEO";
    const insights = isVideo ? await ig.reelInsights!(m.id).catch(() => null) : null;
    const extra = await call(fetch, "GET", m.id, token, { fields: "is_shared_to_feed" }).catch(() => null);
    const seconds = isVideo && m.mediaUrl ? await ffprobeSeconds(m.mediaUrl) : null;
    reels.push({ id: m.id, permalink: m.permalink, at: m.timestamp, type: m.productType ?? m.mediaType, sharedToFeed: extra?.is_shared_to_feed ?? null, seconds, caption: cut(m.caption, 600), likes: m.likes, comments: m.comments, insights });
  }
  const igId = account.id;
  const until = Math.floor(Date.now() / 1000);
  const since = until - 29 * 86_400;
  const daily = async (metric: string) =>
    safe(metric, async () => {
      const r = await call(fetch, "GET", `${igId}/insights`, token, { metric, period: "day", since: String(since), until: String(until) });
      return ((r.data as { values?: { value?: unknown; end_time?: string }[] }[] | undefined)?.[0]?.values ?? []).map((v) => [v.end_time?.slice(0, 10), v.value]);
    }, log);
  const total = async (metric: string, extra: Record<string, string> = {}) =>
    safe(metric, async () => {
      const r = await call(fetch, "GET", `${igId}/insights`, token, { metric, period: "day", metric_type: "total_value", since: String(since), until: String(until), ...extra });
      return r.data;
    }, log);
  return {
    account,
    followerCountDaily: await daily("follower_count"),
    reachDaily: await daily("reach"),
    follows30d: await total("follows_and_unfollows", { breakdown: "follow_type" }),
    views30d: await total("views"),
    profileViews30d: await total("profile_views"),
    reachByFollowType30d: await total("reach", { breakdown: "follow_type" }),
    reels,
  };
}

async function facebook(token: string, log: (m: string) => void) {
  const page = await findPage(fetch, token);
  if (!page) return { error: "no Page" };
  const pt = page.accessToken ?? token;
  const info = await call(fetch, "GET", page.id, pt, { fields: "id,name,followers_count,fan_count" }, FB_HOST);
  const reels: unknown[] = [];
  let after: string | null = null;
  for (let i = 0; i < 8; i++) {
    const r: Record<string, unknown> = await call(fetch, "GET", `${page.id}/video_reels`, pt, { fields: "id,description,created_time,length,video_insights{name,values}", limit: "50", ...(after ? { after } : {}) }, FB_HOST).catch(async () =>
      call(fetch, "GET", `${page.id}/video_reels`, pt, { fields: "id,description,created_time,length,video_insights.metric(blue_reels_play_count){values}", limit: "50", ...(after ? { after } : {}) }, FB_HOST),
    );
    for (const v of (r.data as Record<string, unknown>[] | undefined) ?? []) {
      const ins: Record<string, unknown> = {};
      for (const x of ((v.video_insights as { data?: { name?: string; values?: { value?: unknown }[] }[] } | undefined)?.data ?? [])) if (x.name) ins[x.name] = x.values?.[0]?.value ?? null;
      reels.push({ id: v.id, at: v.created_time, seconds: v.length ?? null, description: cut(v.description, 200), insights: ins });
    }
    const paging = (r.paging as { cursors?: { after?: string }; next?: string } | undefined) ?? {};
    if (!paging.next || !paging.cursors?.after) break;
    after = paging.cursors.after;
  }
  log(`Facebook: ${reels.length} Page Reels.`);
  return { info, reels };
}

async function youtube(log: (m: string) => void) {
  const creds = youtubeCreds();
  if (!creds) return { error: "not set up" };
  const t = await fetch(YT_TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: creds.clientId, client_secret: creds.clientSecret, refresh_token: creds.refreshToken, grant_type: "refresh_token" }) });
  const access = ((await t.json()) as { access_token?: string }).access_token;
  if (!access) return { error: `no access token (${t.status})` };
  const get = async (path: string) => {
    const r = await fetch(`${YT_API}/${path}`, { headers: { Authorization: `Bearer ${access}` } });
    if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 200)}`);
    return (await r.json()) as Record<string, unknown>;
  };
  const ch = (await get("channels?part=snippet,statistics,contentDetails&mine=true")) as { items?: { statistics?: unknown; contentDetails?: { relatedPlaylists?: { uploads?: string } } }[] };
  const uploads = ch.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  const ids: string[] = [];
  let pageToken = "";
  for (let i = 0; i < 10 && uploads; i++) {
    const p = (await get(`playlistItems?part=contentDetails&maxResults=50&playlistId=${uploads}${pageToken ? `&pageToken=${pageToken}` : ""}`)) as { items?: { contentDetails?: { videoId?: string } }[]; nextPageToken?: string };
    for (const it of p.items ?? []) if (it.contentDetails?.videoId) ids.push(it.contentDetails.videoId);
    if (!p.nextPageToken) break;
    pageToken = p.nextPageToken;
  }
  const videos: unknown[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const v = (await get(`videos?part=snippet,statistics,contentDetails,status&id=${ids.slice(i, i + 50).join(",")}`)) as { items?: { id: string; snippet?: { title?: string; publishedAt?: string }; statistics?: unknown; contentDetails?: { duration?: string }; status?: { privacyStatus?: string } }[] };
    for (const it of v.items ?? []) videos.push({ id: it.id, at: it.snippet?.publishedAt, title: it.snippet?.title, duration: it.contentDetails?.duration, privacy: it.status?.privacyStatus, stats: it.statistics });
  }
  log(`YouTube: ${videos.length} videos.`);
  return { channel: ch.items?.[0]?.statistics ?? null, videos };
}

async function vaultRows(vault: Vault) {
  const q = async (sql: string) => (await vault.client.execute(sql)).rows.map((r) => ({ ...r }));
  const posted = await q(`SELECT "kind","summary","detail","target","ok","createdAt" FROM "SocialAction" WHERE "kind" IN ('posted','post_failed') ORDER BY "createdAt"`);
  const stage2 = await q(`SELECT "subject", MIN("createdAt") AS "at", (SELECT s2."input" FROM "SocialStage" s2 WHERE s2."stage" = 2 AND s2."subject" = s."subject" AND s2."input" IS NOT NULL ORDER BY s2."createdAt" LIMIT 1) AS "input" FROM "SocialStage" s WHERE "stage" = 2 AND "subject" LIKE 'reel:%' GROUP BY "subject" ORDER BY "at"`);
  const targets = new Set(posted.filter((p) => p.kind === "posted").map((p) => String(p.target)));
  const late = await q(`SELECT "subject","stage","passed","output","createdAt" FROM "SocialStage" WHERE "stage" IN (3,6) AND "passed" = 1 AND "subject" LIKE 'reel:%' ORDER BY "createdAt"`);
  const byStage: Record<string, Record<string, unknown>> = {};
  for (const r of late) if (targets.has(String(r.subject))) (byStage[String(r.subject)] ??= {})[`stage${r.stage}`] = cut(r.output, 1500);
  const tries = await q(`SELECT "stage", "passed", COUNT(*) AS n, COUNT(DISTINCT "subject") AS subjects FROM "SocialStage" WHERE "subject" LIKE 'reel:%' GROUP BY "stage","passed" ORDER BY "stage"`);
  const drafts = await q(`SELECT "id","kind","headline","state","publishedAt","igMediaId","permalink","views","reach","likes" FROM "SocialPost" WHERE "publishedAt" IS NOT NULL ORDER BY "publishedAt"`);
  const history = await vault.statusRow("platforms-history");
  const lessons = await q(`SELECT "kind","stage","text","source","active","createdAt" FROM "SocialLesson" ORDER BY "createdAt"`);
  return { posted, stage2: stage2.map((r) => ({ subject: r.subject, at: r.at, input: cut(r.input, 400) })), late: byStage, tries, drafts, platformsHistory: history?.snapshot ?? null, lessons };
}

export async function reelEval(d: { vault: Vault; token: string | null; log: (m: string) => void }): Promise<void> {
  const out = {
    at: new Date().toISOString(),
    instagram: d.token ? await safe("instagram", () => instagram(d.token!, d.log), d.log) : { error: "no token" },
    facebook: d.token ? await safe("facebook", () => facebook(d.token!, d.log), d.log) : { error: "no token" },
    youtube: await safe("youtube", () => youtube(d.log), d.log),
    vault: await safe("vault", () => vaultRows(d.vault), d.log),
  };
  await mkdir("eval", { recursive: true });
  await writeFile("eval/reel-eval.json", JSON.stringify(out, null, 1));
  // The weekly evaluation's numbers for this week and the one before (src/weekly-eval.ts).
  const now = new Date(out.at);
  await writeFile("eval/weekly-summary.json", JSON.stringify({ thisWeek: weeklySummary(out, now), weekBefore: weeklySummary(out, now, 7) }, null, 1));
  d.log("Wrote eval/reel-eval.json and eval/weekly-summary.json (nothing posted, nothing changed).");
}
