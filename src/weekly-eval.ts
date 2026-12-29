// The weekly evaluation's numbers (Thomas, 2026-12-29: "schedule a weekly social media specialist performance
// evaluation and feel free to make changes and merge without my permission just for that. This should be
// autonomous"). `reel-eval` writes eval/reel-eval.json; this turns it into one week's summary
// (eval/weekly-summary.json): what went out in the last 7 days on Instagram, the Facebook Page and YouTube, how each
// scene did, and the eval's pass test. A weekly Claude session compares it with last week's summary, saved in
// eval/weekly/, and decides what to change. Pure: reads nothing, posts nothing.
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const DAY = 86_400_000;

export type Stats = { n: number; total: number; median: number | null; top: number | null };
export type PlatformWeek = { posted: number; views: Stats; shares: number; saves: number; comments: number; avgWatchSeconds: number | null; skipRate: number | null };
export type WeekSummary = {
  at: string;
  window: { from: string; to: string };
  followers: { instagram: number | null; facebook: number | null; youtube: number | null };
  instagram: PlatformWeek & { reachDaily: number | null; best: { permalink: string; scene: string | null; views: number; shares: number; hook: string }[] };
  facebook: { posted: number; plays: Stats; avgWatchSeconds: number | null };
  youtube: { posted: number; views: Stats; channelViews: number | null };
  byScene: Record<string, { posted: number; igMedian: number | null; fbMedian: number | null; ytMedian: number | null; shares: number }>;
  pipeline: { started: number; posted: number };
  /** The eval's test (2026-12-24): 3 Reels over 1,000 Instagram views, or 1 share per 1,000 views. */
  passTest: { reelsOver1k: number; sharesPer1k: number; passed: boolean };
};

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
export function stats(xs: (number | null)[]): Stats {
  const v = xs.filter((x): x is number => x !== null).sort((a, b) => a - b);
  const mid = v.length >> 1;
  return { n: v.length, total: v.reduce((a, b) => a + b, 0), median: v.length ? (v.length % 2 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2) : null, top: v.length ? v[v.length - 1]! : null };
}
const med = (xs: (number | null)[]) => stats(xs).median;
const round = (x: number | null, d = 2) => (x === null ? null : Math.round(x * 10 ** d) / 10 ** d);

type Any = Record<string, any>;
const list = (v: unknown): Any[] => (Array.isArray(v) ? (v as Any[]) : []);

/** Where a posted link points: "ig:<shortcode>", "fb:<id>" or "yt:<id>". */
export function linkKey(url: string): string | null {
  const ig = url.match(/instagram\.com\/(?:reel|p)\/([\w-]+)/);
  if (ig) return `ig:${ig[1]}`;
  const fb = url.match(/facebook\.com\/(?:reel\/|.*[?&]v=|.*\/videos\/)(\d+)/);
  if (fb) return `fb:${fb[1]}`;
  const yt = url.match(/youtube\.com\/shorts\/([\w-]+)|youtu\.be\/([\w-]+)|[?&]v=([\w-]+)/);
  if (yt) return `yt:${yt[1] ?? yt[2] ?? yt[3]}`;
  return null;
}

/** One week's summary of a reel-eval dump, for the 7 days before `now`. `days` back shifts the window (7 = the week before). */
export function weeklySummary(data: Any, now: Date, back = 0): WeekSummary {
  const to = now.getTime() - back * DAY;
  const from = to - 7 * DAY;
  const inWeek = (at: unknown) => {
    const t = Date.parse(String(at ?? "").replace(/\+0000$/, "Z"));
    return Number.isFinite(t) && t >= from && t < to;
  };
  // Subject -> scene (stage 2's input), and link -> subject (the posted log).
  // A physics Reel goes under its scene, any other under its format (explainer, ad, story). The dump cuts stage 2's
  // input at 400 characters, so this reads the two fields with a pattern rather than JSON.parse.
  const scene = new Map<string, string>();
  for (const s of list(data.vault?.stage2)) {
    const input = String(s.input ?? "");
    const m = input.match(/"scene":"([\w-]+)"/) ?? input.match(/"format":"([\w-]+)"/);
    if (m) scene.set(String(s.subject), m[1]!);
  }
  const subjectOf = new Map<string, string>();
  for (const p of list(data.vault?.posted)) if (p.kind === "posted" && p.detail) {
    const k = linkKey(String(p.detail));
    if (k) subjectOf.set(k, String(p.target));
  }
  const sceneOf = (key: string | null) => (key && subjectOf.has(key) ? scene.get(subjectOf.get(key)!) ?? null : null);

  const ig = list(data.instagram?.reels).filter((r) => r.type === "REELS" && inWeek(r.at)).map((r): Any => ({ ...r, scene: sceneOf(linkKey(String(r.permalink ?? ""))) }));
  const fb = list(data.facebook?.reels).filter((r) => inWeek(r.at)).map((r): Any => ({ ...r, scene: sceneOf(`fb:${r.id}`) }));
  const yt = list(data.youtube?.videos).filter((v) => v.privacy === "public" && inWeek(v.at)).map((v): Any => ({ ...v, scene: sceneOf(`yt:${v.id}`) }));

  const igViews = ig.map((r) => num(r.insights?.views));
  const sum = (xs: Any[], f: (x: Any) => unknown) => xs.reduce((a, x) => a + (num(f(x)) ?? 0), 0);
  const fbPlays = (r: Any) => num(r.insights?.fb_reels_total_plays ?? r.insights?.blue_reels_play_count);
  const ytViews = (v: Any) => num(v.stats?.viewCount);

  const scenes: WeekSummary["byScene"] = {};
  for (const s of new Set([...ig, ...fb, ...yt].map((x) => x.scene ?? "other"))) {
    const is = (x: Any) => (x.scene ?? "other") === s;
    scenes[s] = { posted: ig.filter(is).length, igMedian: med(ig.filter(is).map((r) => num(r.insights?.views))), fbMedian: med(fb.filter(is).map(fbPlays)), ytMedian: med(yt.filter(is).map(ytViews)), shares: sum(ig.filter(is), (r) => r.insights?.shares) };
  }

  const reach = list(data.instagram?.reachDaily).filter((d) => Array.isArray(d) && inWeek(`${d[0]}T12:00:00Z`)).map((d) => num(d[1]));
  const shares = sum(ig, (r) => r.insights?.shares);
  const views = stats(igViews);
  const over1k = igViews.filter((v) => (v ?? 0) > 1000).length;
  const sharesPer1k = views.total ? (shares / views.total) * 1000 : 0;
  const lastYt = list(data.vault?.platformsHistory).at?.(-1) as Any | undefined;
  const started = list(data.vault?.stage2).filter((s) => inWeek(s.at)).length;
  const postedSubjects = new Set(list(data.vault?.posted).filter((p) => p.kind === "posted" && inWeek(p.createdAt) && /instagram/.test(String(p.detail ?? ""))).map((p) => String(p.target)));
  return {
    at: now.toISOString(),
    window: { from: new Date(from).toISOString(), to: new Date(to).toISOString() },
    followers: { instagram: num(data.instagram?.account?.followers), facebook: num(data.facebook?.info?.followers_count), youtube: num(data.youtube?.channel?.subscriberCount) ?? num(lastYt?.youtube) },
    instagram: {
      posted: ig.length,
      views,
      shares,
      saves: sum(ig, (r) => r.insights?.saves),
      comments: sum(ig, (r) => r.insights?.comments),
      avgWatchSeconds: round(med(ig.map((r) => num(r.insights?.avgWatchSeconds)))),
      skipRate: round(med(ig.map((r) => num(r.insights?.skipRate))), 3),
      reachDaily: round(med(reach), 0),
      best: [...ig].sort((a, b) => (num(b.insights?.views) ?? 0) - (num(a.insights?.views) ?? 0)).slice(0, 3).map((r) => ({ permalink: String(r.permalink), scene: r.scene, views: num(r.insights?.views) ?? 0, shares: num(r.insights?.shares) ?? 0, hook: String(r.caption ?? "").split("\n")[0]!.slice(0, 120) })),
    },
    facebook: { posted: fb.length, plays: stats(fb.map(fbPlays)), avgWatchSeconds: round((med(fb.map((r) => num(r.insights?.post_video_avg_time_watched))) ?? NaN) / 1000) },
    youtube: { posted: yt.length, views: stats(yt.map(ytViews)), channelViews: num(data.youtube?.channel?.viewCount) },
    byScene: scenes,
    pipeline: { started, posted: postedSubjects.size },
    passTest: { reelsOver1k: over1k, sharesPer1k: round(sharesPer1k)!, passed: over1k >= 3 || sharesPer1k >= 1 },
  };
}

// `npx tsx src/weekly-eval.ts eval/reel-eval.json [days back]` prints the summary (no keys needed).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = JSON.parse(await readFile(process.argv[2] ?? "eval/reel-eval.json", "utf8"));
  console.log(JSON.stringify(weeklySummary(data, new Date(data.at ?? Date.now()), Number(process.argv[3] ?? 0)), null, 1));
}
