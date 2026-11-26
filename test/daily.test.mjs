import assert from "node:assert/strict";
import test from "node:test";
import {buildSnapshot} from "../scripts/daily.mjs";

const now = new Date("2026-11-26T09:00:00+08:00");
const seed = {
  id: "example", title: "参赛测试", url: "https://example.org/tournament", tracks: ["策略"], awards: ["冠军"],
  submissionStart: "2026-11-01", submissionEnd: "2026-12-03", lastVerified: "2026-11-25",
  topPrize: "人民币 500 元", evidence: [{url: "https://example.org/rules", note: "主办方规则"}]
};
const ok = {source: "来源甲", ok: true, detail: "已检查"};
const announcementsImpl = async () => ({observations: [], leads: []});

test("a total outage cannot replace the last snapshot, including with stored open items", async () => {
  await assert.rejects(buildSnapshot({curated: [], now, announcementsImpl, state: {discovered: [seed]}, discoverImpl: async () => ({
    observations: [{...ok, ok: false}], records: []
  })}), /保留上一期/);
});

test("daily refresh applies corrections, keeps source-backed details and isolates malformed candidates", async () => {
  const {snapshot} = await buildSnapshot({
    now, state: {}, curated: [seed], announcementsImpl,
    discoverImpl: async () => ({
      records: [{...seed, submissionEnd: "2026-12-05", topPrize: null, awards: [], lastVerified: "2026-11-26"}, {id: "bad"}],
      observations: [ok]
    })
  });
  assert.equal(snapshot.open.length, 1);
  assert.equal(snapshot.open[0].submissionEnd, "2026-12-05");
  assert.equal(snapshot.open[0].topPrize, "人民币 500 元");
  assert.deepEqual(snapshot.open[0].awards, ["冠军"]);
  assert.ok(snapshot.sources.some(source => !source.ok));
});
