// The history videos' paper-cutout engine (Thomas, 2026-12-01: one long YouTube video a day on wars OverSimplified
// hasn't covered, at least 5 minutes, "lots of sound effects throughout the video that tie into animations").
// It runs in the browser page that src/history/render.ts drives:
//   window.render(t)   draws the frame for time t (seconds)
//   window.cueList()   every sound effect, at the moment its animation fires: [{ t, kind, gain }]
//   window.textBoxes() the screen boxes of the text on the current frame, for the overlap check
// The episode (window.EP: cast, sides, shots), its timing (window.TIMING) and the world map (window.WORLD) come
// from the page. Every animation that starts at a set time registers its sound with cue(), so the sounds and the
// pictures can't drift apart.
(function () {
const W = 1920, H = 1080;
const C = { ink: "#3b2a1a", paper: "#efe3c8", gold: "#d9a92e", skin: "#f1c9a5", sea: "#a9c1bd", land: "#e3d3ad", edge: "#fdf8ec", grey: "#8d8d92", green: "#9fae6c" };
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, k) => a + (b - a) * k;
const ease = (x) => { x = clamp(x); return x < .5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2; };
const out = (x) => 1 - Math.pow(1 - clamp(x), 3);
const back = (x) => { x = clamp(x); const c = 1.7; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };
const rnd = (s) => { const x = Math.sin(s * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const PS = `stroke="${C.edge}" stroke-width="7" stroke-linejoin="round" paint-order="stroke"`;
const g = (inner, tr = "", extra = "") => `<g transform="${tr}" ${extra}>${inner}</g>`;
let T = 0;            // global time, for the stop-motion boil
let CUES = null;      // while collecting: the shot's cue list
let SHOT_START = 0;   // the shot's start, for cues
const cue = (t, kind, gain = 1) => { if (CUES && t >= 0) CUES.push({ t: SHOT_START + t, kind, gain }); };
const boil = (seed, amt = 1) => { const k = Math.floor(T * 8); return { r: (rnd(seed + k) - .5) * 1.6 * amt, x: (rnd(seed * 3 + k) - .5) * 3 * amt, y: (rnd(seed * 7 + k) - .5) * 3 * amt }; };

// ---------- text ----------
function wrap(text, n) { const w = String(text).split(/\s+/); const L = []; let cur = ""; for (const x of w) { if ((cur + " " + x).trim().length > n && cur) { L.push(cur.trim()); cur = x; } else cur += " " + x; } if (cur.trim()) L.push(cur.trim()); return L; }
function txt(x, y, s, { size = 40, font = "Fell", fill = C.ink, anchor = "middle", weight = 400, op = 1, lh = 1.15, max = 0, tx = true } = {}) {
  const lines = max ? wrap(s, max) : [String(s)];
  return lines.map((l, i) => `<text ${tx && op > .5 ? 'data-tx="1"' : ""} x="${x}" y="${y + i * size * lh}" font-family="${font}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" font-weight="${weight}" opacity="${op}">${esc(l)}</text>`).join("");
}
const textW = (s, size, font = "Fell") => String(s).length * size * (font === "Cinzel" ? .66 : font === "Hand" ? .47 : .54);
function strip(x, y, s, { size = 44, k = 1, fill = "#f7efd9", color = C.ink, rot = -2, font = "Fell" } = {}) {
  const w = textW(s, size, font) + 50;
  return g(`<rect x="${-w / 2}" y="${-size * .95}" width="${w}" height="${size * 1.45}" fill="${fill}" ${PS} filter="url(#sh)"/>` + txt(0, size * .05, s, { size, fill: color, font, op: k > .5 ? 1 : 0 }), `translate(${x},${y}) rotate(${rot}) scale(${k})`);
}
function bubble(x, y, s, { w = 560, size = 40, tailX = 0, k = 1 } = {}) {
  const L = wrap(s, Math.floor(w / (size * .47))); const h = L.length * size * 1.15 + 40;
  const tx = clamp(tailX, -w / 2 + 60, w / 2 - 60);
  const path = `M${-w / 2},${-h / 2} H${w / 2} V${h / 2} H${tx + 30} L${tx - 10},${h / 2 + 70} L${tx - 30},${h / 2} H${-w / 2} Z`;
  return g(`<path d="${path}" fill="#fffdf6" stroke="${C.ink}" stroke-width="4" filter="url(#sh)"/>` + L.map((l, i) => txt(0, -h / 2 + 20 + size * .85 + i * size * 1.15, l, { size, font: "Hand", op: k > .5 ? 1 : 0 })).join(""), `translate(${x},${y}) scale(${k})`);
}
function stamp(x, y, s, k, { color = "#b8322a", rot = -10, size = 70 } = {}) {
  if (k <= 0) return ""; const sc = lerp(1.8, 1, out(k * 3)); const op = clamp(k * 4);
  const w = textW(s, size, "Cinzel") + 60;
  return g(`<rect x="${-w / 2}" y="${-size * .85}" width="${w}" height="${size * 1.35}" rx="10" fill="none" stroke="${color}" stroke-width="8"/>` + txt(0, size * .2, s, { size, font: "Cinzel", fill: color, weight: 700, op: op > .9 ? 1 : 0 }), `translate(${x},${y}) rotate(${rot}) scale(${sc})`, `opacity="${op * .92}"`);
}
// A stamp that lands at time t0 of the shot, with its thud.
function stampAt(u, t0, x, y, s, o = {}) { cue(t0, "thud"); return stamp(x, y, s, (u - t0) / 1.2, o); }
function card(u, s) { cue(.15, "paper", .6); return strip(250, 120, s, { size: 54, font: "Cinzel", rot: -3, k: back(clamp((u - .15) / .4)) }); }
function caption(u, s, t0 = .3) { if (!s) return ""; cue(t0, "paper", .7); return strip(960, 112, s, { size: 46, rot: 1, k: back(clamp((u - t0) / .4)) }); }

// ---------- flags and emblems ----------
const lily = (x, y, s, fill = C.gold) => `<path transform="translate(${x},${y}) scale(${s})" fill="${fill}" d="M0,-30 C8,-20 10,-8 4,2 L12,2 C18,-10 30,-12 32,-2 C34,8 22,12 14,8 L10,12 L4,12 L6,24 L-6,24 L-4,12 L-10,12 L-14,8 C-22,12 -34,8 -32,-2 C-30,-12 -18,-10 -12,2 L-4,2 C-10,-8 -8,-20 0,-30 Z"/>`;
const lion = (x, y, s, fill = C.gold) => `<path transform="translate(${x},${y}) scale(${s})" fill="${fill}" d="M-30,4 L-20,-6 L10,-6 L18,-16 L30,-14 L32,-4 L24,0 L22,10 L26,18 L18,18 L14,8 L-12,8 L-16,18 L-24,18 L-22,6 L-34,-6 L-36,-14 Z"/>`;
const eagle = (x, y, s, fill = "#222") => `<path transform="translate(${x},${y}) scale(${s})" fill="${fill}" d="M0,-26 L6,-18 L4,-8 L30,-22 L22,-4 L34,-6 L20,8 L8,6 L10,22 L0,14 L-10,22 L-8,6 L-20,8 L-34,-6 L-22,-4 L-30,-22 L-4,-8 L-6,-18 Z"/>`;
const star = (x, y, s, fill = C.gold) => `<path transform="translate(${x},${y}) scale(${s})" fill="${fill}" d="M0,-28 L8,-9 L28,-9 L12,4 L18,24 L0,12 L-18,24 L-12,4 L-28,-9 L-8,-9 Z"/>`;
const cross = (x, y, s, fill = "#fff") => `<path transform="translate(${x},${y}) scale(${s})" fill="${fill}" d="M-7,-28 H7 V-7 H28 V7 H7 V28 H-7 V7 H-28 V-7 H-7 Z"/>`;
const crescent = (x, y, s, fill = "#fff") => `<g transform="translate(${x},${y}) scale(${s})"><path fill="${fill}" d="M6,-26 A26,26 0 1,0 6,26 A20,20 0 1,1 6,-26 Z"/>${star(14, 0, .32, fill)}</g>`;
const sun = (x, y, s, fill = C.gold) => `<g transform="translate(${x},${y}) scale(${s})"><circle r="14" fill="${fill}"/>${[0, 45, 90, 135, 180, 225, 270, 315].map(a => `<path d="M0,-18 L4,-28 L-4,-28 Z" fill="${fill}" transform="rotate(${a})"/>`).join("")}</g>`;
const EMBLEM = { lilies: lily, lions: lion, eagle, star, cross, crescent, sun };
function emblem(name, x, y, s, fill) { const f = EMBLEM[name]; return f ? f(x, y, s, fill) : ""; }
function flag(side, x, y, s = 1) {
  const sd = side || {}; const col = sd.color || "#777"; const em = sd.emblem || "none"; const ec = sd.emblemColor || (em === "eagle" ? "#222" : em === "cross" || em === "crescent" ? "#fff" : C.gold);
  return g(`<path d="M0,0 V-140" stroke="#6a4a2a" stroke-width="8"/><path d="M0,-140 h110 q-12,35 0,70 h-110 z" fill="${col}" ${PS} filter="url(#sh)"/>` + emblem(em, 52, -105, .9, ec), `translate(${x},${y}) scale(${s})`);
}
function shield(side, x, y, s) {
  const sd = side || {}; const P = "M-60,-70 H60 V0 C60,45 30,65 0,80 C-30,65 -60,45 -60,0 Z";
  const em = sd.emblem || "none"; const ec = sd.emblemColor || (em === "eagle" ? "#222" : em === "cross" || em === "crescent" ? "#fff" : C.gold);
  return g(`<path d="${P}" fill="${sd.color || "#777"}" ${PS} filter="url(#sh)"/>` + emblem(em, 0, 0, 1.3, ec) + `<path d="${P}" fill="none" stroke="${C.ink}" stroke-width="3"/>`, `translate(${x},${y}) scale(${s})`);
}

// ---------- people ----------
const HATS = ["crown", "bicorne", "tricorne", "helmet", "pickelhaube", "kepi", "cap", "beret", "tophat", "turban", "fez", "hood", "veil", "mitre", "jester", "none"];
function arm(sx, sy, ex, ey, col) { return `<path d="M${sx},${sy} L${ex},${ey}" stroke="${C.edge}" stroke-width="46" stroke-linecap="round"/><path d="M${sx},${sy} L${ex},${ey}" stroke="${col}" stroke-width="34" stroke-linecap="round"/><circle cx="${ex}" cy="${ey}" r="17" fill="${C.skin}" ${PS}/>`; }
function hat(kind, hy, c) {
  const col = c.hatColor || "#2a2a30";
  switch (kind) {
    case "crown": return `<path d="M-44,${hy - 52} L-46,${hy - 98} L-24,${hy - 74} L0,${hy - 108} L24,${hy - 74} L46,${hy - 98} L44,${hy - 52} Z" fill="${C.gold}" ${PS}/><circle cx="0" cy="${hy - 64}" r="7" fill="#b8322a"/>`;
    case "bicorne": return `<path d="M-110,${hy - 40} Q0,${hy - 150} 110,${hy - 40} Q0,${hy - 70} -110,${hy - 40} Z" fill="${col}" ${PS}/><circle cx="40" cy="${hy - 80}" r="12" fill="${c.trim || "#c33"}"/>`;
    case "tricorne": return `<path d="M-78,${hy - 44} L0,${hy - 120} L78,${hy - 44} Q0,${hy - 70} -78,${hy - 44} Z" fill="${col}" ${PS}/><path d="M-78,${hy - 44} Q0,${hy - 70} 78,${hy - 44}" stroke="${C.gold}" stroke-width="5" fill="none"/>`;
    case "helmet": return `<path d="M-66,${hy - 14} Q-66,${hy - 92} 0,${hy - 92} Q66,${hy - 92} 66,${hy - 14} Z" fill="${c.hatColor || "#6f7a5a"}" ${PS}/><path d="M-80,${hy - 14} H80" stroke="${c.hatColor || "#6f7a5a"}" stroke-width="12" stroke-linecap="round"/>`;
    case "pickelhaube": return `<path d="M-62,${hy - 24} Q-62,${hy - 92} 0,${hy - 92} Q62,${hy - 92} 62,${hy - 24} Z" fill="#2a2a2a" ${PS}/><path d="M0,${hy - 92} V${hy - 140}" stroke="${C.gold}" stroke-width="12" stroke-linecap="round"/>`;
    case "kepi": return `<path d="M-50,${hy - 40} L-44,${hy - 104} H44 L50,${hy - 40} Z" fill="${col}" ${PS}/><path d="M-50,${hy - 40} H70" stroke="#222" stroke-width="12"/>`;
    case "cap": return `<path d="M-60,${hy - 40} Q0,${hy - 110} 60,${hy - 40} Z" fill="${col}" ${PS}/><path d="M20,${hy - 40} H96" stroke="${col}" stroke-width="12" stroke-linecap="round"/>`;
    case "beret": return `<ellipse cx="-8" cy="${hy - 58}" rx="74" ry="30" fill="${col}" ${PS}/>`;
    case "tophat": return `<rect x="-46" y="${hy - 160}" width="92" height="110" fill="#1e1e22" ${PS}/><path d="M-76,${hy - 50} H76" stroke="#1e1e22" stroke-width="14" stroke-linecap="round"/>`;
    case "turban": return `<ellipse cx="0" cy="${hy - 58}" rx="70" ry="44" fill="${c.hatColor || "#f2efe6"}" ${PS}/><circle cx="0" cy="${hy - 70}" r="9" fill="${C.gold}"/>`;
    case "fez": return `<path d="M-38,${hy - 46} L-30,${hy - 118} H30 L38,${hy - 46} Z" fill="#a8282a" ${PS}/><path d="M0,${hy - 118} q24,10 18,40" stroke="#222" stroke-width="5" fill="none"/>`;
    case "hood": return `<path d="M-74,${hy + 40} Q-80,${hy - 110} 0,${hy - 110} Q80,${hy - 110} 74,${hy + 40} Q60,${hy - 50} 0,${hy - 56} Q-60,${hy - 50} -74,${hy + 40} Z" fill="${c.hatColor || "#6b5a48"}" ${PS}/>`;
    case "veil": return `<path d="M-64,${hy - 40} Q0,${hy - 100} 64,${hy - 40} L76,${hy + 80} H-76 Z" fill="${c.hatColor || "#f6f1e4"}" opacity=".95" ${PS}/>`;
    case "mitre": return `<path d="M-40,${hy - 52} L-30,${hy - 150} L0,${hy - 120} L30,${hy - 150} L40,${hy - 52} Z" fill="#f6f1e4" ${PS}/>${cross(0, hy - 96, .7, C.gold)}`;
    case "jester": return `<path d="M-60,${hy - 30} Q-120,${hy - 120} -130,${hy - 40} Q-70,${hy - 90} -30,${hy - 62} Q0,${hy - 150} 30,${hy - 62} Q70,${hy - 90} 130,${hy - 40} Q120,${hy - 120} 60,${hy - 30} Z" fill="#3f8a4a" ${PS}/><circle cx="-130" cy="${hy - 40}" r="13" fill="${C.gold}"/><circle cx="130" cy="${hy - 40}" r="13" fill="${C.gold}"/>`;
    default: return "";
  }
}
function prop(kind, hx, hy, c) {
  switch (kind) {
    case "sword": return `<path d="M${hx},${hy} l70,-150" stroke="#cfd3d8" stroke-width="12" stroke-linecap="round" ${PS}/><path d="M${hx - 22},${hy + 6} l44,-20" stroke="${C.gold}" stroke-width="10"/>`;
    case "axe": return `<path d="M${hx - 30},${hy + 80} L${hx + 30},${hy - 70}" stroke="#7a5230" stroke-width="12" ${PS}/><path d="M${hx + 20},${hy - 60} q50,-20 50,40 q-30,-10 -60,0 z" fill="#c9ccd2" ${PS}/>`;
    case "rifle": return `<path d="M${hx - 60},${hy + 70} L${hx + 50},${hy - 120}" stroke="#5a3a20" stroke-width="14" stroke-linecap="round" ${PS}/><path d="M${hx + 30},${hy - 86} L${hx + 70},${hy - 156}" stroke="#444" stroke-width="7"/>`;
    case "pistol": return `<path d="M${hx},${hy} h50 v-14 h-50 z M${hx},${hy} l-6,20 h14 z" fill="#333"/>`;
    case "scroll": return `<rect x="${hx - 10}" y="${hy - 70}" width="60" height="90" fill="#fbf4e2" ${PS}/>`;
    case "goblet": return `<path d="M${hx - 20},${hy - 50} h40 l-8,34 h-24 z M${hx - 4},${hy - 16} v24 h-12 h32" fill="${C.gold}" stroke="${C.gold}" stroke-width="4" ${PS}/>`;
    case "telescope": return `<path d="M${hx - 10},${hy} L${hx + 120},${hy - 40}" stroke="#7a5230" stroke-width="16" stroke-linecap="round" ${PS}/>`;
    case "pen": return `<path d="M${hx},${hy} l40,-90" stroke="#f2ead8" stroke-width="8"/>`;
    case "banner": return `<path d="M${hx},${hy + 60} V${hy - 260}" stroke="#7a5230" stroke-width="10"/><path d="M${hx},${hy - 255} h110 l-25,40 l25,40 h-110 z" fill="${c.bannerColor || "#fbf7ee"}" ${PS}/>`;
    default: return "";
  }
}
const ARMS = {
  down: [[-78, -175], [78, -175]], cross: [[30, -240], [-30, -232]], point: [[-78, -175], [215, -330]], pointL: [[-215, -330], [78, -175]],
  up: [[-120, -470], [120, -470]], hips: [[-100, -215], [100, -215]], hush: [[-78, -175], [14, -372]], salute: [[-78, -175], [40, -440]],
  hold: [[-78, -175], [95, -235]], raise: [[-78, -175], [120, -430]], drink: [[-78, -175], [70, -350]],
};
function person(look, o = {}) {
  const c = Object.assign({ outfit: "#7b6a55", hat: "none", hair: "#5a4a3a" }, look || {});
  const s = (o.s || 1) * (c.size === "child" ? .72 : 1);
  const pose = ARMS[o.pose] ? o.pose : (o.prop ? "hold" : "down"); const ex = o.expr || "flat";
  const robe = c.outfit, sleeve = c.sleeve || robe;
  let b = "";
  const wid = c.build === "wide" ? 1.25 : c.build === "thin" ? .88 : 1;
  const legC = c.legs || "#3b2f2a";
  if (!c.dress) b += `<rect x="-40" y="-130" width="30" height="125" fill="${legC}" ${PS}/><rect x="10" y="-130" width="30" height="125" fill="${legC}" ${PS}/><ellipse cx="-30" cy="-4" rx="26" ry="11" fill="#2a1f18"/><ellipse cx="30" cy="-4" rx="26" ry="11" fill="#2a1f18"/>`;
  const SH = -318, hem = c.dress ? -8 : -110, rw = 62 * wid, hw = (c.dress ? 112 : 88) * wid;
  b += `<path d="M${-rw},${SH - 12} Q0,${SH - 30} ${rw},${SH - 12} L${hw},${hem} Q0,${hem + 14} ${-hw},${hem} Z" fill="${robe}" ${PS}/>`;
  if (c.trim) b += `<path d="M0,${SH - 22} V${hem + 8}" stroke="${c.trim}" stroke-width="14"/>`;
  if (c.medals) b += `<circle cx="-28" cy="-250" r="9" fill="${C.gold}"/><circle cx="-28" cy="-222" r="9" fill="#c0c0c8"/>`;
  if (c.emblem && c.emblem !== "none") b += emblem(c.emblem, c.trim ? 34 : 0, -250, .9, c.emblemColor || C.gold);
  if (!c.dress) b += `<rect x="${-hw * .82}" y="-150" width="${hw * 1.64}" height="14" fill="${c.belt || "#5a3a1e"}" opacity=".85"/>`;
  const A = ARMS[pose];
  b += prop(o.prop, A[1][0], A[1][1], c);
  b += arm(-rw + 4, SH, A[0][0], A[0][1], sleeve) + arm(rw - 4, SH, A[1][0], A[1][1], sleeve);
  const hy = -398;
  if (c.hat === "veil") b += hat("veil", hy, c);
  b += `<rect x="-16" y="${hy + 40}" width="32" height="40" fill="${c.skin || C.skin}"/><circle cx="0" cy="${hy}" r="60" fill="${c.skin || C.skin}" ${PS}/>`;
  if (c.hair && c.hair !== "none" && !["helmet", "pickelhaube", "turban", "hood"].includes(c.hat)) b += `<path d="M-62,${hy + 6} Q-66,${hy - 70} 0,${hy - 70} Q66,${hy - 70} 62,${hy + 6} Q52,${hy - 30} 0,${hy - 36} Q-52,${hy - 30} -62,${hy + 6} Z" fill="${c.hair}"/>` + (c.longHair ? `<path d="M-60,${hy} Q-75,${hy + 60} -50,${hy + 80} L-42,${hy + 20} Z M60,${hy} Q75,${hy + 60} 50,${hy + 80} L42,${hy + 20} Z" fill="${c.hair}"/>` : "");
  if (c.beard) b += `<path d="M-56,${hy + 8} Q-50,${hy + 92} 0,${hy + 96} Q50,${hy + 92} 56,${hy + 8} Q40,${hy + 40} 0,${hy + 44} Q-40,${hy + 40} -56,${hy + 8} Z" fill="${c.beard}"/>`;
  if (c.moustache) b += `<path d="M-30,${hy + 24} Q-14,${hy + 12} 0,${hy + 20} Q14,${hy + 12} 30,${hy + 24} Q14,${hy + 30} 0,${hy + 26} Q-14,${hy + 30} -30,${hy + 24} Z" fill="${c.moustache}"/>`;
  const eyeY = hy - 2;
  if (ex === "sleep") b += `<path d="M-30,${eyeY} q10,8 20,0 M10,${eyeY} q10,8 20,0" stroke="${C.ink}" stroke-width="4" fill="none"/>`;
  else b += `<circle cx="-20" cy="${eyeY}" r="${ex === "shock" ? 9 : 6.5}" fill="${C.ink}"/><circle cx="20" cy="${eyeY}" r="${ex === "shock" ? 9 : 6.5}" fill="${C.ink}"/>`;
  if (c.glasses) b += `<circle cx="-20" cy="${eyeY}" r="15" fill="none" stroke="#222" stroke-width="4"/><circle cx="20" cy="${eyeY}" r="15" fill="none" stroke="#222" stroke-width="4"/><path d="M-5,${eyeY} h10" stroke="#222" stroke-width="4"/>`;
  const br = ex === "angry" ? [[-34, eyeY - 26, -10, eyeY - 16], [34, eyeY - 26, 10, eyeY - 16]] : ex === "sly" ? [[-34, eyeY - 18, -8, eyeY - 24], [34, eyeY - 26, 8, eyeY - 18]] : ex === "shock" ? [[-32, eyeY - 32, -10, eyeY - 34], [32, eyeY - 32, 10, eyeY - 34]] : ex === "sad" ? [[-32, eyeY - 18, -10, eyeY - 26], [32, eyeY - 18, 10, eyeY - 26]] : [[-32, eyeY - 20, -10, eyeY - 22], [32, eyeY - 20, 10, eyeY - 22]];
  b += br.map(q => `<path d="M${q[0]},${q[1]} L${q[2]},${q[3]}" stroke="${C.ink}" stroke-width="5" stroke-linecap="round"/>`).join("");
  const my = hy + 32;
  const mouth = { smile: `M-18,${my} Q0,${my + 16} 18,${my}`, frown: `M-16,${my + 8} Q0,${my - 6} 16,${my + 8}`, sad: `M-16,${my + 8} Q0,${my - 6} 16,${my + 8}`, open: `M-14,${my - 4} Q0,${my + 26} 14,${my - 4} Z`, shock: `M-8,${my} a8,10 0 1,0 16,0 a8,10 0 1,0 -16,0`, sly: `M-16,${my + 4} Q4,${my + 12} 20,${my - 4}`, angry: `M-16,${my + 8} Q0,${my - 6} 16,${my + 8}` }[ex] || `M-14,${my + 3} L14,${my + 3}`;
  b += `<path d="${mouth}" stroke="${C.ink}" stroke-width="4.5" fill="${ex === "open" || ex === "shock" ? "#7a2a22" : "none"}" stroke-linecap="round"/>`;
  if (c.hat && c.hat !== "veil") b += hat(c.hat, hy, c);
  const bo = boil(o.seed || 1, o.still ? 0 : 1);
  let body = b;
  if (o.kneel) body = `<g transform="translate(0,${110 * o.kneel}) rotate(${-8 * o.kneel})">${b}</g>`;
  const flip = o.flip ? -1 : 1;
  return `<g transform="translate(${(o.x || 0) + bo.x},${(o.y || 0) + bo.y}) rotate(${(o.rot || 0) + bo.r}) scale(${s * flip},${s})" opacity="${o.op == null ? 1 : o.op}" filter="url(#sh)">${body}</g>`;
}
const castLook = (id) => { const c = (window.EP.cast || []).find(x => x.id === id); return c ? c.look : null; };
const castName = (id) => { const c = (window.EP.cast || []).find(x => x.id === id); return c ? c.name : id; };
const sideOf = (id) => (window.EP.sides || []).find(s => s.id === id) || { id, name: id, color: "#888" };
function nameTag(x, y, s, k = 1) { return strip(x, y, s, { size: 36, rot: 1.5, k: back(k) }); }

// ---------- units ----------
function horse(x, y, s, { cloth = "#2b4c8c", phase = 0, rider = null, fallen = 0, seed = 1 } = {}) {
  const leg = (lx, ph) => { const a = Math.sin(ph) * 22 * Math.PI / 180; return `<path d="M${lx},-120 l${Math.sin(a) * 80},${Math.cos(a) * 110}" stroke="#6b4a2e" stroke-width="22" stroke-linecap="round" ${PS}/>`; };
  let b = leg(-70, phase) + leg(-40, phase + 2) + leg(60, phase + 1) + leg(90, phase + 3);
  b += `<path d="M-130,-150 Q-180,-120 -170,-60" stroke="#4a3220" stroke-width="18" fill="none" stroke-linecap="round"/><ellipse cx="0" cy="-160" rx="130" ry="56" fill="#7b5534" ${PS}/><path d="M90,-180 L150,-270 L190,-262 L200,-230 L160,-215 L140,-150 Z" fill="#7b5534" ${PS}/><circle cx="178" cy="-252" r="5" fill="${C.ink}"/><path d="M-120,-200 Q0,-230 110,-200 L120,-120 Q0,-100 -125,-120 Z" fill="${cloth}" ${PS}/>`;
  const r = rider ? person(rider.look, { x: 0, y: -130, s: .62, still: 1, pose: "hold", prop: rider.prop || "sword" }) : "";
  const bo = boil(seed);
  return `<g transform="translate(${x + bo.x},${y + bo.y}) rotate(${fallen * 70 + bo.r * .5}) scale(${s})" filter="url(#sh)">${b}${r}</g>`;
}
function soldier(x, y, s, col, kind, { rot = 0, seed = 1, aim = 0, hatKind = "helmet", flip = false } = {}) {
  const bo = boil(seed, .6);
  let w = "";
  if (kind === "archers") w = `<path d="M22,-110 Q${52 + aim * 10},-70 22,-30" stroke="#7a5230" stroke-width="6" fill="none"/>`;
  else if (kind === "crossbow") w = `<path d="M0,-80 h46 M40,-100 q14,20 0,40" stroke="#6a4a2a" stroke-width="7" fill="none"/>`;
  else if (kind === "pike" || kind === "infantry") w = `<path d="M24,-20 L24,-${kind === "pike" ? 230 : 170}" stroke="#7a5230" stroke-width="6"/><path d="M24,-${kind === "pike" ? 240 : 180} l-7,14 h14z" fill="#ccc"/>`;
  else if (kind === "musket" || kind === "rifle") w = `<path d="M-6,-80 L60,-96" stroke="#5a3a20" stroke-width="9" stroke-linecap="round"/><path d="M40,-91 L70,-98" stroke="#444" stroke-width="5"/>`;
  else if (kind === "swords") w = `<path d="M24,-60 L50,-130" stroke="#ddd" stroke-width="7"/>`;
  const hatSvg = hatKind === "tricorne" ? `<path d="M-26,-132 L0,-158 L26,-132 Z" fill="#222"/>` : hatKind === "kepi" ? `<rect x="-16" y="-152" width="32" height="24" fill="${col}"/>` : hatKind === "none" ? "" : `<path d="M-21,-122 q21,-30 42,0 z" fill="${kind === "rifle" ? "#6f7a5a" : "#8f9198"}"/>`;
  return `<g transform="translate(${x + bo.x},${y + bo.y}) rotate(${rot + bo.r}) scale(${flip ? -s : s},${s})"><rect x="-16" y="-40" width="12" height="40" fill="#3b2f2a"/><rect x="4" y="-40" width="12" height="40" fill="#3b2f2a"/><path d="M-22,-100 h44 l6,62 h-56 z" fill="${col}" ${PS}/><circle cx="0" cy="-118" r="20" fill="${C.skin}" ${PS}/>${hatSvg}${w}</g>`;
}
function cannon(x, y, s, col, flip, fire) {
  return `<g transform="translate(${x},${y}) scale(${flip ? -s : s},${s})" filter="url(#sh)"><path d="M-20,-40 L90,-62 L94,-44 L-14,-20 Z" fill="#333" ${PS}/><circle cx="0" cy="-14" r="26" fill="#6a4a2a" ${PS}/><circle cx="0" cy="-14" r="8" fill="#333"/>${fire > 0 && fire < 1 ? `<circle cx="${110 + fire * 40}" cy="-56" r="${20 + fire * 50}" fill="#ddd" opacity="${1 - fire}"/>` : ""}<path d="M-50,0 h30" stroke="${col}" stroke-width="10"/></g>`;
}
function tank(x, y, s, col, flip, fire, dead = 0) {
  return `<g transform="translate(${x},${y + dead * 20}) rotate(${dead * 8}) scale(${flip ? -s : s},${s})" filter="url(#sh)" opacity="${1 - dead * .3}"><rect x="-110" y="-50" width="220" height="50" rx="24" fill="#3f3f3f" ${PS}/>${[-80, -40, 0, 40, 80].map(cx => `<circle cx="${cx}" cy="-25" r="15" fill="#666"/>`).join("")}<path d="M-90,-50 L-70,-100 H70 L90,-50 Z" fill="${col}" ${PS}/><rect x="-40" y="-140" width="90" height="44" rx="12" fill="${col}" ${PS}/><path d="M50,-120 H160" stroke="#444" stroke-width="14"/>${fire > 0 && fire < 1 ? `<circle cx="${175 + fire * 30}" cy="-120" r="${14 + fire * 40}" fill="#f3d27a" opacity="${1 - fire}"/>` : ""}${dead > 0 ? flames(0, -100, 1.2 * dead, 3) : ""}</g>`;
}
function plane(x, y, s, col, flip, kind = "prop") {
  const prop = Math.sin(T * 60) * 20;
  const body = kind === "jet" ? `<path d="M-140,0 L120,-10 L170,0 L120,10 Z" fill="${col}" ${PS}/><path d="M-20,-6 L-90,-70 L-60,-70 L30,-6 Z M-20,6 L-90,70 L-60,70 L30,6 Z" fill="${col}" ${PS}/><path d="M-130,-2 L-160,-40 H-140 L-110,-4 Z" fill="${col}"/>`
    : kind === "biplane" ? `<rect x="-110" y="-14" width="220" height="28" rx="14" fill="${col}" ${PS}/><rect x="-30" y="-70" width="80" height="16" fill="${col}" ${PS}/><rect x="-30" y="40" width="80" height="16" fill="${col}" ${PS}/><path d="M-10,-56 V40 M30,-56 V40" stroke="#5a3a20" stroke-width="5"/><ellipse cx="118" cy="0" rx="6" ry="${30 + prop}" fill="#555"/>`
      : `<rect x="-120" y="-16" width="240" height="32" rx="16" fill="${col}" ${PS}/><path d="M-20,-10 L-60,-90 H-20 L40,-10 Z M-20,10 L-60,90 H-20 L40,10 Z" fill="${col}" ${PS}/><ellipse cx="126" cy="0" rx="6" ry="${30 + prop}" fill="#555"/>`;
  return `<g transform="translate(${x},${y}) scale(${flip ? -s : s},${s})" filter="url(#sh)">${body}</g>`;
}
function ship(x, y, s, side, kind = "sail", { sink = 0, flip = false, fire = 0 } = {}) {
  const col = side.color || "#777";
  let b;
  if (kind === "steam") b = `<path d="M-180,-20 L180,-20 L150,40 L-150,40 Z" fill="#2f2f33" ${PS}/><rect x="-80" y="-80" width="140" height="60" fill="#e8e2d2" ${PS}/><rect x="-20" y="-160" width="34" height="80" fill="${col}" ${PS}/><circle cx="0" cy="${-175 - (T * 30) % 40}" r="${14 + (T * 30) % 40 / 3}" fill="#999" opacity=".6"/>`;
  else if (kind === "modern") b = `<path d="M-220,-10 L200,-10 L240,-30 L200,40 L-200,40 Z" fill="#6c7378" ${PS}/><rect x="-60" y="-80" width="110" height="70" fill="#7c8388" ${PS}/><rect x="90" y="-46" width="60" height="36" fill="#7c8388"/><path d="M140,-34 H220" stroke="#555" stroke-width="10"/>${fire > 0 && fire < 1 ? `<circle cx="${236 + fire * 20}" cy="-34" r="${10 + fire * 30}" fill="#f3d27a" opacity="${1 - fire}"/>` : ""}`;
  else b = `<path d="M-160,-20 L160,-20 L120,40 L-120,40 Z" fill="#7a5230" ${PS}/><path d="M0,-20 V-250" stroke="#5a3a20" stroke-width="12"/><path d="M-90,-230 Q0,-260 90,-230 L100,-60 Q0,-40 -100,-60 Z" fill="${col}" ${PS}/>` + emblem(side.emblem, 0, -145, 1.4, side.emblemColor || C.gold) + (fire > 0 && fire < 1 ? `<circle cx="${170 + fire * 30}" cy="0" r="${16 + fire * 40}" fill="#ddd" opacity="${1 - fire}"/>` : "");
  const flag = `<path d="M0,${kind === "sail" ? -250 : kind === "steam" ? -160 : -80} l60,15 l-60,15 z" fill="${col}"/>`;
  return `<g transform="translate(${x},${y + sink * 160}) rotate(${(Math.sin(T * 2 + x) * 2) + sink * 25}) scale(${flip ? -s : s},${s})" filter="url(#sh)" opacity="${1 - clamp(sink - .6) * 2}">${b}${flag}</g>`;
}
function flames(x, y, k, seed) { const f = 1 + Math.sin(T * 14 + seed) * .12; return `<g transform="translate(${x},${y}) scale(${k * f},${k / f})"><path d="M0,0 C-26,-10 -24,-40 -8,-60 C-6,-40 6,-44 4,-70 C24,-50 30,-20 22,-6 Q12,4 0,0Z" fill="#e2612a" stroke="${C.edge}" stroke-width="4"/><path d="M0,-4 C-10,-10 -10,-24 -2,-34 C2,-24 8,-26 8,-38 C16,-24 16,-12 10,-4Z" fill="#f6c33b"/></g>`; }
function boom(x, y, k, s = 1) { if (k <= 0 || k >= 1) return ""; const r = (30 + k * 140) * s; return `<g opacity="${1 - k}"><circle cx="${x}" cy="${y}" r="${r}" fill="#f3d27a"/><circle cx="${x}" cy="${y}" r="${r * .6}" fill="#e2612a"/><circle cx="${x + r * .4}" cy="${y - r * .5}" r="${r * .5}" fill="#888" opacity=".6"/></g>`; }
// Projectiles in volleys; every volley fires its own sound.
function volleys(u, { x0, y0, x1, y1, every = 1, dur = 1, n = 20, h = 260, spread = 260, seed = 1, start = .3, stop = 1e9, col = C.ink, kind = "arrows", gain = 1 }) {
  let s = "";
  for (let v = 0; v < 40; v++) {
    const t0 = start + v * every; if (t0 > stop) break;
    cue(t0, kind === "arrows" ? "arrows" : kind === "musket" ? "musket" : kind === "rifle" ? "rifle" : kind === "mg" ? "mg" : kind === "shell" ? "cannon" : "arrows", gain);
    const k = (u - t0) / dur; if (k < 0 || k > 1) continue;
    for (let i = 0; i < n; i++) {
      const r1 = rnd(seed + v * 31 + i), r2 = rnd(seed + v * 17 + i * 3);
      const kk = clamp(k * (0.9 + r1 * .2));
      const ax = lerp(x0 + (r1 - .5) * spread * .4, x1 + (r2 - .5) * spread, kk), ay = lerp(y0 + (r2 - .5) * 30, y1 + (r1 - .5) * 60, kk) - Math.sin(kk * Math.PI) * h;
      if (kind === "arrows") { const dy = (y1 - y0) - Math.cos(kk * Math.PI) * h * Math.PI; const a = Math.atan2(dy, x1 - x0) * 180 / Math.PI; s += `<path d="M-18,0 L18,0" stroke="${col}" stroke-width="3" transform="translate(${ax},${ay}) rotate(${a})"/>`; }
      else if (kind === "shell") s += `<circle cx="${ax}" cy="${ay}" r="7" fill="#222"/>`;
      else s += `<path d="M${ax - 14},${ay} h28" stroke="#f3c64a" stroke-width="4" stroke-linecap="round" opacity=".9"/>`;
    }
  }
  return s;
}

// ---------- backgrounds ----------
const paperBg = (tint = "#efe3c8") => `<rect width="${W}" height="${H}" fill="${tint}"/>`;
const floor = (y, col) => `<path d="M0,${y} Q960,${y - 18} ${W},${y} V${H} H0 Z" fill="${col}"/>`;
const SETTINGS = {
  hall: () => paperBg("#e8d7b5") + `<rect width="${W}" height="880" fill="#d8c29a"/>` + [300, 960, 1620].map(x => `<path d="M${x - 110},780 V300 Q${x},170 ${x + 110},300 V780 Z" fill="#b99f74" opacity=".55"/>`).join("") + floor(880, "#c7ad80"),
  field: () => paperBg("#e9dcc0") + floor(880, "#a9b57a"),
  tent: () => paperBg("#e8dcc2") + `<path d="M260,880 L960,240 L1660,880 Z" fill="#d9c7a0" opacity=".8"/><path d="M960,240 V880" stroke="#b39d74" stroke-width="6"/>` + floor(880, "#b8aa82"),
  office: () => paperBg("#e6dccb") + `<rect width="${W}" height="860" fill="#d7cbb3"/><rect x="760" y="200" width="400" height="300" fill="#a9c4d8" ${PS}/><path d="M960,200 V500 M760,350 H1160" stroke="#8a6a44" stroke-width="8"/>` + floor(860, "#a98d68"),
  street: () => paperBg("#e5e0d4") + [120, 520, 1180, 1580].map((x, i) => `<rect x="${x}" y="${300 + (i % 2) * 60}" width="260" height="${560 - (i % 2) * 60}" fill="${["#c9b99a", "#b9a98a", "#cbbfa8", "#bfae90"][i]}" ${PS}/>`).join("") + floor(860, "#a8a29a"),
  ship: () => paperBg("#dfe4dc") + `<rect y="700" width="${W}" height="380" fill="${C.sea}"/><path d="M200,880 L1720,880 L1620,700 L300,700 Z" fill="#8a6a44" ${PS}/>`,
  snow: () => paperBg("#eef0f2") + floor(860, "#fbfbfd") + Array.from({ length: 40 }, (_, i) => `<circle cx="${(rnd(i) * W + T * 20) % W}" cy="${(rnd(i + 5) * H + T * 60) % H}" r="4" fill="#fff"/>`).join(""),
  desert: () => paperBg("#f1e2c0") + floor(860, "#e2c98f"),
  jungle: () => paperBg("#dfe7cf") + Array.from({ length: 9 }, (_, i) => `<path d="M${i * 230},880 q40,-300 0,-520 q-40,220 -10,520z" fill="#5f8a4a" opacity=".6"/>`).join("") + floor(880, "#7f9a5a"),
  night: () => paperBg("#2b2a33") + `<circle cx="1600" cy="200" r="70" fill="#efe9d2"/>` + floor(880, "#3e3b46"),
};

// ---------- map ----------
const REGIONS = {
  world: [-170, -58, 180, 78], europe: [-12, 35, 42, 64], "western-europe": [-11, 41, 16, 57], britain: [-11, 49.5, 2.5, 59.5], france: [-5.5, 41.5, 9.8, 51.5], iberia: [-10, 35.5, 4.5, 44.5], italy: [6, 36.5, 19, 47.5],
  germany: [4, 46, 20, 56], "central-europe": [2, 43, 28, 56], balkans: [13, 35, 30, 47.5], scandinavia: [4, 54, 32, 71], russia: [20, 40, 70, 68], "eastern-europe": [12, 42, 42, 60],
  "middle-east": [24, 12, 64, 42], "east-asia": [95, 18, 146, 50], china: [72, 17, 136, 54], korea: [123, 33, 131.5, 43.5], japan: [128, 30, 146, 46], "south-east-asia": [92, -10, 130, 26], vietnam: [100, 8, 112, 24], india: [66, 5, 98, 36],
  africa: [-20, -36, 55, 38], "southern-africa": [10, -36, 41, -15], "north-africa": [-12, 18, 36, 38], "north-america": [-130, 15, -60, 60], caribbean: [-90, 8, -58, 28], "south-america": [-82, -56, -34, 13], "la-plata": [-66, -36, -48, -18], falklands: [-62.5, -53.2, -56.5, -50.3], pacific: [100, -12, 180, 48], balticsea: [9, 53, 31, 66],
};
let MAPCACHE = {};
function proj(view) {
  let [w, s, e, n] = view; const lat0 = (s + n) / 2 * Math.PI / 180; const k0 = Math.cos(lat0);
  let width = (e - w) * k0, height = n - s;
  if (width / height < 16 / 9) { const nw = height * 16 / 9; const d = (nw - width) / k0 / 2; w -= d; e += d; width = nw; } else { const nh = width * 9 / 16; const d = (nh - height) / 2; s -= d; n += d; height = nh; }
  const sc = H / height;
  return { P: (lon, lat) => [(lon - w) * k0 * sc, (n - lat) * sc], w, s, e, n, sc };
}
function countryPaths(view) {
  const key = view.join(","); if (MAPCACHE[key]) return MAPCACHE[key];
  const pr = proj(view); const padW = (pr.e - pr.w) * .3, padH = (pr.n - pr.s) * .3; const res = {};
  for (const c of window.WORLD) {
    const [bw, bs, be, bn] = c.bbox; if (be < pr.w - padW || bw > pr.e + padW || bn < pr.s - padH || bs > pr.n + padH) continue;
    let d = ""; for (const ring of c.rings) { let last = null; let seg = ""; for (const [lo, la] of ring) { const [x, y] = pr.P(lo, la); if (last && Math.abs(x - last[0]) < .8 && Math.abs(y - last[1]) < .8) continue; seg += (seg ? "L" : "M") + x.toFixed(1) + "," + y.toFixed(1); last = [x, y]; } if (seg) d += seg + "Z"; }
    res[c.name] = { d, cx: pr.P(...c.center) };
  }
  return (MAPCACHE[key] = { pr, res });
}
function viewOf(sc) { const v = Array.isArray(sc.view) ? sc.view : REGIONS[sc.view] || REGIONS.europe; return v; }
function mapScene(sc, u, d) {
  const view = viewOf(sc); const { pr, res } = countryPaths(view);
  const zoom = 1 + .06 * ease(u / d); let fx = 960, fy = 540;
  if (sc.focus && placeOf(sc.focus)) { const p = pr.P(...placeOf(sc.focus)); fx = lerp(960, p[0], .4); fy = lerp(540, p[1], .4); }
  const zt = `translate(${fx},${fy}) scale(${zoom}) translate(${-fx},${-fy})`;
  let s = `<rect width="${W}" height="${H}" fill="${C.sea}"/>`;
  for (let i = 0; i < 40; i++) { const [x, y] = [rnd(i) * W, rnd(i + 9) * H]; s += `<path d="M${x},${y} q10,-8 20,0 t20,0" stroke="#ffffff70" stroke-width="2.5" fill="none"/>`; }
  // who holds what: a country goes to a side's colour, and the change animates at its time
  const hold = {}; for (const a of sc.areas || []) for (const n of a.countries || []) hold[n] = a;
  for (const [name, c] of Object.entries(res)) {
    const a = hold[name]; let col = C.land; let op = 1;
    if (a) { const sd = sideOf(a.side); const t0 = (a.at || 0) * d; if (a.at) cue(t0, "whoosh", .5); const q = a.at ? clamp((u - t0) / .5) : 1; col = sd.color; op = .35 + .65 * q; if (q < 1 && a.from) col = sideOf(a.from).color; if (q >= 1 || !a.from) col = sd.color; }
    s += `<path d="${c.d}" fill="${col}" fill-opacity="${a ? op : 1}" stroke="${C.ink}" stroke-width="1.6" stroke-opacity=".6"/>`;
  }
  // circle zones (a region smaller than a country), each popping in at its time
  for (const z of sc.zones || []) { const [x, y] = pr.P(z.lon, z.lat); const r = (z.radiusKm || 100) / 111 * pr.sc; const t0 = (z.at || 0) * d; cue(t0, "pop", .7); const q = out((u - t0) / .5); if (q <= 0) continue; s += `<circle cx="${x}" cy="${y}" r="${r * q}" fill="${sideOf(z.side).color}" fill-opacity=".75" stroke="${C.ink}" stroke-width="2" stroke-dasharray="8,5"/>`; }
  if (sc.plague) { const q = ease(u / d * 1.2); for (let i = 0; i < 6; i++) { const x = rnd(i * 3) * W, y = rnd(i * 5) * H; s += `<circle cx="${x}" cy="${y}" r="${lerp(0, 520, clamp(q - i * .06))}" fill="#2a1f1a" opacity=".2"/>`; } cue(.2, "drone", .7); }
  // arrows: a route drawn from place to place, with a moving token
  for (const [ai, a] of (sc.arrows || []).entries()) {
    const pts = (a.path || []).map(placeOf).filter(Boolean).map(p => pr.P(...p)); if (pts.length < 2) continue;
    const t0 = (a.at ?? (.05 + ai * .15)) * d; const dur = Math.max(1.5, (a.dur || .5) * d); cue(t0, "whoosh", .9); cue(t0 + dur, "drum", .6);
    const q = ease((u - t0) / dur); if (q <= 0) continue;
    let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    const col = sideOf(a.side).color;
    s += `<path d="M${pts.map(v => v.map(n => n.toFixed(1)).join(",")).join("L")}" fill="none" stroke="${C.edge}" stroke-width="16" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="${L}" stroke-dashoffset="${L * (1 - q)}"/><path d="M${pts.map(v => v.map(n => n.toFixed(1)).join(",")).join("L")}" fill="none" stroke="${col}" stroke-width="10" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="${L}" stroke-dashoffset="${L * (1 - q)}"/>`;
    let rem = L * q, hx = pts[0][0], hy = pts[0][1], ang = 0;
    for (let i = 1; i < pts.length; i++) { const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); ang = Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]); if (rem <= seg) { hx = lerp(pts[i - 1][0], pts[i][0], rem / seg); hy = lerp(pts[i - 1][1], pts[i][1], rem / seg); break; } rem -= seg; hx = pts[i][0]; hy = pts[i][1]; }
    s += g(`<path d="M-20,-16 L22,0 L-20,16 Z" fill="${col}" stroke="${C.edge}" stroke-width="4"/>`, `translate(${hx},${hy}) rotate(${ang * 180 / Math.PI}) scale(1.4)`);
  }
  // battle markers: crossed swords that pop in, with a clash
  for (const [i, b] of (sc.battles || []).entries()) { const p = placeOf(b.place); if (!p) continue; const [x, y] = pr.P(...p); const t0 = (b.at ?? (.3 + i * .15)) * d; cue(t0, "clash"); const q = back(clamp((u - t0) / .4)); if (q <= 0) continue; s += g(`<circle r="34" fill="#f7efd9" stroke="${C.ink}" stroke-width="4"/><path d="M-18,-18 L18,18 M18,-18 L-18,18" stroke="#555" stroke-width="7" stroke-linecap="round"/>`, `translate(${x},${y}) scale(${q})`) + (b.winner ? g(`<circle r="14" fill="${sideOf(b.winner).color}" stroke="${C.edge}" stroke-width="3"/>`, `translate(${x + 30},${y - 30}) scale(${q})`) : ""); }
  for (const [i, f] of (sc.fires || []).entries()) { const p = placeOf(f); if (!p) continue; const [x, y] = pr.P(...p); const t0 = (.15 + i * .1) * d; cue(t0, "fire", .6); if (u > t0) s += flames(x, y, 1, i); }
  for (const [i, sh] of (sc.ships || []).entries()) { const a = placeOf(sh.from), b = placeOf(sh.to); if (!a || !b) continue; const [x0, y0] = pr.P(...a), [x1, y1] = pr.P(...b); const t0 = (sh.at ?? .1) * d; cue(t0, "waves", .7); const q = ease((u - t0) / (.6 * d)); if (q <= 0) continue; s += ship(lerp(x0, x1, q), lerp(y0, y1, q), .3, sideOf(sh.side), sh.kind || "sail", { flip: x1 < x0 }); }
  // labels: places (dots) and big region names, placed so no two overlap
  const legendW = Math.max(330, 100 + Math.max(0, ...[...new Set([...(sc.areas || []).map(a => a.side), ...(sc.zones || []).map(z => z.side), ...(sc.arrows || []).map(a => a.side)].filter(Boolean))].map(id => textW(sideOf(id).name, 30))));
  const boxes = [[60, 55, 480, 185], [W - legendW - 50, H - 270, W, H]]; // year card, legend
  if (sc.title) boxes.push([960 - textW(sc.title, 46) / 2 - 40, 50, 960 + textW(sc.title, 46) / 2 + 40, 170]);
  if (sc.stamp) { const sw = textW(sc.stamp.text, 70, "Cinzel") / 2 + 70; boxes.push([960 - sw, 610, 960 + sw, 830]); }
  const hit = (b) => boxes.some(o => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
  let lab = "";
  const names = [...new Set([...(sc.labels || []), ...(sc.arrows || []).flatMap(a => a.path || []), ...(sc.battles || []).map(b => b.place), sc.focus].filter(Boolean))];
  names.forEach((n, i) => {
    const p = placeOf(n); if (!p) return; const [x0, y0] = pr.P(...p); const x = (x0 - fx) * zoom + fx, y = (y0 - fy) * zoom + fy; if (x < 0 || x > W || y < 0 || y > H) return;
    const t0 = (.05 + i * .05) * d; cue(t0, "pop", .4); const q = clamp((u - t0) / .3); if (q <= 0) return;
    const region = (window.EP.places || {})[n]?.region; const size = region ? 40 : 32; const w = textW(n, size);
    if (!region) lab += `<circle cx="${x}" cy="${y}" r="8" fill="${C.ink}" stroke="${C.edge}" stroke-width="3"/>`;
    const opts = region ? [[clamp(x - w / 2, 50, W - 50 - w), clamp(y - size / 2, 60, H - 60)]] : [[x + 14, y - 12], [x - 14 - w, y - 12], [x - w / 2, y - 22], [x - w / 2, y + 40], [x + 14, y + 34], [x - 14 - w, y + 34]];
    for (const [lx, ly] of opts) { const b = [lx - 6, ly - size, lx + w + 6, ly + 8]; if (b[0] < 40 || b[2] > W - 40 || b[1] < 30 || b[3] > H - 30 || hit(b)) continue; boxes.push(b); lab += `<rect x="${b[0]}" y="${b[1] + 4}" width="${b[2] - b[0]}" height="${b[3] - b[1]}" rx="6" fill="#f7efd9" opacity=".75"/>` + txt(lx, ly, n, { size, anchor: "start", weight: 700, op: q > .6 ? 1 : 0 }); break; }
  });
  let o = `<g transform="${zt}">${s}</g>${lab}`;
  if (sc.title) o += caption(u, sc.title);
  if (sc.stamp) o += stampAt(u, (sc.stamp.at ?? .6) * d, 960, 720, sc.stamp.text);
  const used = [...new Set([...(sc.areas || []).map(a => a.side), ...(sc.zones || []).map(z => z.side), ...(sc.arrows || []).map(a => a.side)].filter(Boolean))].slice(0, 4);
  const lw = Math.max(330, 100 + Math.max(...used.map(id => textW(sideOf(id).name, 30))));
  if (used.length) o += g(`<rect x="0" y="0" width="${lw}" height="${30 + used.length * 46}" fill="#f7efd9" ${PS} filter="url(#sh)"/>` + used.map((id, i) => `<rect x="22" y="${20 + i * 46}" width="36" height="28" fill="${sideOf(id).color}"/>` + txt(72, 44 + i * 46, sideOf(id).name, { size: 30, anchor: "start" })).join(""), `translate(${W - lw - 30},${H - 40 - (30 + used.length * 46)}) rotate(-1)`);
  return o;
}
function placeOf(n) { const p = (window.EP.places || {})[n]; return p ? [p.lon, p.lat] : null; }

// ---------- scenes ----------
const S = {};
S.title = (sc, u) => { const q = out(u / .8); cue(0, "drumroll"); cue(.9, "cymbal", .7); const sides = (sc.sides || (window.EP.sides || []).slice(0, 2).map(s => s.id)).map(sideOf);
  return paperBg() + `<g opacity="${q}">` + sides.map((sd, i) => shield(sd, 960 + (i - (sides.length - 1) / 2) * 260, 400, 1.1)).join("") + `</g>` + g(txt(960, 680, sc.title, { size: Math.min(96, 1700 / Math.max(8, String(sc.title).length) * 1.6), font: "Cinzel", weight: 700 }), `translate(0,${(1 - q) * 40})`, `opacity="${q}"`) + (sc.sub ? txt(960, 780, sc.sub, { size: 54, op: out((u - .5) / .6) }) : ""); };
S.number = (sc, u, d) => { cue(.2, "drum"); const q = back(clamp((u - .2) / .5)); let s = paperBg();
  if (sc.crossed) { s += g(txt(0, 0, sc.crossed, { size: 180, font: "Cinzel", weight: 700, fill: "#8a7a62" }) + `<path d="M-${textW(sc.crossed, 180, "Cinzel") / 2 + 20},-60 L${textW(sc.crossed, 180, "Cinzel") / 2 + 20},-40" stroke="#b8322a" stroke-width="18" stroke-linecap="round" opacity="${clamp((u - .9) * 4)}"/>`, `translate(960,380) scale(${q})`); cue(.9, "scratch"); }
  const t1 = sc.crossed ? 1.4 : .2; cue(t1, "thud"); s += g(txt(0, 0, sc.big, { size: Math.min(240, 1500 / Math.max(2, String(sc.big).length) * 1.4), font: "Cinzel", weight: 700, fill: sc.color || "#b8322a" }), `translate(960,${sc.crossed ? 720 : 600}) scale(${back(clamp((u - t1) / .5))})`);
  if (sc.small) s += txt(960, sc.crossed ? 880 : 800, sc.small, { size: 54, op: clamp((u - t1 - .5) * 2), max: 50 });
  return s; };
S.quote = (sc, u, d) => { cue(.2, "paper"); let s = paperBg("#e9dcc0"); const look = castLook(sc.who);
  if (look) s += person(look, { x: 360, y: 960, s: 1.1, expr: sc.expr || "flat", pose: "down", seed: 4 }) + nameTag(360, 1040, castName(sc.who), back(clamp(u / .4)));
  s += bubble(look ? 1160 : 960, 420, `"${sc.text}"`, { w: 980, size: 50, tailX: look ? -400 : 0, k: back(clamp((u - .2) / .4)) }); return s; };
S.cast = (sc, u, d) => {
  const set = (SETTINGS[sc.setting] || SETTINGS.hall)(); let s = set;
  const chars = (sc.chars || []).slice(0, 4); const n = chars.length;
  const xs = chars.map((_, i) => n === 1 ? 960 : lerp(n === 2 ? 640 : 420, n === 2 ? 1280 : 1500, i / (n - 1)));
  const lines = (sc.lines || []).slice(0, 4); const per = (d * .8) / Math.max(1, lines.length);
  const speaking = lines.findIndex((l, i) => u >= d * .1 + i * per && u < d * .1 + (i + 1) * per - .15);
  lines.forEach((l, i) => cue(d * .1 + i * per, "pop", .5));
  chars.forEach((c, i) => {
    const look = castLook(c.id); const act = c.action || "";
    const t0 = i * .2; cue(t0, "step", .5); const ent = back(clamp((u - t0) / .45));
    const kneel = act === "kneel" ? ease((u - d * .3) / .8) : 0; if (act === "kneel") cue(d * .3, "thud", .5);
    const fall = act === "fall" ? clamp((u - d * .6) / .6) : 0; if (act === "fall") cue(d * .6, "thud");
    const bounce = act === "celebrate" ? Math.abs(Math.sin(u * 5)) * 30 : 0; if (act === "celebrate") cue(d * .2, "cheer", .7);
    const flee = act === "flee" ? ease((u - d * .4) / (d * .5)) : 0; if (act === "flee") cue(d * .4, "run");
    const isSpeaking = speaking >= 0 && lines[speaking].who === c.id;
    const expr = c.expr || (isSpeaking ? "open" : "flat");
    s += person(look, { x: xs[i] + flee * 1400, y: 900 - bounce + (1 - ent) * 60, s: n > 3 ? .85 : 1, pose: c.pose, prop: c.prop, expr, kneel, rot: fall * 80, flip: c.facing === "left", seed: i + 3, op: clamp(ent * 2) });
    if (act === "crown") { cue(d * .4, "chime"); s += g(hat("crown", 0, {}), `translate(${xs[i]},${lerp(-120, 900 - 398 * (n > 3 ? .85 : 1), ease((u - d * .4) / .8))}) scale(${n > 3 ? .85 : 1})`, `opacity="${clamp((u - d * .4) * 3)}"`); }
    if (flee < .05) s += nameTag(xs[i], 1010, castName(c.id), clamp((u - t0 - .2) / .45));
  });
  if (speaking >= 0) { const l = lines[speaking]; const i = chars.findIndex(c => c.id === l.who); const x = i >= 0 ? clamp(xs[i], 420, 1500) : 960; s += bubble(x, 290, l.text, { w: 600, size: 40, tailX: i >= 0 ? xs[i] - x : 0, k: back(clamp((u - d * .1 - speaking * per) / .3)) }); }
  if (sc.handshake && n >= 2) { cue(d * .5, "clap", .6); }
  s += caption(u, sc.caption);
  if (sc.stamp) s += stampAt(u, (sc.stamp.at ?? .65) * d, 960, 620, sc.stamp.text);
  return s;
};
const TERRAIN = { field: ["#e9dcc0", "#a9b57a"], hill: ["#e6ddc5", "#9fae6c"], snow: ["#eef0f2", "#fbfbfd"], desert: ["#f1e2c0", "#e2c98f"], jungle: ["#dfe7cf", "#7f9a5a"], city: ["#e5e0d4", "#a8a29a"], trench: ["#ddd6c6", "#8f7f5f"], beach: ["#dfe4dc", "#e8d59a"] };
S.battle = (sc, u, d) => {
  const [sky, ground] = TERRAIN[sc.terrain] || TERRAIN.field; let s = paperBg(sky) + floor(860, ground);
  if (sc.terrain === "hill") s += `<path d="M1150,1080 Q1350,600 1920,580 V1080Z" fill="#9fae6c"/>`;
  if (sc.terrain === "city") s += [100, 380, 1460, 1720].map((x, i) => `<rect x="${x}" y="${500 + (i % 2) * 80}" width="200" height="${380 - (i % 2) * 80}" fill="#b9ae98" ${PS}/>`).join("");
  if (sc.terrain === "trench") s += `<path d="M0,900 H1920" stroke="#6a5a3a" stroke-width="30"/><path d="M0,840 H1920" stroke="#bbb" stroke-width="3" stroke-dasharray="12,8"/>`;
  if (sc.terrain === "jungle") s += Array.from({ length: 8 }, (_, i) => `<path d="M${i * 260},860 q40,-300 0,-520 q-40,220 -10,520z" fill="#5f8a4a" opacity=".55"/>`).join("");
  const L = sideOf(sc.left?.side), R = sideOf(sc.right?.side); const lk = sc.left?.kind || "infantry", rk = sc.right?.kind || "infantry";
  const winner = sc.winner; const loseL = winner === "right" ? clamp((u - d * .55) / (d * .35)) : 0, loseR = winner === "left" ? clamp((u - d * .55) / (d * .35)) : 0;
  if (winner) cue(d * .55, "boom", .6);
  const charge = (side) => (side === "left" ? (sc.left?.charge ? ease((u - .5) / (d * .6)) : 0) : (sc.right?.charge ? ease((u - .5) / (d * .6)) : 0));
  if (sc.left?.charge) cue(.5, lk === "cavalry" || lk === "knights" ? "gallop" : lk === "tanks" ? "engine" : "march");
  if (sc.right?.charge) cue(.5, rk === "cavalry" || rk === "knights" ? "gallop" : rk === "tanks" ? "engine" : "march");
  const hatFor = (k) => k === "musket" ? "tricorne" : k === "rifle" ? "helmet" : "helmet";
  const unit = (k, sd, x, y, i, flip, lose) => {
    const fallen = clamp(lose * 1.6 - rnd(i * 7) * .6);
    if (k === "cavalry" || k === "knights") return horse(x, y, .5, { cloth: sd.color, phase: u * 12 + i, rider: { look: { outfit: k === "knights" ? "#8d8d92" : sd.color, hat: k === "knights" ? "helmet" : "bicorne", hatColor: "#8d8d92" } }, fallen, seed: i }).replace("scale(0.5)", `scale(${flip ? -.5 : .5},.5)`);
    if (k === "tanks") return tank(x, y, .8, sd.color, flip, ((u - .4 - i * .3) % 2.2) / .5, fallen);
    if (k === "cannon") return cannon(x, y, 1.1, sd.color, flip, ((u - .4 - i * .3) % 2) / .4);
    return soldier(x, y, 1.25, sd.color, k, { seed: i + (flip ? 40 : 0), flip, rot: fallen * (flip ? 80 : -80), hatKind: hatFor(k), aim: Math.sin(u * 6 + i) });
  };
  const count = (k) => k === "tanks" ? 3 : k === "cannon" ? 3 : k === "cavalry" || k === "knights" ? 4 : 7;
  const cl = charge("left"), cr = charge("right");
  for (let i = 0; i < count(lk); i++) { const x = 120 + (i % 4) * 110 + Math.floor(i / 4) * 55 + cl * 520 * (1 - loseL * .5), y = 900 + Math.floor(i / 4) * 30 - (lk === "cavalry" || lk === "knights" || lk === "tanks" ? 0 : 0); s += unit(lk, L, x, y, i, false, loseL); }
  for (let i = 0; i < count(rk); i++) { const x = 1800 - (i % 4) * 110 - Math.floor(i / 4) * 55 - cr * 520 * (1 - loseR * .5), y = (sc.terrain === "hill" ? 760 - (i % 4) * 30 : 900) + Math.floor(i / 4) * 30; s += unit(rk, R, x, y, i + 20, true, loseR); }
  const shoot = (k) => ({ archers: "arrows", crossbow: "arrows", musket: "musket", rifle: "rifle", cannon: "shell", tanks: "shell", infantry: null, pike: null, swords: null, cavalry: null, knights: null }[k]);
  const fireL = shoot(lk), fireR = shoot(rk);
  if (fireL) s += volleys(u, { x0: 400, y0: 820, x1: 1500, y1: 880, kind: fireL, start: .4, every: fireL === "arrows" ? .9 : fireL === "shell" ? 1.3 : 1.1, stop: d - 1, seed: 3, n: fireL === "shell" ? 3 : 16, h: fireL === "arrows" ? 260 : fireL === "shell" ? 200 : 20 });
  if (fireR) s += volleys(u, { x0: 1500, y0: sc.terrain === "hill" ? 680 : 820, x1: 420, y1: 880, kind: fireR, start: .9, every: fireR === "arrows" ? .9 : fireR === "shell" ? 1.3 : 1.1, stop: d - 1, seed: 9, n: fireR === "shell" ? 3 : 16, h: fireR === "arrows" ? 260 : fireR === "shell" ? 200 : 20 });
  for (const [sideK, x] of [[fireL, 1450], [fireR, 450]]) if (sideK === "shell") for (let v = 0; v < 20; v++) { const t0 = (sideK === fireL ? .4 : .9) + v * 1.3 + 1; if (t0 > d) break; cue(t0, "explosion", .7); s += boom(x + (rnd(v) - .5) * 300, 860, (u - t0) / .8); }
  if (lk === "swords" || lk === "pike" || lk === "infantry" || lk === "knights") if (sc.left?.charge || sc.right?.charge) for (let v = 0; v < 6; v++) cue(d * .5 + v * .45, "clash", .6);
  if (sc.planes) { const pk = sc.planes.kind || "prop"; cue(.3, pk === "jet" ? "jet" : "plane"); const sd = sideOf(sc.planes.side); const q = (u - .3) / (d * .7); for (let i = 0; i < 3; i++) s += plane(lerp(-300, 2300, q) - i * 260, 200 + i * 70, .6, sd.color, false, pk); if (sc.planes.bomb) for (let v = 0; v < 4; v++) { const t0 = .3 + d * .2 + v * .9; cue(t0, "explosion"); s += boom(500 + v * 300, 840, (u - t0) / .9, 1.2); } }
  s += strip(300, 1035, L.name, { size: 36, rot: -1 }) + strip(1620, 1035, R.name, { size: 36, rot: 1 });
  if (sc.counter) { const n = Math.min(sc.counter.to || 10, 1 + Math.floor(u / d * (sc.counter.to || 10))); for (let i = 1; i < (sc.counter.to || 10); i++) cue(i * d / (sc.counter.to || 10), "tick", .4); s += strip(960, 112, `${sc.counter.label} ${n}`, { size: 48, font: "Cinzel", rot: -1 }); }
  else s += caption(u, sc.caption);
  if (sc.stamp) s += stampAt(u, (sc.stamp.at ?? .8) * d, 960, 420, sc.stamp.text);
  return s;
};
S.naval = (sc, u, d) => {
  let s = paperBg("#dfe4dc") + `<rect y="560" width="${W}" height="520" fill="${C.sea}"/>`;
  for (let i = 0; i < 30; i++) s += `<path d="M${(rnd(i) * 2200 - 100 + u * 30) % 2000},${580 + rnd(i + 3) * 480} q15,-12 30,0 t30,0" stroke="#fff" stroke-width="4" fill="none" opacity=".6"/>`;
  cue(0, "waves", .6);
  const L = sideOf(sc.left?.side), R = sideOf(sc.right?.side); const kind = sc.kind || "sail";
  const loseL = sc.winner === "right" ? 1 : 0, loseR = sc.winner === "left" ? 1 : 0;
  for (let i = 0; i < 3; i++) { const sink = loseL ? clamp((u - d * .4 - i * .8) / 2.5) : 0; if (loseL) cue(d * .4 + i * .8, "creak", .6); const fire = ((u - .6 - i * .4) % 1.8) / .5; if (i === 0) for (let v = 0; v * 1.8 + .6 < d; v++) cue(.6 + v * 1.8, kind === "sail" ? "cannon" : "cannon", .7); s += ship(300 + i * 260, 740 + (i % 2) * 40, .8, L, kind, { sink, fire }); }
  for (let i = 0; i < 3; i++) { const sink = loseR ? clamp((u - d * .4 - i * .8) / 2.5) : 0; if (loseR) cue(d * .4 + i * .8, "creak", .6); const fire = ((u - 1.2 - i * .4) % 1.8) / .5; if (i === 0) for (let v = 0; v * 1.8 + 1.2 < d; v++) cue(1.2 + v * 1.8, "cannon", .7); s += ship(1620 - i * 260, 760 + (i % 2) * 40, .8, R, kind, { sink, fire, flip: true }); }
  for (let v = 0; v < 12; v++) { const t0 = 1 + v * 1.2; if (t0 > d) break; s += boom(500 + rnd(v) * 900, 760, (u - t0) / .7, .6); }
  s += strip(400, 1035, L.name, { size: 36, rot: -1 }) + strip(1520, 1035, R.name, { size: 36, rot: 1 }) + caption(u, sc.caption);
  if (sc.stamp) s += stampAt(u, (sc.stamp.at ?? .8) * d, 960, 380, sc.stamp.text);
  return s;
};
S.document = (sc, u, d) => {
  let s = paperBg("#e3d2ab"); cue(0, "paper"); const q = ease(clamp(u / 1.2)); const lines = (sc.lines || []).slice(0, 4);
  s += g(`<rect x="-480" y="0" width="960" height="${lerp(60, 760, q)}" fill="#fbf4e2" ${PS} filter="url(#sh)"/><rect x="-500" y="-20" width="1000" height="44" rx="22" fill="#e6d6b2" ${PS}/>` + (q > .9 ? txt(0, 110, sc.title, { size: Math.min(66, 1500 / Math.max(10, String(sc.title).length) * 1.4), font: "Cinzel", weight: 700 }) + (sc.year ? txt(0, 170, sc.year, { size: 46 }) : "") : "") +
    lines.map((l, i) => { const t0 = 1.6 + i * Math.max(1, (d - 4) / Math.max(1, lines.length)); cue(t0, "scratch", .7); return u > t0 ? txt(-420, 270 + i * 110, `${i + 1}. ${l}`, { size: 38, anchor: "start", max: 44, lh: 1.15 }) : ""; }).join(""), "translate(960,110)");
  (sc.seals || []).slice(0, 3).forEach((sd, i) => { const t0 = d - 2 + i * .4; cue(t0, "thud", .8); s += g(`<circle r="58" fill="${sideOf(sd).color}" ${PS}/>` + emblem(sideOf(sd).emblem, 0, 0, 1.1, sideOf(sd).emblemColor || C.gold), `translate(${960 + (i - ((sc.seals.length - 1) / 2)) * 200},${960}) scale(${back(clamp((u - t0) / .3))})`); });
  return s;
};
S.timeline = (sc, u, d) => {
  const ev = (sc.events || []).slice(0, 7); let s = paperBg(); const n = ev.length; const x0 = 200, x1 = 1720; cue(0, "whoosh", .6);
  const q = ease(u / (d * .85)); s += `<path d="M${x0},560 H${lerp(x0, x1, q)}" stroke="${C.ink}" stroke-width="10" stroke-linecap="round"/>`;
  ev.forEach((e, i) => { const x = n === 1 ? 960 : lerp(x0, x1, i / (n - 1)); const t0 = (n === 1 ? 0 : i / (n - 1)) * d * .85; cue(t0 + .1, "pop", .7); const k = back(clamp((u - t0) / .4)); if (k <= 0) return; const up = i % 2 === 0;
    s += g(`<circle r="20" fill="${e.side ? sideOf(e.side).color : C.gold}" stroke="${C.ink}" stroke-width="4"/>`, `translate(${x},560) scale(${k})`) + txt(x, up ? 470 : 680, e.year, { size: 44, font: "Cinzel", weight: 700, op: k > .6 ? 1 : 0 }) + txt(x, up ? 400 : 740, e.label, { size: 32, max: Math.max(10, Math.floor((x1 - x0) / Math.max(1, n - 1) * 2 / 17)), op: k > .6 ? 1 : 0, lh: 1.1 }); });
  return s + caption(u, sc.caption);
};
S.versus = (sc, u, d) => {
  let s = paperBg(); const L = sideOf(sc.left?.side), R = sideOf(sc.right?.side); cue(.1, "whoosh"); cue(.5, "clash");
  s += shield(L, 520, 300, 1.2) + shield(R, 1400, 300, 1.2) + txt(960, 330, "VS", { size: 110, font: "Cinzel", weight: 700, fill: "#b8322a" }) + txt(520, 470, L.name, { size: 50, weight: 700 }) + txt(1400, 470, R.name, { size: 50, weight: 700 });
  (sc.rows || []).slice(0, 4).forEach((r, i) => { const t0 = 1 + i * .9; cue(t0, "tick"); const k = clamp((u - t0) / .4); if (k <= 0) return; s += txt(960, 600 + i * 110, r.label, { size: 34, fill: "#7a6a52" }) + txt(520, 610 + i * 110, String(r.left), { size: 52, font: "Cinzel", weight: 700, fill: L.color }) + txt(1400, 610 + i * 110, String(r.right), { size: 52, font: "Cinzel", weight: 700, fill: R.color }); });
  return s;
};
S.tree = (sc, u, d) => {
  const nodes = (sc.nodes || []).slice(0, 12); let s = paperBg(); const depth = {};
  const dep = (n, k = 0) => { if (k > 6) return 0; const p = nodes.find(m => m.id === n.parent); return p ? 1 + dep(p, k + 1) : 0; };
  nodes.forEach(n => depth[n.id] = dep(n)); const rows = Math.max(...Object.values(depth), 0) + 1; const pos = {};
  for (let r = 0; r < rows; r++) { const row = nodes.filter(n => depth[n.id] === r); row.forEach((n, i) => pos[n.id] = [(i + 1) * W / (row.length + 1), 150 + r * (rows > 3 ? 230 : 300)]); }
  const maxRow = Math.max(...Array.from({ length: rows }, (_, r) => nodes.filter(n => depth[n.id] === r).length)); const sp = W / (maxRow + 1); const rad = Math.min(84, sp * .32); const fs = Math.min(34, sp / 9);
  for (const n of nodes) if (n.parent && pos[n.parent]) { const [x0, y0] = pos[n.parent], [x1, y1] = pos[n.id]; const hi = (sc.highlight || []).includes(n.id); s += `<path d="M${x0},${y0 + rad + 70} V${y0 + rad + 95} H${x1} V${y1 - rad}" fill="none" stroke="${hi ? "#b8322a" : C.ink}" stroke-width="${hi ? 10 : 5}"/>`; }
  nodes.forEach((n, i) => { const [x, y] = pos[n.id]; const t0 = i * .25; cue(t0, "pop", .5); const k = back(clamp((u - t0) / .4)); const hi = (sc.highlight || []).includes(n.id); const look = castLook(n.who || n.id);
    s += g(`<circle r="${rad + 4}" fill="${hi ? "#fff6dc" : "#e9dcbf"}" stroke="${hi ? C.gold : C.ink}" stroke-width="${hi ? 10 : 5}"/><clipPath id="cl${i}"><circle r="${rad}"/></clipPath><g clip-path="url(#cl${i})" opacity="${n.dead && !hi ? .55 : 1}">${look ? person(look, { x: 0, y: rad * 3.4, s: rad / 128, still: 1 }) : ""}</g>`, `translate(${x},${y}) scale(${k})`);
    s += txt(x, y + rad + 46, n.name, { size: fs, weight: 700, op: k > .6 ? 1 : 0 }) + (n.note ? txt(x, y + rad + 46 + fs * 1.1, n.note, { size: fs * .8, fill: n.noteColor || "#7a6a52", op: k > .6 ? 1 : 0 }) : ""); });
  if (sc.stamp) s += stampAt(u, (sc.stamp.at ?? .7) * d, 960, H - 110, sc.stamp.text, { size: 56 });
  return s;
};
S.end = (sc, u) => { cue(0, "drumroll"); cue(.6, "cymbal"); return paperBg() + g(txt(0, 0, sc.label || "NEXT TIME", { size: 64, font: "Cinzel" }) + txt(0, 120, sc.title, { size: Math.min(100, 1700 / Math.max(8, String(sc.title).length) * 1.5), font: "Cinzel", weight: 700, fill: "#2b4c8c" }), `translate(960,440) scale(${back(clamp(u / .6))})`) + txt(960, 760, sc.sub || "Coming soon", { size: 54, op: clamp(u - 1) }); };
S.map = (sc, u, d) => mapScene(sc, u, d);

// ---------- frame ----------
const DEFS = `<defs><filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="5" dy="8" stdDeviation="5" flood-color="#2a1a0a" flood-opacity=".32"/></filter></defs>`;
function overlays(sc, u, d) { let s = ""; if (sc.year && sc.type !== "title" && sc.type !== "end") s += card(u, sc.year); return s; }
// Camera beats: where a shot would go more than BEAT_GAP seconds without an animation, the camera pushes in a little
// with a whoosh, so the picture and the sound keep moving together through long, calm shots.
const BEAT_GAP = 5;
let BEATS = null;
function beatsFor(times, d) {
  const ts = [0, ...times.filter(t => t >= 0 && t <= d).sort((a, b) => a - b), d]; const out = [];
  for (let k = 1; k < ts.length; k++) { const gap = ts[k] - ts[k - 1]; const n = Math.floor(gap / BEAT_GAP); for (let j = 1; j <= n; j++) out.push(ts[k - 1] + gap * j / (n + 1)); }
  return out;
}
function scene(i, u) {
  const sh = window.EP.shots[i]; const d = window.TIMING[i].len; const sc = sh.scene; const f = S[sc.type] || S.number;
  const body = f(sc, u, d) + overlays(sc, u, d);
  const beats = BEATS ? BEATS[i] || [] : [];
  for (const b of beats) cue(b, "whoosh", .45);
  if (!beats.length) return body;
  let z = 1, ox = 0, oy = 0;
  beats.forEach((b, k) => { const q = ease((u - b) / .5); z += .018 * q; ox += (k % 2 ? -1 : 1) * 10 * q; oy += -6 * q; });
  return `<g transform="translate(${960 + ox},${540 + oy}) scale(${z}) translate(-960,-540)">${body}</g>`;
}
function computeBeats() {
  const TM = window.TIMING; const keep = BEATS; BEATS = null; const res = [];
  for (let i = 0; i < TM.length; i++) { CUES = []; SHOT_START = 0; try { scene(i, TM[i].len - .01); } finally { res.push(beatsFor(CUES.map(c => c.t), TM[i].len)); CUES = null; } }
  BEATS = res; return keep;
}
window.render = function (t) {
  if (!BEATS) computeBeats();
  T = t; const TM = window.TIMING; let i = TM.findIndex(x => t < x.start + x.len); if (i < 0) i = TM.length - 1;
  const u = t - TM[i].start; let html = "";
  if (i > 0 && u < .3) html += `<g>${scene(i - 1, TM[i - 1].len + u).replace(/data-tx="1"/g, "")}</g><g opacity="${u / .3}">${scene(i, u)}</g>`;
  else html += scene(i, u);
  document.getElementById("stage").innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${DEFS}${html}</svg>`;
};
window.cueList = function () {
  if (!BEATS) computeBeats();
  const TM = window.TIMING; const all = [];
  for (let i = 0; i < TM.length; i++) { CUES = []; SHOT_START = TM[i].start; T = TM[i].start + TM[i].len - .01; try { scene(i, TM[i].len - .01); } finally { const shotCues = CUES; CUES = null; if (i > 0) shotCues.push({ t: TM[i].start, kind: "swish", gain: .35 }); all.push(...shotCues.filter(c => c.t < TM[i].start + TM[i].len).map(c => Object.assign(c, { shot: i }))); } }
  return all.sort((a, b) => a.t - b.t);
};
window.textBoxes = function () { return [...document.querySelectorAll("[data-tx]")].map(e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom, e.textContent]; }).filter(b => b[2] - b[0] > 2 && b[3] - b[1] > 2); };
})();
