import { describe, expect, it } from "vitest";
import { PALETTES, raceStarts, RACE_GAP, rng, collisionAudio, counterText, crusherGoal, FINISH_WINDOW, physicsPlan, physicsProblems, physicsRuntime, physicsStory, PHYSICS_KINDS, simulate, tuneRun, type PhysicsPlan } from "../src/pipeline/physics.ts";
import { composeHtml, timeline } from "../src/pipeline/compose.ts";

describe("satisfying videos as physics (Thomas, 2026-11-20)", () => {
  it("refuses plans it can't run", () => {
    expect(physicsProblems(null)).toHaveLength(1);
    expect(physicsProblems({ kind: "lava" as never })[0]).toMatch(/isn't a scene/);
    expect(physicsProblems({ kind: "escape-rings", rings: 40 })[0]).toMatch(/rings is a number from 3 to 14/);
    expect(physicsProblems({ kind: "multiply", balls: 5 })[0]).toMatch(/balls is a number from 60 to 250/);
    expect(physicsProblems({ kind: "galton" as never })[0]).toMatch(/isn't a scene/);
    expect(physicsProblems({ kind: "race", counter: "LAPS" })[0]).toMatch(/\{n\}/);
    expect(physicsProblems({ kind: "escape-rings", rings: 8, gap: 30, balls: 1, palette: "neon", counter: "{n} RINGS LEFT" })).toEqual([]);
  });

  it("runs the same way every time", () => {
    const a = simulate({ kind: "escape-rings", rings: 5 }, 4, 3);
    const b = simulate({ kind: "escape-rings", rings: 5 }, 4, 3);
    expect(a.frames).toEqual(b.frames);
    expect(a.frames).toHaveLength(120);
    expect(a.events.length).toBeGreaterThan(0);
  });

  it.each(PHYSICS_KINDS)("tunes %s so its finish lands late in the video", (kind) => {
    const plan: PhysicsPlan = { kind, ...(kind === "multiply" ? { balls: 80 } : kind === "piston-press" || kind === "jaw-crusher" ? { balls: 100 } : {}) };
    const { run, problem } = tuneRun(plan, 24);
    expect(problem).toBeNull();
    expect(run!.doneAt! / 24).toBeGreaterThanOrEqual(FINISH_WINDOW[0]);
    expect(run!.doneAt! / 24).toBeLessThanOrEqual(FINISH_WINDOW[1]);
  }, 60_000);

  it.each(PHYSICS_KINDS)("never leaves a ball stuck in %s (Thomas, 2026-11-20)", (kind) => {
    for (const seed of [1, 2, 3]) {
      const run = simulate({ kind, ...(kind === "multiply" ? { balls: 80 } : kind === "piston-press" || kind === "jaw-crusher" ? { balls: 100 } : {}) }, 24, seed);
      const still = new Map<number, number>();
      run.frames.forEach((f, k) => {
        if (k === 0) return;
        const prev = run.frames[k - 1]!.b;
        for (let i = 0; i < Math.min(prev.length, f.b.length); i += 4) {
          // Finished race balls rest below the hole on purpose.
          if (f.b[i + 1]! >= 1590) continue;
          const moved = Math.hypot(f.b[i]! - prev[i]!, f.b[i + 1]! - prev[i + 1]!);
          still.set(i, moved < 1 ? (still.get(i) ?? 0) + 1 : 0);
          expect(still.get(i)!, `${kind} seed ${seed}: ball ${i / 4} still at ${f.b[i]},${f.b[i + 1]} at ${(k / 30).toFixed(1)} s`).toBeLessThan(30);
        }
      });
    }
  }, 60_000);

  it("doubles in multiply: each ball makes another, so the count grows faster and faster", () => {
    const run = simulate({ kind: "multiply", balls: 120 }, 30);
    const count = (s: number) => run.frames[Math.round(s * 30)]!.b.length / 4;
    const firstHalf = count(run.doneAt! / 2) - 1;
    const secondHalf = count(run.doneAt!) - count(run.doneAt! / 2);
    expect(secondHalf).toBeGreaterThan(firstHalf * 3);
    expect(counterText({ kind: "multiply" }, 50, null, false)).toBe("50% FULL");
  });

  it("asks again when the plan is refused, then runs it", async () => {
    const asks: string[] = [];
    const answers = ['{"kind":"escape-rings","rings":99}', '{"kind":"escape-rings","rings":6,"gap":40}'];
    const r = await physicsPlan([{ visual: "a ball in rings", onScreenText: "WILL IT ESCAPE?" }], "A ball breaks out of 6 rings.", 20, async (p) => (asks.push(p), answers.shift()!));
    expect(asks).toHaveLength(2);
    expect(asks[0]).toMatch(/escape-rings/);
    expect(asks[1]).toMatch(/rings is a number from 3 to 14/);
    expect(r.problems).toEqual([]);
    expect(r.run!.doneAt).toBeGreaterThan(20 * FINISH_WINDOW[0]);
  }, 60_000);

  it("keeps to a scene asked for by hand", async () => {
    const asks: string[] = [];
    const answers = ['{"kind":"race","balls":3}', '{"kind":"escape-rings","rings":6,"gap":40,"balls":1}'];
    const r = await physicsPlan([{ visual: "a ball in rings" }], "A ball breaks out of 6 rings.", 20, async (p) => (asks.push(p), answers.shift()!), undefined, "escape-rings");
    expect(asks[0]).toMatch(/The scene is set: use escape-rings/);
    expect(asks[1]).toMatch(/set to escape-rings; use it, not race/);
    expect(r.plan?.kind).toBe("escape-rings");
  }, 60_000);

  it("makes its own music from the collisions", () => {
    const run = simulate({ kind: "escape-rings", rings: 4 }, 3);
    const wav = collisionAudio(run);
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.length).toBe(44 + 3 * 44100 * 2);
    let loud = 0;
    for (let i = 44; i < wav.length; i += 2) loud = Math.max(loud, Math.abs(wav.readInt16LE(i)));
    expect(loud).toBeGreaterThan(1000);
  });

  it("counts toward the finish, then names it", () => {
    expect(counterText({ kind: "escape-rings" }, 5, null, false)).toBe("5 RINGS LEFT");
    expect(counterText({ kind: "escape-rings" }, 0, null, true)).toBe("FREE!");
    expect(counterText({ kind: "growing-ball" }, 1, null, false)).toBe("1 BOUNCE");
    expect(counterText({ kind: "escape-rings" }, 1, null, false)).toBe("1 RING LEFT");
    expect(counterText({ kind: "race" }, 0, null, false)).toBe("LAP 1 OF 3");
    expect(counterText({ kind: "race" }, 1, null, false)).toBe("LAP 2 OF 3");
    // The winner is named by the colour actually drawn, whatever names the plan gave (test run 3 said "PURPLE WINS!" on neon).
    expect(counterText({ kind: "race", names: ["Purple", "Rose"] }, 3, 1, true)).toBe("PINK WINS!");
    expect(counterText({ kind: "race", palette: "sunset" }, 3, 3, true)).toBe("PURPLE WINS!");
    expect(counterText({ kind: "multiply", counter: "{n}% filled" }, 12, null, false)).toBe("12% FILLED");
  });

  it("never lets a counter call {n} something the scene doesn't count (test run 3 showed \"GEN 42 OF 10\")", () => {
    // multiply counts percent full, not balls or generations.
    expect(counterText({ kind: "multiply", counter: "GEN {n} OF 10" }, 42, null, false)).toBe("42% FULL");
    expect(counterText({ kind: "multiply", counter: "{n} balls" }, 12, null, false)).toBe("12% FULL");
    expect(counterText({ kind: "growing-ball", counter: "{n} BOUNCES SO FAR" }, 7, null, false)).toBe("7 BOUNCES SO FAR");
    expect(physicsProblems({ kind: "multiply", counter: "GEN {n} OF 10" })[0]).toMatch(/percent|% FULL/);
    expect(physicsProblems({ kind: "escape-rings", counter: "{n} RINGS LEFT" })).toEqual([]);
  });

  it("draws the run behind the words, with the hook and the counter", () => {
    const t = timeline([{ start: 0, end: 2, onScreenText: "WILL IT ESCAPE?" }, { start: 2, end: 4, onScreenText: "" }], [null, null]);
    const html = composeHtml(t, ["", ""], [], physicsRuntime(simulate({ kind: "escape-rings", rings: 4 }, 4)));
    expect(html).toContain('<canvas id="phys"');
    expect(html).toContain("window.PHYS=");
    expect(html).toContain('"label":"WILL IT ESCAPE?"');
    expect(html).not.toContain('"tr":"whip"');
    // Shown once, as the label: no caption chunks repeating it over the arena (test run 3 printed the hook twice).
    expect(html).toContain("const CHUNKS=[];");
  });

  it("tells stage 5 what the run really shows, and races are always neon (test run 44841594624)", async () => {
    const run = simulate({ kind: "race", balls: 4, palette: "neon" }, 20);
    const story = physicsStory(run);
    expect(story).toMatch(/^4 glowing balls \(green, pink, blue, yellow\) race/);
    if (run.winner != null) expect(story).toContain(`${["GREEN", "PINK", "BLUE", "YELLOW"][run.winner]} WINS!`);
    expect(physicsStory(simulate({ kind: "escape-rings", rings: 5 }, 10))).toMatch(/5 spinning rings/);
    const r = await physicsPlan([{ start: 0, end: 30, visual: "race" }], "a race", 30, async () => '{"kind":"race","balls":4,"palette":"sunset"}');
    expect(r.plan?.palette).toBe("neon");
  });

  it("starts the race balls at random spots, well apart (Thomas, 2026-12-08: they mirrored each other's path)", () => {
    const firsts = new Set<number>();
    for (let seed = 1; seed <= 6; seed++) {
      const xs = raceStarts(4, 100, 980, rng(seed));
      for (const a of xs) for (const b of xs) if (a !== b) expect(Math.abs(a - b)).toBeGreaterThanOrEqual(RACE_GAP);
      const f = simulate({ kind: "race", balls: 4 }, 1, seed).frames[0]!.b;
      firsts.add(f[0]!);
      for (let i = 0; i < f.length; i += 4) for (let j = i + 4; j < f.length; j += 4) expect(Math.abs(f[i]! - f[j]!)).toBeGreaterThan(RACE_GAP - 20);
    }
    expect(firsts.size).toBeGreaterThan(4);
  });

  describe("the crushers (Thomas, 2026-11-30: \"add audio to both / ... post one of each of these a day\")", () => {
    it.each(["piston-press", "jaw-crusher"] as const)("%s turns one ball into the goal, crushing from the first second", (kind) => {
      const run = tuneRun({ kind, balls: 150 }, 35).run!;
      expect(run.frames[0]!.n).toBe(1);
      expect(run.frames[0]!.b).toHaveLength(4);
      // The first crush is the hook.
      expect(run.events.find((e) => e.kind === "crush")!.t).toBeLessThan(1.5);
      expect(run.doneAt).not.toBeNull();
      const done = run.frames[Math.ceil(run.doneAt! * 30)]!.n;
      expect(done).toBeGreaterThanOrEqual(150);
      expect(counterText(run.plan, done, null, true)).toBe(`${done} BALLS!`);
      // The count only climbs, and every crushed ball bursts where it was.
      for (let k = 1; k < run.frames.length; k++) expect(run.frames[k]!.n).toBeGreaterThanOrEqual(run.frames[k - 1]!.n);
      expect(run.scene.bursts!.length).toBeGreaterThan(50);
      expect(run.scene.machine!.kind).toBe(kind === "piston-press" ? "pistons" : "jaws");
      // Nothing leaves the circle.
      for (const f of run.frames) for (let i = 0; i < f.b.length; i += 4) expect(Math.hypot(f.b[i]! - 540, f.b[i + 1]! - 940)).toBeLessThan(440);
    }, 120_000);

    it("shows the one ball until the jaws first bite at 1 s (test run 46469493885 showed two under \"CAN 1 BALL BECOME 100?\")", () => {
      const run = simulate({ kind: "jaw-crusher", balls: 100 }, 2);
      expect(run.frames[27]!.n).toBe(1);
      expect(run.frames[27]!.b).toHaveLength(4);
      expect(run.frames[33]!.n).toBe(2);
    });

    it("starts as a chain reaction, then climbs faster and faster", () => {
      // The first ball's start is random now (Thomas, 2026-12-08), so this looks at several runs, not one.
      const early: number[] = [];
      for (let seed = 1; seed <= 8; seed++) {
        const run = simulate({ kind: "piston-press", balls: 200 }, 35, seed);
        const n = (s: number) => run.frames[Math.round(s * 30)]!.n;
        early.push(n(6));
        if (run.doneAt != null) expect(n(run.doneAt) - n(run.doneAt / 2)).toBeGreaterThan(3 * n(run.doneAt / 2));
      }
      early.sort((a, b) => a - b);
      expect(early[4]).toBeGreaterThanOrEqual(4);
    }, 120_000);

    it("puts the first piston ball somewhere new each time, coming in at an angle (Thomas, 2026-12-08)", () => {
      const starts = new Set<string>();
      for (let seed = 1; seed <= 5; seed++) {
        const run = simulate({ kind: "piston-press", balls: 100 }, 2, seed);
        const [x0, y0] = run.frames[0]!.b;
        const [x1, y1] = run.frames[3]!.b;
        starts.add(`${x0},${y0}`);
        // Not straight across: it moves up or down as well as sideways.
        expect(Math.abs(y1! - y0!) + Math.abs(x1! - x0!)).toBeGreaterThan(20);
        expect(run.events.find((e) => e.kind === "crush")!.t).toBeLessThan(1.5);
      }
      expect(starts.size).toBe(5);
      // The two balls out of a crush don't come out side by side and mirror each other.
      const run = simulate({ kind: "piston-press", balls: 100 }, 3, 2);
      const k = run.frames.findIndex((f) => f.n >= 2 && f.b.length === 8);
      const [ax, ay, , , bx, by] = run.frames[k]!.b;
      const [ax2, ay2, , , bx2, by2] = run.frames[k + 3]!.b;
      const da = Math.atan2(ay2! - ay!, ax2! - ax!);
      const db = Math.atan2(by2! - by!, bx2! - bx!);
      expect(Math.abs(da - db)).toBeGreaterThan(0.02);
    });

    it("starts the jaws open, ready to clamp, and turns everything one clamp catches into one colour (Thomas, 2026-12-08)", () => {
      const run = tuneRun({ kind: "jaw-crusher", balls: 150 }, 35).run!;
      expect(run.frames[0]!.a[1]).toBeGreaterThan(0.9);
      // Each bite's new balls share one colour, the next one along.
      const bites = run.events.filter((e) => e.kind === "crush").map((e) => Math.ceil(e.t * 30));
      expect(bites.length).toBeGreaterThan(2);
      const colours = (f: number) => new Set(run.frames[f]!.b.filter((_, i) => i % 4 === 3));
      expect([...colours(bites[0]!)]).toEqual([1]);
      const many = PALETTES.neon.colors.length;
      bites.slice(1, 5).forEach((f, i) => {
        const next = (i + 2) % many;
        const before = colours(f - 1);
        const now = colours(f);
        // The only colour that can appear is this clamp's, and it does.
        expect(now.has(next)).toBe(true);
        for (const c of now) if (!before.has(c)) expect(c).toBe(next);
      });
    }, 120_000);

    it("keeps the pistons slow (\"make the pistons slower moving\"), however the run is tuned", () => {
      for (const tempo of [1, 1.25, 1.5, 1.9]) {
        const run = simulate({ kind: "piston-press", balls: 100 }, 6, 1, tempo);
        // How far the fastest head moves in a frame: a push of about 200 px takes at least the 0.6 s he approved.
        let most = 0;
        for (let k = 1; k < run.frames.length; k++) for (let i = 0; i < 6; i++) most = Math.max(most, Math.abs(run.frames[k]!.a[i]! - run.frames[k - 1]!.a[i]!));
        expect(most, `tempo ${tempo}`).toBeLessThan(20);
      }
    });

    it("counts balls, and sounds a crunch on every crush", () => {
      expect(counterText({ kind: "jaw-crusher" }, 1, null, false)).toBe("1 BALL");
      expect(counterText({ kind: "piston-press", counter: "{n} BALLS" }, 37, null, false)).toBe("37 BALLS");
      expect(counterText({ kind: "piston-press", counter: "{n}% FULL" }, 37, null, false)).toBe("37 BALLS");
      expect(physicsProblems({ kind: "jaw-crusher", balls: 50 })[0]).toMatch(/balls is a number from 100 to 300/);
      expect(physicsProblems({ kind: "piston-press", balls: 200, counter: "{n} BALLS" })).toEqual([]);
      const quiet = collisionAudio({ ...simulate({ kind: "jaw-crusher", balls: 100 }, 2), events: [] });
      const run = simulate({ kind: "jaw-crusher", balls: 100 }, 2);
      expect(run.events.some((e) => e.kind === "crush")).toBe(true);
      const loud = collisionAudio(run);
      const peak = (w: Buffer) => {
        let m = 0;
        for (let i = 44; i < w.length; i += 2) m = Math.max(m, Math.abs(w.readInt16LE(i)));
        return m;
      };
      expect(peak(quiet)).toBe(0);
      expect(peak(loud)).toBeGreaterThan(5000);
    });

    it("pays off the number its words bet on", async () => {
      expect(crusherGoal([{ onScreenText: "CAN 1 BALL BECOME 250?" }])).toBe(250);
      expect(crusherGoal([{ onScreenText: "EVERY CRUSH MAKES TWO" }, { onScreenText: "" }])).toBeNull();
      const asks: string[] = [];
      const answers = ['{"kind":"piston-press","balls":300}', '{"kind":"piston-press","balls":200}'];
      const r = await physicsPlan([{ visual: "pistons", onScreenText: "CAN 1 BALL BECOME 200?" }], "One ball becomes 200.", 35, async (p) => (asks.push(p), answers.shift()!), undefined, "piston-press");
      expect(asks[1]).toMatch(/bet on 200 balls; set balls to 200/);
      expect(r.plan?.balls).toBe(200);
      expect(r.problems).toEqual([]);
    }, 60_000);

    it("draws the machine, without trails that would join different balls", () => {
      const js = physicsRuntime(simulate({ kind: "piston-press", balls: 100 }, 2));
      expect(js).toContain('"machine":{"kind":"pistons"');
      expect(js).toContain('"trails":false');
      expect(physicsRuntime(simulate({ kind: "escape-rings", rings: 4 }, 1))).toContain('"trails":true');
      expect(physicsStory(simulate({ kind: "jaw-crusher", balls: 250 }, 1))).toMatch(/turning white crusher .* until it passes 250/);
    });
  });
});
