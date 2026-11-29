import assert from "node:assert/strict";
import test from "node:test";
import {boundary, classify, cleanRecord, eligibility, mergeRecords, reportDay} from "../lib/catalog.mjs";
import {renderHtml, renderMarkdown} from "../lib/report.mjs";
import {verifyCurated} from "../lib/verification.mjs";

const now = new Date("2026-11-26T11:00:00+08:00");
const record = {
  id: "alpha", title: "Alpha", url: "https://example.test/alpha", organizer: "Organizer",
  submissionStart: "2026-11-01", submissionEnd: "2026-11-26", lastVerified: "2026-11-26",
  tracks: [], awards: [], prizePool: null, topPrize: null,
  evidence: [{url: "https://example.test/rules", note: "Rules"}]
};

test("date precision and UTC offsets retain the actual submission window", () => {
  const exact = {...record, submissionEnd: "2026-11-26T03:00:00Z"};
  assert.equal(eligibility(exact, now), "closed");
  assert.equal(eligibility(record, new Date("2026-11-26T23:59:59+08:00")), "open");
  assert.equal(eligibility(record, new Date("2026-11-27T00:00:00+08:00")), "closed");
  assert.equal(reportDay(new Date("2026-11-26T18:00:00Z")), "2026-11-27");
  assert.ok(Number.isNaN(boundary("2026-02-30")));
  assert.throws(() => cleanRecord({...record, submissionStart: "2026-13-01"}));
});

test("only recently verified incomplete windows enter the open list", () => {
  const incomplete = {...record, submissionStart: null, submissionEnd: null};
  assert.equal(eligibility(incomplete, now), "review");
  assert.equal(eligibility({...incomplete, status: "open"}, now), "open");
  assert.equal(eligibility({...incomplete, status: "open", lastVerified: "2026-11-23"}, now), "review");
  assert.equal(eligibility({...record, status: "cancelled"}, now), "closed");
  assert.equal(eligibility({...record, lastVerified: "2026-11-01"}, now), "review");
  assert.equal(eligibility({...record, submissionStart: "2026-11-28", submissionEnd: null}, now), "upcoming");
});

test("same official page merges across sources and missing starts sort last", () => {
  const same = {...record, id: "platform-alpha", url: `${record.url}/?utm_campaign=public`, prizePool: "USD 500"};
  const older = {...record, lastVerified: "2026-11-20", submissionEnd: "2026-12-10"};
  const beta = {...record, id: "beta", title: "Beta", url: "https://example.test/beta", submissionStart: null, status: "open"};
  const merged = mergeRecords([record, beta], [same], [older]);
  assert.equal(merged.length, 2);
  const {open} = classify(merged, now);
  assert.deepEqual(open.map(item => item.title), ["Alpha", "Beta"]);
  assert.equal(open[0].prizePool, "USD 500");
  assert.equal(open[0].submissionEnd, record.submissionEnd);
});

test("a scheduled curated entry opens on a successful in-window check only when opted in", async () => {
  const seed = {...record, status: "upcoming", submissionStart: "2026-11-27T18:00:00+08:00", submissionEnd: "2026-12-13",
    verification: {openDuringWindow: true, requiredText: ["Upload your entry"]}};
  const verify = async (entry, instant, checks = {}, html = "Upload your entry") => {
    const date = new Date(instant);
    const result = await verifyCurated([entry], checks, date, async () => new Response(html));
    return {checks: result.checks, status: eligibility(result.records[0], date)};
  };
  const before = await verify(seed, "2026-11-27T17:59:59+08:00");
  assert.equal(before.status, "upcoming");
  assert.equal((await verify(seed, "2026-11-27T18:00:00+08:00", before.checks)).status, "open");
  const morning = "2026-11-28T08:17:00+08:00";
  assert.equal((await verify(seed, morning, before.checks)).status, "open");
  assert.equal((await verify(seed, morning, before.checks, "Schedule changed")).status, "review");
  assert.equal((await verify({...seed, verification: {requiredText: seed.verification.requiredText}}, morning)).status, "review");
  assert.equal((await verify(seed, "2026-12-14T00:00:00+08:00", before.checks)).status, "closed");
});

test("changed official text quarantines a seed even if the next check times out", async () => {
  const seed = {...record, verification: {url: record.url, requiredText: ["Entries accepted now"]}};
  const changed = await verifyCurated([seed], {}, now, async () => new Response("<p>New schedule</p>"));
  assert.equal(eligibility(changed.records[0], now), "review");
  const offline = await verifyCurated([seed], changed.checks, now, async () => { throw new Error("timeout"); });
  assert.equal(eligibility(offline.records[0], now), "review");
  const restored = await verifyCurated([seed], offline.checks, now, async () => new Response("<p>Entries <b>accepted</b> now</p>"));
  assert.equal(eligibility(restored.records[0], now), "open");
  const challenge = await verifyCurated([seed], restored.checks, new Date(+now + 86_400_000),
    async () => new Response("<main>环境异常，请完成验证后继续访问。</main>"));
  assert.equal(challenge.observations[0].ok, false);
  assert.equal(challenge.records[0].lastVerified, restored.records[0].lastVerified);
  assert.equal(challenge.records[0].reviewReason, null);
});

test("reports preserve unknown money and escape untrusted source markup", () => {
  assert.equal(cleanRecord({...record, topPrize: 0}).topPrize, "0");
  assert.throws(() => cleanRecord({...record, url: "javascript:alert(1)"}));
  const snapshot = {asOf: now.toISOString(), date: reportDay(now), open: [cleanRecord({...record, title: "<script>Event</script>"})], review: [], sources: []};
  assert.match(renderHtml(snapshot), /&lt;script&gt;/);
  assert.doesNotMatch(renderHtml(snapshot), /<script>Event/);
  assert.match(renderMarkdown(snapshot), /最高单项奖金　未公布/);
});
