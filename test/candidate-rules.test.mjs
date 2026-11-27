import assert from "node:assert/strict";
import test from "node:test";
import {assessCandidate} from "../lib/candidate-rules.mjs";
import {cleanRecord, eligibility} from "../lib/catalog.mjs";

const candidate = Object.freeze({id: "winter-jam", title: "2026 冬季 AI 游戏赛", url: "https://jam.example/rules"});
const now = new Date("2026-11-27T04:00:00Z");
const task = "<p>参赛者必须使用生成式 AI 制作可玩的游戏。</p>";
const dates = "作品征集时间：2026年11月1日至2026年12月5日";
const assess = (body, at = now) => assessCandidate(candidate, `<main>${body}</main>`, at);

function rejected(html) {
  const result = assess(html);
  assert.ok(!result.record && result.reason, JSON.stringify(result));
}

test("正式收件日程和奖金保留原文，日期按主表口径判定", () => {
  const {record} = assess(`${task}<p>报名截止：2026年11月10日；${dates}</p>
    <p>赛事总奖金：人民币 3 万元；冠军奖金：5000 元。</p>`);
  assert.deepEqual(record, cleanRecord(record));
  assert.deepEqual([record.submissionStart, record.submissionEnd, record.status], ["2026-11-01", "2026-12-05", "open"]);
  assert.deepEqual([record.prizePool, record.topPrize], ["赛事总奖金：人民币 3 万元；", "冠军奖金：5000 元。"]);
  assert.ok(record.evidence.some(item => item.url === candidate.url && item.note === dates));
  assert.equal(record.lastVerified, now.toISOString());
  assert.equal(assess(`${task}<p>作品征集时间：2026年11月1日至12月5日</p>`, new Date("2026-10-31T08:00:00Z")).record.status, "upcoming");
});

test("专门赛道已明确开放时仅需截止，精确到时立即关闭", () => {
  const cutoff = "作品投稿截止：2026年11月27日 12:00（北京时间）";
  const body = `<h2>AI 游戏创作赛道</h2><p>现已开放投稿。</p><p>${cutoff}</p><p>合作赛事总奖池 20 万元。</p>`;
  const before = new Date(+now - 1);
  const {record} = assess(body, before);
  assert.deepEqual(record.tracks, ["AI 游戏创作赛道"]);
  assert.deepEqual([record.submissionStart, record.submissionEnd, eligibility(record, before)], [null, "2026-11-27T12:00:00+08:00", "open"]);
  assert.equal(record.prizePool, null);
  const expired = assess(body).record;
  assert.equal(expired.status, "closed");
  assert.ok(expired.evidence.some(item => item.note === cutoff));
});

test("报名、评审、赛后练习和孤立的投稿截止都不足以晋级", () => {
  for (const schedule of [
    "<p>报名时间：2026年11月1日至2026年12月5日</p><p>评审截止：2026年12月20日</p>",
    "<p>现已开放报名。</p><p>投稿截止：2026年12月5日</p>",
    "<h2>赛后练习</h2><p>正在接受投稿。</p><p>投稿截止：2027年12月5日</p>",
    `<p><strong>赛后练习</strong></p><p>${dates}</p>`,
    "<p>作品提交系统维护时间：2026年11月1日至2026年12月5日</p>",
    `<aside>${dates}</aside><footer>现已开放投稿</footer>`,
    "<p>现已开放投稿。</p>"
  ]) rejected(task + schedule);
});

test("综合赛须将 AI 与游戏关联到同一参赛任务", () => {
  for (const brief of [
    "<h1>用 AI 制作游戏大赛</h1><p>欢迎提交原创作品。</p>",
    "<h2>人工智能赛道</h2><p>使用 AI 识别病灶。</p><h2>游戏赛道</h2><p>开发桌面游戏。</p>",
    "<p>提交可玩的游戏作品，可以使用 AI 工具。</p>",
    "<p>参赛者可用 AI 创作游戏。</p>",
    "<aside>AI 游戏创作赛道</aside><p>提交可玩的游戏作品。</p>"
  ]) rejected(`${brief}<p>${dates}</p>`);
  rejected(`<h2>AI 游戏赛道</h2><h2>医疗赛道</h2><p>${dates}</p>`);
  const {record} = assess(`<h2>游戏赛道</h2><p>参赛作品必须使用生成式 AI。</p><p>${dates}</p>
    <h2>医疗赛道</h2><p>作品提交已截止。</p>`);
  assert.deepEqual([record.status, record.tracks], ["open", ["游戏赛道"]]);
});

test("年份、精确时刻的时区、日历日期或相互冲突的截止无法核实时留待复核", () => {
  for (const end of ["12月5日", "2026年12月5日 17:00", "2026年12月5日 17:00 CST", "2026年11月31日",
    "2026年12月5日</p><p>投稿截止：2026年12月6日"]) {
    rejected(`${task}<p>正在接受投稿。</p><p>投稿截止：${end}</p>`);
  }
  rejected(`${task}<p>作品征集时间：2026年12月1日至1月3日</p>`);
});

test("主办方明确关闭优先于日程，并保留关闭原句", () => {
  const note = "本届大赛已结束，现仅开放赛后练习。";
  const {record} = assess(`${task}<p>${dates}</p><p>${note}</p><h2>赛后练习</h2><p>现已开放投稿。</p>`);
  assert.equal(eligibility(record, now), "closed");
  assert.deepEqual(record.evidence, [{url: candidate.url, note}]);
  assert.equal(assess(`${task}<p>报名已结束。</p><p>${dates}。逾期不再接受投稿。</p>`).record.status, "open");
});

test("英文官规复用任务和投稿日程证据，保留 UTC 精度", () => {
  const english = "<p>Submit an autonomous agent that plays chess.</p><p>Submissions are now open.</p>";
  const {record} = assess(`${english}<p>Final submission deadline: December 5, 2026 at 17:00 UTC.</p>`);
  assert.deepEqual([record.status, record.submissionEnd, record.topPrize], ["open", "2026-12-05T17:00:00Z", null]);
  rejected(`${english}<p>Final submission deadline: December 5, 2026 at 17:00 local time.</p>`);
  rejected("<p>Submit an autonomous agent that plays chess.</p><p>Submissions are open from December 1, 2026.</p><p>Final submission deadline: December 5, 2026.</p>");
});
