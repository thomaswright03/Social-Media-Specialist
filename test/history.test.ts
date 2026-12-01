import { describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Vault } from "../src/vault.ts";
import { YouTubeError, type YouTubeClient } from "../src/youtube.ts";
import { checkEpisode, failed, MIN_WORDS, type EpisodeData } from "../src/history/episode.ts";
import { coveredByOverSimplified, nextEpisode, nextPart, SERIES, videoTitleOf } from "../src/history/series.ts";
import { KINDS, mixSoundtrack, RATE, synth, wav } from "../src/history/sfx.ts";
import { estimateTiming, MIN_CUES_PER_MINUTE, soundChecks, timingFrom } from "../src/history/make.ts";
import { overlaps, offFrame } from "../src/history/render.ts";
import { factGate, nextUp, parseFactCheck, scriptPrompt, writeEpisode } from "../src/history/script.ts";
import { doneEpisodes, historyTarget, postedToday, runHistory } from "../src/history/daily.ts";
import { check } from "../src/pipeline/gates.ts";

const NOW = new Date("2026-12-02T11:30:00Z");
const sample = async () => JSON.parse(await readFile(new URL("./fixtures/history-sample.json", import.meta.url), "utf8")) as EpisodeData;
/** The sample stretched to a full-length script: its shots repeated with longer narration. */
async function fullEpisode(): Promise<EpisodeData> {
  const ep = await sample();
  const body = ep.shots.slice(2, -1);
  const shots = [ep.shots[0]!, ep.shots[1]!];
  for (let k = 0; shots.length < 60; k++) {
    const s = body[k % body.length]!;
    shots.push({ ...s, text: `${s.text} And that, as the next part shows, changed a great deal for everyone there that year.` });
  }
  shots.push({ text: "Tomorrow: The Iran-Iraq War. Eight Years of Trenches.", scene: { type: "end", label: "NEXT TIME", title: "Eight Years of Trenches", sub: "The Iran-Iraq War" } });
  return { ...ep, description: "A".repeat(220), shots };
}
async function memoryVault(): Promise<Vault> {
  const vault = new Vault(createClient({ url: ":memory:" }));
  await vault.ensureTables();
  return vault;
}
const fakeYt = (fail: false | string = false) => {
  const calls: { title: string; categoryId?: string }[] = [];
  const client: YouTubeClient = {
    channel: async () => ({ id: "UC", title: "W", handle: null, subscribers: 0, videos: 0 }),
    uploadShort: async () => { throw new Error("never a Short"); },
    async uploadVideo(_v, meta) {
      if (fail) throw new YouTubeError(fail, 403);
      calls.push({ title: meta.title, categoryId: meta.categoryId });
      return { videoId: "v1", url: "https://www.youtube.com/watch?v=v1", privacy: "public" };
    },
  };
  return { client, calls };
};

describe("the history series", () => {
  it("never makes a war OverSimplified covered, and every id is unique", () => {
    for (const e of SERIES) expect(coveredByOverSimplified(e.war), e.war).toBe(false);
    expect(coveredByOverSimplified("The Napoleonic Wars")).toBe(true);
    expect(coveredByOverSimplified("World War II")).toBe(true);
    expect(new Set(SERIES.map((e) => e.id)).size).toBe(SERIES.length);
  });
  it("finishes the Hundred Years' War first, then goes on in date order", () => {
    expect(SERIES[0]!.id).toBe("hundred-years-war-2");
    expect(SERIES.slice(3).every((e) => Number(e.years.slice(0, 4)) >= 1453)).toBe(true);
    expect(nextEpisode(new Set(["hundred-years-war-2"]))!.id).toBe("hundred-years-war-3");
    expect(videoTitleOf(SERIES[0]!)).toBe("The Hundred Years' War, Part 2: France Strikes Back");
    expect(nextPart(SERIES[0]!)!.title).toBe("Agincourt");
    expect(nextUp(SERIES.find((e) => e.id === "hundred-years-war-4")!)!.spoken).toBe("The Wars of the Roses");
  });
});

describe("the script's checks", () => {
  it("passes a full script and names what's wrong with a bad one", async () => {
    const ep = await fullEpisode();
    expect(failed(checkEpisode(ep, { nextTitle: "Eight Years of Trenches", countries: new Set(["Falkland Is."]) }))).toEqual([]);
    const short = await sample();
    const bad = failed(checkEpisode(short)).map((c) => c.name).join(" | ");
    expect(bad).toMatch(new RegExp(`At least ${MIN_WORDS} words`));
    const broken = await fullEpisode();
    broken.shots[3] = { text: "x", scene: { type: "map", arrows: [{ side: "fr", path: ["Atlantis", "Stanley"] }] } };
    broken.shots[4] = { text: "y", scene: { type: "battle", left: { side: "uk", kind: "lasers" }, right: { side: "ar" } } };
    const detail = failed(checkEpisode(broken)).map((c) => c.detail).join(" ");
    expect(detail).toMatch(/place "Atlantis"/);
    expect(detail).toMatch(/side "fr"/);
    expect(detail).toMatch(/unit kind "lasers"/);
  });
  it("needs varied scenes, the next episode in the outro, real countries and no outside links", async () => {
    const ep = await fullEpisode();
    expect(failed(checkEpisode(ep, { nextTitle: "Agincourt" })).map((c) => c.name).join()).toMatch(/outro names the next episode/);
    expect(failed(checkEpisode(ep, { countries: new Set(["France"]) })).map((c) => c.detail).join()).toMatch(/Falkland Is\./);
    const same = { ...ep, shots: ep.shots.map((s, i) => (i > 2 && i < 8 ? { ...s, scene: { type: "number", big: "1" } } : s)) };
    expect(failed(checkEpisode(same)).map((c) => c.name).join()).toMatch(/never more than 3 of a kind/);
    const link = { ...ep, description: ep.description + " see example.com/x" };
    expect(failed(checkEpisode(link)).map((c) => c.name).join()).toMatch(/outside links/);
  });
  it("asks for a script naming tomorrow's episode, and refuses the covered wars", () => {
    const p = scriptPrompt(SERIES[0]!);
    expect(p).toContain("Part 3, Agincourt");
    expect(p).toContain("napoleonic wars");
    expect(p).toContain(`${MIN_WORDS} to`);
  });
});

describe("the fact-check", () => {
  it("passes only when two cold reads find nothing", () => {
    expect(factGate([{ errors: [] }, { errors: [] }]).passed).toBe(true);
    expect(factGate([{ errors: [] }]).passed).toBe(false);
    expect(factGate([{ errors: [] }, { errors: [{ shot: 3, claim: "1345", fix: "1346" }] }]).passed).toBe(false);
    expect(parseFactCheck('Here: {"errors":[{"shot":"4","claim":"a","fix":"b"}]}').errors[0]!.shot).toBe(4);
    expect(() => parseFactCheck("all good")).toThrow();
  });
  it("rewrites what the fact-checkers flag, then checks again", async () => {
    const ep = await fullEpisode();
    const e = SERIES.find((x) => x.id === "falklands-war")!;
    const prompts: string[] = [];
    let reads = 0;
    const ask = async (p: string) => { prompts.push(p); return JSON.stringify(ep); };
    const cold = async () => (++reads <= 2 ? JSON.stringify({ errors: reads === 1 ? [{ shot: 5, claim: "x", fix: "y" }] : [] }) : '{"errors":[]}');
    const r = await writeEpisode(e, { ask, askCold: cold, log: () => {} });
    expect(r.episode).not.toBeNull();
    expect(r.factRounds).toBe(1);
    expect(prompts[1]).toContain("Shot 5");
    expect(r.checks.at(-1)!.passed).toBe(true);
  });
  it("gives up after the script's rounds and returns no episode", async () => {
    const r = await writeEpisode(SERIES[0]!, { ask: async () => "no json", log: () => {} });
    expect(r.episode).toBeNull();
    expect(r.rounds).toBe(3);
  });
});

describe("sound effects", () => {
  it("makes every kind as real, finite, audible sound", () => {
    for (const k of KINDS) {
      const a = synth(k, 3);
      expect(a.length, k).toBeGreaterThan(RATE * 0.02);
      let peak = 0;
      for (const v of a) { expect(Number.isFinite(v)).toBe(true); peak = Math.max(peak, Math.abs(v)); }
      expect(peak, k).toBeGreaterThan(0.2);
    }
    expect(wav(new Float32Array(10)).length).toBe(64);
  }, 60_000);
  it("mixes the cues under the voice and counts them", () => {
    const seconds = 60;
    const voice = new Float32Array(seconds * RATE);
    const cues = Array.from({ length: 30 }, (_, i) => ({ t: i * 2, kind: KINDS[i % KINDS.length]! }));
    const m = mixSoundtrack(voice, cues, seconds);
    expect(m.perMinute).toBe(30);
    expect(m.audio.length).toBe(seconds * RATE);
    expect(Math.max(...m.audio.subarray(RATE, RATE * 2).map(Math.abs))).toBeGreaterThan(0.01);
  });
  it("fails a video with too few sounds, a silent shot or a long gap", () => {
    const timing = timingFrom({ shots: [{ text: "a", scene: { type: "map" } }, { text: "b", scene: { type: "map" } }] } as EpisodeData, [20, 20]);
    const busy = Array.from({ length: 20 }, (_, i) => ({ t: i * 2, kind: "pop", shot: i * 2 < timing[1]!.start ? 0 : 1 }));
    expect(failed(soundChecks(busy, timing))).toEqual([]);
    const sparse = [{ t: 1, kind: "pop", shot: 0 }, { t: 30, kind: "swish", shot: 1 }];
    const names = failed(soundChecks(sparse, timing)).map((c) => c.name).join(" | ");
    expect(names).toContain(`${MIN_CUES_PER_MINUTE} sound effects a minute`);
    expect(names).toContain("Every shot has its own");
    expect(names).toContain("No stretch over");
  });
});

describe("timing and text", () => {
  it("times each shot from its voice, with room for the title and end cards", async () => {
    const ep = await sample();
    const t = timingFrom(ep, ep.shots.map(() => 2));
    expect(t[0]).toEqual({ start: 0, len: 2.8, vo: 0.35 });
    expect(t[1]!.len).toBe(4.5);
    expect(t.at(-1)!.len).toBe(6);
    expect(estimateTiming(ep)).toHaveLength(ep.shots.length);
  });
  it("finds overlapping and cut-off text, but not lines of one block", () => {
    expect(overlaps([[0, 0, 100, 40, "a"], [0, 46, 100, 86, "b"]])).toEqual([]);
    expect(overlaps([[0, 0, 100, 40, "a"], [50, 10, 150, 50, "b"]])).toEqual([["a", "b"]]);
    expect(offFrame([[1900, 10, 2000, 40, "edge"]])).toEqual(["edge"]);
  });
});

describe("the daily run", () => {
  const made = (passed = true) => async () => ({ file: "", seconds: 400, cues: 200, perMinute: 30, checks: [check("At least 5 minutes long", passed)], timing: [] });
  const layoutOk = async () => ({ check: check("No text overlaps", true), problems: [] });
  async function setup(fail: false | string = false) {
    const vault = await memoryVault();
    const dir = await mkdtemp(join(tmpdir(), "hist-"));
    const ep = await fullEpisode();
    const script = join(dir, "script.json");
    await writeFile(script, JSON.stringify({ ...ep, shots: ep.shots.slice(0, -1).concat({ text: "Tomorrow: Agincourt.", scene: { type: "end", title: "Agincourt" } }) }));
    const video = join(dir, "v.mp4");
    await writeFile(video, "MP4");
    const yt = fakeYt(fail);
    const base = { vault, yt: yt.client, browser: {} as never, ask: async () => "", voice: async () => Buffer.alloc(0), log: () => {}, dir, upload: true, scriptFile: script, now: NOW, layout: layoutOk, countries: new Set(["Falkland Is."]) };
    return { vault, yt, base, make: async () => ({ ...(await made()()), file: video }) };
  }
  it("uploads the next episode once a day as a normal Education video, and logs it", async () => {
    const { vault, yt, base, make } = await setup();
    const r = await runHistory({ ...base, make });
    expect(r.uploaded).toBe("https://www.youtube.com/watch?v=v1");
    expect(yt.calls).toEqual([{ title: "The Falklands War: The Islands at the End of the World", categoryId: "27" }]);
    const actions = await vault.actions(50);
    expect(actions.some((a) => a.kind === "posted" && a.target === historyTarget("hundred-years-war-2"))).toBe(true);
    expect(postedToday(actions, NOW)).toBe(true);
    const again = await runHistory({ ...base, make });
    expect(again.skipped).toBe("already today");
    expect(yt.calls).toHaveLength(1);
  });
  it("uploads nothing when a check fails, when paused, or when upload is off", async () => {
    const { vault, yt, base } = await setup();
    const r = await runHistory({ ...base, make: made(false) });
    expect(r.uploaded).toBeNull();
    expect((await vault.actions(50)).some((a) => a.kind === "stage" && !a.ok)).toBe(true);
    await runHistory({ ...base, upload: false, make: made() });
    await vault.saveSettings({ ...(await vault.settings()), paused: true });
    expect((await runHistory({ ...base, make: made() })).skipped).toBe("paused");
    expect(yt.calls).toHaveLength(0);
  });
  it("retries an episode the upload limit stopped, never one YouTube refused", async () => {
    const lim = await setup("The user has exceeded the number of videos they may upload.");
    await runHistory({ ...lim.base, make: lim.make });
    expect(doneEpisodes(await lim.vault.actions(50)).has("hundred-years-war-2")).toBe(false);
    const ref = await setup("Forbidden");
    await runHistory({ ...ref.base, make: ref.make });
    expect(doneEpisodes(await ref.vault.actions(50)).has("hundred-years-war-2")).toBe(true);
  });
});
