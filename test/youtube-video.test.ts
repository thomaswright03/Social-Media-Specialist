import { describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { Vault } from "../src/vault.ts";
import { goId, parseVideos, uploadLongVideo, videoTarget } from "../src/youtube-video.ts";
import { videoTitle, youtubeClient, YouTubeError, type YouTubeClient } from "../src/youtube.ts";

const NOW = new Date("2026-11-30T16:00:00Z");
const ENTRY = { id: "hundred-years-war-1", file: "hyw-1.mp4", title: "The Hundred Years' War, Part 1", description: "Who gets France?", tags: ["history"] };

async function memoryVault(): Promise<Vault> {
  const vault = new Vault(createClient({ url: ":memory:" }));
  await vault.ensureTables();
  return vault;
}
const files = (list: unknown) => async (p: string) => new TextEncoder().encode(p.endsWith("videos.json") ? JSON.stringify(list) : `BYTES:${p}`);
const fakeYt = (fail: false | string = false) => {
  const calls: { bytes: string; title: string; categoryId?: string }[] = [];
  const client: YouTubeClient = {
    channel: async () => ({ id: "UC", title: "W", handle: null, subscribers: 0, videos: 0 }),
    uploadShort: async () => {
      throw new Error("never a Short");
    },
    async uploadVideo(video, meta) {
      if (fail) throw new YouTubeError(fail, 403);
      calls.push({ bytes: Buffer.from(video).toString(), title: meta.title, categoryId: meta.categoryId });
      return { videoId: "v1", url: "https://www.youtube.com/watch?v=v1", privacy: "public" };
    },
  };
  return { client, calls };
};

describe("long YouTube videos", () => {
  it("checks the list and reads go: <id>", () => {
    expect(parseVideos([ENTRY])[0]!.id).toBe("hundred-years-war-1");
    expect(() => parseVideos([{ ...ENTRY, file: "../secret.mp4" }])).toThrow(/mp4 name/);
    expect(() => parseVideos([ENTRY, ENTRY])).toThrow(/twice/);
    expect(goId("go: Hundred-Years-War-1")).toBe("hundred-years-war-1");
    expect(goId("go")).toBeNull();
    expect(videoTitle("A war #Shorts")).toBe("A war");
  });

  it("only lists without go: <id>", async () => {
    const vault = await memoryVault();
    const yt = fakeYt();
    await uploadLongVideo({ vault, yt: yt.client, log: () => {}, arg: "", readBytes: files([ENTRY]), now: NOW });
    expect(yt.calls).toHaveLength(0);
    expect(await vault.actions()).toHaveLength(0);
  });

  it("uploads the named video once as a normal video, logs it, and never sends it twice", async () => {
    const vault = await memoryVault();
    const yt = fakeYt();
    const r = await uploadLongVideo({ vault, yt: yt.client, log: () => {}, arg: "go: hundred-years-war-1", dir: "posts/youtube", readBytes: files([ENTRY]), now: NOW });
    expect(r.uploaded).toBe("https://www.youtube.com/watch?v=v1");
    expect(yt.calls).toEqual([{ bytes: "BYTES:posts/youtube/hyw-1.mp4", title: ENTRY.title, categoryId: undefined }]);
    const a = await vault.actions();
    expect(a[0]).toMatchObject({ kind: "posted", target: videoTarget(ENTRY.id), ok: true });
    await uploadLongVideo({ vault, yt: yt.client, log: () => {}, arg: "go: hundred-years-war-1", readBytes: files([ENTRY]), now: NOW });
    expect(yt.calls).toHaveLength(1);
  });

  it("logs a refusal and never retries it, and the Vault's Pause stops it", async () => {
    const vault = await memoryVault();
    const bad = fakeYt("The video file is broken.");
    const r = await uploadLongVideo({ vault, yt: bad.client, log: () => {}, arg: "go: hundred-years-war-1", readBytes: files([ENTRY]), now: NOW });
    expect(r.error).toMatch(/broken/);
    expect((await vault.actions())[0]).toMatchObject({ kind: "post_failed", ok: false });
    const good = fakeYt();
    await uploadLongVideo({ vault, yt: good.client, log: () => {}, arg: "go: hundred-years-war-1", readBytes: files([ENTRY]), now: NOW });
    expect(good.calls).toHaveLength(0);

    const v2 = await memoryVault();
    await v2.saveSettings({ paused: true });
    const y = fakeYt();
    await uploadLongVideo({ vault: v2, yt: y.client, log: () => {}, arg: "go: hundred-years-war-1", readBytes: files([ENTRY]), now: NOW });
    expect(y.calls).toHaveLength(0);
  });

  it("lets a video refused for the channel's upload limit go on a later run, since nothing went up", async () => {
    const vault = await memoryVault();
    const full = fakeYt("YouTube didn't start the upload: The user has exceeded the number of videos they may upload.");
    await uploadLongVideo({ vault, yt: full.client, log: () => {}, arg: "go: hundred-years-war-1", readBytes: files([ENTRY]), now: NOW });
    expect((await vault.actions())[0]).toMatchObject({ kind: "post_failed", ok: false });
    const later = fakeYt();
    const r = await uploadLongVideo({ vault, yt: later.client, log: () => {}, arg: "go: hundred-years-war-1", readBytes: files([ENTRY]), now: NOW });
    expect(r.uploaded).toBe("https://www.youtube.com/watch?v=v1");
    expect(later.calls).toHaveLength(1);
  });

  it("sends a long video as public, Education, with no #Shorts, and gives the watch link", async () => {
    const bodies: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      bodies.push(init?.body instanceof Blob ? await init.body.text() : String(init?.body ?? ""));
      if (url.startsWith("https://oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "AT" }));
      if (url.includes("uploadType=resumable")) return new Response("{}", { headers: { location: "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=U" } });
      return new Response(JSON.stringify({ id: "v9", status: { privacyStatus: "public" } }));
    }) as typeof fetch;
    const r = await youtubeClient({ clientId: "a", clientSecret: "b", refreshToken: "c" }, { fetchImpl }).uploadVideo!(new Uint8Array([1]), { title: "Part 1", description: "d", tags: ["history"] });
    expect(r.url).toBe("https://www.youtube.com/watch?v=v9");
    expect(JSON.parse(bodies[1]!)).toMatchObject({ snippet: { title: "Part 1", categoryId: "27" }, status: { privacyStatus: "public" } });
  });
});
