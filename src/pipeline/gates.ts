// The gates of the content pipeline (pipeline/README.md). Each stage's output
// must pass its gate before the next stage starts. These are plain checks on
// the stage's JSON (and on numbers measured by code), so a stage can't pass
// by saying it did: a number it cites has to be in the data, a slice with
// nothing new is found by counting, and so on.
//
// Every gate returns the list of checks with which ones failed; the runner
// (run.ts) feeds the failed ones back to Claude for the next try.
import { spokenText } from "../voice.ts";

export type Check = { name: string; passed: boolean; detail?: string };
export type GateResult = { passed: boolean; checks: Check[] };

export function gate(checks: Check[]): GateResult {
  return { passed: checks.length > 0 && checks.every((c) => c.passed), checks };
}

export const check = (name: string, passed: boolean, detail?: string): Check => (detail === undefined ? { name, passed } : { name, passed, detail });

/** The failed checks as lines for the next prompt. */
export function failuresText(g: GateResult | null): string {
  if (!g || g.passed) return "";
  const failed = g.checks.filter((c) => !c.passed);
  return ["Your last answer failed these checks. Fix every one:", ...failed.map((c) => `- ${c.name}${c.detail ? `: ${c.detail}` : ""}`)].join("\n");
}

export const REFERS_TO_OTHER_EPISODES = /\b(part\s*(\d+|one|two|three|four|five|six|i{1,3}|iv|v)\b|episode|last time|previously|as we saw|in the last (video|one|reel)|continued from|to be continued|see part|chapter\s*\d+|(?<![\w#])#\d+\b|(follow|stay tuned|come back) for (part |number |#)?\d+\b)/i;

// --- Stage 0: Diagnose --------------------------------------------------------

/** One post's numbers, as stage 0 gathers them (diagnose.ts). */
export type PostNumbers = { id: string; [metric: string]: number | string | null };
export type DiagnosisData = { posts: PostNumbers[]; median: Record<string, number | null> };
export type Diagnosis = {
  summary?: string;
  reasons?: { reason?: string; evidence?: { metric?: string; value?: number; post?: string }[]; fix?: string }[];
};

/** True when `cited` is `actual` give or take rounding (and the same number as a share or a percentage). */
export function sameNumber(cited: number, actual: number): boolean {
  const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.051, Math.abs(b) * 0.02);
  return close(cited, actual) || close(cited / 100, actual) || close(cited, actual * 100);
}

export function gateDiagnose(d: Diagnosis | null, data: DiagnosisData): GateResult {
  const reels = data.posts.filter((p) => p.views !== null && p.views !== undefined);
  const reasons = d?.reasons ?? [];
  const checks: Check[] = [
    check("There are posts with Insights to diagnose", reels.length > 0, reels.length ? undefined : "no post has Insights yet"),
    check("Exactly three reasons", reasons.length === 3, `got ${reasons.length}`),
  ];
  reasons.forEach((r, i) => {
    const n = i + 1;
    checks.push(check(`Reason ${n} says its number out loud`, /\d/.test(r.reason ?? ""), r.reason ? undefined : "no reason text"));
    const ev = r.evidence ?? [];
    checks.push(check(`Reason ${n} cites at least one number from the data`, ev.length > 0));
    for (const e of ev) {
      const metric = String(e.metric ?? "");
      const where = String(e.post ?? "");
      const row = where === "median" ? data.median : data.posts.find((p) => p.id === where);
      const actual = row ? row[metric] : undefined;
      const ok = typeof e.value === "number" && typeof actual === "number" && sameNumber(e.value, actual);
      checks.push(check(`Reason ${n}: ${metric} = ${e.value} (${where || "no post named"}) matches the data`, ok, ok ? undefined : row ? `the data says ${actual ?? "nothing"} for ${metric}` : `there's no post "${where}" in the data`));
    }
    checks.push(check(`Reason ${n} names the fix`, Boolean(r.fix?.trim())));
  });
  return gate(checks);
}

// --- Stage 1: Research --------------------------------------------------------

// Claude labels each Reel from fixed lists, so code can count the labels. It
// may always answer "unclear"; it may never answer anything else.
export const UNCLEAR = "unclear";
export const LABELS = {
  onFormat: ["yes", "no"],
  series: ["part-of-a-series", "stands-alone"],
  art: ["stick-figures", "other-drawn", "3d-render", "live-action", "screen-recording", "graphics"],
  lighting: ["dark", "bright"],
  opening: ["action", "face", "title-card", "blank", "graphic"],
  captions: ["word-by-word", "full-lines", "none"],
  captionPosition: ["top", "middle", "lower", "none"],
  people: ["0", "1", "2", "3+"],
  narrator: ["first-person", "second-person", "named-character", "third-person", "several-voices", "none"],
  firstLineSaysWhoAndWhere: ["yes", "no"],
  answered: ["at-the-end", "earlier", "never", "no-question"],
} as const;

export type ShotLabels = { camera?: string; people?: string; place?: string };
export type ReelLabels = {
  id?: string;
  onFormat?: string;
  /** Whether the caption, the cover, the frames or the words mark it as one part of a continuing series. */
  series?: string;
  premise?: string;
  art?: string;
  lighting?: string;
  coverText?: string;
  opening?: string;
  hookText?: string;
  captions?: string;
  captionPosition?: string;
  shots?: ShotLabels[];
  narrator?: string;
  firstLineSaysWhoAndWhere?: string;
  question?: string;
  answered?: string;
};

/** What code put in front of Claude for one Reel: frames from its video or only its cover, how many shot frames, and whether there was a transcript. */
export type Looked = { id: string; group: "winner" | "average"; sight: "frames" | "cover" | "none"; shotFrames: number; heard: boolean };

const oneOf = (v: unknown, choices: readonly string[]) => typeof v === "string" && (v === UNCLEAR || choices.includes(v));
const isText = (v: unknown) => typeof v === "string";

/** What is wrong with one Reel's labels, given what Claude could see and hear of it. */
export function labelProblems(l: ReelLabels, looked: Looked): string[] {
  const bad: string[] = [];
  const need = (field: keyof typeof LABELS, v: unknown) => {
    if (!oneOf(v, LABELS[field])) bad.push(`${field} must be one of ${[...LABELS[field], UNCLEAR].join(", ")}`);
  };
  need("onFormat", l.onFormat);
  need("series", l.series);
  if (!l.premise?.trim()) bad.push("premise is empty");
  if (looked.sight !== "none") {
    need("art", l.art);
    need("lighting", l.lighting);
  }
  if (looked.sight === "cover" && !isText(l.coverText)) bad.push(`coverText must be the cover's words or ""`);
  if (looked.sight === "frames") {
    need("opening", l.opening);
    need("captions", l.captions);
    need("captionPosition", l.captionPosition);
    if (!isText(l.hookText)) bad.push(`hookText must be the words on screen at 0.5 s or ""`);
    const shots = Array.isArray(l.shots) ? l.shots : [];
    if (shots.length !== looked.shotFrames) bad.push(`shots has ${shots.length} entries, the picture has ${looked.shotFrames} frames`);
    const wrong = shots.filter((x) => !oneOf(x?.camera, CAMERAS) || !oneOf(x?.people, LABELS.people) || !x?.place?.trim()).length;
    if (wrong) bad.push(`${wrong} shots need camera (${CAMERAS.join(", ")} or ${UNCLEAR}), people (${LABELS.people.join(", ")} or ${UNCLEAR}) and a place`);
  }
  if (looked.heard) {
    need("narrator", l.narrator);
    need("firstLineSaysWhoAndWhere", l.firstLineSaysWhoAndWhere);
    need("answered", l.answered);
    if (!isText(l.question)) bad.push(`question must be the Reel's question or ""`);
  }
  return bad;
}

/**
 * A pattern Claude proposed from half of the Reels, with how a separate
 * reader answered its yes/no question for the other half, Reel by Reel,
 * without being told which were winners.
 */
export type PatternTally = {
  pattern: string;
  question: string;
  /** Yes answers, and Reels with a yes or a no, among the Reels the pattern wasn't drawn from. */
  winnersYes: number;
  winnersAsked: number;
  averageYes: number;
  averageAsked: number;
  /** How many accounts the winners that show it come from. */
  winnerAccounts: number;
};

export const PATTERN_MIN_WINNERS = 3;
/** And they are at least this share of the winners it could be told for: what under half of the winners do isn't what winners do. */
export const PATTERN_MIN_SHARE = 0.5;
/** A yes or a no is needed for this many Reels in each group. */
export const PATTERN_MIN_ASKED = 5;
/** One creator's habit isn't a pattern: the winners that show it come from at least this many accounts. */
export const PATTERN_MIN_ACCOUNTS = 2;
/** Winners must show a pattern this much more often than average Reels (as a share, 0 to 1). */
export const PATTERN_MIN_GAP = 0.25;

/** Why a pattern isn't kept, or null when the Reels it wasn't drawn from back it. */
export function patternProblem(p: PatternTally): string | null {
  if (p.winnersAsked < PATTERN_MIN_ASKED || p.averageAsked < PATTERN_MIN_ASKED) return `it could be told for only ${p.winnersAsked} winners and ${p.averageAsked} average Reels (needs ${PATTERN_MIN_ASKED} of each)`;
  if (p.winnersYes < PATTERN_MIN_WINNERS) return `only ${p.winnersYes} of those winners show it (needs ${PATTERN_MIN_WINNERS})`;
  if (p.winnersYes / p.winnersAsked < PATTERN_MIN_SHARE - 1e-9) return "fewer than half of those winners show it";
  if ((p.winnerAccounts ?? 0) < PATTERN_MIN_ACCOUNTS) return "the winners that show it are all from one account";
  if (p.winnersYes / p.winnersAsked - p.averageYes / p.averageAsked < PATTERN_MIN_GAP - 1e-9) return "average Reels show it nearly as often";
  return null;
}

/**
 * A pattern is kept only when the Reels it wasn't drawn from back it: a yes
 * or no for 5+ Reels in each group, 3+ winners from 2+ accounts show it, they
 * are at least half of those winners, and winners show it at least 25 points
 * more often than average Reels.
 */
export function patternHolds(p: PatternTally): boolean {
  return patternProblem(p) === null;
}

export type ResearchGateInput = {
  format: string;
  /** Every account asked for, with why it couldn't be used (null when it could). */
  accounts: { username: string; problem: string | null }[];
  /** The Reels Claude was given to label. */
  looked: Looked[];
  /** Claude's labels; null when it wasn't asked because an earlier check had already failed. */
  labels: ReelLabels[] | null;
  /** Reels Instagram gave a video file for, and how many of those code could measure. */
  videosGiven: number;
  videosMeasured: number;
  /** Rules with enough Reels on both sides for a verdict. */
  verdicts: number;
  /** The patterns being kept. */
  patterns: PatternTally[];
};

/** One creator's habits aren't "what wins": winners must come from at least this many accounts. */
export const MIN_ACCOUNTS = 2;
export const MIN_LOOKED_PER_GROUP = 6;
export const MIN_VERDICTS = 5;

export function gateResearch(x: ResearchGateInput): GateResult {
  const name = `${x.format.charAt(0).toUpperCase()}${x.format.slice(1)}`;
  const usable = x.accounts.filter((a) => !a.problem);
  const unusable = x.accounts.filter((a) => a.problem);
  const byId = new Map((x.labels ?? []).filter((l) => l.id).map((l) => [l.id!, l]));
  // A Reel the reader says isn't the format (a skit, a repost) isn't one to compare.
  const onFormat = x.looked.filter((r) => byId.get(r.id)?.onFormat !== "no");
  const winners = onFormat.filter((r) => r.group === "winner").length;
  const average = onFormat.filter((r) => r.group === "average").length;
  const off = x.looked.length - onFormat.length;
  const known = new Set(x.looked.map((r) => r.id));
  const missing = x.looked.filter((r) => !byId.has(r.id)).map((r) => r.id);
  const added = (x.labels ?? []).filter((l) => !l.id || !known.has(l.id)).map((l) => l.id ?? "(no id)");
  const problems = x.looked.flatMap((r) => (byId.has(r.id) ? labelProblems(byId.get(r.id)!, r).map((p) => `${r.id}: ${p}`) : []));
  const weak = x.patterns.filter((p) => !patternHolds(p));
  const notAsked = x.labels === null ? "Claude wasn't asked: the checks above come first" : undefined;
  return gate([
    check(`${name}: at least ${MIN_ACCOUNTS} accounts could be studied`, usable.length >= MIN_ACCOUNTS, `${usable.length} of ${x.accounts.length}${unusable.length ? `. ${unusable.map((a) => `@${a.username}: ${a.problem}`).join("; ")}` : ""}`),
    check(`${name}: at least ${MIN_LOOKED_PER_GROUP} winners and ${MIN_LOOKED_PER_GROUP} average Reels to compare`, winners >= MIN_LOOKED_PER_GROUP && average >= MIN_LOOKED_PER_GROUP, `${winners} winners, ${average} average${off ? `; ${off} more ${off === 1 ? "wasn't a" : "weren't"} ${x.format} ${off === 1 ? "Reel" : "Reels"}` : ""}`),
    check(`${name}: the videos Instagram gave were measured`, x.videosGiven === 0 || x.videosMeasured * 2 >= x.videosGiven, x.videosGiven === 0 ? "Instagram gave no video files, so only covers and captions were studied" : `${x.videosMeasured} of ${x.videosGiven}`),
    check(`${name}: every Reel was labelled, and none was added`, x.labels !== null && x.looked.length > 0 && missing.length === 0 && added.length === 0, notAsked ?? (missing.length ? `not labelled: ${missing.slice(0, 8).join(", ")}` : added.length ? `not among the Reels given: ${added.slice(0, 5).join(", ")}` : undefined)),
    check(`${name}: every label is one of its choices`, x.labels !== null && x.looked.length > 0 && problems.length === 0, notAsked ?? (problems.length ? problems.slice(0, 8).join("; ") : undefined)),
    check(`${name}: at least ${MIN_VERDICTS} of our rules have enough Reels behind them for a verdict`, x.verdicts >= MIN_VERDICTS, `${x.verdicts} rules`),
    check(
      `${name}: every pattern kept is shown by ${PATTERN_MIN_WINNERS}+ winners it wasn't drawn from, at least half of them, in ${PATTERN_MIN_ACCOUNTS}+ accounts, and clearly more often than by average Reels`,
      weak.length === 0,
      weak.length ? weak.map((p) => `"${p.pattern.slice(0, 50)}": ${p.winnersYes} of ${p.winnersAsked} winners, ${p.averageYes} of ${p.averageAsked} average, ${patternProblem(p)}`).join("; ") : `${x.patterns.length} kept`,
    ),
  ]);
}

// --- Stage 2: Ideas -----------------------------------------------------------

export type Ideas = { pitches?: { id?: number; sentence?: string; answer?: string; news?: number[]; hook?: number; shareable?: number; standalone?: number; different?: number }[]; finalists?: number[] };
/** For each finalist id, what the cold readers said: true = they want the next sentence. */
export type ColdReads = Record<number, boolean[]>;

export const isOneSentence = (s: string) => s.trim().length > 0 && s.trim().split(/(?<=[.!?])\s+(?=[A-Z"'])/).length === 1;

export function gateIdeas(x: Ideas | null, cold: ColdReads): GateResult {
  const pitches = x?.pitches ?? [];
  const score = (p: (typeof pitches)[number]) => (["hook", "shareable", "standalone", "different"] as const).map((k) => p[k]);
  const total = (p: (typeof pitches)[number]) => score(p).reduce<number>((a, b) => a + (b ?? 0), 0);
  const finalists = x?.finalists ?? [];
  const top = [...pitches].sort((a, b) => total(b) - total(a)).slice(0, 3);
  const cutoff = top.length ? total(top[top.length - 1]!) : Infinity;
  const checks: Check[] = [
    check("Exactly 20 pitches", pitches.length === 20, `got ${pitches.length}`),
    check("Every pitch scored 1 to 5 on hook, shareable, standalone and different", pitches.every((p) => score(p).every((v) => Number.isInteger(v) && v! >= 1 && v! <= 5))),
    check("Three finalists kept", new Set(finalists).size === 3, `got ${finalists.length}`),
  ];
  for (const id of finalists) {
    const p = pitches.find((q) => q.id === id);
    const s = p?.sentence ?? "";
    checks.push(check(`Finalist ${id} is one of the top 3 scores`, Boolean(p) && total(p!) >= cutoff, p ? `total ${total(p)}, the top 3 need ${cutoff}` : "no pitch with that id"));
    // The sentence goes into the detail, so a retry sees exactly what to fix.
    checks.push(check(`Finalist ${id} is one sentence (no full stop, "!" or "?" before its last word)`, isOneSentence(s), isOneSentence(s) ? undefined : `"${s.slice(0, 160)}"`));
    checks.push(check(`Finalist ${id} doesn't lean on another episode`, !REFERS_TO_OTHER_EPISODES.test(s)));
    const reads = cold[id] ?? [];
    const yes = reads.filter(Boolean).length;
    checks.push(check(`Finalist ${id} passes the cold one-sentence test`, reads.length >= 3 && yes >= 2, `${yes} of ${reads.length} cold readers wanted the next sentence`));
  }
  return gate(checks);
}

// --- Stage 3: The first 3 seconds ---------------------------------------------

export type Shot = { start?: number; end?: number; place?: string; camera?: string; visual?: string; kind?: string; onScreenText?: string; textAt?: number; audio?: string; line?: string; onScreen?: string; sound?: string; pause?: boolean };
export type Opening = { intendedHook?: string; shots?: Shot[] };

/**
 * Sound effects and pauses (Thomas, 2026-11-20, on the YouTube explainer: "voice
 * pacing rules ... and a sound effect section ... so they are not under or over
 * used or used inappropriately"). That Reel had an effect on all 12 shots,
 * including "upbeat music starts" and a "wobbly sting" on serious news.
 */
export const MAX_SFX = 4;
export const MAX_PAUSES = 3;
/** Kinds of sound that never fit our Reels: music (we have none we own), jokes, alarms, crowds. */
export const BANNED_SFX = /\b(music|song|melody|jingle|boing|wobbl\w*|cartoon|slide whistle|record scratch|laugh\w*|applause|cheer\w*|crowd|siren|alarm|explosion|gunshot|scream\w*|fart|honk)\b/i;
const isCue = (sound?: string) => Boolean(sound?.trim()) && !/^(none|silence|no sound|-)\b/i.test(sound!.trim());
/** The shots (0-based) whose sound cue is played: real cues, banned kinds dropped, never two shots in a row, MAX_SFX at most. */
export function soundCues(shots: Pick<Shot, "sound">[]): number[] {
  const out: number[] = [];
  shots.forEach((s, i) => {
    if (!isCue(s.sound) || BANNED_SFX.test(s.sound!) || out.length >= MAX_SFX || out.at(-1) === i - 1) return;
    out.push(i);
  });
  return out;
}
/** Stage 4's checks on a narrated script's sound effects and pauses. */
export function soundChecks(shots: Pick<Shot, "sound" | "pause">[]): Check[] {
  const cued = shots.map((s, i) => (isCue(s.sound) ? i : -1)).filter((i) => i >= 0);
  const banned = shots.map((s) => (isCue(s.sound) ? s.sound!.match(BANNED_SFX)?.[0] : undefined)).find(Boolean);
  const rows = cued.filter((i, k) => k > 0 && cued[k - 1] === i - 1).map((i) => i + 1);
  const pauses = shots.filter((s) => s.pause === true).length;
  return [
    check(`Sound effects: ${MAX_SFX} at most, never two shots in a row`, cued.length <= MAX_SFX && rows.length === 0, cued.length > MAX_SFX ? `${cued.length} shots have one` : rows.length ? `shots ${rows.map((n) => `${n - 1} and ${n}`).join(", ")} both have one` : undefined),
    check("Sound effects fit (no music, joke sounds, alarms or crowds)", !banned, banned ? `says "${banned}"` : undefined),
    check(`${MAX_PAUSES} pauses at most, never in the first shot`, pauses <= MAX_PAUSES && shots[0]?.pause !== true, pauses > MAX_PAUSES ? `${pauses} pauses` : shots[0]?.pause ? "the first shot pauses" : undefined),
  ];
}
/** Cold sound-off viewers: did each give a reason to keep watching that matches the intended hook? */
export type SoundOffReads = boolean[];

/** Reading speed for on-screen text, words a second. */
export const READ_WPS = 4;
// The frame itself being a card or a blank, not words that happen to appear
// in a scene ("an empty lot", "a black cat").
const TITLE_LIKE = /\b(title (card|screen|frame|slide)|(black|blank|empty) (screen|frame)|logo (card|screen|reveal|sting)|intro (card|screen)|fades? in from black|opens on black)\b/i;

/** "no title card", "not black", "without a logo": a shot that says what it isn't. */
export const withoutNegations = (s: string) => s.replace(/\b(no|not|never|without|isn't|is not)\s+(an?\s+|the\s+)?[\w-]+(\s+(card|frame|screen))?/gi, " ");

/** A spoken line may run at most this many words a second. */
export const MAX_SPOKEN_WPS = 3;
const wordCount = (t: string) => spokenText(t).split(/\s+/).filter(Boolean).length;

export function gateOpening(o: Opening | null, soundOff: SoundOffReads, learned: Check[] = [], narrated = false): GateResult {
  const shots = o?.shots ?? [];
  // In a narrated format each shot's audio becomes its spoken line, which stage 4 keeps as is.
  const rushed = narrated ? shots.filter((x) => x.audio?.trim() && wordCount(x.audio) / Math.max(0.01, (x.end ?? 0) - (x.start ?? 0)) > MAX_SPOKEN_WPS) : [];
  const first = shots[0];
  const words = (first?.onScreenText ?? "").trim().split(/\s+/).filter(Boolean).length;
  const textAt = typeof first?.textAt === "number" ? first.textAt : first?.onScreenText ? (first.start ?? 0) : Infinity;
  const readBy = textAt + words / READ_WPS;
  const yes = soundOff.filter(Boolean).length;
  return gate([
    check("The opening has shots", shots.length > 0),
    check("The first shot starts at 0 s", first?.start === 0),
    check("No title card, black or blank frame first", Boolean(first) && first!.kind !== "title" && !TITLE_LIKE.test(withoutNegations(first!.visual ?? "")), first?.visual),
    check("Starts mid-action", first?.kind === "action" && Boolean(first.visual?.trim())),
    check("The hook is on screen by 0.5 s", textAt <= 0.5, Number.isFinite(textAt) ? `appears at ${textAt} s` : "no on-screen text in the first shot"),
    check("The hook can be read by 1.5 s", words > 0 && readBy <= 1.5, `${words} words, read by ${Number.isFinite(readBy) ? readBy.toFixed(2) : "never"} s`),
    check("The opening covers the first 3 seconds", shots.length > 0 && Math.max(...shots.map((s) => s.end ?? 0)) >= 3),
    ...(narrated ? [check(`Every line can be said in its shot (${MAX_SPOKEN_WPS} words a second at most)`, rushed.length === 0, rushed.length ? rushed.map((x) => `shot at ${x.start} s: ${wordCount(x.audio!)} words in ${((x.end ?? 0) - (x.start ?? 0)).toFixed(1)} s`).join("; ") : undefined)] : []),
    check("Sound-off viewers know why to keep watching", soundOff.length >= 3 && yes >= 2, `${yes} of ${soundOff.length}`),
    ...learned,
  ]);
}

// --- Stage 4: Script ----------------------------------------------------------

export type Script = { shots?: Shot[]; payoff?: string; nextHook?: string; caption?: string };
/** Problems the separate review found (grammar, physics, timing, contradictions). */
export type ScriptReview = { problems: string[] };

export const SLICE_SECONDS = 3;
/** Speaking speed for a narrated line, words a second. */
export const SPOKEN_WPS = 2.6;

/** The 3-second slices with nothing new to see or hear (start times). */
export function emptySlices(shots: Shot[], length: number): number[] {
  const events: number[] = [];
  let lastText = "";
  for (const s of shots) {
    const t = s.start ?? 0;
    events.push(t); // a new shot is something new to see
    if (s.line?.trim()) {
      // A spoken line keeps changing the word-by-word caption while it's heard
      // (about 2.6 words a second), so each second of speech is something new.
      const words = s.line.trim().split(/\s+/).length;
      const until = Math.min(s.end ?? t, t + words / SPOKEN_WPS);
      for (let x = t; x < until; x += 1) events.push(x);
    }
    if (s.onScreenText?.trim() && s.onScreenText !== lastText) events.push(typeof s.textAt === "number" ? s.textAt : t);
    if (s.sound?.trim()) events.push(t);
    lastText = s.onScreenText ?? "";
  }
  const empty: number[] = [];
  for (let a = 0; a < length - 0.01; a += SLICE_SECONDS) {
    const b = Math.min(a + SLICE_SECONDS, length);
    // A last sliver under 1.5 s is the end card's tail, not a slice to fill.
    if (b - a < 1.5 && a > 0) break;
    if (!events.some((e) => e >= a && e < b)) empty.push(a);
  }
  return empty;
}

/**
 * The caption as Instagram shows it: the hook alone on the first line. Hashtags
 * left at the end of the first line move to their own line, and a first line
 * over 125 characters gives its first sentence as the hook (calorie ad, test
 * run 44847887000: one 225-character line with the hashtags on it).
 */
export const HOOK_CHARS = 125;
export function captionLines(caption: string): string[] {
  let lines = caption.trim().split("\n");
  const tags = lines[0]!.match(/(?:\s+#[\p{L}\p{N}_]+)+\s*$/u);
  if (tags && tags.index! > 0) lines = [lines[0]!.slice(0, tags.index).trim(), tags[0].trim(), ...lines.slice(1)];
  const first = lines[0]!.trim();
  if (first.length > HOOK_CHARS) {
    const m = first.match(new RegExp(`^(.{10,${HOOK_CHARS}}?[.!?])\\s+(.+)$`));
    if (m) lines = [m[1]!, m[2]!, ...lines.slice(1)];
  }
  return lines;
}

/**
 * `seconds`: the script's length (30 to 60 s; a series part 60 to 120 s, Thomas 2026-11-23). `allow`: words the
 * standalone check skips (a series part's outro, "Part 3 tomorrow!", which its own check places).
 */
export function gateScript(s: Script | null, opening: Opening | null, review: ScriptReview | null, learned: Check[] = [], opts: { seconds?: readonly [number, number]; allow?: RegExp } = {}): GateResult {
  const [minS, maxS] = opts.seconds ?? [30, 60];
  const shots = [...(s?.shots ?? [])].sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  const length = shots.length ? Math.max(...shots.map((x) => x.end ?? 0)) : 0;
  const gaps = shots.slice(1).filter((x, i) => Math.abs((x.start ?? 0) - (shots[i]!.end ?? 0)) > 0.05).length;
  const empty = emptySlices(shots, length);
  const unshown = shots.filter((x) => x.line?.trim() && !x.onScreen?.trim());
  const rushed = shots.filter((x) => x.line?.trim() && wordCount(x.line) / Math.max(0.01, (x.end ?? 0) - (x.start ?? 0)) > MAX_SPOKEN_WPS);
  const said = [...shots.flatMap((x) => [x.line, x.onScreenText, x.visual]), s?.payoff, s?.nextHook, s?.caption].filter(Boolean).join(" \n");
  const text = opts.allow ? said.replace(new RegExp(opts.allow.source, opts.allow.flags.includes("g") ? opts.allow.flags : `${opts.allow.flags}g`), " ") : said;
  const openingFirst = opening?.shots?.[0];
  const hook = s?.caption?.trim() ? captionLines(s.caption)[0]!.trim() : "";
  return gate([
    check(`${minS} to ${maxS} seconds long`, length >= minS && length <= maxS, `${length.toFixed(1)} s`),
    check("Shots run in order with no gaps", shots.length > 0 && (shots[0]!.start ?? 0) === 0 && gaps === 0, gaps ? `${gaps} gaps` : undefined),
    check("Opens with the opening that passed stage 3", Boolean(openingFirst) && shots[0]?.visual === openingFirst!.visual && shots[0]?.onScreenText === openingFirst!.onScreenText),
    check("Something new in every 3-second slice", empty.length === 0, empty.length ? `nothing new at ${empty.map((t) => `${t}-${t + SLICE_SECONDS} s`).join(", ")}` : undefined),
    check(`Every line can be said in its shot (${MAX_SPOKEN_WPS} words a second at most)`, rushed.length === 0, rushed.length ? rushed.map((x) => `shot at ${x.start} s: ${wordCount(x.line!)} words in ${((x.end ?? 0) - (x.start ?? 0)).toFixed(1)} s`).join("; ") : undefined),
    check("Every spoken claim is visible on screen", unshown.length === 0, unshown.length ? unshown.map((x) => `"${(x.line ?? "").slice(0, 50)}" at ${x.start} s`).join("; ") : undefined),
    check("Stands alone (no other episodes)", !REFERS_TO_OTHER_EPISODES.test(text), text.match(REFERS_TO_OTHER_EPISODES)?.[0] ? `says "${text.match(REFERS_TO_OTHER_EPISODES)![0]}"` : undefined),
    check("Has its own payoff", Boolean(s?.payoff?.trim())),
    check("Leaves a reason to watch the next", Boolean(s?.nextHook?.trim())),
    check(`The caption opens with a hook of ${HOOK_CHARS} characters or less`, hook.length <= HOOK_CHARS, hook.length > HOOK_CHARS ? `${hook.length} characters` : undefined),
    check("Review: grammar, physics, timing and consistency", review !== null && review.problems.length === 0, review ? review.problems.join("; ") || undefined : "not reviewed"),
    ...learned,
  ]);
}

/** Cold retellings: did each viewer get the story right without being confused? */
export type RetellReads = boolean[];
export const MIN_SHOTS = 8;
export const MAX_SHOTS = 14;

/**
 * Can a stranger follow it? Thomas called the first test Reel incoherent
 * (2026-11-18): four places, two twists, no voice for the first shots.
 */
/** The camera each shot is drawn from (stage 4 names one; stage 5 frames the drawing by it). */
export const CAMERAS = ["wide", "medium", "close-up", "over-the-shoulder", "low angle", "high angle", "insert"] as const;
const cameraOf = (s: Shot) => CAMERAS.find((c) => (s.camera ?? "").toLowerCase().includes(c)) ?? null;

/** Every shot names a camera, neighbours differ, and at least 3 kinds are used: no Reel of one figure against one wall. */
export function cameraCheck(shots: Shot[]): Check {
  const cams = shots.map(cameraOf);
  const unnamed = cams.filter((c) => !c).length;
  const repeats = cams.flatMap((c, i) => (i > 0 && c && c === cams[i - 1] ? [i + 1] : []));
  const kinds = new Set(cams.filter(Boolean)).size;
  return check(
    "The camera changes (every shot names one, no two in a row the same, 3+ kinds)",
    unnamed === 0 && repeats.length === 0 && kinds >= 3,
    unnamed ? `${unnamed} shots don't name a camera from: ${CAMERAS.join(", ")}` : repeats.length ? `shot ${repeats.join(", ")} repeats the camera before it` : `${kinds} kinds`,
  );
}

export function clarityChecks(shots: Shot[], retell: RetellReads | null, notes: string[] = [], narrated = true, range: readonly [number, number] = [MIN_SHOTS, MAX_SHOTS]): Check[] {
  const [lo, hi] = range;
  const places = new Set(shots.map((s) => (s.place ?? "").toLowerCase().replace(/^(the|a|an)\s+/, "").trim()).filter(Boolean));
  const unnamed = shots.filter((s) => !s.place?.trim()).length;
  const voiced = shots.filter((s) => s.line?.trim()).length;
  const right = (retell ?? []).filter(Boolean).length;
  return [
    check(`${lo} to ${hi} shots`, shots.length >= lo && shots.length <= hi, `${shots.length} shots`),
    check("One or two places", unnamed === 0 && places.size >= 1 && places.size <= 2, unnamed ? `${unnamed} shots don't name their place` : `${places.size}: ${[...places].join(", ")}`),
    // A satisfying video has no narrator; the others are told by the voice.
    ...(narrated
      ? [
          check("The voice starts in the first shot", Boolean(shots[0]?.line?.trim())),
          check("The voice tells the story (a line in at least 3 of 4 shots)", shots.length > 0 && voiced / shots.length >= 0.75, `${voiced} of ${shots.length}`),
        ]
      : []),
    cameraCheck(shots),
    check("Cold viewers retell the story right (2 of 3)", retell !== null && right >= 2, retell === null ? "not read" : `${right} of ${retell.length}${notes.length ? `. What the viewers who didn't get it said: ${notes.map((n) => `"${n}"`).join(" ")}` : ""}`),
  ];
}

// --- Stage 5: Production ------------------------------------------------------

export const PRODUCTION_AXES = ["art", "readability", "voice", "sound"] as const;
export type ProductionJudgement = { seen?: { ours?: string; benchmark?: string }; ours?: Partial<Record<(typeof PRODUCTION_AXES)[number], number>>; benchmark?: Partial<Record<(typeof PRODUCTION_AXES)[number], number>>; fixFirst?: string };

/**
 * Stage 5 is graded on our own rubric (the levels in 5-production.md's
 * prompt), not against other accounts' Reels (Thomas, 2026-11-20: "grade
 * stuff according to our rubric, not what other people do in their
 * content"). Every axis must score at least RUBRIC_MIN of 5: 3 is "readable
 * but uneven", 2 is "several frames hard to read or broken". The scores go
 * on the History either way.
 */
export const RUBRIC_MIN = 3;

export function gateProduction(j: ProductionJudgement | null, frames: { ours: number }, learned: Check[] = [], min = RUBRIC_MIN, opts: { voiced?: boolean } = {}): GateResult {
  // A Reel with no narrator by design (satisfying) isn't scored on voice.
  const axes = PRODUCTION_AXES.filter((a) => a !== "voice" || opts.voiced !== false);
  return gate([
    check("Our key frames are there", frames.ours >= 3, `${frames.ours} frames`),
    ...axes.map((a) => {
      const o = j?.ours?.[a];
      return check(`${a[0]!.toUpperCase()}${a.slice(1)} scores at least ${min} of 5 on our rubric`, typeof o === "number" && o >= min, `${o ?? "?"} of 5`);
    }),
    ...learned,
  ]);
}

// --- Stage 6: Pre-publish -----------------------------------------------------

export type MediaFacts = { width: number; height: number; videoCodec: string; audioCodec: string | null; fps: number; seconds: number; lufs: number | null; truePeak: number | null };
export type TextBox = { text: string; x: number; y: number; w: number; h: number };
export type Packaging = {
  coverAt: number | null;
  coverText: string | null;
  caption: string;
  keywords: string[];
  /**
   * Every sound and picture in the video and where it's from. Reels posted
   * through the API can't use Instagram's music library, so music must be
   * our own or royalty-free with a license that allows commercial use.
   */
  assets?: { name: string; kind: "music" | "sfx" | "voice" | "art" | "footage"; source: string; license: string }[];
};

/** Where Instagram's buttons, caption and header cover a 1080x1920 Reel. */
export const SAFE = { top: 220, bottom: 420, right: 140, left: 60 } as const;
/**
 * Every Reel ends on the company's end card: the logo, the name and the
 * website, for this many seconds after the last shot (Thomas, 2026-11-20:
 * "for every outro it displays my company logo and website domain every time
 * as the final slide").
 */
export const END_CARD = 2.2;
/**
 * A satisfying physics Reel's shots, in seconds, before the end card (the eval, 2026-12-24: the median viewer left
 * after 7 to 11 s of 35, so most never saw the finish). Not shorter: the slow pistons need about 26 s to reach 200.
 */
export const SATISFYING_SECONDS = [20, 28] as const;
export const CTA = /\b(follow|link in (the )?bio|comment|save this|share this|send this|tap|visit|try it|watch (the )?next)\b/i;

export function gatePrepublish(m: MediaFacts, boxes: TextBox[], p: Packaging, learned: Check[] = [], seconds: readonly [number, number] = [30, 60]): GateResult {
  const outside = boxes.filter((b) => b.y < SAFE.top || b.y + b.h > m.height - SAFE.bottom || b.x < SAFE.left || b.x + b.w > m.width - SAFE.right);
  const firstLine = p.caption.split("\n")[0]!.trim();
  const caption = p.caption.toLowerCase();
  const kw = p.keywords.filter((k) => caption.includes(k.toLowerCase().replace(/^#/, "")));
  return gate([
    check("1080x1920 (9:16)", m.width === 1080 && m.height === 1920, `${m.width}x${m.height}`),
    check("H.264 video with AAC audio", m.videoCodec === "h264" && m.audioCodec === "aac", `${m.videoCodec} / ${m.audioCodec ?? "no audio"}`),
    check("24 to 60 fps", m.fps >= 23.9 && m.fps <= 60, `${m.fps} fps`),
    check(`${seconds[0]} to ${seconds[1]} seconds, plus the end card`, m.seconds >= seconds[0] && m.seconds <= seconds[1] + END_CARD + 0.1, `${m.seconds.toFixed(1)} s`),
    check("Loudness about -14 LUFS (-16 to -12)", m.lufs !== null && m.lufs >= -16 && m.lufs <= -12, m.lufs === null ? "not measured" : `${m.lufs.toFixed(1)} LUFS`),
    check("True peak at or below -1 dBTP", m.truePeak !== null && m.truePeak <= -1, m.truePeak === null ? "not measured" : `${m.truePeak.toFixed(1)} dBTP`),
    check("No text where Instagram's buttons and caption sit", outside.length === 0, outside.length ? outside.map((b) => `"${b.text.slice(0, 30)}"`).join(", ") : undefined),
    check("A cover frame with readable text", p.coverAt !== null && Boolean(p.coverText?.trim())),
    check("The caption's first line is the hook, 125 characters or less", firstLine.length > 0 && firstLine.length <= 125, `${firstLine.length} characters`),
    check("3 to 5 keywords in the caption", kw.length >= 3 && kw.length <= 5, `${kw.length} found`),
    check("A call to action", CTA.test(p.caption)),
    check(
      "Every sound and picture has a source and a license we can use commercially",
      (p.assets ?? []).length > 0 && (p.assets ?? []).every((a) => a.source.trim() && a.license.trim() && !/\b(unknown|instagram (music|library|audio)|copyright(ed)?|all rights reserved)\b/i.test(a.license)),
      (p.assets ?? []).length === 0 ? "no asset list" : (p.assets ?? []).filter((a) => !a.source.trim() || !a.license.trim() || /unknown|instagram|copyright|all rights/i.test(a.license)).map((a) => a.name).join(", ") || undefined,
    ),
    ...learned,
  ]);
}

/**
 * What an automatic post may say (security check, 2026-11-21). Since Thomas
 * lifted his approval, no person reads a Reel before it goes out, and its words
 * are partly shaped by text other people wrote (news articles, other creators'
 * captions). So code, not a prompt, refuses a link, a web address, an @handle,
 * an email, a phone number or a "DM us/me" anywhere in the caption, the cover,
 * the on-screen text or the narration, apart from the company's own site and
 * accounts. A Reel that fails it doesn't post that slot.
 */
const CONTACT: { what: string; re: RegExp }[] = [
  { what: "a link", re: /\b(https?:\/\/|www\.)\S+/i },
  { what: "a web address", re: /\b[a-z0-9][a-z0-9-]*\.(com|net|org|io|ai|co|app|xyz|me|info|biz|ly|gg|tv|us|link|site|online|shop|store|dev)\b(\/\S*)?/i },
  { what: "an email address", re: /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i },
  { what: "an @handle", re: /(^|[^a-z0-9._])@[a-z0-9._]{2,30}/i },
  { what: "a phone number", re: /(\+?\d{1,2}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/ },
  { what: "a DM ask", re: /\b(dm|direct message|message|text|whatsapp|telegram)\s+(us|me)\b/i },
];
/** The company's own site and accounts, which posts may name. */
const OURS = /\b(https?:\/\/)?(www\.)?wright-ai-solutions\.com(\/\S*)?|@wright_?ai_?solutions(_?llc)?\b/gi;

/** Every outside link, address, handle, email, phone number or DM ask in these texts. */
export function outsideContacts(texts: (string | null | undefined)[]): string[] {
  const found: string[] = [];
  for (const raw of texts) {
    const t = (raw ?? "").replace(OURS, " ");
    for (const c of CONTACT) {
      const m = t.match(c.re);
      if (m) found.push(`${c.what}: "${m[0].trim().slice(0, 40)}"`);
    }
  }
  return [...new Set(found)];
}

export function contentChecks(texts: (string | null | undefined)[]): Check[] {
  const found = outsideContacts(texts);
  return [check("No outside links, web addresses, @handles, emails, phone numbers or DM asks", found.length === 0, found.slice(0, 4).join("; ") || undefined)];
}

// --- Stage 7: Test small ------------------------------------------------------

export type Variant = { id: string; postedAt: string; durationSeconds: number; reach: number | null; skipRate: number | null; avgWatchSeconds: number | null; shares: number | null };
export type VariantScore = { id: string; hold3s: number; watchPct: number; sharesPerReach: number; rank: number };

export const TEST_HOURS = 48;
export const MIN_REACH = 100;

export function scoreVariants(vs: Variant[]): VariantScore[] {
  const base = vs.map((v) => ({
    id: v.id,
    hold3s: 1 - (v.skipRate ?? 1),
    watchPct: v.avgWatchSeconds && v.durationSeconds ? v.avgWatchSeconds / v.durationSeconds : 0,
    sharesPerReach: v.reach ? (v.shares ?? 0) / v.reach : 0,
  }));
  // Rank on each of the three (1 = best), the winner has the lowest sum; ties go to 3-second hold.
  const rankBy = (k: "hold3s" | "watchPct" | "sharesPerReach") => {
    const sorted = [...base].sort((a, b) => b[k] - a[k]);
    return new Map(base.map((x) => [x.id, sorted.findIndex((y) => y[k] === x[k]) + 1]));
  };
  const r = [rankBy("hold3s"), rankBy("watchPct"), rankBy("sharesPerReach")];
  return base
    .map((x) => ({ ...x, rank: r.reduce((s, m) => s + m.get(x.id)!, 0) }))
    .sort((a, b) => a.rank - b.rank || b.hold3s - a.hold3s);
}

/** How long a test may wait for enough reach before it's called too small. */
export const MAX_TEST_DAYS = 7;

export function gateTest(vs: Variant[], now: Date): GateResult & { winner: VariantScore | null; tooSmall: boolean } {
  const old = vs.filter((v) => now.getTime() - Date.parse(v.postedAt) >= TEST_HOURS * 3_600_000);
  const reached = vs.filter((v) => (v.reach ?? 0) >= MIN_REACH);
  const measured = vs.filter((v) => v.skipRate !== null && v.avgWatchSeconds !== null);
  const g = gate([
    check("2 or 3 versions", vs.length >= 2 && vs.length <= 3, `${vs.length}`),
    check(`Every version has been up ${TEST_HOURS} hours`, old.length === vs.length, `${old.length} of ${vs.length}`),
    check(`Every version reached at least ${MIN_REACH} accounts`, reached.length === vs.length, vs.map((v) => `${v.id}: ${v.reach ?? 0}`).join(", ")),
    check("3-second hold and watch time are in for every version", measured.length === vs.length),
  ]);
  // The stop rule: a week on, still under the minimum reach, the test is over
  // and too small to pick from; stage 8 logs that instead of waiting forever.
  const allWeekOld = vs.length > 0 && vs.every((v) => now.getTime() - Date.parse(v.postedAt) >= MAX_TEST_DAYS * 86_400_000);
  return { ...g, winner: g.passed ? scoreVariants(vs)[0]! : null, tooSmall: !g.passed && allWeekOld && reached.length < vs.length };
}

/**
 * Double down only when the winner beats where we started (stage 0's
 * medians) on at least two of 3-second hold, watch % and shares per reach;
 * otherwise drop the idea. Stage 8's decision must agree.
 */
export function decideNext(winner: VariantScore | null, baseline: { hold3s: number | null; watchPct: number | null; sharesPerReach: number | null }): "double_down" | "drop" {
  if (!winner) return "drop";
  const beats = [
    baseline.hold3s === null || winner.hold3s > baseline.hold3s,
    baseline.watchPct === null || winner.watchPct > baseline.watchPct,
    baseline.sharesPerReach === null || winner.sharesPerReach > baseline.sharesPerReach,
  ].filter(Boolean).length;
  return beats >= 2 ? "double_down" : "drop";
}

// --- Stage 8: Learn -----------------------------------------------------------

export type Learning = { lessons?: { lesson?: string; stage?: number; check?: string }[]; patterns?: { pattern?: string; change?: string; numbers?: string }[]; decision?: string; why?: string };

export function gateLearn(l: Learning | null, resultsLogged: boolean, expected?: "double_down" | "drop"): GateResult {
  const lessons = l?.lessons ?? [];
  return gate([
    ...(expected ? [check("The decision follows the numbers (beat where we started on 2 of 3, or drop)", l?.decision === expected, `the numbers say ${expected.replace("_", " ")}`)] : []),
    check("The test results are logged", resultsLogged),
    check("At least one lesson", lessons.length > 0),
    ...lessons.map((x, i) => check(`Lesson ${i + 1} becomes a check for stage 3, 4, 5 or 6`, [3, 4, 5, 6].includes(x.stage ?? 0) && Boolean(x.check?.trim()) && Boolean(x.lesson?.trim()))),
    check("The patterns list is updated", (l?.patterns ?? []).some((p) => ["added", "confirmed", "dropped"].includes(p.change ?? "") && Boolean(p.pattern?.trim()))),
    check("Double down or drop, with why", ["double_down", "drop"].includes(l?.decision ?? "") && Boolean(l?.why?.trim())),
  ]);
}

// --- Posting -------------------------------------------------------------------

/**
 * Thomas lifted the approval gate for the pipeline's own Reels (2026-11-21:
 * "I want the AI to post 5 times a day with variety of content. It can start
 * doing so without my approval. I am lifting that gate."). A pipeline Reel
 * goes out on its own as a normal Reel, but only when every stage-6 check
 * passed and the specialist isn't paused (the pause on the Vault page stops it).
 */
export function mayAutoPost(v: { prepublish: GateResult | null; paused: boolean }): { ok: boolean; why: string } {
  if (v.paused) return { ok: false, why: "the specialist is paused" };
  if (!v.prepublish) return { ok: false, why: "the pre-publish checks haven't run" };
  if (!v.prepublish.passed) return { ok: false, why: `pre-publish checks failed: ${v.prepublish.checks.filter((c) => !c.passed).map((c) => c.name).join("; ")}` };
  return { ok: true, why: "every pre-publish check passed" };
}

// --- Fresh hooks (the eval, 2026-12-24) ---------------------------------------
// The account used "Can 1 ball really become 200?" or close to it 41 times, and Instagram recommends less from
// accounts that post near-identical Reels. A hook (the caption's first line, the cover, the opening's words on
// screen) may not repeat one posted in the last HOOK_MEMORY_DAYS days. "Repeat" is measured on the words that carry
// meaning: numbers count as one word, "one" is a number, plurals and filler ("really", "just") don't count, and a
// hook repeats when 75% of the shorter one's words are in the other.

export const HOOK_MEMORY_DAYS = 14;
const FILLER = new Set(["a", "an", "the", "really", "just", "will", "by", "of", "to", "in", "on", "this", "that", "it", "its", "is", "be", "and", "or", "with", "your", "you", "do", "does", "did", "so", "all", "into", "before", "after", "for", "at"]);

/** A hook's meaning-carrying words, for comparing hooks. */
export function hookWords(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[\u2019']/g, "")
    .replace(/\d[\d,.]*/g, " # ")
    .split(/[^a-z#]+/)
    .filter(Boolean)
    .map((w) => (w === "one" || w === "single" ? "#" : w))
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w))
    .filter((w) => !FILLER.has(w));
  return [...new Set(words)];
}

/** The recent hook that `hook` repeats, or null. */
export function repeatedHook(hook: string, recent: readonly string[]): string | null {
  const a = hookWords(hook);
  if (a.length < 2) return null;
  for (const r of recent) {
    const b = hookWords(r);
    if (b.length < 2) continue;
    const [short, long] = a.length <= b.length ? [a, b] : [b, a];
    const shared = short.filter((w) => long.includes(w)).length;
    if (shared / short.length >= 0.75) return r;
  }
  return null;
}

/** The check that none of these hooks repeats one posted in the last HOOK_MEMORY_DAYS days. */
export function freshHookCheck(hooks: (string | null | undefined)[], recent: readonly string[]): Check {
  const hits = hooks
    .map((h) => (h?.trim() ? { h: h.trim(), r: repeatedHook(h, recent) } : null))
    .filter((x): x is { h: string; r: string } => Boolean(x?.r));
  return check(
    `A hook not posted in the last ${HOOK_MEMORY_DAYS} days`,
    hits.length === 0,
    hits.length ? hits.map((x) => `"${x.h}" repeats "${x.r}"; write a new hook with a different question, not new numbers in the old one`).join("; ") : undefined,
  );
}
