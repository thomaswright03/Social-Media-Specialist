import { describe, expect, it } from "vitest";
import { linkKey, stats, weeklySummary } from "../src/weekly-eval.ts";
import { shortDescription, SUBSCRIBE_LINE } from "../src/youtube.ts";

const now = new Date("2026-12-29T20:00:00Z");
const dump = {
  instagram: {
    account: { followers: 15 },
    reachDaily: [["2026-12-28", 248], ["2026-12-20", 446]],
    reels: [
      { id: "1", permalink: "https://www.instagram.com/reel/AAA/", at: "2026-12-28T14:00:00+0000", type: "REELS", caption: "Hook one\nmore", insights: { views: 1200, shares: 2, saves: 1, comments: 0, avgWatchSeconds: 6, skipRate: 0.5 } },
      { id: "2", permalink: "https://www.instagram.com/reel/BBB/", at: "2026-12-27T14:00:00+0000", type: "REELS", caption: "Hook two", insights: { views: 100, shares: 0 } },
      { id: "3", permalink: "https://www.instagram.com/reel/CCC/", at: "2026-12-20T14:00:00+0000", type: "REELS", caption: "Old", insights: { views: 5000, shares: 9 } },
    ],
  },
  facebook: { info: { followers_count: 11 }, reels: [{ id: "77", at: "2026-12-28T14:00:00+0000", insights: { fb_reels_total_plays: 300, post_video_avg_time_watched: 7000 } }] },
  youtube: { channel: { subscriberCount: "42", viewCount: "58572" }, videos: [{ id: "yt1", at: "2026-12-28T14:00:00Z", privacy: "public", stats: { viewCount: "900" } }, { id: "yt2", at: "2026-12-28T15:00:00Z", privacy: "private", stats: { viewCount: "5" } }] },
  vault: {
    stage2: [
      { subject: "reel:a", at: "2026-12-28T13:50:00Z", input: '{"format":"satisfying","scene":"race"}' },
      { subject: "reel:b", at: "2026-12-27T13:50:00Z", input: '{"format":"explainer","news":[{"headline":"cut off' },
    ],
    posted: [
      { kind: "posted", target: "reel:a", detail: "https://www.instagram.com/reel/AAA/", createdAt: "2026-12-28T14:00:00Z" },
      { kind: "posted", target: "reel:a", detail: "https://www.facebook.com/reel/77/", createdAt: "2026-12-28T14:00:00Z" },
      { kind: "posted", target: "reel:a", detail: "https://www.youtube.com/shorts/yt1", createdAt: "2026-12-28T14:00:00Z" },
      { kind: "posted", target: "reel:b", detail: "https://www.instagram.com/reel/BBB/", createdAt: "2026-12-27T14:00:00Z" },
    ],
  },
};

describe("the weekly eval's summary", () => {
  it("counts only the last 7 days, per platform and per scene (format when there is none)", () => {
    const w = weeklySummary(dump, now);
    expect(w.instagram.posted).toBe(2);
    expect(w.instagram.views).toEqual({ n: 2, total: 1300, median: 650, top: 1200 });
    expect(w.instagram.shares).toBe(2);
    expect(w.facebook.plays.total).toBe(300);
    expect(w.facebook.avgWatchSeconds).toBe(7);
    expect(w.youtube.posted).toBe(1);
    expect(w.byScene.race).toMatchObject({ posted: 1, igMedian: 1200, fbMedian: 300, ytMedian: 900, shares: 2 });
    expect(w.byScene.explainer).toMatchObject({ posted: 1, igMedian: 100 });
    expect(w.followers).toEqual({ instagram: 15, facebook: 11, youtube: 42 });
    expect(w.pipeline).toEqual({ started: 2, posted: 2 });
    expect(w.instagram.best[0]).toMatchObject({ scene: "race", views: 1200, hook: "Hook one" });
  });

  it("applies the eval's pass test: 3 Reels over 1,000 views or 1 share per 1,000 views", () => {
    expect(weeklySummary(dump, now).passTest).toEqual({ reelsOver1k: 1, sharesPer1k: 1.54, passed: true });
    expect(weeklySummary(dump, now, 7).passTest).toEqual({ reelsOver1k: 1, sharesPer1k: 1.8, passed: true });
    expect(weeklySummary({}, now).passTest.passed).toBe(false);
  });

  it("reads posted links and medians", () => {
    expect(linkKey("https://www.instagram.com/reel/DhiR6HeSikr/")).toBe("ig:DhiR6HeSikr");
    expect(linkKey("https://www.facebook.com/reel/2115022832482570/")).toBe("fb:2115022832482570");
    expect(linkKey("https://www.youtube.com/shorts/A4D6E4w7o-M")).toBe("yt:A4D6E4w7o-M");
    expect(stats([3, null, 1, 2]).median).toBe(2);
  });
});

describe("a Short's description", () => {
  it("asks to subscribe, before the hashtags and the link", () => {
    const d = shortDescription("Last one across pops.\nSend this to a friend.\n#satisfying #physics\n\n👉 https://wright-ai-solutions.com");
    expect(d.split("\n")).toEqual(["Last one across pops.", "Send this to a friend.", SUBSCRIBE_LINE, "#satisfying #physics", "", "👉 https://wright-ai-solutions.com"]);
    expect(shortDescription("Hook\nFollow for a new one every day.")).toBe("Hook\nSubscribe for a new one every day.");
  });
});
