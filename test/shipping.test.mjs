import {test} from "node:test";
import assert from "node:assert/strict";
import {carryForward} from "../scripts/continuity.mjs";
import {checkPages, expectedPages} from "../scripts/check-pages.mjs";
import {renderMarkdown} from "../lib/report.mjs";

const today = "2026-12-21";
const now = new Date(today + "T07:00:00Z");
const approved = "2026-12-20T03:30:00Z";
const item = {id: "demo", title: "已核准赛事", url: "https://example.com/jam", status: "open",
  lastVerified: "2026-12-20", submissionStart: "2026-12-10", submissionEnd: "2026-12-22",
  tracks: [], awards: [], evidence: [], summary: "提交游戏智能体。"};
const latest = {date: "2026-12-20", asOf: approved, reviewedAt: approved, open: [item]};
const draft = {snapshot: {date: today, asOf: today + "T01:00:00Z",
  sources: [{source: "采集", ok: true}], open: [item]}, state: {}};

test("a missing review can only carry an already approved listing, never draft copy", () => {
  const data = structuredClone(draft);
  data.snapshot.open[0].title = "未经复核的修改";
  data.snapshot.open.push({...item, id: "new"});
  const temp = carryForward(latest, data, [], now);
  assert.deepEqual(temp.open, [item]);
  assert.equal(temp.reviewedAt, undefined);
  assert.equal(temp.carriedFrom, approved);
  assert.match(renderMarkdown(temp), /临时版.*今日复核未完成/);
  assert.equal(carryForward({...latest, date: today, reviewedAt: now.toISOString(),
    asOf: now.toISOString()}, data, [], now), null);
});

test("no stale drafts, withdrawn, changed, expired or excluded entries can be renewed", () => {
  for (const patch of [{status: "closed"}, {submissionEnd: today}, {url: "https://example.com/other"},
    {reviewReason: "待核"}, {lastVerified: "2026-11-01"}]) {
    const data = structuredClone(draft);
    Object.assign(data.snapshot.open[0], patch);
    assert.throws(() => carryForward(latest, data, [], now), /没有可安全/);
  }
  assert.throws(() => carryForward(latest, draft, [{...item, reason: "不符"}], now), /没有可安全/);
  assert.throws(() => carryForward(latest, draft, [], new Date("2026-12-22")), /当日有效/);
  assert.throws(() => carryForward({...latest, reviewedAt: null}, draft, [], now), /复核基线/);
  assert.throws(() => carryForward(latest, {...draft, snapshot: {...draft.snapshot, sources: []}}, [], now), /可用来源/);
});

test("the canonical root, manifest, reader, JSON, daily and weekly must all match, including same-day edits", async () => {
  const pages = await expectedPages();
  const base = "https://likeumr.github.io/ai-game-competitions/";
  assert.equal(pages.size, 6);
  assert.ok(pages.has(""));
  const fake = bad => async url => {
    assert.ok(url.startsWith(base));
    const key = url.slice(base.length);
    return new Response(key === bad ? "stale" : pages.get(key));
  };
  await checkPages(pages, fake());
  for (const path of pages.keys()) await assert.rejects(checkPages(pages, fake(path)), /内容与发布稿不同/);
  await assert.rejects(checkPages(pages, async () => new Response("", {status: 404})), /HTTP 404/);
  await assert.rejects(expectedPages("2099-01-01"), /缺少当天/);
});
