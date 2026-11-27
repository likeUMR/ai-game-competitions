import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {buildSnapshot} from "../scripts/daily.mjs";
import {renderHtml, renderMarkdown} from "../lib/report.mjs";
import {eligibility} from "../lib/catalog.mjs";

const url = "https://organizer.test/contest";
const dates = `<main><h1>Chess AI Cup</h1><p>Submit an autonomous agent that plays chess.</p>
  <p>Submissions open November 1, 2026.</p><p>Final submission deadline December 3, 2026.</p></main>`;
const observation = {source: "赛事目录", ok: true};
const known = {
  id: "host-cup", title: "已核实的主赛", url: `${url}?id=1`, aliases: ["https://modelscope.cn/events/394/介绍"],
  lastVerified: "2026-11-26", submissionStart: "2026-11-01", submissionEnd: "2026-12-03",
  evidence: [{url: `${url}/partner-rules`, note: "同时提及独立合作赛事"}]
};

function issue({state = {}, now = "2026-11-27", curated = [], announced = [], watchlist = [],
  fetchImpl = async () => new Response("<main>详情待公布</main>")} = {}) {
  return buildSnapshot({
    curated, watchlist, state, now: new Date(`${now}T07:00:00Z`), fetchImpl,
    discoverImpl: async () => ({records: [], observations: [observation]}),
    announcementsImpl: async () => ({leads: announced, observations: []})
  });
}

test("manual clues and past announcements survive a catalogue outage and appear in both editions", async () => {
  const clue = {id: "tencent-craftbuddy", title: "腾讯游点灵", url: `${url}/product`, urlRole: "reference"};
  const external = {title: "高校征集", source: "赛事公告", url: `${url}/school`};
  const received = [];
  const first = await issue({watchlist: [clue], announced: [external], fetchImpl: async address => {
    received.push(address);
    return new Response(dates);
  }});
  assert.deepEqual(received.sort(), [clue.url, external.url].sort());
  assert.equal(first.snapshot.open.length, 0);
  const second = await buildSnapshot({
    curated: [], watchlist: [clue], state: first.state, now: new Date("2026-11-28T07:00:00Z"),
    fetchImpl: async () => new Response("", {status: 503}),
    discoverImpl: async () => ({observations: [observation], records: []}),
    announcementsImpl: async () => ({leads: [], observations: [{...observation, ok: false}]})
  });
  assert.equal(second.snapshot.leads.length, 2);
  for (const item of second.snapshot.leads) {
    assert.equal(item.firstSeen, "2026-11-27");
    assert.match(item.reason, /503/);
  }
  assert.match(renderHtml(second.snapshot), /腾讯游点灵/);
  assert.match(renderMarkdown(second.snapshot, {key: "2026-W48", start: "2026-11-23", end: "2026-11-29"}), /高校征集/);
  assert.ok(second.snapshot.sources.some(source => source.url === clue.url && !source.ok));
});

test("only an event ID or edition URL reconciles candidates, never shared evidence or product pages", async () => {
  const lead = (id, url, other = {}) => ({id, title: id, url, ...other});
  const {snapshot} = await issue({curated: [known], watchlist: [
    lead("other-id", `${url}?utm_medium=app&id=1`),
    lead("primary-alias", "https://www.modelscope.cn/events/394"),
    lead("partner", `${url}/partner-rules`, {urlRole: "reference"}),
    lead("second-partner", `${url}/partner-rules`, {urlRole: "reference"}),
    lead("separate-cup", `${url}?id=2`),
    lead("specific-fragment", `${url}#/contests/2`),
    lead("same-reference-as-primary", known.url, {urlRole: "reference"})
  ]});
  assert.deepEqual(snapshot.open.map(item => item.id), [known.id]);
  assert.deepEqual(snapshot.leads.map(item => item.id).sort(),
    ["partner", "second-partner", "separate-cup", "specific-fragment", "same-reference-as-primary"].sort());
});

test("an official submission window promotes the pending event once and the deadline retires it", async () => {
  const pending = {id: "cup", title: "Chess AI Cup", url: `${url}/product`, urlRole: "reference"};
  const first = await issue({watchlist: [pending]});
  const tracked = {id: pending.id, title: pending.title, url: `${url}?id=3`, official: true};
  const fetchImpl = async () => new Response(dates);
  const second = await issue({state: first.state, watchlist: [tracked], announced: [{...tracked, id: undefined}], fetchImpl});
  assert.deepEqual(second.snapshot.open.map(item => item.id), [tracked.id]);
  assert.equal(second.snapshot.leads.length, 0);
  const offline = await issue({state: second.state, now: "2026-11-28", fetchImpl: async () => { throw new Error("timeout"); }});
  assert.equal(offline.snapshot.open[0].lastVerified, second.snapshot.open[0].lastVerified);
  const changed = await issue({state: offline.state, now: "2026-11-29"});
  assert.deepEqual(changed.snapshot.review.map(item => item.id), [tracked.id]);
  assert.equal(changed.snapshot.open.length, 0);
  const ended = await issue({state: second.state, now: "2026-12-04", fetchImpl});
  assert.equal(ended.snapshot.open.length + ended.snapshot.review.length + ended.snapshot.leads.length, 0);
});

test("a curated promotion keeps the event out of the pending queue across future runs", async () => {
  const clue = {id: known.id, title: known.title, url: `${url}/product`, urlRole: "reference"};
  const first = await issue({watchlist: [clue]});
  const second = await issue({state: first.state, curated: [known], watchlist: [clue],
    fetchImpl: async () => { throw new Error("a matched clue should not be requested"); }});
  assert.equal(second.snapshot.open.length, 1);
  assert.equal(second.state.leads.length, 0);
  assert.equal(second.snapshot.leads.length, 0);
});

test("游点灵本届由官方目录和报道同时发现，领码截止后仍可交作品，次届有独立身份", async () => {
  const curated = JSON.parse(await readFile(new URL("../data/curated.json", import.meta.url), "utf8"));
  const tencent = curated.find(item => item.id === "tencent-craftbuddy-national-ai-game-contest-2026");
  assert.equal(tencent.tracks.length, 10);
  const fetchImpl = async () => new Response(tencent.verification.requiredText.join(" "));
  const announcements = [
    {title: tencent.title, url: "https://craft.qq.com/chat?tab=event-4", official: true},
    {title: tencent.title, url: "https://hack123.henryht.sh/h/tencent-youdianling-ai-game-contest-2026"},
    {title: "另一届活动", url: "https://craft.qq.com/chat?tab=event-5", rulesUrl: "https://awards.craft.qq.com/", official: true}
  ];
  const {snapshot} = await issue({curated: [tencent], announced: announcements, fetchImpl});
  assert.deepEqual(snapshot.open.map(item => item.id), [tencent.id]);
  assert.deepEqual(snapshot.leads.map(item => item.title), ["另一届活动"]);
  assert.equal(eligibility(snapshot.open[0], new Date("2026-12-08T23:59:59+08:00")), "open");
  assert.equal(eligibility(snapshot.open[0], new Date("2026-12-09T00:00:00+08:00")), "closed");
});
