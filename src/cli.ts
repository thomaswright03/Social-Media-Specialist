// `social <command>`. Run on GitHub Actions by .github/workflows/social.yml
// (every morning, approved posts and Hitta's requests every hour, and by hand
// from the Actions tab), or locally with a .env file.
//
//   requests        answers Hitta's open requests (run first, every time)
//   run             the morning run (see social.ts): token, stats, drafts, Hitta
//   publish         posts every approved post whose time has come
//   reel-drafts     adds the finished Reels listed in posts/reels/drafts.json to the Vault page as
//                   drafts (once each); they go out like any post, after Thomas approves them
//   preview         drafts one post and saves its image to preview.jpg; saves nothing to the Vault, posts nothing
//   instagram-test  reads the Instagram account (and the Facebook Page, with a Facebook token); posts nothing
//   page-audit      reads the Facebook Page's profile, posts, Reels and insights for an audit; changes nothing
//   youtube-test    signs in to YouTube and reads the channel; uploads nothing
//   youtube-video   lists the long videos in posts/youtube/videos.json; with "go: <id>" uploads that one, once, as a
//                   normal YouTube video (not a Short)
//   youtube-backfill lists the Reels already on Instagram that aren't on YouTube yet; with "go" in the
//                   subject box it uploads them as Shorts (Thomas asked, 2026-11-21); "skip: <ids or links>" leaves some out;
//                   "test: <id or link>" uploads just that one, even while YOUTUBE_CROSSPOST is off (Thomas, 2026-11-27);
//                   "max: N" uploads at most N this run, oldest first (Thomas, 2026-11-29, paced so it stays under YouTube's limit)
//   history         the daily history video (src/history/): the next episode of the war series, written, fact-checked,
//                   voiced, drawn with its sound effects and checked; HISTORY_UPLOAD=on uploads it as a normal YouTube
//                   video when every check passed, once a day at most (Thomas, 2026-12-01); "episode: <id>" picks one
//   page-repost     lists the Page's Reels older than 48 hours (or "before: <time>"); with "go" in the subject box it
//                   posts each again once as a new Page Reel (Thomas asked, 2026-11-28)
//   hitta-test      sends Hitta a low-urgency test report
//   ideas           stage 2: picks the next Reel's format (80% entertainment, 20% ads) and keeps 3 ideas
//                   (REEL_FORMAT or a format after the command picks one by hand)
//   script          stages 3 and 4: the first 3 seconds, then the full script, for the newest Reel
//                   that passed stage 2
//   produce         stage 5: turns the newest passed script into reel/reel.mp4 (voice, drawings,
//                   captions, our own sound) and grades it on our rubric; posts nothing
//   reel            one Reel of the format after the command (explainer, satisfying, ad, series for the
//                   next episode of the story series, REEL_EPISODE to pick one, or next for the
//                   day's next one while today has fewer than five posts) from idea to Instagram: stages 2 to 6,
//                   then posted as a normal Reel, and to the Facebook Page, only when every check passed
//                   (src/pipeline/reel.ts); REEL_POST=off makes and checks it but posts nothing
//   voice-test      has the ElevenLabs voice read one line into voice-test.mp3; posts nothing
//   diagnose        stage 0 of the content pipeline (pipeline/README.md): reads Insights for
//                   everything posted and names the top 3 reasons it underperformed
//   research        stage 1: for each format (or the one named after the command, or REEL_FORMAT),
//                   compares the winning Reels of the accounts in pipeline/research/accounts.json
//                   with the same accounts' average Reels; "story: name1, name2" after the command
//                   (or RESEARCH_RUN_ACCOUNTS) studies other accounts for one run; posts nothing
//   accounts-test   reads the same accounts the way stage 1 does and says which it could use (how
//                   many winners and average Reels, how many come with a video file); takes the same
//                   formats and accounts as research; asks Claude nothing, saves nothing, posts nothing
import "dotenv/config";
import { mkdir, writeFile } from "node:fs/promises";
import { buildDraftPrompt, fullCaption, pickNext, readSite, screenDraft } from "./draft.ts";
import { sendHittaReport, HITTA_PROJECT } from "./hitta.ts";
import { askClaude, askClaudeLong, askClaudeReading, handleHittaRequests, libsqlQueryDb } from "./hitta-requests.ts";
import { crosspostOn, facebookPageClient } from "./facebook.ts";
import { youtubeClient, youtubeCreds, youtubeOn } from "./youtube.ts";
import { backfillYouTube } from "./youtube-backfill.ts";
import { uploadLongVideo } from "./youtube-video.ts";
import { runHistory } from "./history/daily.ts";
import { repostCutoff, repostPage } from "./page-repost.ts";
import { DISCOVERY_USAGE_STOP, call, currentToken, instagramClient, type DiscoveryState } from "./instagram.ts";
import { playwrightRenderer } from "./render.ts";
import { socialAnswerer, VAULT_TABLES } from "./requests.ts";
import { siteProducts } from "./site.ts";
import { publishDue, runDaily, youtubeCrosspost } from "./social.ts";
import { addReelDrafts } from "./reel-drafts.ts";
import { runDiagnose } from "./pipeline/diagnose.ts";
import { runResearch, studyAccounts, summaryText, type ResearchResult } from "./pipeline/research.ts";
import { MIN_ACCOUNTS, MIN_LOOKED_PER_GROUP } from "./pipeline/gates.ts";
import { RESEARCH_FORMATS, accountsFor, parseAccounts } from "./pipeline/research-accounts.ts";
import { runIdeas } from "./pipeline/ideas.ts";
import { runScript } from "./pipeline/script.ts";
import { DAILY_FORMATS, LIVE_SERIES, dailyScene, nextFormat, runReel, seriesForSlot } from "./pipeline/reel.ts";
import { NIGHT_DESK, nextEpisode, SERIES, seriesProgress, type SeriesPick } from "./pipeline/series.ts";
import { azDayStart, countToday, decideRun, EXTRA_MARK, REELS_TODAY_ROW, type DayCount } from "./schedule.ts";
import { runProduce } from "./pipeline/produce.ts";
import { ENTERTAINMENT, isFormat, SCENE_TEXT, type Format } from "./pipeline/formats.ts";
import { syncLatestUpdate } from "./latest-update.ts";
import { refreshPlatforms } from "./platforms.ts";
import { Vault } from "./vault.ts";
import { soundEffect, speak } from "./voice.ts";

const log = (msg: string) => console.log(`[${new Date().toISOString()}] ${msg}`);

function need(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`${name} isn't set. Add it to the Social-Media-Specialist repo's Actions secrets (see README.md).`);
    process.exit(2);
  }
  return value;
}

const connect = () => Vault.connect(need("VAULT_DATABASE_URL"), process.env.VAULT_DATABASE_AUTH_TOKEN?.trim() || undefined);

// Starts this repo's own workflow (for "draft now" from Hitta), with the
// run's GITHUB_TOKEN, which may start workflows in its own repo.
async function runNow(): Promise<{ ok: boolean; message: string }> {
  const token = process.env.GITHUB_TOKEN?.trim();
  const repo = process.env.GITHUB_REPOSITORY?.trim();
  if (!token || !repo) return { ok: false, message: "I can only start a run from GitHub Actions" };
  const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/social.yml/dispatches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "User-Agent": "social-media-specialist" },
    body: JSON.stringify({ ref: "main", inputs: { command: "run" } }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  return res && (res.status === 204 || res.ok) ? { ok: true, message: "started" } : { ok: false, message: `GitHub wouldn't start the run (${res?.status ?? "no answer"})` };
}

/**
 * What `research` and `accounts-test` were asked to look at:
 * `[format … | all] [accounts]`. A format's name picks it, anything else is
 * accounts ("story: name1, name2; ad: name3", or a plain list for one format).
 */
function researchTargets(args: string[]): { formats: Format[]; typed: string } {
  const isName = (a: string) => a.toLowerCase() === "all" || isFormat(a.toLowerCase());
  const named = [...args.filter(isName), ...(args.some(isName) ? [] : [process.env.REEL_FORMAT?.trim() ?? ""].filter(isName))].map((a) => a.toLowerCase());
  const typed = [args.filter((a) => !isName(a)).join(" "), process.env.RESEARCH_RUN_ACCOUNTS ?? ""].filter((t) => t.trim()).join("; ");
  const typedFor = Object.keys(parseAccounts(typed)) as Format[];
  const plain = Boolean(typed.trim()) && Object.keys(parseAccounts(typed, "story")).length > typedFor.length;
  const formats: Format[] = named.includes("all") ? [...RESEARCH_FORMATS] : named.length ? [...new Set(named as Format[])] : typedFor.length ? typedFor : plain ? ["story"] : [...RESEARCH_FORMATS];
  if (plain && formats.length > 1) {
    console.error(`Say which format those accounts are for, like "story: name1, name2; ad: name3".`);
    process.exit(2);
  }
  if (plain && !named.length) log("No format was named, so these accounts are taken as story accounts.");
  return { formats, typed };
}

async function main() {
  const command = process.argv[2] ?? "run";

  if (command === "hitta-test") {
    const result = await sendHittaReport({
      project: HITTA_PROJECT,
      title: "Test from your Social Media Specialist",
      summary: "This is a test report from the Social Media Specialist. If you hear this, it can tell you when Instagram posts are waiting for your OK. Nothing needs you.",
      urgency: "low",
    });
    log(result.message);
    process.exit(result.ok ? 0 : 1);
  }

  if (command === "ideas") {
    const wanted = (process.argv[3] || process.env.REEL_FORMAT || "").trim().toLowerCase();
    if (wanted && wanted !== "ad" && !(ENTERTAINMENT as readonly string[]).includes(wanted)) {
      console.error(`"${wanted}" isn't a format. Use ad, ${ENTERTAINMENT.join(", ")}, or leave it empty to follow the 80/20 mix.`);
      process.exit(2);
    }
    const vault = connect();
    try {
      const products = await siteProducts().catch((err) => {
        log(`Couldn't read the products from the website: ${err instanceof Error ? err.message : err}`);
        return [];
      });
      const r = await runIdeas({ vault, products, ask: askClaude, log, format: (wanted || undefined) as Format | undefined });
      if (r.passed) {
        console.log(`\n${r.choice.format}${r.choice.product ? ` for ${r.choice.product.name}` : ""}: the 3 kept ideas\n`);
        for (const [i, s] of r.finalists.entries()) console.log(`${i + 1}. ${s}`);
      } else {
        console.error(`\nThe ideas didn't pass their gate after ${r.tries} tries:`);
        for (const c of r.gate.checks.filter((x) => !x.passed)) console.error(`- ${c.name}${c.detail ? `: ${c.detail}` : ""}`);
        process.exitCode = 1;
      }
    } finally {
      vault.close();
    }
    return;
  }

  if (command === "script") {
    const vault = connect();
    try {
      const products = await siteProducts().catch(() => []);
      // A subject makes that Reel's script again (Thomas's notes on a finished Reel).
      const r = await runScript({ vault, products, ask: askClaude, log, subject: process.argv[3] || undefined });
      if (r.passed && r.script) {
        console.log(`\n${r.premise}\n`);
        for (const s of r.script.shots ?? []) console.log(`${s.start}-${s.end} s  ${s.visual ?? ""}${s.onScreenText ? `\n         text: ${s.onScreenText}` : ""}${s.line ? `\n         voice: ${s.line}` : ""}`);
        console.log(`\nPayoff: ${r.script.payoff}\nCaption: ${r.script.caption}`);
      } else {
        console.error(`\n${r.problem ?? `Stage ${r.stage} didn't pass its gate`}:`);
        for (const c of r.gate.checks.filter((x) => !x.passed)) console.error(`- ${c.name}${c.detail ? `: ${c.detail}` : ""}`);
        process.exitCode = 1;
      }
    } finally {
      vault.close();
    }
    return;
  }

  if (command === "reel") {
    // One Reel of a format from idea to Instagram. "next" (reels.yml, every hour from 6 AM) makes the day's next
    // one only while today has fewer than five posts (src/schedule.ts); "slot" is its old name.
    const raw = (process.argv[3] || process.env.REEL_FORMAT || "").trim().toLowerCase();
    // "extra-N" (reels.yml, "extra"): a satisfying physics Reel on top of the day's five (EXTRA_MARK, src/schedule.ts).
    const extra = /^extra-\d+$/.test(raw);
    const asked = extra ? "satisfying" : raw;
    const auto = asked === "next" || asked === "slot";
    // "series" makes the next episode of LIVE_SERIES (The Night Desk while none is live); REEL_EPISODE picks one.
    const bySeries = asked === "series";
    if (!auto && !bySeries && !isFormat(asked)) {
      console.error(`"${asked}" isn't a format. Use ${DAILY_FORMATS.join(", ")}, series, next (or story).`);
      process.exit(2);
    }
    let format: Format = auto ? "explainer" : bySeries ? "story" : (asked as Format);
    // REEL_SCENE (Thomas, 2026-11-30: "Post 3 more reels with this theme today"): extras keep to one physics scene.
    let scene = extra && SCENE_TEXT[(process.env.REEL_SCENE ?? "").trim()] ? process.env.REEL_SCENE!.trim() : null;
    if (scene) log(`This Reel keeps to the ${scene} scene, as asked.`);
    let series: SeriesPick | null = null;
    const vault = connect();
    let today: DayCount | null = null;
    const saveToday = (why: string, making: Format | null) =>
      today ? vault.saveStatusRow(REELS_TODAY_ROW, true, JSON.stringify({ ...today, checkedAt: new Date().toISOString(), making, why }), new Date()).catch(() => {}) : Promise.resolve();
    try {
      if (auto) {
        const now = new Date();
        const early = await currentToken(vault, { log }).catch(() => null);
        const ig = early ? instagramClient(early.token) : null;
        try {
          today = await countToday(vault, ig?.listMedia ? () => ig.listMedia!(25) : null, now);
        } catch (err) {
          log(`Couldn't count today's posts, so no Reel this hour: ${err instanceof Error ? err.message : err}`);
          return;
        }
        const decision = decideRun(today, now);
        log(decision.why);
        if (!decision.make) {
          await saveToday(decision.why, null);
          return;
        }
        format = nextFormat(today.tries);
        const progress = LIVE_SERIES && SERIES[LIVE_SERIES] ? await seriesProgress(vault, LIVE_SERIES) : null;
        const postedToday = Boolean(progress?.lastPostedAt && Date.parse(progress.lastPostedAt) >= azDayStart(now).getTime());
        const live = seriesForSlot(today.tries, LIVE_SERIES, postedToday);
        if (live && SERIES[live] && progress) {
          series = nextEpisode(SERIES[live]!, progress);
          if (series) format = "story";
          else log(`${SERIES[live]!.name} has no episodes left to make, so this slot is a ${format} again.`);
        }
        // One piston and one jaw-crusher Reel a day (DAILY_SCENES).
        if (format === "satisfying" && !series) scene = dailyScene(await vault.scenesSince(azDayStart(now)).catch(() => []));
        log(series ? `This run makes ${SERIES[series.id]!.name}, episode ${series.episode}.` : `This run makes a ${format}${scene ? `, the ${scene} scene of the day` : ""}.`);
        await saveToday(decision.why, format);
      }
      if (bySeries) {
        const s = SERIES[LIVE_SERIES ?? ""] ?? NIGHT_DESK;
        const want = Number(process.env.REEL_EPISODE || "");
        if (process.env.REEL_EPISODE && !s.episodes.some((e) => e.n === want)) {
          console.error(`${s.name} has episodes ${s.episodes.map((e) => e.n).join(", ")}; there's no episode "${process.env.REEL_EPISODE}".`);
          process.exit(2);
        }
        series = process.env.REEL_EPISODE ? { id: s.id, episode: want } : nextEpisode(s, await seriesProgress(vault, s.id));
        if (!series) {
          log(`${s.name} has no episodes left to make.`);
          return;
        }
        log(`This run makes ${s.name}, episode ${series.episode}.`);
      }
      const products = await siteProducts().catch((err) => {
        log(`Couldn't read the products from the website: ${err instanceof Error ? err.message : err}`);
        return [];
      });
      // REEL_PRODUCT (a run by hand) makes the ad for that product instead of the next in turn.
      const only = (process.env.REEL_PRODUCT ?? "").trim().toLowerCase();
      const chosen = only ? products.filter((p) => p.name.toLowerCase() === only) : products;
      if (only && !chosen.length) {
        console.error(`No product on the website is called "${process.env.REEL_PRODUCT}". There are: ${products.map((p) => p.name).join(", ")}.`);
        process.exit(2);
      }
      const token = await currentToken(vault, { log }).catch(() => null);
      const r = await runReel({
        vault,
        format,
        series,
        scene,
        products: chosen,
        ask: askClaude,
        produce: (subject) => produce(vault, subject),
        client: token ? instagramClient(token.token) : null,
        page: token && crosspostOn() ? facebookPageClient(token.token) : null,
        youtube: youtubeCrosspost({}),
        // REEL_POST=off makes and checks the Reel but posts nothing.
        post: process.env.REEL_POST !== "off",
        log,
      });
      // The last script and what its gate said, kept with the run's files, so a failed script can be read.
      if (r.subject) {
        const s4 = await vault.latestStage(4, { subject: r.subject }).catch(() => null);
        if (s4) {
          await mkdir("reel", { recursive: true });
          await writeFile("reel/script.json", JSON.stringify({ subject: r.subject, attempt: s4.attempt, passed: s4.passed, script: s4.output, gate: s4.gate }, null, 1));
        }
      }
      if (extra)
        await vault.logAction({ kind: "stage", summary: `${EXTRA_MARK} on top of the day's five (you asked for more physics Reels${scene ? `, the ${scene} kind` : ""}): ${r.posted ? "posted" : "didn't pass its checks, so nothing was posted"}.`, target: r.subject ?? null, ok: Boolean(r.posted) });
      if (today) {
        today = { ...today, tries: today.tries + 1, posted: today.posted + (r.posted ? 1 : 0) };
        await saveToday(r.posted ? `Posted a ${format}; today has ${today.posted} of ${today.target}.` : `The ${format} didn't pass its checks; the next hour's run makes another.`, null);
      }
      if (!r.posted && process.env.REEL_POST !== "off") process.exitCode = 1;
      if (!r.posted && process.env.REEL_POST === "off" && r.stage < 6) process.exitCode = 1;
    } finally {
      await updatePlatforms(vault);
      vault.close();
    }
    return;
  }

  if (command === "produce") {
    const vault = connect();
    try {
      const r = await produce(vault, process.argv[3] || undefined);
      if (r.video) log(`The Reel is under this run's Artifacts as "reel" (${r.seconds.toFixed(1)} s). Nothing was posted.`);
      if (!r.passed) {
        console.error(`\n${r.problem ?? "Stage 5 didn't pass its gate"}:`);
        for (const c of r.gate.checks.filter((x) => !x.passed)) console.error(`- ${c.name}${c.detail ? `: ${c.detail}` : ""}`);
        if (r.fixFirst) console.error(`Fix first: ${r.fixFirst}`);
        process.exitCode = 1;
      } else if (r.fixFirst) log(`The judge's biggest gap: ${r.fixFirst}`);
    } finally {
      vault.close();
    }
    return;
  }

  if (command === "voice-test") {
    // Takes to compare (Thomas, 2026-11-19: "it needs to sound more up beat").
    // The same upbeat creator line, read with different settings and voices.
    const plain = "Okay, imagine you run a bakery, and the orders start coming in at two in the morning. Most of you said keep sleeping. Here's what actually happened.";
    const tagged = "[excited] Okay, imagine you run a bakery, and the orders start coming in at two in the morning! [laughs] Most of you said keep sleeping. [curious] But here's what actually happened.";
    const own = process.env.ELEVENLABS_VOICE_ID?.trim();
    const takes: { name: string; text: string; stability: number; voiceId?: string }[] = [
      { name: "1-your-voice-calm", text: plain, stability: 0.5 },
      { name: "2-your-voice-tags", text: tagged, stability: 0.5 },
      { name: "3-your-voice-tags-creative", text: tagged, stability: 0 },
      // ElevenLabs' own upbeat voices, to hear whether the voice or the settings are the problem.
      { name: "4-liam-tags-creative", text: tagged, stability: 0, voiceId: "TX3LPaxmHKxFdv7VOQHJ" },
      { name: "5-jessica-tags-creative", text: tagged, stability: 0, voiceId: "cgSgspJ2msm6clMCkdW9" },
    ];
    await mkdir("voice-test", { recursive: true });
    for (const t of takes) {
      try {
        const s = await speak(t.text, { stability: t.stability, voiceId: t.voiceId ?? own });
        await writeFile(`voice-test/${t.name}.mp3`, s.audio);
        log(`Take ${t.name}: ${s.words.length} words, ${s.words.at(-1)?.end.toFixed(1) ?? "?"} s.`);
      } catch (e) {
        log(`Take ${t.name} failed: ${(e as Error).message}`);
      }
    }
    log(`The takes are under this run's Artifacts as "voice-test".`);
    return;
  }

  if (command === "requests") {
    const vault = connect();
    try {
      await vault.ensureTables();
      const vaultQueryDb = libsqlQueryDb(vault.client, VAULT_TABLES, "SQLite (the Vault, Turso). SocialPost (every Instagram post from draft to published; skip the image column), SocialIdea (posts Thomas asked for), SocialSettings, SocialStatus (your latest run, as JSON), SocialStage (content pipeline stage results and gates), SocialLesson (what the pipeline learned), SocialAction (your History of everything you did). Times are ISO text like '2026-10-27T18:30:00.000+00:00' (UTC).");
      await vaultQueryDb.load().catch((err) => log(`Couldn't read the Vault's tables: ${err instanceof Error ? err.message : err}`));
      const result = await handleHittaRequests({ answerer: socialAnswerer({ vault, vaultQueryDb, runNow }), log });
      if (result.fetchError) await reportRequestsFailure(vault, result.fetchError);
      if (result.unanswered.length > 0) process.exitCode = 1;
      // After the requests: the Latest Update box on the Vault page follows LATEST_UPDATE.json.
      await syncLatestUpdate(vault).catch((err) => log(`Couldn't update the Latest Update box: ${err instanceof Error ? err.message : err}`));
    } finally {
      vault.close();
    }
    return;
  }

  if (command === "instagram-test") {
    const vault = connect();
    try {
      const token = await currentToken(vault, { log });
      if (!token) {
        console.error("INSTAGRAM_ACCESS_TOKEN isn't set.");
        process.exit(2);
      }
      const a = await instagramClient(token.token).account();
      log(`Instagram: @${a.username}, ${a.followers ?? "?"} followers, ${a.posts ?? "?"} posts.${token.expiresAt ? ` Token good until ${token.expiresAt.slice(0, 10)}.` : ""}`);
      const page = facebookPageClient(token.token);
      if (page) {
        const p = await page.info();
        log(`Facebook Page: ${p.name}, ${p.followers ?? "?"} followers${p.instagramId ? "; Instagram linked" : "; Instagram NOT linked to it"}. Approved posts ${crosspostOn() ? "also go to the Page" : "stay Instagram-only (FACEBOOK_CROSSPOST=off)"}.`);
      } else {
        log("This is an Instagram-login token, so the Facebook Page isn't reachable. Use a Facebook-login token (README) to manage the Page too.");
      }
      log(process.env.VAULT_PUBLIC_URL?.trim() ? `Images will be served from ${process.env.VAULT_PUBLIC_URL.trim()}/api/social/media/…` : "VAULT_PUBLIC_URL isn't set: approved posts can't go out until it is.");
    } finally {
      vault.close();
    }
    return;
  }

  // Thomas, 2026-11-21: "all the reels that the ai has posted besides the two pinned posts on instagram need to be
  // uploaded and posted as youtube shorts". Lists them unless the subject box says "go".
  if (command === "youtube-backfill") {
    const creds = youtubeCreds();
    if (!creds) {
      console.error("YouTube isn't set up (README, \"YouTube Shorts\").");
      process.exit(2);
    }
    const arg = (process.argv[3] ?? "").trim();
    const test = (/^test:\s*(\S+)/i.exec(arg)?.[1] ?? "").replace(/,$/, "");
    if (/^go\b/i.test(arg) && !youtubeOn()) {
      console.error("YouTube is still off: set the variable YOUTUBE_CROSSPOST to on first (README, \"YouTube Shorts\").");
      process.exit(2);
    }
    const max = Number(/max:\s*(\d+)/i.exec(arg)?.[1] ?? 0);
    const skip = (/skip:\s*(.*?)(?:\s+max:.*)?$/i.exec(arg)?.[1] ?? "").split(/[\s,]+/).filter(Boolean);
    const vault = connect();
    try {
      const token = await currentToken(vault, { log });
      if (!token) {
        console.error("INSTAGRAM_ACCESS_TOKEN isn't set.");
        process.exit(2);
      }
      const r = await backfillYouTube({ vault, ig: instagramClient(token.token), yt: youtubeClient(creds), log, skip, go: /^go\b/i.test(arg) || Boolean(test), only: test ? [test] : undefined, max });
      if (/^go\b/i.test(arg) || test) log(`Uploaded ${r.uploaded.length}, refused ${r.failed.length}${r.stoppedForQuota ? ", the rest wait for YouTube's daily allowance (run it again tomorrow)" : ""}.`);
      else log('Nothing uploaded. Run again with "go" (and any "skip: ...") in the subject box to upload these.');
      if (r.failed.length) process.exitCode = 1;
    } finally {
      vault.close();
    }
    return;
  }

  // Thomas, 2026-11-30, on the Hundred Years' War pilot: "its good to post on youtube as a video not a short".
  // Lists the long videos unless the subject box says "go: <id>".
  if (command === "youtube-video") {
    const creds = youtubeCreds();
    if (!creds) {
      console.error("YouTube isn't set up (README, \"YouTube Shorts\").");
      process.exit(2);
    }
    const vault = connect();
    try {
      const r = await uploadLongVideo({ vault, yt: youtubeClient(creds), log, arg: process.argv[3] ?? "" });
      if (r.error) process.exitCode = 1;
    } finally {
      vault.close();
    }
    return;
  }

  // Thomas, 2026-12-01: "I want one of the youtube uploads everyday to be a part of a longer youtube series uploaded
  // as a video not a short ... time minimums of 5 minutes AND lots of sound effects". Uploads only with HISTORY_UPLOAD=on.
  if (command === "history") {
    const arg = (process.argv[3] ?? "").trim();
    const episodeId = /^episode:\s*([a-z0-9-]+)/i.exec(arg)?.[1]?.toLowerCase();
    const creds = youtubeCreds();
    const upload = process.env.HISTORY_UPLOAD === "on";
    if (upload && !creds) {
      console.error("YouTube isn't set up (README, \"YouTube Shorts\").");
      process.exit(2);
    }
    const { speak } = await import("./voice.ts");
    const { chromium } = await import("playwright");
    const dir = "history";
    await mkdir(dir, { recursive: true });
    const vault = connect();
    const browser = await chromium.launch();
    try {
      const r = await runHistory({ vault, yt: creds ? youtubeClient(creds) : null, browser, ask: askClaudeLong, voice: async (t) => (await speak(t)).audio, log, dir, upload, episodeId, scriptFile: process.env.HISTORY_SCRIPT || undefined, workers: Number(process.env.HISTORY_WORKERS) || 3 });
      if (r.error || (!r.skipped && r.checks.some((c) => !c.passed))) process.exitCode = 1;
    } finally {
      await browser.close();
      vault.close();
    }
    return;
  }

  // Thomas, 2026-11-28: "Do a repost of all facebook posts that were posted more than 48 hours ago from this moment
  // right now." Lists them unless the subject box says "go".
  if (command === "page-repost") {
    const arg = (process.argv[3] ?? "").trim();
    const go = /^go\b/i.test(arg);
    const vault = connect();
    try {
      const token = await currentToken(vault, { log });
      const page = token ? facebookPageClient(token.token) : null;
      if (!page) {
        console.error("No Facebook Page token: INSTAGRAM_ACCESS_TOKEN must be a Facebook-login token that reaches the Page.");
        process.exit(2);
      }
      const r = await repostPage({ vault, page, log, go, cutoff: repostCutoff(arg, new Date()) });
      if (go) log(`Reposted ${r.reposted.length}, refused ${r.failed.length}.`);
      else log('Nothing reposted. Run again with "go" (and "before: <time>" for a set cutoff) in the subject box to repost these.');
      if (r.failed.length) process.exitCode = 1;
    } finally {
      vault.close();
    }
    return;
  }

  // The Facebook, YouTube Shorts, TikTok and Instagram sections on the Vault page, read again now.
  if (command === "platforms") {
    const vault = connect();
    try {
      await updatePlatforms(vault, true);
    } finally {
      vault.close();
    }
    return;
  }

  if (command === "youtube-test") {
    const creds = youtubeCreds();
    if (!creds) {
      console.error("YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET and YOUTUBE_REFRESH_TOKEN must all be set (README, \"YouTube Shorts\").");
      process.exit(2);
    }
    const c = await youtubeClient(creds).channel();
    log(`YouTube: ${c.title}${c.handle ? ` (${c.handle})` : ""}, ${c.subscribers ?? "?"} subscribers, ${c.videos ?? "?"} videos. Approved Reels ${youtubeOn() ? "also go here as Shorts" : "stay off YouTube until the variable YOUTUBE_CROSSPOST is on"}.`);
    return;
  }

  // Thomas, 2026-11-21: "do an audit of the facebook page". Reads only; changes nothing on the Page.
  if (command === "page-audit") {
    const vault = connect();
    try {
      const token = await currentToken(vault, { log });
      const page = token ? facebookPageClient(token.token) : null;
      if (!page?.audit) {
        console.error("No Facebook-login token, so the Page can't be read.");
        process.exit(2);
      }
      const a = await page.audit();
      const ig = await instagramClient(token!.token).account().catch(() => null);
      // The Instagram profile too, so the Page can match it (Thomas, 2026-11-21: "give me the same profile pic as my instagram").
      const profile = ig ? await call(fetch, "GET", ig.id, token!.token, { fields: "name,biography,website,profile_picture_url" }).catch((err) => ({ error: err instanceof Error ? err.message : String(err) })) : null;
      console.log(`PAGE AUDIT\n${JSON.stringify({ ...a, instagram: ig && { ...ig, profile } }, null, 1)}`);
    } finally {
      vault.close();
    }
    return;
  }

  if (command === "preview") {
    const vault = connect();
    const renderer = await playwrightRenderer();
    try {
      const [products, ideas, posts, settings] = await Promise.all([siteProducts(), vault.openIdeas(), vault.posts(), vault.settings()]);
      const [pick] = pickNext(products, ideas, posts, settings, 1);
      if (!pick) throw new Error("No products on the website, and no ideas queued.");
      const site = pick.product ? await readSite(pick.product.url) : null;
      const screened = screenDraft(await askClaude(buildDraftPrompt({ pick, site, settings, history: posts })), { ...pick, site });
      if (!screened.ok) throw new Error(`The draft couldn't be used: ${screened.reason}`);
      const p = screened.post;
      const shot = p.kind === "screenshot" && p.sourceUrl ? await renderer.screenshot(p.sourceUrl).catch(() => null) : null;
      const image = await renderer.image({ kind: shot ? p.kind : "card", theme: p.theme, headline: p.headline, subline: p.subline, productName: p.productName, host: p.sourceUrl ? new URL(p.sourceUrl).host : null, screenshot: shot });
      await writeFile("preview.jpg", image);
      console.log(`\n${p.productName ?? "Wright AI Solutions"}: ${p.headline}\n${p.subline ?? ""}\n\n${fullCaption(p)}\n\nImage saved to preview.jpg (nothing saved to the Vault, nothing posted).`);
    } finally {
      await renderer.close();
      vault.close();
    }
    return;
  }

  if (command === "diagnose") {
    const vault = connect();
    try {
      const token = await currentToken(vault, { log });
      if (!token) {
        console.error("INSTAGRAM_ACCESS_TOKEN isn't set, so Insights can't be read.");
        process.exit(2);
      }
      const r = await runDiagnose({ vault, ig: instagramClient(token.token), ask: askClaude, log });
      if (r.passed) {
        console.log(`\n${r.diagnosis?.summary ?? ""}\n`);
        for (const [i, reason] of (r.diagnosis?.reasons ?? []).entries()) console.log(`${i + 1}. ${reason.reason}\n   Fix: ${reason.fix}`);
        const result = await sendHittaReport({
          project: HITTA_PROJECT,
          title: "Your Instagram diagnosis is ready",
          summary: `The Social Media Specialist read the Insights for everything posted. ${(r.diagnosis?.reasons ?? []).map((x, i) => `${i + 1}: ${x.reason}`).join(" ")} The details are on its Vault page.`.slice(0, 900),
          urgency: "low",
        });
        log(result.message);
      } else {
        console.error(`\nThe diagnosis didn't pass its gate after ${r.tries} tries:`);
        for (const c of r.gate.checks.filter((x) => !x.passed)) console.error(`- ${c.name}${c.detail ? `: ${c.detail}` : ""}`);
        process.exitCode = 1;
      }
    } finally {
      vault.close();
    }
    return;
  }

  if (command === "accounts-test") {
    const { formats, typed } = researchTargets(process.argv.slice(3));
    const vault = connect();
    try {
      const token = await currentToken(vault, { log });
      if (!token) {
        console.error("INSTAGRAM_ACCESS_TOKEN isn't set.");
        process.exit(2);
      }
      const me = await instagramClient(token.token).account();
      const short: string[] = [];
      const discovery: DiscoveryState = { set: 0 };
      let requests = 0;
      for (const format of formats) {
        const accounts = accountsFor(format, typed);
        console.log(`\n${format}: ${accounts.length ? "" : "no accounts are listed for it."}`);
        const { studies } = await studyAccounts({ token: token.token, igUserId: me.id, accounts, discovery, log: (m) => console.log(`- ${m}`) });
        requests += studies.reduce((total, x) => total + (x.requests ?? 0), 0);
        const usable = studies.filter((x) => !x.problem);
        const sum = (pick: (x: (typeof studies)[number]) => number | undefined) => usable.reduce((total, x) => total + (pick(x) ?? 0), 0);
        const winners = sum((x) => x.winners);
        const average = sum((x) => x.average);
        const enough = usable.length >= MIN_ACCOUNTS && winners >= MIN_LOOKED_PER_GROUP && average >= MIN_LOOKED_PER_GROUP;
        console.log(`  ${enough ? "Stage 1 can study this format" : "Stage 1 can't study this format yet"}: ${usable.length} of ${studies.length} accounts can be used (it needs ${MIN_ACCOUNTS}), with ${winners} winners and ${average} average Reels between them (it needs ${MIN_LOOKED_PER_GROUP} of each). Instagram gives the video file for ${sum((x) => x.winnersWithVideo)} of those winners and ${sum((x) => x.averageWithVideo)} of those average Reels.`);
        if (!enough) short.push(format);
      }
      console.log(`\nReading them took ${requests} requests to Instagram.${typeof discovery.usage === "number" ? ` Its hourly allowance for reading other accounts is now ${Math.round(discovery.usage)}% used; stage 1 stops reading at ${DISCOVERY_USAGE_STOP}%.` : ""}`);
      if (short.length) {
        console.error(`\nNot enough to study: ${short.join(", ")}.`);
        process.exitCode = 1;
      }
    } finally {
      vault.close();
    }
    return;
  }

  if (command === "research") {
    const { formats, typed } = researchTargets(process.argv.slice(3));
    const vault = connect();
    try {
      const token = await currentToken(vault, { log });
      if (!token) {
        console.error("INSTAGRAM_ACCESS_TOKEN isn't set.");
        process.exit(2);
      }
      const me = await instagramClient(token.token).account();
      const results: ResearchResult[] = [];
      const discovery: DiscoveryState = { set: 0 };
      for (const format of formats) {
        const accounts = accountsFor(format, typed);
        log(`Research, ${format}: studying ${accounts.map((a) => `@${a}`).join(", ") || "no accounts (none are listed for it)"}.`);
        const r = await runResearch({ vault, token: token.token, igUserId: me.id, format, accounts, discovery, log });
        results.push(r);
        console.log(`\n${r.report}\n`);
        if (r.reportFile) log(`The ${format} report is saved as ${r.reportFile}.`);
      }
      const passed = results.filter((r) => r.passed);
      const failed = results.filter((r) => !r.passed);
      if (passed.length) {
        const result = await sendHittaReport({
          project: HITTA_PROJECT,
          title: "Your Instagram research is ready",
          summary: `The Social Media Specialist compared other accounts' winning Reels with their average ones. ${results.map((r) => summaryText(r.findings, r.passed)).join(" ")} The full report is on its Vault page's History and in the run's files.`.slice(0, 900),
          urgency: "low",
        });
        log(result.message);
      }
      // Each report above lists its failed checks.
      if (failed.length) {
        console.error(`The research didn't pass its gate for: ${failed.map((r) => r.format).join(", ")}.`);
        process.exitCode = 1;
      }
    } finally {
      vault.close();
    }
    return;
  }

  if (command === "reel-drafts") {
    const vault = connect();
    try {
      const r = await addReelDrafts({ vault, log });
      log(`Added ${r.added.length} Reel ${r.added.length === 1 ? "draft" : "drafts"}${r.skipped.length ? `; ${r.skipped.length} already there` : ""}. They wait for Thomas's approval on the Vault page.`);
    } finally {
      vault.close();
    }
    return;
  }

  if (command === "publish") {
    const vault = connect();
    try {
      const r = await publishDue({ vault, hitta: (x) => sendHittaReport(x), log });
      log(r.skipped ? `Nothing posted: ${r.skipped}.` : `Posted ${r.published.length}, failed ${r.failed.length}.`);
      if (r.failed.length) process.exitCode = 1;
    } finally {
      vault.close();
    }
    return;
  }

  if (command !== "run") {
    console.error(`Unknown command "${command}". Use requests, run, publish, reel-drafts, preview, diagnose, research, accounts-test, ideas, script, produce, reel, voice-test, instagram-test, page-audit, platforms, youtube-test, youtube-backfill, youtube-video, history, page-repost or hitta-test.`);
    process.exit(2);
  }

  const vault = connect();
  try {
    const { snapshot, alertError } = await runDaily({ vault, hitta: (r) => sendHittaReport(r), log, ask: askClaude, renderer: playwrightRenderer });
    log(`Done: ${snapshot.drafted} drafted, ${snapshot.waiting} waiting for Thomas, ${snapshot.scheduled} scheduled, ${snapshot.published30d} posted in 30 days.`);
    // Anything already approved and due goes out now too.
    const r = await publishDue({ vault, hitta: (x) => sendHittaReport(x), log });
    if (!r.skipped) log(`Posted ${r.published.length}, failed ${r.failed.length}.`);
    await updatePlatforms(vault);
    if (alertError) {
      console.error(`Hitta didn't take the report: ${alertError}`);
      process.exitCode = 1;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await vault
      .saveStatus(false, { checkedAt: new Date().toISOString(), account: null, instagramOk: false, tokenExpiresAt: null, drafted: 0, waiting: 0, scheduled: 0, published30d: 0, notes: [], error: message })
      .catch(() => {});
    await reportFailure(vault, message);
    throw err;
  } finally {
    vault.close();
  }
}

// Stage 5 with the real voice, browser and judge; the video goes to reel/.
async function produce(vault: Vault, subject?: string) {
  const token = await currentToken(vault, { log }).catch(() => null);
  const me = token ? await instagramClient(token.token).account().catch(() => null) : null;
  const { chromium } = await import("playwright");
  return runProduce({
    vault,
    ask: askClaude,
    // askClaudeReading counts the judge's tokens too.
    judge: (dir) => askClaudeReading(dir),
    speak,
    sfx: process.env.REEL_SFX === "off" ? undefined : soundEffect,
    browser: () => chromium.launch(),
    outDir: "reel",
    subject,
    log,
  });
}

// A failed run, once a day at most.
/** The Instagram, Page and YouTube clients for the platforms report (read only). */
async function platformDeps(vault: Vault) {
  let igError: string | null = null;
  const token = await currentToken(vault, { log }).catch((err) => ((igError = err instanceof Error ? err.message : String(err)), null));
  const creds = youtubeCreds();
  return { ig: token ? instagramClient(token.token) : null, igError, page: token ? facebookPageClient(token.token) : null, youtube: creds ? youtubeClient(creds) : null, youtubeOn: youtubeOn() };
}

/** Refreshes the Vault page's platform sections when they're a few hours old (or now, with force); never stops a run. */
async function updatePlatforms(vault: Vault, force = false): Promise<void> {
  try {
    if (await refreshPlatforms(vault, () => platformDeps(vault), { force })) log("Updated the platform sections on the Vault page.");
  } catch (err) {
    log(`Couldn't update the platform sections: ${err instanceof Error ? err.message : err}`);
  }
}

async function reportFailure(vault: Vault, message: string) {
  const key = `run-failed:${new Date().toISOString().slice(0, 10)}`;
  if (await vault.alreadyReported(key).catch(() => true)) return;
  const title = "Your Social Media Specialist's morning run failed";
  const result = await sendHittaReport({
    project: HITTA_PROJECT,
    title,
    summary: `The Social Media Specialist stopped with this error: ${message.slice(0, 200)}. No new Instagram drafts were made today. The run log is in the Social-Media-Specialist repo's Actions tab.`,
    urgency: "normal",
  });
  if (result.ok) await vault.markReported(key, title, "normal").catch(() => {});
}

// Hitta's requests couldn't be read: Thomas hears about it once a day.
async function reportRequestsFailure(vault: Vault, error: string) {
  if (!process.env.HITTA_API_KEY?.trim()) return;
  const key = `hitta-requests-failed:${new Date().toISOString().slice(0, 10)}`;
  if (await vault.alreadyReported(key).catch(() => true)) return;
  const title = "Your Social Media Specialist can't read your requests from Hitta";
  const result = await sendHittaReport({
    project: HITTA_PROJECT,
    title,
    summary: `The Social Media Specialist tried to fetch the questions and tasks you sent through Hitta, but it failed: ${error}. Until this is fixed, it can't answer them. The run log is in the Social-Media-Specialist repo's Actions tab.`,
    urgency: "normal",
  });
  log(`Told Hitta that its requests couldn't be read: ${result.message}`);
  if (result.ok) await vault.markReported(key, title, "normal").catch(() => {});
}

main().catch((err) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});
