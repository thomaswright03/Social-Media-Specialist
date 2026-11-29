import { describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import type { FacebookPageClient, PageReelFile } from "../src/facebook.ts";
import { Vault } from "../src/vault.ts";
import { repostCutoff, repostPage, repostTarget } from "../src/page-repost.ts";

const NOW = new Date("2026-11-28T18:52:01Z");
const CUTOFF = new Date("2026-11-26T18:52:01Z");

async function memoryVault(): Promise<Vault> {
  const vault = new Vault(createClient({ url: ":memory:" }));
  await vault.ensureTables();
  return vault;
}

const reel = (id: string, at: string, description: string | null = `Reel ${id}\n\n👉 https://wright-ai-solutions.com`): PageReelFile => ({ id, description, createdAt: at, permalink: `https://www.facebook.com/reel/${id}`, source: `https://video.example.com/${id}.mp4` });
const REELS = [reel("new", "2026-11-27T15:00:00+0000"), reel("b", "2026-11-25T15:00:00+0000"), reel("a", "2026-11-20T15:00:00+0000"), reel("edge", "2026-11-26T18:52:01+0000")];

function fakePage(refuse: string[] = []) {
  const sent: { bytes: number; description: string }[] = [];
  const page: FacebookPageClient = {
    info: async () => ({ id: "P", name: "Page", followers: 0, likes: 0, link: null, instagramId: null }),
    posts: async () => [],
    publishPhoto: async () => { throw new Error("no photos"); },
    publishVideo: async () => { throw new Error("no videos"); },
    comments: async () => [],
    reply: async () => ({ id: "c" }),
    reelFiles: async () => REELS,
    publishReelFile: async (video, description) => {
      if (refuse.some((r) => description.startsWith(`Reel ${r}`))) throw new Error("Facebook said no");
      sent.push({ bytes: video.byteLength, description });
      return { videoId: `re-${sent.length}`, permalink: `https://www.facebook.com/reel/re-${sent.length}` };
    },
  };
  return { page, sent };
}
const cdn = (async () => new Response(new Uint8Array([1, 2, 3]))) as unknown as typeof fetch;

describe("page-repost", () => {
  it("uses the given cutoff, else 48 hours before now", () => {
    expect(repostCutoff("go before: 2026-11-26T18:52:01Z", NOW).toISOString()).toBe(CUTOFF.toISOString());
    expect(repostCutoff("go", NOW).toISOString()).toBe(CUTOFF.toISOString());
  });

  it("only lists without go", async () => {
    const vault = await memoryVault();
    const { page, sent } = fakePage();
    const r = await repostPage({ vault, page, log: () => {}, go: false, cutoff: CUTOFF, fetchImpl: cdn, now: NOW });
    expect(r.planned.map((x) => x.id)).toEqual(["a", "b"]);
    expect(r.newer).toBe(2);
    expect(sent).toHaveLength(0);
    expect(await vault.actions()).toHaveLength(0);
  });

  it("reposts older Reels once each, oldest first, with their own text, and logs each", async () => {
    const vault = await memoryVault();
    const { page, sent } = fakePage();
    const r = await repostPage({ vault, page, log: () => {}, go: true, cutoff: CUTOFF, fetchImpl: cdn, now: NOW });
    expect(r.reposted).toHaveLength(2);
    expect(sent.map((s) => s.description.split("\n")[0])).toEqual(["Reel a", "Reel b"]);
    expect(sent[0]!.bytes).toBe(3);
    const logged = await vault.actions();
    expect(logged.map((a) => a.target).sort()).toEqual([repostTarget("a"), repostTarget("b")]);
    const again = await repostPage({ vault, page, log: () => {}, go: true, cutoff: CUTOFF, fetchImpl: cdn, now: NOW });
    expect(again.planned).toHaveLength(0);
    expect(again.already).toBe(2);
    expect(sent).toHaveLength(2);
  });

  it("logs a refusal and never retries it", async () => {
    const vault = await memoryVault();
    const { page, sent } = fakePage(["a"]);
    const r = await repostPage({ vault, page, log: () => {}, go: true, cutoff: CUTOFF, fetchImpl: cdn, now: NOW });
    expect(r.failed.map((f) => f.reel.id)).toEqual(["a"]);
    expect(sent).toHaveLength(1);
    const again = await repostPage({ vault, page, log: () => {}, go: true, cutoff: CUTOFF, fetchImpl: cdn, now: NOW });
    expect(again.planned).toHaveLength(0);
  });

  it("stops at Facebook's posting limit and tries those again on the next run", async () => {
    const vault = await memoryVault();
    let limited = true;
    const { page, sent } = fakePage();
    const publish = page.publishReelFile!;
    page.publishReelFile = async (video, description) => {
      if (limited && description.startsWith("Reel b")) throw new Error("Instagram said: We limit how often you can post, comment or do other things");
      return publish(video, description);
    };
    const r = await repostPage({ vault, page, log: () => {}, go: true, cutoff: CUTOFF, fetchImpl: cdn, now: NOW });
    expect(r.reposted.map((x) => x.reel.id)).toEqual(["a"]);
    limited = false;
    const again = await repostPage({ vault, page, log: () => {}, go: true, cutoff: CUTOFF, fetchImpl: cdn, now: NOW });
    expect(again.reposted.map((x) => x.reel.id)).toEqual(["b"]);
    expect(sent).toHaveLength(2);
  });

  it("stops when paused on the Vault page", async () => {
    const vault = await memoryVault();
    await vault.saveSettings({ paused: true });
    const { page, sent } = fakePage();
    const r = await repostPage({ vault, page, log: () => {}, go: true, cutoff: CUTOFF, fetchImpl: cdn, now: NOW });
    expect(r.planned).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });
});
