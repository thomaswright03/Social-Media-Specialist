// One history video as data: the narration, shot by shot, and the scene the engine draws for each shot
// (pipeline/history/engine.js). The script stage writes it; checkEpisode is its gate before anything is voiced.
import { check, contentChecks, type Check } from "../pipeline/gates.ts";

export type Side = { id: string; name: string; color: string; emblem?: string; emblemColor?: string };
export type CastMember = { id: string; name: string; look: Record<string, unknown> };
export type Place = { lon: number; lat: number; region?: boolean };
export type Scene = { type: string; year?: string; [k: string]: unknown };
/** One shot: what the narrator says (`text`), how to say it if a name needs respelling (`say`), and its scene. */
export type Shot = { text: string; say?: string; scene: Scene };
export type EpisodeData = {
  title: string;
  description: string;
  tags: string[];
  sides: Side[];
  cast: CastMember[];
  places: Record<string, Place>;
  shots: Shot[];
};

/** Five minutes at least (Thomas, 2026-12-01: "time minimums of 5 minutes"). The render's own length is checked too. */
export const MIN_SECONDS = 300;
/** The narrator reads about 2.5 words a second, so 5 minutes needs about 750 words; this leaves room. */
export const MIN_WORDS = 850;
export const MAX_WORDS = 1700;
export const MIN_SHOTS = 45;
export const MAX_SHOTS = 110;
export const MAX_SHOT_WORDS = 42;

export const SCENE_TYPES = ["title", "number", "quote", "cast", "battle", "naval", "document", "timeline", "versus", "tree", "map", "end"] as const;
export const SETTINGS = ["hall", "field", "tent", "office", "street", "ship", "snow", "desert", "jungle", "night"];
export const TERRAINS = ["field", "hill", "snow", "desert", "jungle", "city", "trench", "beach"];
export const UNIT_KINDS = ["infantry", "pike", "archers", "crossbow", "musket", "rifle", "swords", "cavalry", "knights", "cannon", "tanks"];
export const SHIP_KINDS = ["sail", "steam", "modern"];
export const PLANE_KINDS = ["prop", "jet", "biplane"];
export const REGIONS = ["world", "europe", "western-europe", "britain", "france", "iberia", "italy", "germany", "central-europe", "balkans", "scandinavia", "russia", "eastern-europe", "middle-east", "east-asia", "china", "korea", "japan", "south-east-asia", "vietnam", "india", "africa", "southern-africa", "north-africa", "north-america", "caribbean", "south-america", "la-plata", "falklands", "pacific", "balticsea"];
export const EMBLEMS = ["lilies", "lions", "eagle", "star", "cross", "crescent", "sun", "none"];
export const HATS = ["crown", "bicorne", "tricorne", "helmet", "pickelhaube", "kepi", "cap", "beret", "tophat", "turban", "fez", "hood", "veil", "mitre", "jester", "none"];
export const POSES = ["down", "cross", "point", "pointL", "up", "hips", "hush", "salute", "hold", "raise", "drink"];
export const PROPS = ["sword", "axe", "rifle", "pistol", "scroll", "goblet", "telescope", "pen", "banner"];
export const EXPRESSIONS = ["flat", "smile", "frown", "angry", "shock", "sly", "sad", "open", "sleep"];
export const ACTIONS = ["kneel", "fall", "celebrate", "flee", "crown"];

/** The scene vocabulary, for the script prompt. Kept next to the checks so the two can't drift. */
export const VOCABULARY = `Scene types (the "scene" of each shot; every scene may also have "year": "1415", shown as a card top left):
- title: { "type":"title", "title":"...", "sub":"...", "sides":[sideIds] }  (first shot after the cold open)
- number: { "type":"number", "big":"6,000", "small":"...", "crossed":"optional old number struck out", "color":"#hex" }
- quote: { "type":"quote", "who":castId, "text":"...", "expr":expression }  (a short line a person really said or wrote; mark legend as legend in the narration)
- cast: { "type":"cast", "setting":${SETTINGS.join("|")}, "chars":[{ "id":castId, "pose":pose, "prop":prop, "expr":expression, "action":${ACTIONS.join("|")}, "facing":"left|right" }] (1 to 4), "lines":[{ "who":castId, "text":"speech bubble, under 12 words" }] (0 to 4), "caption":"...", "stamp":{ "text":"ONE OR TWO WORDS", "at":0.6 }, "handshake":true }
- battle: { "type":"battle", "terrain":${TERRAINS.join("|")}, "left":{ "side":sideId, "kind":unitKind, "charge":true }, "right":{...}, "winner":"left|right", "planes":{ "side":sideId, "kind":${PLANE_KINDS.join("|")}, "bomb":true }, "counter":{ "label":"Day", "to":6 }, "caption":"...", "stamp":{...} }
  unit kinds: ${UNIT_KINDS.join(", ")}
- naval: { "type":"naval", "kind":${SHIP_KINDS.join("|")}, "left":{ "side":sideId }, "right":{ "side":sideId }, "winner":"left|right", "caption":"...", "stamp":{...} }
- document: { "type":"document", "title":"Treaty of ...", "year":"1360", "lines":["term", ...] (up to 4, short), "seals":[sideIds] }
- timeline: { "type":"timeline", "events":[{ "year":"1415", "label":"under 4 words", "side":sideId }] (2 to 7), "caption":"..." }
- versus: { "type":"versus", "left":{ "side":sideId }, "right":{ "side":sideId }, "rows":[{ "label":"Soldiers", "left":"60,000", "right":"9,000" }] (up to 4) }
- tree: { "type":"tree", "nodes":[{ "id":"a", "name":"short name", "who":castId, "parent":"id", "note":"short", "dead":true }] (up to 12, 3 rows at most), "highlight":[ids], "stamp":{...} }
- map: { "type":"map", "view":region or [west,south,east,north], "focus":place, "areas":[{ "side":sideId, "countries":["Natural Earth country names, e.g. France, United Kingdom, Russia, South Korea, Vietnam"], "at":0.3, "from":sideId }], "zones":[{ "lon":2.3, "lat":48.8, "radiusKm":150, "side":sideId, "at":0.2 }], "arrows":[{ "side":sideId, "path":[places], "at":0.1, "dur":0.5 }], "battles":[{ "place":place, "winner":sideId, "at":0.4 }], "fires":[places], "ships":[{ "from":place, "to":place, "side":sideId, "kind":shipKind, "at":0.1 }], "labels":[places], "title":"...", "stamp":{...}, "plague":true }
  regions: ${REGIONS.join(", ")}. "at" and "dur" are fractions of the shot (0 to 1). Every place named must be in "places".
- end: { "type":"end", "label":"NEXT TIME", "title":"...", "sub":"..." }  (the last shot)
People's "look": { "outfit":"#hex", "sleeve":"#hex", "trim":"#hex", "legs":"#hex", "emblem":${EMBLEMS.join("|")}, "emblemColor":"#hex", "hat":${HATS.join("|")}, "hatColor":"#hex", "hair":"#hex or none", "longHair":true, "beard":"#hex", "moustache":"#hex", "glasses":true, "medals":true, "dress":true, "build":"wide|thin", "size":"child", "skin":"#hex" }
Poses: ${POSES.join(", ")}. Props: ${PROPS.join(", ")}. Expressions: ${EXPRESSIONS.join(", ")}.`;

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
const isHex = (s: unknown) => typeof s === "string" && /^#[0-9a-f]{3,8}$/i.test(s);

/** The places a scene names, for the check that every one is defined. */
function placesIn(sc: Scene): string[] {
  if (sc.type !== "map") return [];
  const a = (k: string) => (Array.isArray(sc[k]) ? (sc[k] as Record<string, unknown>[]) : []);
  return [
    ...(typeof sc.focus === "string" ? [sc.focus] : []),
    ...a("arrows").flatMap((x) => (Array.isArray(x.path) ? (x.path as string[]) : [])),
    ...a("battles").map((x) => String(x.place)),
    ...a("ships").flatMap((x) => [String(x.from), String(x.to)]),
    ...(Array.isArray(sc.fires) ? (sc.fires as string[]) : []),
    ...(Array.isArray(sc.labels) ? (sc.labels as string[]) : []),
  ];
}
function sidesIn(sc: Scene): string[] {
  const list = (k: string) => (Array.isArray(sc[k]) ? (sc[k] as Record<string, unknown>[]) : []);
  const one = (k: string) => (sc[k] && typeof sc[k] === "object" ? (sc[k] as Record<string, unknown>) : null);
  const out: unknown[] = [
    ...(Array.isArray(sc.sides) ? sc.sides : []), ...(Array.isArray(sc.seals) ? sc.seals : []),
    one("left")?.side, one("right")?.side, one("planes")?.side,
    ...list("areas").flatMap((a) => [a.side, a.from]), ...list("zones").map((z) => z.side), ...list("arrows").map((a) => a.side),
    ...list("battles").map((b) => b.winner), ...list("ships").map((x) => x.side), ...list("events").map((x) => x.side),
  ];
  return out.filter((x): x is string => typeof x === "string" && x.length > 0);
}
function castIn(sc: Scene): string[] {
  const out: string[] = [];
  if (typeof sc.who === "string") out.push(sc.who);
  for (const c of (sc.chars as { id?: string }[] | undefined) ?? []) if (c?.id) out.push(c.id);
  for (const l of (sc.lines as { who?: string }[] | undefined) ?? []) if (l?.who) out.push(l.who);
  for (const n of (sc.nodes as { who?: string }[] | undefined) ?? []) if (n?.who) out.push(n.who);
  return out;
}

/** What's wrong with one scene's own fields (the engine would draw nothing or the wrong thing). */
function sceneProblems(sc: Scene, places: Set<string>): string[] {
  const p: string[] = [];
  const enumOk = (v: unknown, list: string[], what: string) => { if (v !== undefined && !list.includes(String(v))) p.push(`${what} "${v}" isn't one of ${list.join(", ")}`); };
  switch (sc.type) {
    case "title": if (!sc.title) p.push("title without a title"); break;
    case "number": if (!sc.big) p.push("number without big"); break;
    case "quote": if (!sc.text || !sc.who) p.push("quote needs who and text"); else if (words(String(sc.text)) > 30) p.push("quote over 30 words"); break;
    case "cast": {
      const chars = (sc.chars as Record<string, unknown>[]) ?? [];
      if (!chars.length || chars.length > 4) p.push("cast needs 1 to 4 chars");
      enumOk(sc.setting, SETTINGS, "setting");
      for (const c of chars) { enumOk(c.pose, POSES, "pose"); enumOk(c.prop, PROPS, "prop"); enumOk(c.expr, EXPRESSIONS, "expression"); enumOk(c.action, ACTIONS, "action"); }
      const lines = (sc.lines as { text?: string }[]) ?? [];
      if (lines.length > 4) p.push("cast has more than 4 lines");
      for (const l of lines) if (words(String(l.text ?? "")) > 14) p.push(`speech bubble over 14 words: "${String(l.text).slice(0, 40)}"`);
      break;
    }
    case "battle": {
      for (const k of ["left", "right"] as const) { const s = sc[k] as Record<string, unknown> | undefined; if (!s?.side) p.push(`battle needs ${k}.side`); enumOk(s?.kind, UNIT_KINDS, "unit kind"); }
      enumOk(sc.terrain, TERRAINS, "terrain");
      if (sc.planes) enumOk((sc.planes as Record<string, unknown>).kind, PLANE_KINDS, "plane kind");
      break;
    }
    case "naval": enumOk(sc.kind, SHIP_KINDS, "ship kind"); if (!(sc.left as { side?: string })?.side || !(sc.right as { side?: string })?.side) p.push("naval needs left.side and right.side"); break;
    case "document": if (!sc.title) p.push("document without a title"); if (((sc.lines as unknown[]) ?? []).length > 4) p.push("document over 4 lines"); break;
    case "timeline": { const n = ((sc.events as unknown[]) ?? []).length; if (n < 2 || n > 7) p.push("timeline needs 2 to 7 events"); break; }
    case "versus": if (!(sc.left as { side?: string })?.side || !(sc.right as { side?: string })?.side) p.push("versus needs left.side and right.side"); break;
    case "tree": { const n = ((sc.nodes as unknown[]) ?? []).length; if (n < 2 || n > 12) p.push("tree needs 2 to 12 nodes"); break; }
    case "map": {
      if (sc.view !== undefined && !(Array.isArray(sc.view) && sc.view.length === 4 && sc.view.every((x) => typeof x === "number")) && !REGIONS.includes(String(sc.view))) p.push(`map view "${sc.view}" isn't a region or [w,s,e,n]`);
      for (const n of placesIn(sc)) if (!places.has(n)) p.push(`place "${n}" isn't in places`);
      for (const a of (sc.arrows as { path?: unknown[] }[]) ?? []) if ((a.path?.length ?? 0) < 2) p.push("an arrow needs 2 or more places");
      break;
    }
    case "end": if (!sc.title) p.push("end without a title"); break;
    default: p.push(`unknown scene type "${sc.type}"`);
  }
  return p;
}

export function parseEpisode(text: string): EpisodeData {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("No JSON object in the answer.");
  return JSON.parse(text.slice(start, end + 1)) as EpisodeData;
}

/** The script's gate, before any voice or render: length, shape, every name defined, scenes varied, no outside contacts. */
export function checkEpisode(ep: EpisodeData, o: { nextTitle?: string | null; countries?: Set<string> } = {}): Check[] {
  const shots = Array.isArray(ep?.shots) ? ep.shots : [];
  const total = shots.reduce((n, s) => n + words(String(s?.text ?? "")), 0);
  const sides = new Set((ep.sides ?? []).map((s) => s.id));
  const cast = new Set((ep.cast ?? []).map((c) => c.id));
  const places = new Set(Object.keys(ep.places ?? {}));
  const problems: string[] = [];
  shots.forEach((s, i) => {
    if (!s?.scene?.type) { problems.push(`shot ${i + 1}: no scene`); return; }
    for (const x of sceneProblems(s.scene, places)) problems.push(`shot ${i + 1}: ${x}`);
    for (const id of sidesIn(s.scene)) if (!sides.has(id)) problems.push(`shot ${i + 1}: side "${id}" isn't in sides`);
    for (const id of castIn(s.scene)) if (!cast.has(id)) problems.push(`shot ${i + 1}: person "${id}" isn't in cast`);
  });
  const badPlaces = Object.entries(ep.places ?? {}).filter(([, p]) => !(Math.abs(p?.lon) <= 180 && Math.abs(p?.lat) <= 90)).map(([n]) => n);
  const badSides = (ep.sides ?? []).filter((s) => !s.id || !s.name || !isHex(s.color)).map((s) => s.id || "?");
  const long = shots.map((s, i) => [i + 1, words(String(s?.text ?? ""))] as const).filter(([, n]) => n > MAX_SHOT_WORDS);
  const types = shots.map((s) => s?.scene?.type);
  let run = 1, worst = 1;
  for (let i = 1; i < types.length; i++) { run = types[i] === types[i - 1] ? run + 1 : 1; worst = Math.max(worst, run); }
  const kinds = new Set(types);
  const last = shots.at(-1);
  const outro = shots.slice(-3).map((s) => s?.text ?? "").join(" ");
  const checks = [
    check(`At least ${MIN_WORDS} words of narration for a ${MIN_SECONDS / 60} minute video (at most ${MAX_WORDS})`, total >= MIN_WORDS && total <= MAX_WORDS, `${total} words`),
    check(`${MIN_SHOTS} to ${MAX_SHOTS} shots`, shots.length >= MIN_SHOTS && shots.length <= MAX_SHOTS, `${shots.length} shots`),
    check(`No shot over ${MAX_SHOT_WORDS} words`, long.length === 0, long.length ? long.slice(0, 5).map(([i, n]) => `shot ${i}: ${n}`).join("; ") : undefined),
    check("Every scene is one the engine draws, with every side, person and place defined", problems.length === 0, problems.slice(0, 8).join("; ") || undefined),
    check("Sides have an id, a name and a colour; places have a real longitude and latitude", badSides.length === 0 && badPlaces.length === 0, [...badSides.map((s) => `side ${s}`), ...badPlaces.map((p) => `place ${p}`)].slice(0, 6).join("; ") || undefined),
    check("Varied pictures: at least 7 kinds of scene, maps and battles included, never more than 3 of a kind in a row", kinds.size >= 7 && kinds.has("map") && (kinds.has("battle") || kinds.has("naval")) && worst <= 3, `${kinds.size} kinds, longest run ${worst}`),
    check("Opens with a title shot in the first three and ends on an end card", types.slice(0, 3).includes("title") && last?.scene?.type === "end"),
    check("A title, a description and tags for YouTube", Boolean(ep.title?.trim()) && (ep.description?.trim().length ?? 0) >= 200 && (ep.tags?.length ?? 0) >= 5),
    ...contentChecks([ep.title, ep.description, ...shots.map((s) => s?.text), ...shots.map((s) => JSON.stringify(s?.scene ?? {}))]),
  ];
  if (o.countries) {
    const unknown = [...new Set(shots.flatMap((s) => ((s?.scene?.areas as { countries?: string[] }[] | undefined) ?? []).flatMap((a) => a.countries ?? [])))].filter((c) => !o.countries!.has(c));
    checks.push(check("Every country coloured on a map is on the world map (Natural Earth names)", unknown.length === 0, unknown.slice(0, 6).join(", ") || undefined));
  }
  if (o.nextTitle) checks.push(check(`The outro names the next episode ("${o.nextTitle}")`, outro.toLowerCase().includes(o.nextTitle.toLowerCase()) || JSON.stringify(last?.scene ?? {}).toLowerCase().includes(o.nextTitle.toLowerCase())));
  return checks;
}

export const failed = (checks: Check[]) => checks.filter((c) => !c.passed);
export const spokenWords = (ep: EpisodeData) => ep.shots.reduce((n, s) => n + words(s.text), 0);
