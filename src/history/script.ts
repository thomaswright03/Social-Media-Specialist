// The history videos' script stage and fact-check stage. Claude writes the episode (narration plus a scene per
// shot); checkEpisode is its gate. Then two separate cold reads check the facts, and the script passes only when
// both find nothing wrong (CLAUDE.md: a stage never passes on Claude's own say-so).
import { check, type Check } from "../pipeline/gates.ts";
import { checkEpisode, failed, MAX_SHOT_WORDS, MAX_WORDS, MIN_SHOTS, MIN_WORDS, parseEpisode, VOCABULARY, type EpisodeData } from "./episode.ts";
import { following, nextPart, OVERSIMPLIFIED_COVERED, videoTitleOf, type Episode } from "./series.ts";

export type Ask = (prompt: string) => Promise<string>;

/** The episode the outro must name: the next part of this war, or the next war in the series. */
export function nextUp(e: Episode): { title: string; spoken: string } | null {
  const n = nextPart(e) ?? following(e);
  if (!n) return null;
  return { title: n.title, spoken: n.war === e.war ? `Part ${n.part}, ${n.title}` : `${n.war}` };
}

export function scriptPrompt(e: Episode, fix?: { previous: string; problems: string[] }): string {
  const next = nextUp(e);
  return `You write one episode of an animated YouTube history series about wars, narrated by one narrator over paper-cutout animation.

This episode: ${videoTitleOf(e)} (${e.years}).${e.parts > 1 ? ` It is part ${e.part} of ${e.parts} on this war.` : ""}
It must cover: ${e.brief}

Style: funny, warm, fast and clear, for a general audience; plain words; short sentences that are easy to say aloud. Jokes come from the real people and events, never from made-up facts. The style is our own: don't copy or imitate any other channel's catchphrases, running jokes or characters. Every fact must be true and widely accepted by historians; where numbers are disputed, give a round figure or a range and say "about". Mark legends as legends. Be fair to every side, especially for recent wars, and don't make light of civilian deaths or atrocities: state them plainly and move on.
Do not cover these wars except in a passing sentence of context: ${OVERSIMPLIFIED_COVERED.join(", ")}.

Length: ${MIN_WORDS} to ${Math.min(MAX_WORDS, 1300)} words of narration in total (about 6 to 8 minutes), in ${MIN_SHOTS} to 90 shots of at most ${MAX_SHOT_WORDS} words (most 12 to 25). Never under ${MIN_WORDS} words: the video must run at least five minutes.
Structure: a cold open of one or two shots with a hook, then a "title" shot, then the story in order with a "year" on the scenes where the date changes, then a short wrap-up.${next ? ` The last spoken shots must tell viewers what comes tomorrow: "${next.spoken}" (say those words), and the last shot is an "end" scene whose "title" is "${next.title}".` : ' The last shot is an "end" scene that thanks viewers for watching the series.'}

Every shot needs a scene that shows what the narrator is saying at that moment, with things moving: maps with arrows, colours changing and battles; battles with the right troops for the era (knights and archers in the Middle Ages, muskets and cannon in the 1700s, rifles, tanks and planes in the 1900s); people talking in "cast" scenes with short speech bubbles; numbers, documents, timelines, family trees and versus cards. Use at least 7 kinds of scene and never more than 3 of one kind in a row. Use around 12 or more maps and 8 or more battle or naval scenes. Each sound effect is tied to an animation, so busy scenes are good.
Keep on-screen text short: captions under 6 words, stamps one or two words, speech bubbles under 12 words.
Every side, person and place you use in a scene must be defined in "sides", "cast" and "places". Give places real longitude and latitude. Country names in map areas must be Natural Earth names (for example "United Kingdom", "France", "Russia", "United States of America", "South Korea", "Vietnam", "Dem. Rep. Congo", "Falkland Is."); use "zones" (circles) for regions smaller than a country or for borders that differ from today's. For a "view", use a region name or [west, south, east, north] in degrees.
If a name is hard to say, add "say" to that shot with the same sentence respelled for the voice (e.g. "Crécy" as "Kressy").

${VOCABULARY}

Also write the YouTube "title" ("${videoTitleOf(e)}"), a "description" (3 to 6 sentences on what the episode covers, then a blank line and "Chapters" with a few "m:ss Name" lines estimated at 2.5 words a second, starting at 0:00), and 8 to 15 "tags". No links, @handles or emails anywhere.

Answer with only the JSON object:
{ "title": "...", "description": "...", "tags": [...], "sides": [{ "id":"...", "name":"...", "color":"#hex", "emblem":"...", "emblemColor":"#hex" }], "cast": [{ "id":"...", "name":"...", "look":{...} }], "places": { "Name": { "lon": 0, "lat": 0, "region": false } }, "shots": [{ "text":"...", "scene":{...} }] }${fix ? `

Your last answer had these problems. Fix every one and answer with the whole corrected JSON object:
${fix.problems.map((p) => `- ${p}`).join("\n")}

Your last answer:
${fix.previous.slice(0, 60_000)}` : ""}`;
}

export type FactCheck = { errors: { shot: number; claim: string; fix: string }[] };

export function factCheckPrompt(e: Episode, ep: EpisodeData): string {
  const lines = ep.shots.map((s, i) => {
    const sc = s.scene as Record<string, unknown>;
    const onScreen = [sc.year, sc.title, sc.sub, sc.big, sc.small, sc.caption, sc.text, (sc.stamp as { text?: string } | undefined)?.text, ...(((sc.lines as { text?: string }[]) ?? []).map((l) => l.text)), ...(((sc.rows as { label?: string; left?: string; right?: string }[]) ?? []).map((r) => `${r.label}: ${r.left} vs ${r.right}`)), ...(((sc.events as { year?: string; label?: string }[]) ?? []).map((x) => `${x.year} ${x.label}`)), sc.type === "battle" || sc.type === "naval" ? `winner: ${sc.winner ?? "none"}` : null].filter(Boolean);
    return `${i + 1}. ${s.text}${onScreen.length ? `  [on screen: ${onScreen.join(" | ")}]` : ""}`;
  });
  return `You are a careful history fact-checker. Below is the script of an animated history video, "${videoTitleOf(e)}" (${e.years}), one numbered shot per line with the text shown on screen in brackets.
Find every factual error: wrong dates, names, numbers, places, who won, who said what, events in the wrong order, legends told as fact, and anything unfair or one-sided about a side in the war. Jokes and simplifications are fine when they don't state something false. Disputed numbers are fine when given as "about" a widely cited figure.
Answer with only JSON: { "errors": [ { "shot": 12, "claim": "what it says", "fix": "what is true, and how to say it instead" } ] }. Use an empty list when there are none. Don't list style points.

${lines.join("\n")}`;
}

export function parseFactCheck(text: string): FactCheck {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("The fact-check gave no JSON.");
  const j = JSON.parse(text.slice(a, b + 1)) as Partial<FactCheck>;
  if (!Array.isArray(j.errors)) throw new Error("The fact-check gave no list of errors.");
  return { errors: j.errors.map((x) => ({ shot: Number(x.shot) || 0, claim: String(x.claim ?? ""), fix: String(x.fix ?? "") })) };
}

/** The fact-check gate: two cold reads, and both must find no error. */
export function factGate(reads: FactCheck[]): Check {
  const errs = reads.flatMap((r) => r.errors);
  return check(`Fact-checked by ${reads.length} separate cold reads, with no errors found`, reads.length >= 2 && errs.length === 0, errs.length ? errs.slice(0, 5).map((x) => `shot ${x.shot}: ${x.claim} -> ${x.fix}`).join("; ") : undefined);
}

export const SCRIPT_ROUNDS = 3;
export const FACT_ROUNDS = 2;

export type ScriptResult = { episode: EpisodeData | null; checks: Check[]; rounds: number; factRounds: number };

/**
 * Writes the episode and gets it through both gates: the shape (up to SCRIPT_ROUNDS answers) and the facts (up
 * to FACT_ROUNDS rewrites of what the cold reads flagged). Returns the episode only when every check passed.
 */
export async function writeEpisode(e: Episode, d: { ask: Ask; askCold?: Ask; log: (m: string) => void; countries?: Set<string> }): Promise<ScriptResult> {
  const cold = d.askCold ?? d.ask;
  const nextTitle = nextUp(e)?.title ?? null;
  let previous = "", problems: string[] = [];
  let episode: EpisodeData | null = null;
  let checks: Check[] = [];
  let rounds = 0;
  for (; rounds < SCRIPT_ROUNDS; ) {
    rounds++;
    const answer = await d.ask(scriptPrompt(e, rounds > 1 ? { previous, problems } : undefined));
    previous = answer;
    try {
      episode = parseEpisode(answer);
    } catch (err) {
      problems = [`The answer wasn't one JSON object (${err instanceof Error ? err.message : String(err)}).`];
      checks = [check("The script is one JSON object", false, problems[0])];
      d.log(`  script round ${rounds}: ${problems[0]}`);
      episode = null;
      continue;
    }
    checks = checkEpisode(episode, { nextTitle, countries: d.countries });
    problems = failed(checks).map((c) => `${c.name}${c.detail ? `: ${c.detail}` : ""}`);
    d.log(`  script round ${rounds}: ${problems.length ? `${problems.length} problem(s): ${problems.join(" | ").slice(0, 400)}` : "every check passed"}`);
    if (!problems.length) break;
  }
  if (!episode || problems.length) return { episode: null, checks, rounds, factRounds: 0 };

  let factRounds = 0;
  for (;;) {
    const reads = await Promise.all([0, 1].map(async () => parseFactCheck(await cold(factCheckPrompt(e, episode!)))));
    const gate = factGate(reads);
    d.log(`  fact-check ${factRounds + 1}: ${gate.passed ? "no errors" : gate.detail}`);
    if (gate.passed) return { episode, checks: [...checks, gate], rounds, factRounds };
    if (factRounds >= FACT_ROUNDS) return { episode: null, checks: [...checks, gate], rounds, factRounds };
    factRounds++;
    const errs = reads.flatMap((r) => r.errors).map((x) => `Shot ${x.shot}: it says "${x.claim}". Correct: ${x.fix}`);
    const answer = await d.ask(scriptPrompt(e, { previous: JSON.stringify(episode), problems: [`A fact-checker found these errors. Fix each one (narration and on-screen text) and change nothing else:`, ...errs] }));
    try {
      const fixed = parseEpisode(answer);
      const c = checkEpisode(fixed, { nextTitle, countries: d.countries });
      if (failed(c).length) {
        d.log(`  the fact fixes broke the script: ${failed(c).map((x) => x.name).join("; ")}`);
        return { episode: null, checks: [...c, gate], rounds, factRounds };
      }
      episode = fixed;
      checks = c;
    } catch (err) {
      return { episode: null, checks: [...checks, gate, check("The fact fixes came back as JSON", false, err instanceof Error ? err.message : String(err))], rounds, factRounds };
    }
  }
}
