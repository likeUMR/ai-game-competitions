import assert from "node:assert/strict";
import {mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {relevance} from "../lib/adapters/evidence.mjs";
import {verifyCurated} from "../lib/verification.mjs";
import {localize} from "../lib/editorial.mjs";
import {renderHtml, renderMarkdown} from "../lib/report.mjs";
import {runDaily} from "../scripts/daily.mjs";
import {finalize, reviewText} from "../scripts/review.mjs";

const now = new Date("2026-12-16T02:30:00Z");
const url = "https://itch.io/jam/project";
const record = {id: "itch:12", title: "Agent Game Jam", url, summary: "Create a game with AI.",
  status: "open", submissionStart: "2026-12-11", submissionEnd: "2026-12-20", lastVerified: now.toISOString(),
  evidence: [{url, note: "AI 要求：Create a game with AI."}]};
const translation = {region: "国外", title: "智能体游戏创作赛", summary: "用智能体制作新游戏。", tracks: ["游戏开发"]};

test("negations and compulsory disclosures are not AI creation requirements", () => {
  const base = ["Your game must be playable."];
  for (const line of [
    "You should not make any part of the game (art, audio, code snippets) using AI.",
    "You’ll need to include an AI disclosure.", "All tools are welcome. AI assistance is welcome.",
    "No generative AI. Make your game with AI."
  ]) assert.equal(relevance([...base, line]), null, line);
  for (const line of ["Yes, please use AI somewhere in your project.", "Must use any amount of AI",
    "Pick ONE AI coding agent and let it write your whole game."]) assert.ok(relevance([...base, line]), line);
  assert.ok(relevance(["Only projects created exclusively via AI are permitted.", "Games must be submitted as a single HTML file."]));
  assert.equal(relevance(["Only projects created exclusively via AI are permitted.", "Send us an illustration."]), null);
  assert.ok(relevance(["Build an AI agent that can coordinate with other agents and win ranked 3v3 battles."]));
  assert.ok(relevance(["Prepare by training agentic AI to win this 3 vs 3 game."]));
});

test("required AI-generated game assets qualify, optional use and disclosure alone do not", () => {
  const rule = "Your game's code, visuals, and audio must 100% be AI-generated.";
  assert.ok(relevance([rule, "Submit a playable game."]));
  assert.equal(relevance(["Audio must be entirely AI-generated.", "Submit a song."]), null);
  assert.equal(relevance(["Submit a playable game.", "AI is optional.", rule]), null);
  assert.equal(relevance(["Submit a playable game.", "Code must be AI-generated only if you choose the tutorial."]), null);
});

test("only explicit opt-in can verify terms from an official description tag", async () => {
  const fetchImpl = async () => new Response('<meta content="AI 游戏 12 月征集" name="description"><main>主页</main>');
  for (const enabled of [false, true]) {
    const seed = {...record, verification: {includeDescription: enabled, requiredText: ["AI 游戏 12 月征集"]}};
    const result = await verifyCurated([seed], {}, now, fetchImpl);
    assert.equal(result.observations[0].ok, enabled);
  }
});

test("an overseas review cannot change identity, dates, links or eligibility through translations", () => {
  const copy = localize(record, {[record.id]: {...translation, id: "new", submissionEnd: "2099-01-01", status: "closed", url: "https://other.com"}}, true);
  for (const key of ["id", "url", "status", "submissionEnd"]) assert.equal(copy[key], record[key]);
  assert.equal(copy.originalTitle, record.title);
  assert.throws(() => localize(record, {}, true), /中文标题/);
  assert.throws(() => localize(record, {[record.id]: {...translation, tracks: ["AI game creation"]}}, true), /中文说明/);
});

test("collect, inspect changes, edit only one source, finalize, and suppress repeated rejects", async context => {
  const root = await mkdtemp(join(tmpdir(), "editorial-"));
  context.after(() => rm(root, {recursive: true, force: true}));
  await mkdir(join(root, "data"));
  const file = name => join(root, "data", name + ".json");
  const put = (name, value) => writeFile(file(name), JSON.stringify(value));
  const read = async name => JSON.parse(await readFile(file(name), "utf8"));
  const past = {...record, id: "past", url: url + "-ended", submissionEnd: "2026-12-16T02:31:00Z"};
  const bad = {...record, id: "false-positive", url: url + "-exclude"};
  const seed = {...record, id: "local", url: "https://example.cn/cup", title: "创意游戏竞赛", summary: "创作游戏。",
    evidence: [{url: "https://example.cn/cup", note: "参赛规则"}],
    verification: {requiredText: ["官方征集"]}};
  const fail = {title: "疑似漏收", url: "https://example.cn/missed", hinted: true, excerpt: "智能体对局"};
  const calls = [];
  const fetchImpl = async link => { calls.push(link); return new Response("官方征集"); };
  await put("curated", [seed]);
  await runDaily({root, now, fetchImpl, announcementsImpl: async () => ({leads: [], observations: []}),
    discoverImpl: async () => ({records: [record, past, bad], observations: [], rejected: [fail]})});
  const draft = await read("draft");
  const exclusions = [{id: "other-id", url: bad.url, reason: "只有声明要求"}];
  await put("exclusions", exclusions);
  const translations = {[record.id]: translation};
  const options = {draft, latest: {}, previous: {}, translations, exclusions};
  assert.match(reviewText(options), /疑似漏收/);
  assert.doesNotMatch(reviewText(options), /false-positive/);
  await assert.rejects(finalize({root, now, fetchImpl}), /中文标题/);
  await assert.rejects(read("latest"), {code: "ENOENT"});
  await put("translations", translations);
  const added = {...seed, id: "added", title: "补回赛事", url: fail.url};
  draft.snapshot.sources.push({url: added.url, source: added.title, ok: false, detail: "条款变更"});
  await put("draft", draft);
  await put("curated", [seed, added]);
  const reviewed = await finalize({root, now: new Date(+now + 120000), fetchImpl});
  assert.deepEqual(calls, [seed.url, added.url]);
  assert.deepEqual(reviewed.sources.filter(item => item.url === added.url).map(item => item.ok), [true]);
  assert.deepEqual(reviewed.open.map(item => item.id).sort(), ["added", "itch:12", "local"]);
  assert.doesNotMatch(reviewText({...options, previous: await read("state")}), /疑似漏收/);
  for (const week of [undefined, {key: "2026-W51", start: "2026-12-14", end: "2026-12-20"}]) {
    const html = renderHtml(reviewed, week);
    assert.match(html, /class="region-tag"[^>]+>国外<\/span>智能体游戏创作赛/);
    assert.doesNotMatch(html, /Agent Game Jam|Create a game/);
    assert.match(renderMarkdown(reviewed, week), /〔国外〕智能体游戏创作赛/);
  }
  await assert.rejects(finalize({root, now: new Date("2026-12-16T16:00:00Z")}), /当日有效初稿/);
  assert.deepEqual(await read("latest"), reviewed);
});
