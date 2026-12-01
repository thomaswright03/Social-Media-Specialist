// Draws a history video: the engine (pipeline/history/engine.js) in a headless browser, frame by frame, into
// ffmpeg. The same page gives the sound cues (window.cueList) and the text boxes for the overlap check.
import { spawn } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright";
import type { EpisodeData } from "./episode.ts";
import type { Cue } from "./sfx.ts";

export const W = 1920;
export const H = 1080;
export const FPS = 24;
export type Timing = { start: number; len: number; vo: number }[];

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../..");
const req = createRequire(import.meta.url);

type Country = { name: string; rings: [number, number][][]; bbox: [number, number, number, number]; center: [number, number] };

/** The world's countries (Natural Earth 1:50m, from world-atlas) as plain rings, for the engine's maps. */
export async function worldCountries(): Promise<Country[]> {
  const { feature } = (await import("topojson-client")) as typeof import("topojson-client");
  const topo = JSON.parse(await readFile(req.resolve("world-atlas/countries-50m.json"), "utf8"));
  const fc = feature(topo, topo.objects.countries) as unknown as { features: { properties: { name: string }; geometry: { type: string; coordinates: unknown } | null }[] };
  const out: Country[] = [];
  for (const f of fc.features) {
    if (!f.geometry) continue;
    const polys = (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) as [number, number][][][];
    const rings: [number, number][][] = [];
    let best: [number, number][] | null = null, bestArea = -1;
    for (const p of polys) {
      const ring = p[0] ?? [];
      // Thin the outline to about 2 km, enough at 1080p for any view the engine has.
      const thin: [number, number][] = [];
      for (const pt of ring) { const l = thin.at(-1); if (!l || Math.abs(pt[0] - l[0]) + Math.abs(pt[1] - l[1]) > 0.02) thin.push([+pt[0].toFixed(3), +pt[1].toFixed(3)]); }
      if (thin.length < 3) continue;
      rings.push(thin);
      let a = 0;
      for (let i = 0; i < thin.length - 1; i++) a += thin[i]![0] * thin[i + 1]![1] - thin[i + 1]![0] * thin[i]![1];
      if (Math.abs(a) > bestArea) { bestArea = Math.abs(a); best = thin; }
    }
    if (!rings.length || !best) continue;
    const all = rings.flat();
    const bb = (r: [number, number][]) => [Math.min(...r.map((p) => p[0])), Math.min(...r.map((p) => p[1])), Math.max(...r.map((p) => p[0])), Math.max(...r.map((p) => p[1]))] as [number, number, number, number];
    const b = bb(best);
    out.push({ name: f.properties.name, rings, bbox: bb(all), center: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] });
  }
  return out;
}

/** Country names on the map, for the script check: a country it names must exist. */
export async function countryNames(): Promise<Set<string>> {
  return new Set((await worldCountries()).map((c) => c.name));
}

const font = (pkg: string, file: string) => "file://" + join(dirname(req.resolve(`${pkg}/package.json`)), "files", file);

/** Writes the page (index.html, engine, data, world, paper) into `dir`. */
export async function buildPage(dir: string, ep: EpisodeData, timing: Timing): Promise<string> {
  await mkdir(dir, { recursive: true });
  await copyFile(join(ROOT, "pipeline/history/engine.js"), join(dir, "engine.js"));
  await writeFile(join(dir, "world.js"), "window.WORLD=" + JSON.stringify(await worldCountries()) + ";");
  await writeFile(join(dir, "data.js"), "window.EP=" + JSON.stringify(ep) + ";window.TIMING=" + JSON.stringify(timing) + ";");
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:Cinzel;font-weight:400;src:url(${font("@fontsource/cinzel", "cinzel-latin-400-normal.woff2")})}
@font-face{font-family:Cinzel;font-weight:700;src:url(${font("@fontsource/cinzel", "cinzel-latin-700-normal.woff2")})}
@font-face{font-family:Fell;src:url(${font("@fontsource/im-fell-english", "im-fell-english-latin-400-normal.woff2")})}
@font-face{font-family:Hand;src:url(${font("@fontsource/patrick-hand", "patrick-hand-latin-400-normal.woff2")})}
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#000}
#stage{position:absolute;inset:0}
#paper{position:absolute;inset:0;mix-blend-mode:multiply;opacity:.5;pointer-events:none}
</style></head><body><div id="stage"></div><canvas id="paper" width="${W}" height="${H}"></canvas>
<script>
// A paper grain made once: soft noise and a few fibres, multiplied over every frame.
(function(){const c=document.getElementById("paper").getContext("2d");const im=c.createImageData(${W},${H});let s=7;const r=()=>(s=(s*16807)%2147483647)/2147483647;
for(let i=0;i<im.data.length;i+=4){const v=225+r()*30;im.data[i]=v;im.data[i+1]=v-6;im.data[i+2]=v-18;im.data[i+3]=255}c.putImageData(im,0,0);
c.globalAlpha=.08;c.strokeStyle="#7a5a30";for(let k=0;k<500;k++){c.beginPath();const x=r()*${W},y=r()*${H};c.moveTo(x,y);c.quadraticCurveTo(x+r()*40-20,y+r()*40-20,x+r()*80-40,y+r()*80-40);c.stroke()}
const g=c.createRadialGradient(${W / 2},${H / 2},${H * 0.4},${W / 2},${H / 2},${W * 0.65});g.addColorStop(0,"rgba(0,0,0,0)");g.addColorStop(1,"rgba(90,60,20,.9)");c.globalAlpha=.35;c.fillStyle=g;c.fillRect(0,0,${W},${H});})();
</script>
<script src="world.js"></script><script src="data.js"></script><script src="engine.js"></script>
<script>document.fonts.ready.then(()=>{window.READY=true})</script></body></html>`;
  const file = join(dir, "index.html");
  await writeFile(file, html);
  return file;
}

export async function openPage(browser: Browser, file: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("file://" + file);
  await page.waitForFunction("window.READY === true", null, { timeout: 60_000 });
  if (errors.length) throw new Error(`The page failed: ${errors[0]}`);
  (page as Page & { errors?: string[] }).errors = errors;
  return page;
}

export const pageErrors = (p: Page) => ((p as Page & { errors?: string[] }).errors ?? []);

/** Every sound effect with its time, from the animations themselves. */
export async function cueList(page: Page): Promise<Cue[]> {
  return (await page.evaluate("window.cueList()")) as Cue[];
}

/** The text boxes on screen at time t: [left, top, right, bottom, text]. */
export async function textBoxesAt(page: Page, t: number): Promise<[number, number, number, number, string][]> {
  await page.evaluate((x) => (window as unknown as { render(t: number): void }).render(x), t);
  return (await page.evaluate("window.textBoxes()")) as [number, number, number, number, string][];
}

/** Two boxes overlap when they share more than a fifth of the smaller one. Lines of one wrapped block never do. */
export function overlaps(boxes: [number, number, number, number, string][]): [string, string][] {
  const hits: [string, string][] = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i]!, b = boxes[j]!;
    const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
    const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    if (w <= 0 || h <= 0) continue;
    const small = Math.min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]));
    if (w * h > 0.2 * small) hits.push([a[4], b[4]]);
  }
  return hits;
}

/** Text off the frame's edge (a 10 px margin). */
export const offFrame = (boxes: [number, number, number, number, string][]) => boxes.filter((b) => b[0] < -10 || b[1] < -10 || b[2] > W + 10 || b[3] > H + 10).map((b) => b[4]);

/** The overlap check: each shot at 60% and near its end, when everything in it is on screen. */
export async function textProblems(page: Page, timing: Timing): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < timing.length; i++) {
    for (const k of [0.6, 0.97]) {
      const boxes = await textBoxesAt(page, timing[i]!.start + timing[i]!.len * k);
      for (const [a, b] of overlaps(boxes)) out.push(`shot ${i + 1}: "${a.slice(0, 30)}" overlaps "${b.slice(0, 30)}"`);
      for (const t of offFrame(boxes)) out.push(`shot ${i + 1}: "${t.slice(0, 30)}" runs off the frame`);
    }
  }
  return [...new Set(out)];
}

function run(cmd: string, args: string[], input?: (stdin: NodeJS.WritableStream) => Promise<void>): Promise<void> {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, args, { stdio: [input ? "pipe" : "ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr!.on("data", (d) => { err = (err + d).slice(-2000); });
    p.on("error", fail);
    p.on("close", (code) => (code === 0 ? ok() : fail(new Error(`${cmd} failed (${code}): ${err.slice(-500)}`))));
    if (input) input(p.stdin!).then(() => p.stdin!.end(), (e) => { p.kill(); fail(e); });
  });
}

/** Frames from..to (exclusive) of the page into one silent H.264 file. */
async function renderPart(browser: Browser, file: string, from: number, to: number, out: string, fps: number, onFrame?: () => void) {
  const page = await openPage(browser, file);
  try {
    await run("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(fps), out], async (stdin) => {
      for (let f = from; f < to; f++) {
        await page.evaluate((t) => (window as unknown as { render(t: number): void }).render(t), f / fps);
        const jpg = await page.screenshot({ type: "jpeg", quality: 88 });
        if (!stdin.write(jpg)) await new Promise((r) => stdin.once("drain", r));
        onFrame?.();
      }
    });
    if (pageErrors(page).length) throw new Error(`The page failed while drawing: ${pageErrors(page)[0]}`);
  } finally {
    await page.close();
  }
}

/**
 * The whole video: frames in `workers` parallel parts, joined, with the soundtrack (a WAV) laid on.
 * Returns the mp4's path.
 */
export async function renderVideo(o: { browser: Browser; file: string; seconds: number; soundtrack: string; out: string; fps?: number; workers?: number; log?: (m: string) => void }): Promise<string> {
  const fps = o.fps ?? FPS;
  const frames = Math.ceil(o.seconds * fps);
  const n = Math.max(1, o.workers ?? 3);
  const dir = dirname(o.out);
  const parts: string[] = [];
  let done = 0, lastPct = -1;
  const tick = () => { done++; const pct = Math.floor((done / frames) * 10) * 10; if (pct !== lastPct) { lastPct = pct; o.log?.(`  drawing: ${pct}% (${done} of ${frames} frames)`); } };
  await Promise.all(Array.from({ length: n }, (_, i) => {
    const from = Math.floor((frames * i) / n), to = Math.floor((frames * (i + 1)) / n);
    const p = join(dir, `part-${i}.mp4`);
    parts.push(p);
    return renderPart(o.browser, o.file, from, to, p, fps, tick);
  }));
  const list = join(dir, "parts.txt");
  await writeFile(list, parts.map((p) => `file '${p}'`).join("\n"));
  await run("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, "-i", o.soundtrack, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", o.out]);
  return o.out;
}

/** The video's length in seconds, measured by ffprobe. */
export function probeSeconds(file: string): Promise<number> {
  return new Promise((ok, fail) => {
    const p = spawn("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file]);
    let s = "";
    p.stdout.on("data", (d) => (s += d));
    p.on("error", fail);
    p.on("close", (code) => (code === 0 && Number(s) > 0 ? ok(Number(s)) : fail(new Error(`ffprobe couldn't read ${file}`))));
  });
}

/** Audio file (any format ffmpeg reads) to mono float samples at `rate`. */
export function decodeAudio(input: Buffer | string, rate: number): Promise<Float32Array> {
  return new Promise((ok, fail) => {
    const p = spawn("ffmpeg", ["-loglevel", "error", "-i", typeof input === "string" ? input : "pipe:0", "-f", "f32le", "-ac", "1", "-ar", String(rate), "pipe:1"], { stdio: ["pipe", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let err = "";
    p.stdout.on("data", (d) => chunks.push(d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", fail);
    p.on("close", (code) => {
      if (code !== 0) return fail(new Error(`ffmpeg couldn't decode the audio: ${err.slice(-300)}`));
      const b = Buffer.concat(chunks);
      ok(new Float32Array(b.buffer, b.byteOffset, Math.floor(b.length / 4)).slice());
    });
    if (typeof input !== "string") p.stdin.end(input);
    else p.stdin.end();
  });
}
