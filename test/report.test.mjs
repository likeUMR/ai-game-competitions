import assert from "node:assert/strict";
import test from "node:test";
import {elements, parseHtml, textOf} from "../lib/adapters/html.mjs";
import {renderHtml, renderMarkdown} from "../lib/report.mjs";

const first = {
  id: "cup:42", title: "赛季 ２ <Round 3> & {{points}}", organizer: "Studio 24",
  summary: "提交 3D 游戏，每队 5 人，AI 评分占 70%。", url: "https://example.org/42?a=2&b=3#round-4",
  prizePool: "USD 12,500.50（含非现金奖）", topPrize: "EUR 2,000 现金",
  submissionStart: "2026-10-01", submissionEnd: "2026-11-26T23:59:59Z", submissionNote: "报名在 11 月 24 日结束。",
  tracks: ["3D 创作", "第二赛道"], awards: ["前 5 名"], lastVerified: "2026-11-26",
  evidence: [{url: "https://example.org/rules/7", note: "规则第十二节，修订 3 次"}]
};
const last = {...first, id: "later", title: "待确认开始日", prizePool: null, topPrize: null,
  submissionStart: null, tracks: [], awards: ["前 3 名发放实物，价值未标明"], evidence: []};
const snapshot = {asOf: "2026-11-26T03:00:00Z", date: "2026-11-26", open: [last, first],
  review: [{title: "线索 17", url: "javascript:alert(1)", reviewReason: "等待第 2 次确认"}],
  leads: [], sources: [{source: "来源 4", ok: false, detail: "HTTP 429"}]};
const week = {key: "2026-W48", start: "2026-11-23", end: "2026-11-29"};

for (const period of [undefined, week]) {
  test(`${period ? "weekly" : "daily"} news layout has a linked index, an introduction and exactly three ordered points per event`, () => {
    const html = renderHtml(snapshot, period);
    const tree = parseHtml(html);
    const section = [...elements(tree, element => element.tag === "section")][0];
    const children = section.children.filter(child => typeof child !== "string");
    assert.deepEqual(children.filter(node => node.tag === "h2").map(textOf), [
      period ? "Weekly Highlights" : "Summary", "Table of Contents", "在投赛事"
    ]);
    assert.deepEqual(children.filter(node => node.tag === "h3").map(textOf), [first.title, last.title]);
    assert.equal(children.filter(node => node.attrs.class === "report-point").length, 6);
    for (const record of [first, last]) {
      const start = children.findIndex(node => node.attrs.id === `event-${record.id}`);
      const block = children.slice(start + 1, start + 6);
      assert.deepEqual(block.map(node => node.tag), ["p", "p", "p", "p", "p"]);
      assert.ok(textOf(block[0]).includes(record.summary));
      assert.match(textOf(block[1]), /^1\. 总奖金.*最高单项奖金/u);
      assert.match(textOf(block[2]), /^2\. 投稿开始.*投稿截止/u);
      assert.match(textOf(block[3]), /^3\. 具体赛道/u);
      assert.equal([...elements(block[4], element => element.tag === "a")][0].attrs.href, record.url);
    }
    const links = [...elements(section, element => element.tag === "a")];
    for (const link of links.filter(link => link.attrs.href.startsWith("#"))) {
      assert.ok(children.some(node => node.attrs.id === decodeURIComponent(link.attrs.href.slice(1))));
    }
    assert.ok(!links.some(link => link.attrs.href.startsWith("javascript:")));
    assert.match(textOf(section), /2026-11-27 07:59:59 北京时间/);
    assert.match(textOf(section), /报名在 11 月 24 日结束/);
    assert.match(textOf(section), /前 3 名发放实物，价值未标明/);
    assert.match(textOf(section), /具体赛道 未公布/);
    if (period) assert.match(textOf(section), /2026-11-23 to 2026-11-29 · 截至 2026-11-26 11:00/);
    const markdown = renderMarkdown(snapshot, period);
    assert.equal((markdown.match(/^<strong>[123]<\/strong>\. /gm) || []).length, 6);
    assert.ok(markdown.includes(`[官方发布页](<${first.url}>)`));
    assert.ok(markdown.includes("<strong>12,500.50</strong>"));
  });
}

test("numeric emphasis applies to visible text only, including fullwidth digits, Chinese ordinals and source notes", () => {
  const tree = parseHtml(renderHtml(snapshot, week));
  const body = [...elements(tree, node => node.tag === "body")][0];
  const numbers = [];
  function visit(node, emphasized = false) {
    const active = emphasized || node.attrs.class === "report-number";
    for (const child of node.children) {
      if (typeof child !== "string") visit(child, active);
      else if (active) numbers.push(child);
      else assert.doesNotMatch(child, /\p{Nd}/u);
    }
  }
  visit(body);
  for (const value of ["２", "12,500.50", "70%", "07:59:59", "二", "十二", "429"]) assert.ok(numbers.includes(value), value);
  assert.match(renderHtml(snapshot), /&lt;Round <strong/);
  assert.match(textOf(body), /\{\{points\}\}/);
});

test("an empty edition keeps its timestamp and pending leads outside the verified event list", () => {
  const empty = {...snapshot, open: []};
  const tree = parseHtml(renderHtml(empty));
  assert.equal([...elements(tree, node => node.tag === "h3")].length, 0);
  assert.match(textOf(tree), /已核实 0 场可投稿/);
  assert.match(textOf(tree), /暂未核实仍可投稿的赛事/);
  assert.match(textOf(tree), /等待复核 · 1 场/);
});
