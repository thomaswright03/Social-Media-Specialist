// Satisfying videos as real physics (Thomas, 2026-11-20: "let's use all of
// these"). Accounts like @CodeCraftedPhysics show simulated balls and rings,
// one continuous shot, where every bounce plays a note. Claude picks one of a
// few ready-made scenes and fills in its settings as JSON; Matter.js runs it
// here, frame by frame and the same way every time; the browser only draws
// what was recorded, and the notes are made here from the collisions, so the
// music is ours. Code checks the plan and measures the run: the finish has to
// land late in the video, not in the first seconds or after it ends.
import Matter from "matter-js";
import type { Shot } from "./gates.ts";
import { parseJson, stagePrompt } from "./stages.ts";

type Ask = (p: string) => Promise<string>;

// Every scene has an end the viewer roots for (Thomas, 2026-11-20): getting free, winning, filling it up.
// The bell curve (galton) was dropped: the balls just fall and there is nothing to hope for.
// The crushers (Thomas, 2026-11-30): pistons that crush a ball into two, and his "Satisfying ball crusher" (two
// rings that open like jaws and snap shut). The goal is a number: can one ball become N?
export const PHYSICS_KINDS = ["escape-rings", "growing-ball", "multiply", "race", "piston-press", "jaw-crusher"] as const;
export type PhysicsKind = (typeof PHYSICS_KINDS)[number];
export const PALETTES = {
  neon: { bg: ["#07070f", "#141432"], colors: ["#39ff88", "#ff3df2", "#33d6ff", "#ffe23d", "#ff6a3d"] },
  sunset: { bg: ["#140812", "#3a1426"], colors: ["#ff8a3d", "#ff3d6e", "#ffd23d", "#c23dff", "#3dffd8"] },
  ocean: { bg: ["#03101a", "#0a2a40"], colors: ["#3dd8ff", "#3dffb0", "#ffffff", "#7a8cff", "#ffd23d"] },
  candy: { bg: ["#120a1c", "#2c1240"], colors: ["#ff9ad5", "#9ad5ff", "#c4ff9a", "#ffe49a", "#d59aff"] },
} as const;
export type Palette = keyof typeof PALETTES;
/** What each palette's colours are called, in order: a race names its winner by the colour actually drawn. */
export const COLOUR_NAMES: Record<Palette, readonly string[]> = {
  neon: ["GREEN", "PINK", "BLUE", "YELLOW", "ORANGE"],
  sunset: ["ORANGE", "RED", "GOLD", "PURPLE", "TEAL"],
  ocean: ["CYAN", "MINT", "WHITE", "BLUE", "GOLD"],
  candy: ["PINK", "SKY", "LIME", "CREAM", "LILAC"],
};
export const PHYSICS_TRIES = 3;
/** Formats made as physics rather than drawings. */
export const USES_PHYSICS = { satisfying: true, story: false, explainer: false, ad: false } as const;

export type PhysicsPlan = {
  kind: PhysicsKind;
  palette?: Palette;
  /** escape-rings: how many rings (3 to 14). */
  rings?: number;
  /** escape-rings, race: balls (1 to 4); multiply: how many balls fill the circle (60 to 250); piston-press, jaw-crusher: the goal, how many balls one ball becomes (100 to 300). */
  balls?: number;
  /** escape-rings: the gap in each ring, in degrees (18 to 70). */
  gap?: number;
  /** How the counter reads; {n} is the number, e.g. "{n} RINGS LEFT". */
  counter?: string;
  /** race: ignored; the winner is named by its palette colour (COLOUR_NAMES), so the name always matches the ball. */
  names?: string[];
};

export type SimEvent = { t: number; kind: "hit" | "break" | "spawn" | "crush" | "win" | "done"; strength: number };
/** One recorded frame: balls as [x, y, r, colour], ring angles, which rings are still there, the counter. */
export type SimFrame = { b: number[]; a: number[]; on: number[]; n: number };
export type SimResult = {
  plan: PhysicsPlan;
  seconds: number;
  fps: number;
  frames: SimFrame[];
  /**
   * Fixed scenery: rings [radius, gapStart, gapSize, colour], pegs [x, y, r], walls [x, y, w, h]. A crusher's
   * machine and its bursts [frame, x, y, colour] (one per crushed ball); its frames' `a` is the machine's state
   * (each piston head's distance from the centre, or the jaws' turn and how open they are), `on` how bright each glows.
   */
  scene: { rings: number[][]; pegs: number[][]; walls: number[][]; arena: [number, number, number] | null; machine?: Machine; bursts?: number[][] };
  events: SimEvent[];
  doneAt: number | null;
  winner: number | null;
  tempo: number;
  /** How many times a ball had to be kicked loose. */
  kicks: number;
};

const W = 1080;
const CX = 540;
// Low enough to leave room for the brand header, the hook and the counter above it.
const CY = 940;
const R = 440;
const STEPS = 8;
/** Seconds a ball may sit still before it's kicked loose. */
export const STUCK_AFTER = 0.5;
const RACE_BALL = 20;
export const CRUSHERS = ["piston-press", "jaw-crusher"] as const;
const isCrusher = (k: string) => (CRUSHERS as readonly string[]).includes(k);
type Machine = { kind: "pistons"; angles: number[]; hw: number; ht: number; rest: number; anvil: number } | { kind: "jaws"; ring: number; th: number };
/** multiply: balls sized so `balls` of them fill the circle. */
const multiplyRadius = (plan: PhysicsPlan) => Math.max(14, Math.min(40, Math.sqrt((0.5 * (R - 15) ** 2) / int(plan.balls, 150, 60, 250))));
/** Laps in a race. */
export const RACE_LAPS = 3;

/** A small seeded random, so every run of a plan is the same video. */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1_000_000) / 1_000_000;
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const int = (v: unknown, d: number, lo: number, hi: number) => clamp(Math.round(Number.isFinite(Number(v)) ? Number(v) : d), lo, hi);

/** A ring of short wall pieces around the centre, open where the gap is. */
function ringBody(radius: number, gapStart: number, gap: number, thick = 16): Matter.Body {
  const parts: Matter.Body[] = [];
  const n = Math.max(24, Math.round((2 * Math.PI * radius) / 26));
  for (let k = 0; k < n; k++) {
    const a = (k + 0.5) * ((2 * Math.PI) / n);
    const rel = (((a - gapStart) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    if (rel < gap) continue;
    const len = ((2 * Math.PI * radius) / n) * 1.15;
    parts.push(Matter.Bodies.rectangle(CX + Math.cos(a) * radius, CY + Math.sin(a) * radius, thick, len, { angle: a, isStatic: true }));
  }
  const body = Matter.Body.create({ parts, isStatic: true, restitution: 1, friction: 0 });
  // A compound body's centre is its parts' average; put the pivot back on the centre.
  Matter.Body.setCentre(body, { x: CX, y: CY }, false);
  return body;
}

function ball(x: number, y: number, r: number, colour: number, bounce = 1): Ball {
  const b = Matter.Bodies.circle(x, y, r, { restitution: bounce, friction: 0, frictionAir: 0, frictionStatic: 0, inertia: Infinity, slop: 0.01 });
  (b as Matter.Body & { colour: number; r: number }).colour = colour;
  (b as Matter.Body & { colour: number; r: number }).r = r;
  return b as Ball;
}
type Ball = Matter.Body & { colour: number; r: number; landed?: boolean; stillSince?: number; readyAt?: number };

// --- The crushers (Thomas, 2026-11-30) ------------------------------------
// Ported from the samples he approved (piston-slow.mp4, jaw-crusher.mp4), scaled to this arena.

const CRUSH_BALL = 12;
/** Every ball keeps this speed (px per 16.7 ms); there's no gravity in a crusher. */
const CRUSH_SPEED = 10;
/** Six pistons round the rim; each presses slowly, carrying the balls in front of it into a striped block. */
const PISTONS = { n: 6, hw: 140, ht: 32, rest: R - 28, anvil: R - 235, period: 1.4 };
/**
 * Where each part of a press ends, as a share of the period: a slow 0.6 s push, a 0.2 s squeeze, a 0.55 s pull back,
 * and hardly a pause, so the presses stay as slow as the sample he liked while there are more of them.
 */
const PRESS = 0.43;
/** Below this many balls, new ones are aimed at the next chamber to press. */
const CHAIN_UNTIL = 16;
const HOLD = 0.57;
const BACK = 0.96;
/** Two rings that meet at the hub, each two half-rings hinged there, that open and snap shut while the whole thing turns. */
const JAWS = { ring: 155, th: 24, segs: 16, open: 1.0, period: 2.0, turn: 0.55 };
/** When the jaws first bite, in seconds. */
const FIRST_BITE = 1.0;
/** A crusher's goal: how many balls one ball becomes. */
export const crusherTarget = (plan: PhysicsPlan) => int(plan.balls, 200, 100, 300);

function simulateCrusher(plan: PhysicsPlan, seconds: number, seed: number, tempo: number, fps: number): SimResult {
  const rand = rng(seed * 7919 + 13);
  const engine = Matter.Engine.create({ positionIterations: 10, velocityIterations: 10 });
  engine.gravity.y = 0;
  const world = engine.world;
  const target = crusherTarget(plan);
  const arena = ringBody(R, 0, 0, 30);
  Matter.Composite.add(world, arena);
  const bursts: number[][] = [];
  const scene: SimResult["scene"] = { rings: [], pegs: [], walls: [], arena: [CX, CY, R], bursts };
  const events: SimEvent[] = [];
  const frames: SimFrame[] = [];
  const balls: (Ball & { gen: number; trapped?: number })[] = [];
  const colours = (PALETTES[plan.palette ?? "neon"] ?? PALETTES.neon).colors.length;
  const steps = 3;
  const dt = 1 / fps / steps;
  const inner = R - 15 - CRUSH_BALL - 1;
  let t = 0;
  let doneAt: number | null = null;
  let doneCount = 0;
  let spawned = 0;
  const add = (x: number, y: number, gen: number, angle: number, colour = gen % colours) => {
    const b = Object.assign(ball(x, y, CRUSH_BALL, colour), { gen });
    Matter.Body.setVelocity(b, { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed });
    balls.push(b);
    Matter.Composite.add(world, b);
    return b;
  };
  const remove = (b: (typeof balls)[number]) => {
    Matter.Composite.remove(world, b);
    balls.splice(balls.indexOf(b), 1);
    bursts.push([frames.length, Math.round(b.position.x), Math.round(b.position.y), b.colour]);
  };
  const machineBodies = new Set<Matter.Body>([arena]);
  const lastHit = new Map<number, number>();
  // A note when a ball hits the rim or the machine; ball against ball stays quiet, or 300 balls would be noise.
  Matter.Events.on(engine, "collisionStart", (e) => {
    for (const pair of e.pairs) {
      const a = pair.bodyA.parent;
      const b = pair.bodyB.parent;
      const mover = (machineBodies.has(a) ? b : machineBodies.has(b) ? a : null) as Ball | null;
      if (!mover || machineBodies.has(mover)) continue;
      if ((lastHit.get(mover.id) ?? -1) > t - 0.04) continue;
      lastHit.set(mover.id, t);
      events.push({ t, kind: "hit", strength: 0.5 });
    }
  });

  type Piston = { a: number; ux: number; uy: number; head: Matter.Body; pos: number; phase: number; hit: number; pending: { along: number; across: number; gen: number }[] };
  const pistons: Piston[] = [];
  const jaws: { side: number; half: number; segs: Matter.Body[] }[] = [];
  let theta = 0;
  let phi = JAWS.open;
  let closed = false;
  // Every clamp turns all the balls it caught into one shared colour, the next in the palette (Thomas, 2026-12-08:
  // "if purple green and yellow balls get clamped at once then they should all change to orange").
  let bites = 0;
  // The jaw-crusher's first ball waits inside the open right ring, drifting slowly, until the first bite; [x, y, vx, vy]
  // in the jaws' own frame, so it turns with them.
  let waiting: { b: (typeof balls)[number]; x: number; y: number; vx: number; vy: number } | null = null;
  // Thomas wanted the pistons slow ("make the pistons slower moving"), so a faster piston run moves the balls faster
  // instead and its presses barely speed up.
  const period = plan.kind === "piston-press" ? PISTONS.period / Math.min(tempo, 1) : JAWS.period / tempo;
  const speed = plan.kind === "piston-press" ? 12 * clamp(tempo, 0.7, 1.5) : CRUSH_SPEED;

  if (plan.kind === "piston-press") {
    const { n, hw, ht, rest, anvil } = PISTONS;
    // None points straight up, so no shaft reaches the counter above the circle.
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const ux = Math.cos(a);
      const uy = Math.sin(a);
      const block = Matter.Bodies.rectangle(CX + ux * (anvil - ht / 2), CY + uy * (anvil - ht / 2), hw + 28, ht, { isStatic: true, angle: a + Math.PI / 2, restitution: 1, friction: 0 });
      const head = Matter.Bodies.rectangle(CX + ux * (rest + ht / 2), CY + uy * (rest + ht / 2), hw, ht, { isStatic: true, angle: a + Math.PI / 2, restitution: 1, friction: 0 });
      Matter.Composite.add(world, [block, head]);
      machineBodies.add(block).add(head);
      pistons.push({ a, ux, uy, head, pos: rest, phase: ((i / n + 0.3 + rand() * 0.1) * period), hit: 0, pending: [] });
    }
    // The first ball starts at a random spot in the open middle, heading at a random angle for a random piston's
    // chamber, and that piston starts its press just before the ball gets there: the first crush is still the hook,
    // but no two videos open the same way (Thomas, 2026-12-08: "it bounces straight left to right to start the video
    // ... make it so new balls including the first are placed and moving randomly").
    // The block sits between the middle and each chamber, so the ball comes in from the open gap beside the chamber.
    const first = pistons[Math.floor(rand() * n)]!;
    const side = rand() < 0.5 ? -1 : 1;
    const sa = first.a + side * ((28 + rand() * 10) * Math.PI) / 180;
    const sd = anvil + 50 + rand() * (rest - anvil - 110);
    const sx = CX + Math.cos(sa) * sd;
    const sy = CY + Math.sin(sa) * sd;
    const along = anvil + CRUSH_BALL + 20 + rand() * 50;
    const across = (rand() - 0.5) * 50;
    const tx = CX + first.ux * along - first.uy * across;
    const ty = CY + first.uy * along + first.ux * across;
    const arrive = Math.hypot(tx - sx, ty - sy) / (speed * 60);
    // The press is timed so the head reaches just behind the ball as it gets to the middle of the chamber.
    const reach = along + CRUSH_BALL + 20;
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 30; k++) {
      const m = (lo + hi) / 2;
      if (rest - (rest - anvil) * m * m * (3 - 2 * m) > reach) lo = m;
      else hi = m;
    }
    // Every piston shifts by the same amount, so they keep pressing one after another round the circle.
    const shift = lo * PRESS * period - arrive - first.phase;
    for (const p of pistons) p.phase = ((((p.phase + shift) / period) % 1) + 1) % 1 * period;
    add(sx, sy, 0, Math.atan2(ty - sy, tx - sx));
    scene.machine = { kind: "pistons", angles: pistons.map((p) => p.a), hw, ht, rest, anvil };
  } else {
    const { ring, th, segs } = JAWS;
    for (const side of [1, -1])
      for (const half of [1, -1]) {
        const parts = Array.from({ length: segs }, () => Matter.Bodies.rectangle(0, 0, (Math.PI * ring) / segs + 6, th, { isStatic: true, restitution: 1, friction: 0 }));
        Matter.Composite.add(world, parts);
        for (const s of parts) machineBodies.add(s);
        jaws.push({ side, half, segs: parts });
      }
    // The jaws start open, ready to clamp (Thomas, 2026-12-08), with one ball drifting in the middle of the right ring;
    // they snap shut on it at FIRST_BITE, which is the hook. The middle of each ring stays clear of the jaws however
    // open they are (135 px), so the ball is never touched before the bite.
    const a0 = rand() * Math.PI * 2;
    const d0 = rand() * 25;
    const a1 = rand() * Math.PI * 2;
    const wx = ring + 20 + Math.cos(a0) * d0;
    const wy = Math.sin(a0) * d0;
    const b0 = add(CX + wx, CY + wy, 0, 0);
    Matter.Body.setVelocity(b0, { x: 0, y: 0 });
    waiting = { b: b0, x: wx, y: wy, vx: Math.cos(a1) * 40, vy: Math.sin(a1) * 40 };
    scene.machine = { kind: "jaws", ring, th };
  }
  // The jaws start shut with the ball inside and bite at FIRST_BITE; then the cycle carries on from the bite. The
  // opening frames show the one ball (test run 46469493885 bit at 0.15 s, and a cold viewer saw two balls under
  // "CAN 1 BALL BECOME 100?").
  const machineStart = 0.72 * period - FIRST_BITE;

  const setHead = (p: Piston, d: number) => {
    p.pos = d;
    Matter.Body.setPosition(p.head, { x: CX + p.ux * (d + PISTONS.ht / 2), y: CY + p.uy * (d + PISTONS.ht / 2) });
  };
  const local = (p: Piston, b: Ball) => {
    const dx = b.position.x - CX;
    const dy = b.position.y - CY;
    return { along: dx * p.ux + dy * p.uy, across: -dx * p.uy + dy * p.ux };
  };
  const { hw, rest, anvil } = PISTONS;
  // The head carries every ball in front of it down the chamber into the block.
  const squeeze = (p: Piston, i: number) => {
    for (const b of balls) {
      const l = local(p, b);
      if (Math.abs(l.across) < hw / 2 && (b.trapped === i || l.along > p.pos - CRUSH_BALL - 3) && l.along > anvil - CRUSH_BALL - 24 && l.along < p.pos + CRUSH_BALL + 4) {
        b.trapped = i;
        const along = Math.max(anvil + CRUSH_BALL, Math.min(l.along, p.pos - CRUSH_BALL));
        Matter.Body.setPosition(b, { x: CX + p.ux * along - p.uy * l.across, y: CY + p.uy * along + p.ux * l.across });
        Matter.Body.setVelocity(b, { x: 0, y: 0 });
      }
    }
  };
  const crush = (p: Piston) => {
    let n = 0;
    for (const b of [...balls]) {
      const l = local(p, b);
      if (Math.abs(l.across) < hw / 2 + CRUSH_BALL * 0.3 && l.along > anvil - CRUSH_BALL - 24 && l.along < p.pos + CRUSH_BALL + 4) {
        remove(b);
        p.pending.push({ along: clamp(l.along, anvil + CRUSH_BALL + 4, rest - CRUSH_BALL - 4), across: l.across, gen: b.gen });
        p.hit = 1;
        n++;
      }
    }
    if (n) events.push({ t, kind: "crush", strength: Math.min(1, 0.5 + 0.1 * n) });
  };
  // Two balls come out of each crushed one, once the head has pulled back past where it was.
  const release = (p: Piston) => {
    for (const q of [...p.pending]) {
      if (p.pos <= q.along + CRUSH_BALL + PISTONS.ht) continue;
      p.pending.splice(p.pending.indexOf(q), 1);
      // Each comes out at its own random spot in the chamber, never side by side, so the two don't mirror each other.
      const spots = [-1, 1].map((s) => ({ s, along: clamp(q.along + (rand() - 0.5) * 20, anvil + CRUSH_BALL + 4, rest - CRUSH_BALL - 4), across: clamp(q.across + s * CRUSH_BALL * (1.2 + rand() * 1.2), -hw / 2 + CRUSH_BALL, hw / 2 - CRUSH_BALL) }));
      for (const { s, along: qa, across } of spots) {
        const x = CX + p.ux * qa - p.uy * across;
        const y = CY + p.uy * qa + p.ux * across;
        // While there are only a few, each new ball heads for the chamber that will be pressing when it gets there, so
        // the start is a chain reaction rather than one or two balls wandering for long seconds (the first try took
        // 10 s to make 4). After that it's left to chance, and the count climbs from how full the circle is.
        // Aimed at the block's face, so it runs down the chamber in front of the head, not across it.
        const mid = PISTONS.anvil + 30;
        let n = pistons[(pistons.indexOf(p) + s + pistons.length) % pistons.length]!;
        if (balls.length < CHAIN_UNTIL) {
          let best = Infinity;
          for (const o of pistons) {
            if (o === p) continue;
            const travel = Math.hypot(CX + o.ux * mid - x, CY + o.uy * mid - y) / (speed * 60);
            const at = ((t + travel + o.phase) % period) / period;
            const off = Math.abs(at - 0.15) + (o === n ? 0 : 0.01);
            if (off < best) (best = off), (n = o);
          }
        }
        // Aimed at a random point across the target's face, a little off line; once the chain has started, any way out
        // of the chamber at random.
        const off = (rand() - 0.5) * 24;
        const ang =
          balls.length < CHAIN_UNTIL
            ? Math.atan2(CY + n.uy * mid + n.ux * off - y, CX + n.ux * mid - n.uy * off - x) + (rand() - 0.5) * 0.12
            : p.a + (s * Math.PI) / 2 + (rand() - 0.5) * 1.6;
        add(x, y, q.gen + 1, ang, spawned++ % colours);
      }
      events.push({ t, kind: "spawn", strength: 0.6 });
    }
  };
  const count = () => balls.length + 2 * pistons.reduce((n, p) => n + p.pending.length, 0);

  const rot = (x: number, y: number, a: number) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)] as const;
  const placeJaws = () => {
    for (const j of jaws) {
      const open = j.half * j.side * phi;
      for (let k = 0; k < JAWS.segs; k++) {
        const ang = (Math.PI * (k + 0.5)) / JAWS.segs;
        const [x, y] = rot(...rot(j.side * (JAWS.ring + JAWS.ring * Math.cos(ang)), j.half * JAWS.ring * Math.sin(ang), open), theta);
        Matter.Body.setPosition(j.segs[k]!, { x: CX + x, y: CY + y });
        Matter.Body.setAngle(j.segs[k]!, Math.atan2(j.half * Math.cos(ang), -j.side * Math.sin(ang)) + open + theta);
      }
    }
  };
  // A bite: every ball inside either ring becomes two of the next colour.
  const bite = () => {
    let n = 0;
    const centres = [1, -1].map((s) => rot(s * JAWS.ring, 0, theta));
    for (const b of [...balls]) {
      for (const [x, y] of centres) {
        const d = Math.hypot(b.position.x - CX - x, b.position.y - CY - y);
        if (d >= JAWS.ring - JAWS.th / 2 - CRUSH_BALL * 0.5) continue;
        remove(b);
        n++;
        for (let k = 0; k < 2; k++) {
          const ang = rand() * Math.PI * 2;
          add(CX + x + (b.position.x - CX - x) * 0.6 + Math.cos(ang) * CRUSH_BALL * 1.6, CY + y + (b.position.y - CY - y) * 0.6 + Math.sin(ang) * CRUSH_BALL * 1.6, b.gen + 1, ang, (bites + 1) % colours);
        }
        break;
      }
    }
    if (n) {
      bites++;
      events.push({ t, kind: "crush", strength: Math.min(1, 0.5 + 0.02 * n) }, { t, kind: "spawn", strength: 0.7 });
    }
  };
  if (jaws.length) placeJaws();

  const total = Math.round(seconds * fps);
  for (let f = 0; f < total; f++) {
    for (let s = 0; s < steps; s++) {
      t += dt;
      if (pistons.length) {
        pistons.forEach((p, i) => {
          if (doneAt != null) {
            // Finished: every piston pulls back and rests, and what it crushed still comes out.
            setHead(p, Math.min(rest, p.pos + 300 * dt));
            release(p);
          } else {
            const ph = ((t + p.phase) % period) / period;
            if (ph < PRESS) {
              const k = ph / PRESS;
              setHead(p, rest - (rest - anvil) * k * k * (3 - 2 * k));
              squeeze(p, i);
            } else if (ph < HOLD) {
              setHead(p, anvil);
              crush(p);
            } else if (ph < BACK) {
              const k = (ph - HOLD) / (BACK - HOLD);
              setHead(p, anvil + (rest - anvil) * k * k * (3 - 2 * k));
              release(p);
            } else setHead(p, rest);
          }
          if (p.pos > anvil + 2 * CRUSH_BALL + 6)
            for (const b of balls) if (b.trapped === i && (doneAt != null || ((t + p.phase) % period) / period >= PRESS)) {
              // Anything it carried but didn't crush goes free.
              b.trapped = undefined;
              Matter.Body.setVelocity(b, { x: -p.ux * speed, y: -p.uy * speed });
            }
          p.hit = Math.max(0, p.hit - dt * 4);
        });
      } else {
        // Before the first cycle starts the jaws stay open; the first cycle shuts them exactly at FIRST_BITE.
        const raw = (t + machineStart) / period;
        const ph = raw < 0 ? 0 : raw % 1;
        theta += JAWS.turn * tempo * dt;
        if (doneAt != null) phi = Math.min(JAWS.open, phi + dt * 2);
        else if (ph < 0.55) phi = JAWS.open;
        else if (ph < 0.72) phi = JAWS.open * (1 - ((ph - 0.55) / 0.17) ** 2);
        else if (ph < 0.85) phi = 0;
        else phi = (JAWS.open * (ph - 0.85)) / 0.15;
        if (doneAt == null && phi === 0 && !closed) {
          closed = true;
          bite();
        }
        if (phi > 0) closed = false;
        placeJaws();
        if (waiting && !balls.includes(waiting.b)) waiting = null;
        if (waiting) {
          waiting.x += waiting.vx * dt;
          waiting.y += waiting.vy * dt;
          const [x, y] = rot(waiting.x, waiting.y, theta);
          Matter.Body.setPosition(waiting.b, { x: CX + x, y: CY + y });
          Matter.Body.setVelocity(waiting.b, { x: 0, y: 0 });
        }
      }
      for (const b of balls) {
        if (b.trapped != null || b === waiting?.b) continue;
        const v = Matter.Body.getSpeed(b) || 1;
        Matter.Body.setVelocity(b, { x: (b.velocity.x / v) * speed, y: (b.velocity.y / v) * speed });
      }
      Matter.Engine.update(engine, dt * 1000);
      if (doneAt == null) pistons.forEach((p, i) => ((t + p.phase) % period) / period < PRESS && squeeze(p, i));
      // Nothing leaves the circle: a ball past the rim is put back and bounced inward.
      for (const b of balls) {
        const dx = b.position.x - CX;
        const dy = b.position.y - CY;
        const d = Math.hypot(dx, dy);
        if (d <= inner) continue;
        const nx = dx / d;
        const ny = dy / d;
        Matter.Body.setPosition(b, { x: CX + nx * (inner - 1), y: CY + ny * (inner - 1) });
        const vn = b.velocity.x * nx + b.velocity.y * ny;
        // Jaws: the bounce off the rim turns a little toward the middle. A perfect bounce keeps a ball on the same
        // chord for ever, and one skimming the rim never reaches the jaws (some runs stayed at 2 balls for 30 s).
        const pull = plan.kind === "jaw-crusher" ? 0.35 * speed : 0;
        if (vn > 0) Matter.Body.setVelocity(b, { x: b.velocity.x - 2 * vn * nx - pull * nx + (rand() - 0.5) * 0.2 * pull, y: b.velocity.y - 2 * vn * ny - pull * ny + (rand() - 0.5) * 0.2 * pull });
      }
      if (doneAt == null && count() >= target) {
        doneAt = t;
        doneCount = count();
        events.push({ t, kind: "done", strength: 1 });
      }
    }
    frames.push({
      b: balls.flatMap((b) => [Math.round(b.position.x), Math.round(b.position.y), b.r, b.colour]),
      a: pistons.length ? pistons.map((p) => Math.round(p.pos)) : [Math.round(theta * 1000) / 1000, Math.round(phi * 1000) / 1000],
      on: pistons.length ? pistons.map((p) => Math.round(p.hit * 100) / 100) : [closed ? 1 : 0],
      n: doneAt == null ? count() : doneCount,
    });
  }
  Matter.Engine.clear(engine);
  return { plan, seconds, fps, frames, scene, events, doneAt, winner: null, tempo, kicks: 0 };
}

/** Runs a plan for `seconds` and records every frame, collision and the finish. */
export function simulate(plan: PhysicsPlan, seconds: number, seed = 1, tempo = 1, fps = 30): SimResult {
  if (isCrusher(plan.kind)) return simulateCrusher(plan, seconds, seed, tempo, fps);
  const rand = rng(seed * 7919 + 13);
  const engine = Matter.Engine.create({ positionIterations: 10, velocityIterations: 10 });
  engine.gravity.y = 1;
  const world = engine.world;
  const balls: Ball[] = [];
  const scene: SimResult["scene"] = { rings: [], pegs: [], walls: [], arena: null };
  const events: SimEvent[] = [];
  const frames: SimFrame[] = [];
  const rings: { body: Matter.Body; radius: number; spin: number; on: boolean }[] = [];
  let doneAt: number | null = null;
  let winner: number | null = null;
  let counter = 0;
  let kicks = 0;
  let t = 0;
  const steps = plan.kind === "multiply" ? 4 : STEPS;
  const dt = 1000 / fps / steps;
  const add = (b: Ball) => {
    balls.push(b);
    Matter.Composite.add(world, b);
  };
  // Speed limits in Matter's units (px per 16.7 ms).
  let minSpeed = 0;
  let maxSpeed = 30;
  let arena: Matter.Body | null = null;
  const kind = plan.kind;

  if (kind === "escape-rings") {
    const n = int(plan.rings, 8, 3, 14);
    const gap = (clamp(Number(plan.gap) || 34, 18, 70) * Math.PI) / 180;
    const inner = 120;
    const step = (R - inner) / Math.max(1, n - 1);
    for (let i = 0; i < n; i++) {
      const radius = inner + i * step;
      const start = rand() * Math.PI * 2;
      const body = ringBody(radius, start, gap * (1 + i * 0.03));
      Matter.Composite.add(world, body);
      rings.push({ body, radius, spin: (i % 2 ? -1 : 1) * (0.55 + 0.12 * i) * tempo, on: true });
      scene.rings.push([radius, start, gap * (1 + i * 0.03), i]);
    }
    const nb = int(plan.balls, 1, 1, 4);
    for (let k = 0; k < nb; k++) {
      const b = ball(CX + (k - (nb - 1) / 2) * 30, CY, 16, k);
      Matter.Body.setVelocity(b, { x: (rand() - 0.5) * 14, y: -6 - rand() * 6 });
      add(b);
    }
    engine.gravity.y = 0.5;
    minSpeed = 10;
    maxSpeed = 18;
    counter = n;
  } else if (kind === "growing-ball" || kind === "multiply") {
    arena = ringBody(R, 0, 0, 30);
    Matter.Composite.add(world, arena);
    scene.arena = [CX, CY, R];
    const b = ball(CX + (rand() - 0.5) * 80, CY - 150, kind === "multiply" ? multiplyRadius(plan) : 22, 0);
    Matter.Body.setVelocity(b, { x: (rand() - 0.5) * 16, y: 0 });
    add(b);
    minSpeed = 6;
    maxSpeed = 18;
    counter = kind === "multiply" ? 1 : 0;
    if (kind === "multiply") engine.gravity.y = 0.35;
  } else if (kind === "race") {
    const left = 120;
    const right = W - 120;
    const top = 520;
    const rows = 13;
    const gapX = (right - left) / 10;
    for (let r = 0; r < rows; r++) {
      const y = top + r * 52;
      const off = r % 2 ? gapX / 2 : 0;
      for (let x = left + off; x <= right + 1; x += gapX) {
        // No peg close enough to a wall to trap a ball between them.
        if (x - 8 - (left - 40) < RACE_BALL * 2 + 14 || right + 40 - (x + 8) < RACE_BALL * 2 + 14) continue;
        const p = Matter.Bodies.circle(x, y, 8, { isStatic: true, restitution: 0.5, friction: 0 });
        Matter.Composite.add(world, p);
        scene.pegs.push([x, y, 8]);
      }
    }
    const wall = (x: number, y: number, w: number, h: number) => {
      Matter.Composite.add(world, Matter.Bodies.rectangle(x + w / 2, y + h / 2, w, h, { isStatic: true, friction: 0, restitution: 0.3 }));
      scene.walls.push([x, y, w, h]);
    };
    wall(left - 60, 380, 20, 1060);
    wall(right + 40, 380, 20, 1060);
    wall(left - 60, 1440, right - left + 120, 20);
    {
      // A funnel to one hole at the bottom.
      Matter.Composite.add(world, Matter.Bodies.rectangle(CX - 250, 1270, 420, 18, { isStatic: true, angle: 0.32, friction: 0, restitution: 0.3 }));
      Matter.Composite.add(world, Matter.Bodies.rectangle(CX + 250, 1270, 420, 18, { isStatic: true, angle: -0.32, friction: 0, restitution: 0.3 }));
      scene.walls.push([CX - 460, 1261, 420, 18, 0.32], [CX + 40, 1261, 420, 18, -0.32]);
      const nb = int(plan.balls, 4, 2, 4);
      // Spread out at random (Thomas, 2026-12-08): side by side they mirrored each other's path down the first lap.
      for (const [k, x] of raceStarts(nb, left - 40 + RACE_BALL + 10, right + 40 - RACE_BALL - 10, rand).entries()) {
        const b = ball(x, 410 + rand() * 50, RACE_BALL, k, 0.55);
        Matter.Body.setVelocity(b, { x: (rand() - 0.5) * 6, y: rand() * 2 });
        add(b);
      }
      counter = 0;
      engine.gravity.y = 0.45 * tempo;
    }
  }

  const laps = new Map<number, number>();
  // multiply: each ball makes a new one on its next wall hit once it's ready, so the count doubles again and again.
  const most = int(plan.balls, 150, 60, 250);
  const cooldown = (0.7 * seconds * Math.LN2) / Math.log(most) / tempo;
  const lastHit = new Map<number, number>();
  Matter.Events.on(engine, "collisionStart", (e) => {
    for (const pair of e.pairs) {
      const a = pair.bodyA.parent as Ball;
      const b = pair.bodyB.parent as Ball;
      const mover = balls.includes(a) ? a : balls.includes(b) ? b : null;
      if (!mover) continue;
      const other = mover === a ? b : a;
      const speed = Matter.Body.getSpeed(mover);
      if (speed < 1.2) continue;
      if ((lastHit.get(mover.id) ?? -1) > t - 0.04) continue;
      lastHit.set(mover.id, t);
      events.push({ t, kind: "hit", strength: clamp(speed / 14, 0.15, 1) });
      if (kind === "growing-ball" && other === arena && doneAt == null) {
        // Sized so it fills the circle after about the bounces it makes in 70% of the video.
        const grow = Math.exp((Math.log((R * 0.92) / 22) / (1.6 * 0.7 * seconds)) * tempo);
        const target = Math.min(mover.r * grow, R * 0.93);
        Matter.Body.scale(mover, target / mover.r, target / mover.r);
        mover.r = target;
        counter++;
        if (mover.r >= R * 0.92) {
          doneAt = t;
          events.push({ t, kind: "done", strength: 1 });
        }
      }
      if (kind === "multiply" && other === arena && doneAt == null) {
        const max = most;
        if (t >= (mover.readyAt ?? 0) && balls.length < max) {
          mover.readyAt = t + cooldown;
          const nb = ball(mover.position.x, mover.position.y, multiplyRadius(plan), balls.length % 5);
          nb.readyAt = t + cooldown;
          Matter.Body.setVelocity(nb, { x: -mover.velocity.x * 0.9 + (rand() - 0.5) * 3, y: -mover.velocity.y * 0.9 });
          // Spawn just inside the wall.
          const dx = CX - mover.position.x;
          const dy = CY - mover.position.y;
          const d = Math.hypot(dx, dy) || 1;
          Matter.Body.setPosition(nb, { x: mover.position.x + (dx / d) * 30, y: mover.position.y + (dy / d) * 30 });
          add(nb);
          counter = Math.round((100 * balls.length) / max);
          events.push({ t, kind: "spawn", strength: 0.6 });
          if (balls.length >= max) {
            doneAt = t;
            events.push({ t, kind: "done", strength: 1 });
          }
        }
      }
    }
  });

  const total = Math.round(seconds * fps);
  for (let f = 0; f < total; f++) {
    for (let s = 0; s < steps; s++) {
      t += dt / 1000;
      for (const r of rings) if (r.on) Matter.Body.setAngle(r.body, r.body.angle + (r.spin * dt) / 1000);
      Matter.Engine.update(engine, dt);
      for (const b of balls) {
        const sp = Matter.Body.getSpeed(b);
        if (minSpeed && sp < minSpeed && sp > 0.001) Matter.Body.setSpeed(b, minSpeed);
        else if (sp > maxSpeed) Matter.Body.setSpeed(b, maxSpeed);
        // Nothing gets stuck (Thomas, 2026-11-20): a ball that has barely moved
        // for STUCK_AFTER seconds, and isn't finished, gets a kick up and inward.
        if (b.landed || Matter.Body.getSpeed(b) > 0.8) b.stillSince = undefined;
        else if (b.stillSince == null) b.stillSince = t;
        else if (t - b.stillSince > STUCK_AFTER) {
          const dx = CX - b.position.x;
          Matter.Body.setVelocity(b, { x: Math.sign(dx || (rand() - 0.5)) * (2 + rand() * 2), y: -3 - rand() * 2 });
          b.stillSince = undefined;
          kicks++;
        }
      }
      if (kind === "escape-rings") {
        for (const b of balls) {
          const d = Math.hypot(b.position.x - CX, b.position.y - CY);
          const next = rings.find((r) => r.on);
          if (next && d > next.radius + 14) {
            next.on = false;
            Matter.Composite.remove(world, next.body);
            counter--;
            events.push({ t, kind: "break", strength: 1 - counter / Math.max(1, rings.length) });
            if (!rings.some((r) => r.on) && doneAt == null) {
              doneAt = t;
              events.push({ t, kind: "done", strength: 1 });
            }
          }
          // Keep balls on screen once they're out.
          if (d > R + 60) {
            const nx = (b.position.x - CX) / d;
            const ny = (b.position.y - CY) / d;
            const vn = b.velocity.x * nx + b.velocity.y * ny;
            if (vn > 0) Matter.Body.setVelocity(b, { x: b.velocity.x - 2 * vn * nx, y: b.velocity.y - 2 * vn * ny });
          }
        }
      }
      if (kind === "race") {
        for (const b of balls) {
          if (b.landed) continue;
          if (kind === "race" && b.position.y > 1420) {
            const lap = (laps.get(b.colour) ?? 0) + 1;
            laps.set(b.colour, lap);
            counter = Math.max(counter, lap);
            if (lap >= RACE_LAPS) {
              b.landed = true;
              if (winner == null) {
                winner = b.colour;
                doneAt = t;
                events.push({ t, kind: "win", strength: 1 });
              }
            } else {
              // Back to the top for the next lap.
              Matter.Body.setPosition(b, { x: CX + (rand() - 0.5) * 240, y: 430 });
              Matter.Body.setVelocity(b, { x: (rand() - 0.5) * 2, y: 0 });
              events.push({ t, kind: "break", strength: lap / RACE_LAPS });
            }
          }
        }
        {
          // Finished balls rest below the hole.
          for (const b of balls) if (b.landed && b.position.y > 1600) Matter.Body.setPosition(b, { x: CX + (b.colour - 1.5) * 50, y: 1600 }), Matter.Body.setVelocity(b, { x: 0, y: 0 });
        }
      }
    }
    frames.push({
      b: balls.flatMap((b) => [Math.round(b.position.x), Math.round(b.position.y), Math.round(b.r), b.colour]),
      a: rings.map((r) => Math.round(r.body.angle * 1000) / 1000),
      on: rings.map((r) => (r.on ? 1 : 0)),
      n: counter,
    });
  }
  Matter.Engine.clear(engine);
  return { plan, seconds, fps, frames, scene, events, doneAt, winner, tempo, kicks };
}

/** Where the race's balls start: random spots across the top, at least RACE_GAP apart, never in step. */
export const RACE_GAP = 140;
export function raceStarts(n: number, lo: number, hi: number, rand: () => number): number[] {
  for (let tries = 0; tries < 200; tries++) {
    const xs: number[] = [];
    for (let k = 0; k < n; k++) xs.push(lo + rand() * (hi - lo));
    if (xs.every((x, i) => xs.every((y, j) => i === j || Math.abs(x - y) >= RACE_GAP))) return xs;
  }
  // Fallback: evenly spread with a random offset, shuffled so the colours aren't always in order.
  const step = (hi - lo) / n;
  const xs = Array.from({ length: n }, (_, k) => lo + step * (k + 0.2 + rand() * 0.6));
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [xs[i], xs[j]] = [xs[j]!, xs[i]!];
  }
  return xs;
}

/** What's wrong with a plan before it's run; an empty list when it can run. */
export function physicsProblems(plan: PhysicsPlan | null): string[] {
  if (!plan) return ['There was no JSON with "kind" in the answer.'];
  const p: string[] = [];
  if (!(PHYSICS_KINDS as readonly string[]).includes(plan.kind)) p.push(`"${plan.kind}" isn't a scene; use one of ${PHYSICS_KINDS.join(", ")}.`);
  if (plan.palette != null && !(plan.palette in PALETTES)) p.push(`palette is one of ${Object.keys(PALETTES).join(", ")}.`);
  const range = (v: unknown, lo: number, hi: number, what: string) => {
    if (v != null && !(Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi)) p.push(`${what} is a number from ${lo} to ${hi}.`);
  };
  range(plan.rings, 3, 14, "rings");
  range(plan.gap, 18, 70, "gap");
  if (plan.kind === "multiply") range(plan.balls, 60, 250, "balls");
  // The pistons stay slow (Thomas, 2026-11-30), so in a 20 to 28 s Reel (SATISFYING_SECONDS) they reach 200 at most.
  else if (plan.kind === "piston-press") range(plan.balls, 100, 200, "balls");
  else if (isCrusher(plan.kind)) range(plan.balls, 100, 300, "balls");
  else range(plan.balls, 1, 4, "balls");
  if (plan.counter != null && (typeof plan.counter !== "string" || !plan.counter.includes("{n}") || plan.counter.length > 24)) p.push('counter is short text with {n} in it, like "{n} RINGS LEFT" (at most 24 characters).');
  else if (typeof plan.counter === "string" && plan.kind !== "race" && !counterFits(plan.kind, plan.counter)) p.push(`counter names what {n} counts in ${plan.kind}: ${{ "escape-rings": '"{n} RINGS LEFT"', "growing-ball": '"{n} BOUNCES"', multiply: '"{n}% FULL"', "piston-press": '"{n} BALLS"', "jaw-crusher": '"{n} BALLS"' }[plan.kind]}; {n} is never anything else.`);
  return p;
}

/**
 * The finish has to land in this part of the video: late enough to build, early enough to be seen.
 * From 0.7, not 0.55: test run 44853965768 escaped at 57% and left 13 s of an empty screen.
 */
export const FINISH_WINDOW = [0.7, 0.9] as const;

/** Runs the plan with different seeds and tempos until the finish lands in FINISH_WINDOW. */
export function tuneRun(plan: PhysicsPlan, seconds: number, tries = 24): { run: SimResult | null; problem: string | null } {
  const tempos = [1, 0.8, 1.25, 0.65, 1.5, 1.9];
  let closest: SimResult | null = null;
  const off = (r: SimResult) => {
    if (r.doneAt == null) return Infinity;
    const at = r.doneAt / seconds;
    return at < FINISH_WINDOW[0] ? FINISH_WINDOW[0] - at : at > FINISH_WINDOW[1] ? at - FINISH_WINDOW[1] : 0;
  };
  for (let k = 0; k < tries; k++) {
    const r = simulate(plan, seconds, k + 1, tempos[k % tempos.length]!);
    if (off(r) === 0) return { run: r, problem: null };
    if (!closest || off(r) < off(closest)) closest = r;
  }
  const at = closest?.doneAt;
  return { run: null, problem: at == null ? `the ${plan.kind} never finished in ${seconds.toFixed(0)} s` : `the ${plan.kind} finished at ${at.toFixed(1)} s of ${seconds.toFixed(0)} s at best` };
}

/** The goal a crusher's words on screen bet on: the first number from 100 to 300 in them, or null. */
export function crusherGoal(shots: Pick<Shot, "onScreenText">[]): number | null {
  for (const s of shots) for (const m of (s.onScreenText ?? "").matchAll(/\d+/g)) if (Number(m[0]) >= 100 && Number(m[0]) <= 300) return Number(m[0]);
  return null;
}

/** Claude's plan, asked again with what was wrong, then tuned by running it. */
export async function physicsPlan(shots: Shot[], story: string, seconds: number, ask: Ask, log?: (m: string) => void, scene?: string | null): Promise<{ plan: PhysicsPlan | null; run: SimResult | null; problems: string[] }> {
  let problems: string[] = [];
  let best: { plan: PhysicsPlan | null; run: SimResult | null; problems: string[] } = { plan: null, run: null, problems: ["no answer"] };
  for (let t = 1; t <= PHYSICS_TRIES; t++) {
    const prompt = stagePrompt(5, { STORY: story, SHOTS: shots.map((s, i) => `${i + 1}. ${s.visual ?? ""}${s.onScreenText ? ` (on screen: ${s.onScreenText})` : ""}`).join("\n"), SECONDS: seconds.toFixed(0), PROBLEMS: `${scene ? `The scene is set: use ${scene}. ` : ""}${problems.length ? `Your last plan was refused: ${problems.join(" ")} Fix that.` : ""}`.trim() }, "physics");
    const answer = await ask(prompt).catch((e: Error) => {
      log?.(`Physics plan, try ${t}: the Claude call failed: ${e.message}`);
      return "";
    });
    const parsed = parseJson<PhysicsPlan>(answer);
    // A race is always neon: the script may name only its colours (green, pink, blue, yellow), and
    // test run 44841594624 drew sunset balls (orange, red, gold, purple) under a script that named others.
    const plan = parsed && parsed.kind === "race" ? { ...parsed, palette: "neon" as const } : parsed;
    problems = physicsProblems(plan);
    // A scene Thomas asked for by hand is the only one allowed.
    if (scene && plan && plan.kind !== scene) problems.push(`This Reel's scene is set to ${scene}; use it, not ${plan.kind}.`);
    // A crusher's goal is the number its hook bets on ("CAN 1 BALL BECOME 200?"), so the finish pays it off.
    const goal = crusherGoal(shots);
    if (plan && isCrusher(plan.kind) && goal != null && Number(plan.balls) !== goal) problems.push(`The words on screen bet on ${goal} balls; set balls to ${goal}.`);
    if (!problems.length) {
      const tuned = tuneRun(plan!, seconds);
      if (tuned.run) {
        log?.(`Physics: ${plan!.kind}, finishing at ${tuned.run.doneAt!.toFixed(1)} s of ${seconds.toFixed(0)} s (seed tuned, tempo ${tuned.run.tempo}).`);
        return { plan, run: tuned.run, problems: [] };
      }
      problems = [`When run, ${tuned.problem}; pick settings that take longer or shorter, or another scene.`];
    }
    if (!best.plan || problems.length <= best.problems.length) best = { plan, run: null, problems };
  }
  log?.(`The physics plan still has problems after ${PHYSICS_TRIES} tries: ${best.problems.join(" ")}`);
  return best;
}

/**
 * What the finished run really shows, for stage 5's cold viewers to be matched
 * against. The script's own story can't be: the run, not the writer, decides
 * what happens (test run 44841594624's script promised seven rainbow balls
 * finishing in reverse order; the race had four, and orange won).
 */
export function physicsStory(run: SimResult): string {
  const p = run.plan;
  const names = (COLOUR_NAMES[p.palette ?? "neon"] ?? COLOUR_NAMES.neon).map((n) => n.toLowerCase());
  switch (p.kind) {
    case "race": {
      const n = Math.max(2, Math.min(4, p.balls ?? 4));
      const who = run.winner != null ? names[run.winner] ?? "one colour" : "one colour";
      return `${n} glowing balls (${names.slice(0, n).join(", ")}) race down a field of pegs for ${RACE_LAPS} laps while a counter at the top counts the laps. The ${who} ball finishes first and the screen says ${who.toUpperCase()} WINS!`;
    }
    case "escape-rings":
      return `A ball bounces inside ${p.rings ?? "several"} spinning rings, each with a gap. Each time it slips through a gap, that ring breaks, and the counter counts down the rings left until the ball escapes the last one.`;
    case "growing-ball":
      return "A ball bounces inside a circle and grows a little with every bounce, with a counter counting the bounces, until it nearly fills the circle and the counter says how many bounces it took.";
    case "multiply":
      return "Balls bounce inside a circle and multiply as they go, with a counter showing how full the circle is, until it is full.";
    // Only what a stranger sees in one still per shot (test run 46464873311: two of three cold viewers saw "pistons
    // hit, more balls appear" and were marked wrong against a story that explained the crush-into-two rule).
    case "piston-press":
      return `One ball bounces inside a circle ringed by six pistons that slowly press in toward the middle. As the pistons press, more and more balls appear, and the counter climbs from 1 ball until it passes ${crusherTarget(p)} and says how many.`;
    case "jaw-crusher":
      // Test run 46469493885: all three cold viewers saw "a ring with spinning white arcs, and the balls multiply in
      // new colours" and were marked wrong against "jaws that bite"; the frames can't show a bite.
      return `One ball bounces inside a circle around a turning white crusher in the middle. More and more balls appear, in new colours, and the counter climbs from 1 ball until it passes ${crusherTarget(p)} and says how many.`;
  }
}

// --- Sound: our own notes, one per collision -------------------------------

/** An original chord loop (I, V, vi, IV in C), played one note per hit, rising as it goes. */
const CHORDS = [
  [60, 64, 67, 72],
  [55, 59, 62, 67],
  [57, 60, 64, 69],
  [53, 57, 60, 65],
];
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** The collisions as music: a 44.1 kHz mono WAV. */
export function collisionAudio(run: SimResult, rate = 44100): Buffer {
  const n = Math.ceil(run.seconds * rate);
  const out = new Float32Array(n);
  const tone = (at: number, f: number, amp: number, decay: number, bright = 0.3) => {
    const start = Math.floor(at * rate);
    const len = Math.min(n - start, Math.floor(rate * decay * 5));
    for (let i = 0; i < len; i++) {
      const s = i / rate;
      const env = Math.exp(-s / decay) * Math.min(1, s / 0.003);
      out[start + i]! += amp * env * (Math.sin(2 * Math.PI * f * s) + bright * Math.sin(4 * Math.PI * f * s) + bright * 0.4 * Math.sin(6 * Math.PI * f * s));
    }
  };
  const noise = rng(99);
  const burst = (at: number, amp: number) => {
    const start = Math.floor(at * rate);
    let lp = 0;
    for (let i = 0; i < Math.min(n - start, rate * 0.5); i++) {
      lp += 0.2 * (noise() * 2 - 1 - lp);
      out[start + i]! += amp * lp * Math.exp(-i / (rate * 0.12));
    }
  };
  // Grit: raw noise in short, uneven grains, falling off fast.
  const crunch = (at: number, amp: number) => {
    const start = Math.floor(at * rate);
    let hold = 0;
    let v = 0;
    for (let i = 0; i < Math.min(n - start, rate * 0.18); i++) {
      if (hold-- <= 0) {
        v = noise() * 2 - 1;
        hold = 2 + Math.floor(noise() * 6);
      }
      out[start + i]! += amp * v * Math.exp(-i / (rate * 0.035)) * (0.6 + 0.4 * noise());
    }
  };
  let k = 0;
  let lastAt = -1;
  for (const e of run.events) {
    if (e.kind === "hit" || e.kind === "spawn") {
      if (e.t - lastAt < 0.035) continue;
      lastAt = e.t;
      const chord = CHORDS[Math.floor(k / 8) % CHORDS.length]!;
      const lift = 12 * Math.min(1, Math.floor(k / 32) / 2);
      const note = chord[k % chord.length]! + Math.round(lift);
      tone(e.t, hz(note), 0.16 + 0.14 * e.strength, 0.22);
      k++;
    } else if (e.kind === "crush") {
      // A crunch: a low thud under a short, gritty burst, louder the more it crushed.
      tone(e.t, 55, 0.35 * e.strength, 0.09, 0.6);
      tone(e.t, 110, 0.12 * e.strength, 0.05, 0.8);
      crunch(e.t, 0.55 * e.strength);
    } else if (e.kind === "break") {
      const chord = CHORDS[Math.floor(k / 8) % CHORDS.length]!;
      for (const m of chord) tone(e.t, hz(m - 12), 0.09, 0.5, 0.2);
      burst(e.t, 0.35);
    } else {
      // The finish: a full, bright chord with a low root.
      for (const m of [48, 60, 64, 67, 72, 76]) tone(e.t, hz(m), 0.11, 1.1, 0.25);
      burst(e.t, 0.5);
    }
  }
  // Soft limit, then 16-bit.
  const pcm = Buffer.alloc(44 + n * 2);
  pcm.write("RIFF", 0);
  pcm.writeUInt32LE(36 + n * 2, 4);
  pcm.write("WAVEfmt ", 8);
  pcm.writeUInt32LE(16, 16);
  pcm.writeUInt16LE(1, 20);
  pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(rate, 24);
  pcm.writeUInt32LE(rate * 2, 28);
  pcm.writeUInt16LE(2, 32);
  pcm.writeUInt16LE(16, 34);
  pcm.write("data", 36);
  pcm.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.round(Math.tanh(out[i]!) * 32000), 44 + i * 2);
  return pcm;
}

/** What a scene's counter counts; a custom counter must name it, so it never reads "GEN 42 OF 10" for a fill percentage. */
const COUNTS: Record<PhysicsPlan["kind"], RegExp> = { "escape-rings": /\{n\}\s*RINGS?\b/i, "growing-ball": /\{n\}\s*BOUNCES?\b/i, multiply: /\{n\}\s*%/, race: /$^/, "piston-press": /\{n\}\s*BALLS?\b/i, "jaw-crusher": /\{n\}\s*BALLS?\b/i };
export const counterFits = (kind: PhysicsPlan["kind"], counter: string) => COUNTS[kind].test(counter);

/** The counter's words for a frame. */
export function counterText(plan: PhysicsPlan, n: number, winner: number | null, done: boolean): string {
  if (plan.kind === "race") {
    // The hook above already asks which colour wins, so the counter starts on the lap.
    if (winner == null) return `LAP ${Math.min(n + 1, RACE_LAPS)} OF ${RACE_LAPS}`;
    const names = COLOUR_NAMES[plan.palette ?? "neon"] ?? COLOUR_NAMES.neon;
    return `${names[winner] ?? "?"} WINS!`;
  }
  if (done) return plan.kind === "escape-rings" ? "FREE!" : plan.kind === "growing-ball" ? `FULL IN ${n} BOUNCES!` : isCrusher(plan.kind) ? `${n} BALLS!` : "FULL!";
  const fallback = { "escape-rings": "{n} RINGS LEFT", "growing-ball": "{n} BOUNCES", multiply: "{n}% FULL", race: "", "piston-press": "{n} BALLS", "jaw-crusher": "{n} BALLS" }[plan.kind];
  const text = (plan.counter && counterFits(plan.kind, plan.counter) ? plan.counter : fallback).replace("{n}", String(n)).toUpperCase();
  // "1 BOUNCES" (test run 44846881822): one of anything is singular.
  return n === 1 ? text.replace(/\b1 (BOUNCE|RING|BALL)S\b/, "1 $1") : text;
}

/** The browser code that draws a recorded run (data in window.PHYS); it draws into canvas#phys. */
export function physicsRuntime(run: SimResult): string {
  const pal = PALETTES[run.plan.palette ?? "neon"] ?? PALETTES.neon;
  const doneFrame = run.doneAt == null ? Infinity : Math.floor(run.doneAt * run.fps);
  const counters = run.frames.map((f, i) => counterText(run.plan, f.n, i >= doneFrame ? run.winner : null, i >= doneFrame));
  // A crusher's balls come and go, so a ball's place in the list changes: no trails there, or they'd join different balls.
  const data = { fps: run.fps, frames: run.frames.map((f) => [f.b, f.a, f.on]), scene: run.scene, pal, counters, kind: run.plan.kind, doneFrame: Number.isFinite(doneFrame) ? doneFrame : -1, trails: !isCrusher(run.plan.kind) };
  return `window.PHYS=${JSON.stringify(data).replace(/</g, "\\u003c")};
(function(){
const P=window.PHYS, c=document.getElementById('phys'), g=c.getContext('2d');
const CX=${CX}, CY=${CY}, R=${R}, M=P.scene.machine;
const col=(i)=>P.pal.colors[i%P.pal.colors.length];
function frame(k){ return P.frames[Math.max(0,Math.min(P.frames.length-1,k))]; }
function draw(k, alpha){
  const [b,a,on]=frame(k);
  g.globalAlpha=alpha;
  // Piston shafts and housings, behind the circle's rim.
  if(M&&M.kind==='pistons') M.angles.forEach((ang,i)=>{ const pos=a[i]; g.save(); g.translate(CX,CY); g.rotate(ang);
    g.fillStyle='#5b6178'; g.fillRect(pos+M.ht,-15,R+50-pos-M.ht,30); g.fillStyle='#2d3142'; g.fillRect(R+10,-38,50,76); g.restore(); });
  // Rings: thick neon arcs with their gap.
  P.scene.rings.forEach((r,i)=>{ if(!on[i]) return; const [rad,start,gap]=r; const ang=a[i]||0;
    g.save(); g.shadowColor=col(i); g.shadowBlur=24; g.strokeStyle=col(i); g.lineWidth=12; g.lineCap='round';
    g.beginPath(); g.arc(CX,CY,rad,start+ang+gap,start+ang+Math.PI*2); g.stroke(); g.restore(); });
  if(P.scene.arena){ const [x,y,r]=P.scene.arena; g.save(); g.shadowColor=P.pal.colors[2]; g.shadowBlur=30; g.strokeStyle='rgba(255,255,255,.9)'; g.lineWidth=10; g.beginPath(); g.arc(x,y,r,0,Math.PI*2); g.stroke(); g.restore(); }
  // Each piston: a striped block and the head that presses into it, glowing on a crush.
  if(M&&M.kind==='pistons') M.angles.forEach((ang,i)=>{ const pos=a[i], hit=on[i]||0; g.save(); g.translate(CX,CY); g.rotate(ang);
    g.fillStyle='#3a3f52'; g.fillRect(M.anvil-M.ht,-(M.hw+28)/2,M.ht,M.hw+28);
    g.fillStyle='#ffd23f'; for(let s=-4;s<4;s++) g.fillRect(M.anvil-8,s*20+4,8,10);
    g.shadowColor='#fff'; g.shadowBlur=hit*40; g.fillStyle=hit>0.05?'rgb('+Math.round(195+60*hit)+','+Math.round(201+54*hit)+','+Math.round(222+33*hit)+')':'#c3c9de';
    g.fillRect(pos,-M.hw/2,M.ht,M.hw); g.restore(); });
  // The jaws: four half-rings hinged at the hub, glowing as they bite.
  if(M&&M.kind==='jaws'){ const th=a[0], phi=a[1];
    for(const side of [1,-1]) for(const half of [1,-1]){ g.save(); g.translate(CX,CY); g.rotate(th+half*side*phi); g.strokeStyle='#c3c9de'; g.lineWidth=M.th; g.lineCap='round'; g.shadowColor='#fff'; g.shadowBlur=on[0]?30:10;
      g.beginPath(); g.arc(side*M.ring,0,M.ring,half>0?0:-Math.PI,half>0?Math.PI:0); g.stroke(); g.restore(); }
    g.fillStyle='#eef1ff'; g.beginPath(); g.arc(CX,CY,28,0,Math.PI*2); g.fill(); g.fillStyle=P.pal.colors[4%P.pal.colors.length]; g.beginPath(); g.arc(CX,CY,11,0,Math.PI*2); g.fill(); }
  g.fillStyle='rgba(255,255,255,.85)'; for(const [x,y,r] of P.scene.pegs){ g.beginPath(); g.arc(x,y,r,0,Math.PI*2); g.fill(); }
  g.fillStyle='rgba(255,255,255,.75)'; for(const w of P.scene.walls){ g.save(); if(w[4]){ g.translate(w[0]+w[2]/2,w[1]+w[3]/2); g.rotate(w[4]); g.fillRect(-w[2]/2,-w[3]/2,w[2],w[3]); } else g.fillRect(w[0],w[1],w[2],w[3]); g.restore(); }
  // Trails, then balls.
  g.lineCap='round'; g.lineJoin='round';
  if(P.trails) for(let i=0;i<b.length;i+=4){ g.strokeStyle=col(b[i+3]);
    for(let back=1;back<=8;back++){ const [p0]=frame(k-back+1), [p1]=frame(k-back); if(p1[i]===undefined||p0[i]===undefined) break;
      if(Math.hypot(p0[i]-p1[i],p0[i+1]-p1[i+1])>120) break;
      g.globalAlpha=alpha*0.32*(1-back/9); g.lineWidth=b[i+2]*1.5*(1-back/12); g.beginPath(); g.moveTo(p0[i],p0[i+1]); g.lineTo(p1[i],p1[i+1]); g.stroke(); } }
  g.globalAlpha=alpha;
  for(let i=0;i<b.length;i+=4){ g.save(); g.shadowColor=col(b[i+3]); g.shadowBlur=26; g.fillStyle=col(b[i+3]); g.beginPath(); g.arc(b[i],b[i+1],b[i+2],0,Math.PI*2); g.fill();
    g.shadowBlur=0; const hr=Math.min(b[i+2]*.28,14); g.fillStyle='rgba(255,255,255,.55)'; g.beginPath(); g.arc(b[i]-b[i+2]*.3,b[i+1]-b[i+2]*.3,hr,0,Math.PI*2); g.fill(); g.restore(); }
  // Each crushed ball bursts into sparks that fly out and fade over half a second.
  if(P.scene.bursts) for(const [f,x,y,c] of P.scene.bursts){ const age=k-f; if(age<0||age>14) continue; g.globalAlpha=alpha*(1-age/14); g.fillStyle=col(c);
    const far=(1-Math.pow(0.9,age*3))*10; for(let j=0;j<12;j++){ const ang=j*0.5236+((f*7+x)%10)*0.3, sp=4+((j*37+f+y)%9); g.beginPath(); g.arc(x+Math.cos(ang)*sp*far,y+Math.sin(ang)*sp*far,4,0,Math.PI*2); g.fill(); } }
  g.globalAlpha=1;
}
window.physRender=(t)=>{
  const k=Math.floor(t*P.fps), n=P.frames.length;
  const bg=g.createLinearGradient(0,0,0,1920); bg.addColorStop(0,P.pal.bg[0]); bg.addColorStop(1,P.pal.bg[1]); g.fillStyle=bg; g.fillRect(0,0,1080,1920);
  // A flash on the finish, and the last half second fades back to the start so it loops.
  const tail=Math.max(0,(k-(n-15))/15);
  draw(k,1-tail); if(tail>0) draw(0,tail);
  if(P.doneFrame>=0&&k>=P.doneFrame&&k<P.doneFrame+8){ g.fillStyle='rgba(255,255,255,'+(0.35*(1-(k-P.doneFrame)/8))+')'; g.fillRect(0,0,1080,1920); }
  return P.counters[Math.max(0,Math.min(n-1,k))]||'';
};
})();`;
}
