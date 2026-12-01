// Sound effects and music for the history videos (Thomas, 2026-12-01: "lots of sound effects throughout the video
// that tie into animations"). Every sound is made here from noise and tones, so nothing is borrowed and nothing
// needs a licence. The engine says when each one plays (window.cueList(): the moment its animation fires), and
// mixSoundtrack lays them under the narration with the music, which ducks while the narrator speaks.

export const RATE = 44_100;

/** The kinds of sound the engine asks for. */
export const KINDS = [
  "paper", "thud", "pop", "whoosh", "swish", "drum", "drumroll", "cymbal", "scratch", "chime", "step", "run", "cheer", "clap", "clash", "gallop",
  "march", "engine", "arrows", "musket", "rifle", "mg", "cannon", "explosion", "boom", "plane", "jet", "waves", "creak", "fire", "drone", "tick",
] as const;
export type Kind = (typeof KINDS)[number];
export type Cue = { t: number; kind: string; gain?: number; shot?: number };

// A small seeded random source, so a video's sounds are the same on every render.
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}
const N = (sec: number) => Math.max(1, Math.round(sec * RATE));
const noise = (sec: number, seed: number) => { const r = rng(seed); const a = new Float32Array(N(sec)); for (let i = 0; i < a.length; i++) a[i] = r() * 2 - 1; return a; };

/** One-pole low-pass, in place. */
function lowpass(a: Float32Array, hz: number | ((i: number) => number)) {
  let y = 0;
  for (let i = 0; i < a.length; i++) {
    const f = typeof hz === "number" ? hz : hz(i);
    const k = 1 - Math.exp((-2 * Math.PI * f) / RATE);
    y += k * (a[i]! - y);
    a[i] = y;
  }
  return a;
}
function highpass(a: Float32Array, hz: number) {
  const lp = lowpass(Float32Array.from(a), hz);
  for (let i = 0; i < a.length; i++) a[i]! -= lp[i]!;
  return a;
}
/** Band-pass (biquad), its centre frequency free to move. */
function bandpass(a: Float32Array, hz: number | ((i: number) => number), q = 2) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < a.length; i++) {
    const f = typeof hz === "number" ? hz : hz(i);
    const w = (2 * Math.PI * Math.min(f, RATE * 0.45)) / RATE;
    const al = Math.sin(w) / (2 * q);
    const b0 = al, b2 = -al, a0 = 1 + al, a1 = -2 * Math.cos(w), a2 = 1 - al;
    const x = a[i]!;
    const y = (b0 * x + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    a[i] = y;
  }
  return a;
}
/** Shape by an envelope over 0..1 of the sound's length. */
function env(a: Float32Array, f: (p: number) => number) {
  for (let i = 0; i < a.length; i++) a[i]! *= f(i / a.length);
  return a;
}
const decay = (k: number) => (p: number) => Math.exp(-p * k);
const attackDecay = (att: number, k: number) => (p: number) => (p < att ? p / att : Math.exp(-(p - att) * k));
const swell = (p: number) => Math.sin(Math.PI * p) ** 2;
/** A tone whose pitch moves from f0 to f1, with harmonics. */
function tone(sec: number, f0: number, f1 = f0, harmonics: [number, number][] = [[1, 1]]) {
  const a = new Float32Array(N(sec));
  let ph = 0;
  for (let i = 0; i < a.length; i++) {
    const f = f0 * Math.pow(f1 / f0, i / a.length);
    ph += (2 * Math.PI * f) / RATE;
    let v = 0;
    for (const [h, amp] of harmonics) v += amp * Math.sin(ph * h);
    a[i] = v;
  }
  return a;
}
function add(into: Float32Array, a: Float32Array, at: number, gain = 1) {
  const s = Math.round(at * RATE);
  for (let i = 0; i < a.length && s + i < into.length; i++) if (s + i >= 0) into[s + i]! += a[i]! * gain;
  return into;
}
function norm(a: Float32Array, peak = 0.9) {
  let m = 0;
  for (const v of a) m = Math.max(m, Math.abs(v));
  if (m > 0) for (let i = 0; i < a.length; i++) a[i]! *= peak / m;
  return a;
}
const silence = (sec: number) => new Float32Array(N(sec));

const thud = (seed: number, f = 70) => norm(add(env(tone(0.5, f * 1.6, f), decay(9)), env(lowpass(noise(0.08, seed), 900), decay(30)), 0, 0.8));
const crack = (seed: number, len = 0.25, body = 0.5) => {
  const a = env(highpass(noise(len, seed), 1200), decay(28));
  add(a, env(lowpass(noise(len, seed + 1), 300), decay(10)), 0, body * 2);
  return norm(a);
};
const boomOf = (sec: number, seed: number, low = 45) => {
  const a = env(lowpass(noise(sec, seed), (i) => 900 * Math.exp((-i / RATE) * 3) + 80), attackDecay(0.01, 4));
  add(a, env(tone(sec * 0.7, low * 1.8, low * 0.8), decay(5)), 0, 0.5);
  return norm(a);
};
const footstep = (seed: number) => norm(env(lowpass(noise(0.09, seed), 700), attackDecay(0.05, 12)));
const clapOne = (seed: number) => norm(env(bandpass(noise(0.06, seed), 1500, 1.2), decay(20)));

/** The sound for one kind, from its seed. Unknown kinds get a soft pop. */
export function synth(kind: string, seed = 1): Float32Array {
  switch (kind) {
    case "paper": return norm(env(bandpass(noise(0.32, seed), (i) => 3000 + 1500 * Math.sin(i / 900), 0.8), (p) => swell(p) * (0.6 + 0.4 * Math.sin(p * 40) ** 2)), 0.5);
    case "thud": return thud(seed);
    case "pop": return norm(env(tone(0.12, 900, 350, [[1, 1], [2, 0.3]]), attackDecay(0.03, 14)), 0.6);
    case "whoosh": return norm(env(bandpass(noise(0.7, seed), (i) => 300 + 2500 * (i / N(0.7)), 1.5), swell), 0.7);
    case "swish": return norm(env(bandpass(noise(0.28, seed), (i) => 1800 - 1200 * (i / N(0.28)), 1.5), swell), 0.4);
    case "drum": return norm(add(env(tone(0.6, 140, 75, [[1, 1], [1.5, 0.3]]), decay(7)), env(lowpass(noise(0.1, seed), 2500), decay(25)), 0, 0.5));
    case "drumroll": {
      const a = silence(1.2);
      for (let k = 0, t = 0; t < 1.05; k++, t += 0.045) add(a, env(bandpass(noise(0.07, seed + k), 2500, 0.8), decay(18)), t, 0.4 + 0.6 * (t / 1.05));
      return norm(env(a, (p) => (p < 0.9 ? 1 : (1 - p) * 10)), 0.7);
    }
    case "cymbal": return norm(env(highpass(noise(1.8, seed), 5000), attackDecay(0.005, 3)), 0.6);
    case "scratch": return norm(env(bandpass(noise(0.35, seed), (i) => 1200 + 800 * Math.sin(i / 300), 3), (p) => swell(p) * Math.abs(Math.sin(p * 30))), 0.6);
    case "chime": return norm(env(tone(1.4, 1320, 1320, [[1, 1], [2.76, 0.4], [5.4, 0.2]]), decay(4)), 0.5);
    case "tick": return norm(env(highpass(noise(0.03, seed), 3000), decay(40)), 0.5);
    case "step": return footstep(seed);
    case "run": { const a = silence(1.3); for (let k = 0; k < 7; k++) add(a, footstep(seed + k), k * 0.17, 0.7 + 0.3 * ((k + 1) % 2)); return norm(a, 0.7); }
    case "march": { const a = silence(2.2); for (let k = 0; k < 8; k++) add(a, footstep(seed + k), k * 0.27, 1); for (let k = 0; k < 4; k++) add(a, env(tone(0.3, 90, 70), decay(10)), k * 0.54, 0.5); return norm(a, 0.7); }
    case "gallop": { const a = silence(1.8); for (let b = 0; b < 5; b++) for (const [k, dt] of [[0, 0], [1, 0.09], [2, 0.18]] as const) add(a, footstep(seed + b * 3 + k), b * 0.36 + dt, 0.8); return norm(lowpass(a, 1200), 0.8); }
    case "cheer": {
      const a = silence(2.2);
      for (let v = 0; v < 14; v++) { const r = rng(seed + v); const f = 300 + r() * 500; add(a, env(bandpass(noise(1.6, seed + v * 7), (i) => f * (1 + 0.15 * Math.sin(i / (800 + 400 * r()))), 6), swell), r() * 0.5, 0.6); }
      return norm(a, 0.6);
    }
    case "clap": { const a = silence(1.6); for (let k = 0; k < 40; k++) { const r = rng(seed + k); add(a, clapOne(seed + k), r() * 1.3, 0.3 + 0.7 * r()); } return norm(env(a, (p) => 1 - p * 0.6), 0.6); }
    case "clash": {
      const a = env(tone(0.9, 2100, 2050, [[1, 1], [1.47, 0.7], [2.31, 0.5], [3.7, 0.3]]), decay(7));
      add(a, env(highpass(noise(0.15, seed), 2000), decay(25)), 0, 1.2);
      return norm(a, 0.7);
    }
    case "arrows": {
      const a = silence(1.6);
      for (let k = 0; k < 9; k++) { const r = rng(seed + k); const f = 1800 + r() * 900; add(a, env(add(tone(0.5, f, f * 0.55), env(bandpass(noise(0.5, seed + k), f, 4), swell), 0, 0.6), swell), r() * 0.9, 0.25); }
      for (let k = 0; k < 6; k++) add(a, footstep(seed + 40 + k), 0.7 + rng(seed + k)() * 0.7, 0.4);
      return norm(a, 0.6);
    }
    case "musket": { const a = crack(seed, 0.6, 0.9); add(a, env(lowpass(noise(1.2, seed + 3), 400), decay(4)), 0.02, 0.4); return norm(a, 0.85); }
    case "rifle": return norm(crack(seed, 0.35, 0.4), 0.8);
    case "mg": { const a = silence(1.1); for (let k = 0; k < 12; k++) add(a, crack(seed + k, 0.12, 0.4), k * 0.08, 0.8); return norm(a, 0.8); }
    case "cannon": return boomOf(1.6, seed, 45);
    case "boom": return boomOf(2.2, seed, 38);
    case "explosion": { const a = boomOf(2.4, seed, 40); for (let k = 0; k < 25; k++) { const r = rng(seed + k); add(a, crack(seed + 100 + k, 0.05, 0), 0.2 + r() * 1.8, 0.15 * (1 - r() * 0.5)); } return norm(a, 0.9); }
    case "engine": {
      const a = tone(2.4, 48, 52, [[1, 1], [2, 0.6], [3, 0.4], [4, 0.25]]);
      env(a, (p) => swell(Math.min(1, p * 1.2)) * (0.8 + 0.2 * Math.sin(p * 2.4 * 2 * Math.PI * 9)));
      add(a, env(lowpass(noise(2.4, seed), 500), swell), 0, 0.5);
      return norm(a, 0.6);
    }
    case "plane": {
      const a = tone(2.8, 95, 72, [[1, 1], [2, 0.5], [3, 0.35], [5, 0.15]]);
      env(a, (p) => swell(p) * (0.75 + 0.25 * Math.sin(p * 2.8 * 2 * Math.PI * 22)));
      return norm(a, 0.55);
    }
    case "jet": return norm(env(bandpass(noise(2.6, seed), (i) => 2500 - 1700 * (i / N(2.6)), 0.7), swell), 0.7);
    case "waves": { const a = env(lowpass(noise(2.8, seed), (i) => 500 + 600 * Math.sin((Math.PI * i) / N(2.8))), (p) => swell(p) * (0.6 + 0.4 * Math.sin(p * 7) ** 2)); return norm(a, 0.5); }
    case "creak": { const a = tone(0.9, 180, 140, [[1, 1], [2, 0.8], [3, 0.6], [4, 0.5], [5, 0.4]]); env(a, (p) => swell(p) * Math.abs(Math.sin(p * 60))); return norm(bandpass(a, 700, 1.5), 0.45); }
    case "fire": {
      const a = env(lowpass(noise(2.4, seed), 700), swell);
      for (let k = 0; k < 40; k++) { const r = rng(seed + k); add(a, env(highpass(noise(0.015, seed + k), 2500), decay(30)), r() * 2.3, 0.4 + r()); }
      return norm(a, 0.55);
    }
    case "drone": return norm(env(add(tone(3.2, 55, 55, [[1, 1], [1.5, 0.4], [2, 0.3]]), lowpass(noise(3.2, seed), 200), 0, 0.6), swell), 0.5);
    default: return norm(env(tone(0.12, 700, 400), attackDecay(0.03, 14)), 0.4);
  }
}

/** Mono float samples to a 16-bit WAV file. */
export function wav(a: Float32Array, rate = RATE): Buffer {
  const b = Buffer.alloc(44 + a.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + a.length * 2, 4); b.write("WAVE", 8); b.write("fmt ", 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(a.length * 2, 40);
  for (let i = 0; i < a.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, a[i]!)) * 32767), 44 + i * 2);
  return b;
}

/** Background music: a slow minor chord loop with a plucked melody over it. Original and made here. */
export function music(seconds: number, seed = 7): Float32Array {
  const out = silence(seconds + 2);
  const r = rng(seed);
  // A minor, F, C, G (in Hz), a bar each.
  const chords = [[110, 164.81, 220], [87.31, 130.81, 174.61], [130.81, 196, 261.63], [98, 146.83, 196]];
  const scale = [220, 246.94, 261.63, 293.66, 329.63, 349.23, 392, 440];
  const bar = 4;
  for (let b = 0; b * bar < seconds; b++) {
    for (const f of chords[b % 4]!) add(out, env(tone(bar + 1.5, f, f, [[1, 1], [2, 0.4], [3, 0.15]]), (p) => Math.min(1, p * 8) * Math.exp(-p * 1.2)), b * bar, 0.05);
    add(out, env(tone(0.25, 55, 50), decay(8)), b * bar, 0.12);
    for (let k = 0; k < 4; k++) if (r() < 0.65) {
      const f = scale[Math.floor(r() * scale.length)]!;
      add(out, env(tone(1.2, f, f, [[1, 1], [2, 0.5], [3, 0.25], [4, 0.1]]), decay(5)), b * bar + k + (r() < 0.3 ? 0.5 : 0), 0.055);
    }
  }
  return out.subarray(0, N(seconds));
}

export type Soundtrack = { audio: Float32Array; cues: number; perMinute: number };

/**
 * The finished soundtrack: narration, every cue's sound at its time, and the music, which ducks under the voice.
 * `voice` is the narration already placed on the timeline (mono, RATE).
 */
export function mixSoundtrack(voice: Float32Array, cues: Cue[], seconds: number, o: { sfxGain?: number; musicGain?: number; seed?: number } = {}): Soundtrack {
  const n = N(seconds);
  const fx = new Float32Array(n);
  const cache = new Map<string, Float32Array>();
  cues.forEach((c, i) => {
    // Three takes of each sound, so repeats don't sound copied.
    const key = `${c.kind}:${i % 3}`;
    if (!cache.has(key)) cache.set(key, synth(c.kind, (o.seed ?? 11) * 31 + (i % 3) * 977 + c.kind.length));
    add(fx, cache.get(key)!, c.t, c.gain ?? 1);
  });
  const bed = music(seconds, o.seed ?? 7);
  // How loud the narrator is right now, smoothed over 0.3 s, to duck the music.
  const w = Math.round(0.3 * RATE);
  const level = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += Math.abs(voice[i] ?? 0);
    if (i >= w) sum -= Math.abs(voice[i - w] ?? 0);
    level[i] = sum / w;
  }
  const out = new Float32Array(n);
  const fade = Math.min(3, seconds / 4) * RATE;
  for (let i = 0; i < n; i++) {
    const duck = 1 - 0.55 * Math.min(1, level[Math.min(n - 1, i + Math.round(w / 2))]! / 0.03);
    const tail = i > n - fade ? (n - i) / fade : 1;
    out[i] = ((voice[i] ?? 0) * 0.95 + fx[i]! * (o.sfxGain ?? 0.32) * (0.8 + 0.2 * duck) + (bed[i] ?? 0) * (o.musicGain ?? 0.9) * duck) * tail;
  }
  norm(out, 0.95);
  return { audio: out, cues: cues.length, perMinute: cues.length / (seconds / 60) };
}
