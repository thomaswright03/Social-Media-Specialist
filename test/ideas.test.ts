import { describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { coldPrompt, isYes, runIdeas } from "../src/pipeline/ideas.ts";
import { Vault, type Product } from "../src/vault.ts";

const P: Product[] = [{ id: "site:ai-waste-bot", name: "AI Waste Bot", description: null, url: "https://hauler.example/" }];
const NOW = new Date("2026-11-18T19:00:00Z");

async function memoryVault() {
  const v = new Vault(createClient({ url: ":memory:" }));
  await v.ensureTables();
  return v;
}

const pitches = (sentence: (i: number) => string, answer: (i: number) => string = (i) => `It ends ${i}.`) =>
  JSON.stringify({ pitches: Array.from({ length: 20 }, (_, i) => ({ id: i + 1, sentence: sentence(i + 1), answer: answer(i + 1), hook: i < 3 ? 5 : 3, shareable: i < 3 ? 5 : 3, standalone: 5, different: 4 })), finalists: [1, 2, 3] });

describe("stage 2: ideas", () => {
  it("reads yes and no", () => {
    expect(isYes("YES")).toBe(true);
    expect(isYes("Yes, definitely")).toBe(true);
    expect(isYes("No")).toBe(false);
    expect(coldPrompt("A man wakes up as a stick figure.")).toContain("A man wakes up");
    expect(coldPrompt("A man wakes up as a stick figure.")).not.toMatch(/audience|product is for/);
    expect(coldPrompt("Trying to be healthy?", { id: "x", name: "Free Calorie Counter", description: "A free calorie tracker.", url: "https://x.example/" })).toMatch(/one of the people this product is for.*Free Calorie Counter, A free calorie tracker\./s);
  });

  it("starts with a story, keeps 3 that pass the cold reads, and records the format", async () => {
    const vault = await memoryVault();
    const prompts: string[] = [];
    const ask = async (p: string) => (prompts.push(p), p.includes("Answer with only YES") ? "YES" : pitches((i) => `A stick figure finds door number ${i} glowing in an empty mall.`));
    const r = await runIdeas({ vault, products: P, ask, now: () => NOW });
    expect(r.choice.format).toBe("story");
    expect(r.passed).toBe(true);
    expect(r.finalists).toHaveLength(3);
    expect(prompts[0]).toContain("Format: a stick-figure story");
    expect(prompts.filter((p) => p.includes("Answer with only YES"))).toHaveLength(9);
    const started = await vault.reelsStarted();
    expect(started[0]).toMatchObject({ format: "story", finalists: r.finalists });
    // The next Reel is a different entertainment format.
    const next = await runIdeas({ vault, products: P, ask, now: () => new Date(NOW.getTime() + 1000) });
    expect(next.choice.format).toBe("satisfying");
  });

  it("fails when cold readers don't want more, or an ad forgets its product", async () => {
    const vault = await memoryVault();
    const no = await runIdeas({ vault, products: P, ask: async (p) => (p.includes("Answer with only YES") ? "NO" : pitches((i) => `Idea ${i} is here.`)), now: () => NOW });
    expect(no.passed).toBe(false);
    expect(no.gate.checks.some((c) => c.name.includes("cold one-sentence test") && !c.passed)).toBe(true);
    const ad = await runIdeas({ vault, products: P, format: "ad", ask: async (p) => (p.includes("Answer with only YES") ? "YES" : pitches((i) => `Haulers lose leads at night, idea ${i}.`)), now: () => NOW });
    expect(ad.choice.product?.name).toBe("AI Waste Bot");
    expect(ad.gate.checks.find((c) => c.name.includes("is about AI Waste Bot"))?.passed).toBe(false);
  });

  it("takes an ad whose hook holds the product back when its ending names it", async () => {
    const vault = await memoryVault();
    const ad = await runIdeas({ vault, products: P, format: "ad", ask: async (p) => (p.includes("Answer with only YES") ? "YES" : pitches((i) => `A hauler's phone buzzes at 2 am, idea ${i}.`, () => "AI Waste Bot books the job while he sleeps.")), now: () => NOW });
    expect(ad.gate.checks.filter((c) => c.name.includes("is about AI Waste Bot")).every((c) => c.passed)).toBe(true);
  });

  it("keeps a scene asked for by hand (Thomas, 2026-11-30: \"Post 3 more reels with this theme today\")", async () => {
    const vault = await memoryVault();
    const prompts: string[] = [];
    const ask = async (p: string) => (prompts.push(p), p.includes("Answer with only YES") ? "YES" : pitches((i) => `A ball has to break out of ${i + 6} spinning rings with tiny gaps.`));
    const r = await runIdeas({ vault, products: P, ask, now: () => NOW, format: "satisfying", scene: "escape-rings" });
    expect(r.choice).toMatchObject({ format: "satisfying", scene: "escape-rings" });
    expect(prompts[0]).toContain("This Reel's scene is set");
    expect(prompts[0]).toContain("Every pitch uses this scene and no other");
    expect((await vault.reelsStarted())[0]?.scene).toBe("escape-rings");
    // Without one, the Reel picks its own.
    const free = await runIdeas({ vault, products: P, ask, now: () => new Date(NOW.getTime() + 1000), format: "satisfying" });
    expect(free.choice.scene).toBeUndefined();
    // The day's scenes, for one piston and one jaw-crusher Reel a day: this one wasn't posted, until it is.
    expect(await vault.scenesSince(new Date(NOW.getTime() - 60_000))).toEqual([{ scene: "escape-rings", posted: false }]);
    await vault.logAction({ kind: "posted", summary: "Posted", target: r.subject, ok: true }, NOW);
    expect(await vault.scenesSince(new Date(NOW.getTime() - 60_000))).toEqual([{ scene: "escape-rings", posted: true }]);
    expect(await vault.scenesSince(new Date(NOW.getTime() + 60_000))).toEqual([]);
    // With when each started, for pickScene's three-day gap.
    expect(await vault.sceneHistory(new Date(NOW.getTime() - 60_000))).toMatchObject([{ scene: "escape-rings", posted: true, at: expect.stringMatching(/^20/) }]);
    // The hooks of posted Reels, for freshHookCheck: the caption's first line and the cover text.
    await vault.saveStage({ stage: 6, subject: r.subject, attempt: 1, passed: true, output: { caption: "Can 1 ball become 200?\nMade with AI.", coverText: "EVERY CRUSH MAKES TWO" }, gate: null }, NOW);
    await vault.saveStage({ stage: 6, subject: "reel:never-posted", attempt: 1, passed: true, output: { caption: "Unposted hook" }, gate: null }, NOW);
    expect(await vault.recentHooks(new Date(NOW.getTime() - 60_000))).toEqual(["Can 1 ball become 200?", "EVERY CRUSH MAKES TWO"]);
  });

  it("fails entertainment ideas that sell", async () => {
    const vault = await memoryVault();
    const r = await runIdeas({ vault, products: P, ask: async (p) => (p.includes("Answer with only YES") ? "YES" : pitches((i) => `A stick figure tries AI Waste Bot, link in bio, take ${i}.`)), now: () => NOW });
    expect(r.passed).toBe(false);
    expect(r.gate.checks.some((c) => c.name.includes("entertainment doesn't sell") && !c.passed)).toBe(true);
  });
});
