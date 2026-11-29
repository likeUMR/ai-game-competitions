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

test("the earliest sourced publication survives alias merging and a later check without a dated announcement", async () => {
  const platform = "https://example.org/events/731";
  const dated = {publishedAt: "2026-10-15T12:15:00Z", publishedAtSource: "https://example.org/announcements/731"};
  const newest = {publishedAt: "2026-11-02", publishedAtSource: platform};
  const options = {
    now, curated: [{...seed, aliases: [platform], verification: {requiredText: ["official rules"]}}],
    fetchImpl: async () => new Response("<main>Official rules</main>"),
    discoverImpl: async () => ({records: [{...seed, id: "platform:731", url: platform,
      lastVerified: now.toISOString(), ...newest}], observations: [ok]})
  };
  const lead = {title: seed.title, url: platform, official: true};
  const result = await buildSnapshot({...options, state: {}, announcementsImpl: async () => ({
    observations: [], leads: [{...lead, ...dated}, {...lead, urlRole: "reference", publishedAt: "2026-01-01", publishedAtSource: platform},
      {...lead, official: false, publishedAt: "2026-01-02", publishedAtSource: platform}]
  })});
  const next = await buildSnapshot({...options, state: result.state, announcementsImpl});
  for (const record of [result.snapshot.open[0], result.state.discovered[0], result.state.checks[seed.id], next.snapshot.open[0]]) {
    assert.equal(record.publishedAt, dated.publishedAt);
    assert.equal(record.publishedAtSource, dated.publishedAtSource);
  }
  assert.equal(next.snapshot.open.length, 1);
  assert.equal(next.snapshot.open[0].id, "platform:731");
});

test("unusable dates or sources leave an otherwise valid event's publication unknown", async () => {
  for (const fields of [{}, {publishedAt: "2026-10-01"}, {publishedAtSource: seed.url},
    {publishedAt: "2026-02-30", publishedAtSource: seed.url},
    {publishedAt: "2026-10-01T14:00:00", publishedAtSource: seed.url},
    {publishedAt: "2026-10-01", publishedAtSource: "javascript:void(0)"}]) {
    const result = await buildSnapshot({curated: [{...seed, ...fields}], now, state: {}, announcementsImpl,
      discoverImpl: async () => ({records: [], observations: [ok]})});
    assert.equal(result.snapshot.open.length, 1);
    assert.equal(result.snapshot.open[0].publishedAt, undefined);
    assert.equal(result.snapshot.open[0].publishedAtSource, undefined);
  }
});
