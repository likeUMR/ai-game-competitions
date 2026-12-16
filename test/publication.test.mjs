import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdir, mkdtemp, readFile, rm, stat, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {promisify} from "node:util";
import {runInNewContext} from "node:vm";
import {reportDay} from "../lib/catalog.mjs";
import {isoWeek, publishSnapshot, rebuildPublications} from "../lib/publication.mjs";
import {renderHtml, renderMarkdown} from "../lib/report.mjs";
import {runDaily} from "../scripts/daily.mjs";
import {finalize} from "../scripts/review.mjs";

const renderer = {
  renderHtml: (...args) => JSON.stringify(["html", ...args]),
  renderMarkdown: (...args) => JSON.stringify(["markdown", ...args])
};
const read = (root, file) => readFile(join(root, file), "utf8");
const send = (root, snapshot) => publishSnapshot({root, snapshot, state: {checkedAt: snapshot.asOf}, renderer});
const renderCli = fileURLToPath(new URL("../scripts/render.mjs", import.meta.url));
const run = promisify(execFile);

async function project(context) {
  const root = await mkdtemp(join(tmpdir(), "competition-publication-"));
  context.after(() => rm(root, {recursive: true, force: true, maxRetries: 4, retryDelay: 50}));
  return root;
}

async function put(root, file, text) {
  const path = join(root, file);
  await mkdir(dirname(path), {recursive: true});
  await writeFile(path, text, "utf8");
}

async function readArchive(root) {
  const browser = {};
  runInNewContext(await read(root, "display/archive.js"), browser);
  return JSON.parse(JSON.stringify(browser.REPORT_ARCHIVE));
}

function edition(asOf, title) {
  const date = reportDay(new Date(asOf));
  return {
    date, asOf, open: [{
      id: "tournament", title, url: "https://example.test/tournament", organizer: "主办方",
      submissionStart: date, submissionEnd: date, status: "open",
      lastVerified: reportDay(new Date(Date.parse(asOf) - 86_400_000)), tracks: [], awards: [],
      evidence: [{note: "投稿规则", url: "https://example.test/rules"}]
    }],
    review: [], leads: [], sources: [{source: "官方复核", ok: false, detail: "保留上次核实日期"}]
  };
}

test("ISO weeks use the Shanghai issue date, including December in W01 and January in W53", () => {
  assert.deepEqual(isoWeek("2024-12-30"), {key: "2025-W01", start: "2024-12-30", end: "2025-01-05"});
  const week53 = {key: "2026-W53", start: "2026-12-28", end: "2027-01-03"};
  for (const day of ["2026-12-28", "2027-01-01", "2027-01-03"]) assert.deepEqual(isoWeek(day), week53);
  assert.deepEqual(isoWeek("2027-01-04"), {key: "2027-W01", start: "2027-01-04", end: "2027-01-10"});
  assert.deepEqual(isoWeek("2026-11-26"), {key: "2026-W48", start: "2026-11-23", end: "2026-11-29"});
  assert.throws(() => isoWeek("2025-02-29"), RangeError);
});

test("migration, same-day reruns and historical backfills keep the freshest edition of each week", async context => {
  const root = await project(context);
  const monday = edition("2026-12-27T16:05:00Z", "周一截止");
  const fridayMorning = edition("2027-01-01T09:00:00+08:00", "上午截止");
  const fridayLater = edition("2027-01-01T05:00:00Z", "当天下午可投");
  const nextMonday = edition("2027-01-03T16:01:00Z", "下周赛事");
  const saturday = edition("2027-01-02T03:08:00Z", "周六实际在投");
  const thursday = edition("2026-12-31T06:00:00Z", "周四截止");
  const week53 = isoWeek(fridayLater.date);
  const week01 = isoWeek(nextMonday.date);
  await put(root, "data/latest.json", JSON.stringify(monday));
  await send(root, fridayMorning);
  assert.equal(await read(root, `reports/${monday.date}.md`), renderer.renderMarkdown(monday));
  await send(root, fridayLater);
  const rerun = await send(root, fridayLater);
  assert.deepEqual(rerun, {daily: [fridayLater.date, monday.date], weekly: [week53]});
  await send(root, fridayMorning);
  assert.equal(await read(root, `output/${fridayLater.date}/wechat.html`), renderer.renderHtml(fridayLater));
  assert.equal(await read(root, `output/weekly/${week53.key}/weekly.md`), renderer.renderMarkdown(fridayLater, week53));
  assert.equal(await read(root, "reports/latest.md"), renderer.renderMarkdown(fridayLater));
  assert.deepEqual(JSON.parse(await read(root, "data/latest.json")), fridayLater);
  assert.deepEqual(JSON.parse(await read(root, "data/state.json")), {checkedAt: fridayLater.asOf});

  await send(root, nextMonday);
  await send(root, saturday);
  const archive = await send(root, thursday);
  assert.deepEqual(archive, {
    daily: [nextMonday.date, saturday.date, fridayLater.date, thursday.date, monday.date], weekly: [week01, week53]
  });
  assert.deepEqual(await readArchive(root), archive);
  assert.equal(await read(root, `output/weekly/${week53.key}/weekly.html`), renderer.renderHtml(saturday, week53));
  assert.equal(await read(root, `output/weekly/${week01.key}/weekly.md`), renderer.renderMarkdown(nextMonday, week01));
  assert.equal(await read(root, "reports/weekly/latest.md"), renderer.renderMarkdown(nextMonday, week01));
  assert.equal(await read(root, "reports/latest.md"), renderer.renderMarkdown(nextMonday));
  assert.deepEqual(JSON.parse(await read(root, "data/latest.json")), nextMonday);
  assert.deepEqual(JSON.parse(await read(root, "data/state.json")), {checkedAt: nextMonday.asOf});
  for (const snapshot of [monday, thursday, fridayLater, saturday, nextMonday]) {
    assert.equal(await read(root, `reports/${snapshot.date}.md`), await read(root, `output/${snapshot.date}/daily.md`));
    assert.deepEqual(JSON.parse(await read(root, `data/snapshots/${snapshot.date}.json`)), snapshot);
  }
});

test("the classic script lists complete, calendar-valid editions including older rendered-only history", async context => {
  const root = await project(context);
  const current = edition("2026-11-26T10:00:00Z", "本期");
  await put(root, "display/archive.js", "throw Error('stale index');");
  for (const date of ["2026-11-27", "2026-02-30"]) {
    await put(root, `output/${date}/wechat.html`, "HTML");
    await put(root, `output/${date}/daily.md`, "存档日报");
  }
  for (const week of ["2026-W48", "2025-W01", "2025-W53", "2026-W00"]) {
    await put(root, `output/weekly/${week}/weekly.html`, "HTML");
    await put(root, `output/weekly/${week}/weekly.md`, "存档周刊");
  }
  await put(root, "output/2026-11-28/wechat.html", "只有 HTML");
  await mkdir(join(root, "output/2026-11-28/daily.md"));
  await put(root, "output/weekly/2026-W49/weekly.md", "只有 Markdown");
  await put(root, "reports/2026-11-25.md", "迁移前的单份 Markdown");
  await send(root, current);
  assert.deepEqual(await readArchive(root), {
    daily: ["2026-11-27", current.date], weekly: [isoWeek(current.date), isoWeek("2025-01-01")]
  });
  assert.equal(await read(root, "reports/latest.md"), "存档日报");
  assert.equal(await read(root, "reports/weekly/latest.md"), "存档周刊");
  assert.equal(await read(root, "reports/2026-11-25.md"), "迁移前的单份 Markdown");
  await put(root, "reports/2026-12-01.md", "迁移前更新的日报");
  await send(root, current);
  assert.equal(await read(root, "reports/latest.md"), "迁移前更新的日报");
  assert.deepEqual((await readArchive(root)).daily, ["2026-11-27", current.date]);
});

test("a verified empty issue closes the weekly list at the actual cutoff in both public formats", async context => {
  const root = await project(context);
  const earlier = edition("2026-11-23T02:00:00Z", "只开放到周一的赛事");
  const empty = {...edition("2026-11-26T03:45:00Z", "空期"), open: []};
  await publishSnapshot({root, snapshot: earlier});
  await publishSnapshot({root, snapshot: empty});
  await publishSnapshot({root, snapshot: earlier});
  for (const filename of ["weekly.html", "weekly.md"]) {
    const text = (await read(root, `output/weekly/2026-W48/${filename}`)).replace(/<[^>]+>/g, "");
    for (const label of ["2026-W48", "2026-11-23", "2026-11-29", "2026-11-26 11:45", "0 场可投稿"]) {
      assert.ok(text.includes(label), `${filename} 缺少 ${label}`);
    }
    assert.doesNotMatch(text, /只开放到周一的赛事/);
  }
  const archivedDaily = await read(root, `output/${earlier.date}/wechat.html`);
  assert.match(archivedDaily.replace(/<[^>]+>/g, ""), /只开放到周一的赛事/);
});

test("the offline CLI rebuilds real HTML and Markdown from saved snapshots without changing the inputs", async context => {
  const root = await project(context);
  const older = edition("2024-12-29T02:00:00Z", "周日旧赛事");
  const latest = edition("2024-12-29T17:34:00Z", "跨年周在投");
  const latestBytes = `\n${JSON.stringify(latest)}\r\n`;
  const stateBytes = '{"checks":{"kept":"原采集状态"}}\r\n';
  const homepage = "<!doctype html><title>独立首页</title>\n";
  await put(root, "data/latest.json", latestBytes);
  await put(root, "data/state.json", stateBytes);
  await put(root, "data/curated.json", "采集器输入不参与离线排版");
  await put(root, "index.html", homepage);
  const denyNetwork = `import {Socket} from "node:net";
    globalThis.fetch = Socket.prototype.connect = () => { process.exitCode = 99; throw Error("offline"); };`;
  const offlineOptions = `${process.env.NODE_OPTIONS || ""} --import=data:text/javascript,${encodeURIComponent(denyNetwork)}`.trim();
  const command = process.env.npm_execpath
    ? [process.env.npm_execpath, "--prefix", fileURLToPath(new URL("../", import.meta.url)), "run", "render", "--"]
    : [renderCli];
  const offline = () => run(process.execPath, [...command, "--root", root],
    {cwd: root, env: {...process.env, NODE_OPTIONS: offlineOptions, TZ: "America/Los_Angeles"}});
  const inputMtime = () => stat(join(root, "data/latest.json"), {bigint: true}).then(info => info.mtimeNs);
  const firstMtime = await inputMtime();
  await offline();
  assert.equal(await read(root, "data/latest.json"), latestBytes);
  assert.equal(await inputMtime(), firstMtime);
  assert.deepEqual(JSON.parse(await read(root, `data/snapshots/${latest.date}.json`)), latest);
  assert.deepEqual(await readArchive(root), {daily: [latest.date], weekly: [isoWeek(latest.date)]});

  await put(root, "data/latest.json", JSON.stringify(older));
  await put(root, `output/${latest.date}/daily.md`, "损坏的日报");
  await rm(join(root, `output/weekly/${isoWeek(latest.date).key}/weekly.html`));
  await offline();
  for (const snapshot of [older, latest]) {
    const week = isoWeek(snapshot.date);
    assert.equal(await read(root, `output/${snapshot.date}/wechat.html`), renderHtml(snapshot));
    assert.equal(await read(root, `output/${snapshot.date}/daily.md`), renderMarkdown(snapshot));
    assert.equal(await read(root, `output/weekly/${week.key}/weekly.html`), renderHtml(snapshot, week));
    assert.equal(await read(root, `output/weekly/${week.key}/weekly.md`), renderMarkdown(snapshot, week));
  }
  assert.equal(await read(root, "reports/latest.md"), renderMarkdown(latest));
  assert.equal(await read(root, "reports/weekly/latest.md"), renderMarkdown(latest, isoWeek(latest.date)));
  assert.deepEqual(await readArchive(root), {daily: [latest.date, older.date], weekly: [isoWeek(latest.date), isoWeek(older.date)]});
  assert.equal(await read(root, "data/latest.json"), JSON.stringify(older));
  assert.equal(await read(root, "data/state.json"), stateBytes);
  assert.equal(await read(root, "index.html"), homepage);
});

test("overlapping publishers serialize, and an interrupted render can be retried from the saved issue", async context => {
  const root = await project(context);
  const newer = edition("2026-11-26T06:00:00Z", "较新核实");
  const older = edition("2026-11-25T04:00:00Z", "较早核实");
  const failWeekly = {...renderer, renderHtml(snapshot, week) {
    if (week) throw new Error("排版中断");
    return renderer.renderHtml(snapshot);
  }};
  await assert.rejects(publishSnapshot({root, snapshot: newer, state: {}, renderer: failWeekly}), /排版中断/);
  await assert.rejects(read(root, "data/latest.json"), {code: "ENOENT"});
  await assert.rejects(read(root, "display/archive.js"), {code: "ENOENT"});
  await rebuildPublications({root, renderer});
  const publications = await Promise.allSettled([send(root, newer), send(root, older)]);
  for (const publication of publications) {
    if (publication.status === "rejected") throw publication.reason;
  }
  assert.deepEqual(await readArchive(root), {daily: [newer.date, older.date], weekly: [isoWeek(newer.date)]});
  assert.equal(await read(root, "reports/weekly/latest.md"), renderer.renderMarkdown(newer, isoWeek(newer.date)));
  assert.deepEqual(JSON.parse(await read(root, "data/latest.json")), newer);
  assert.deepEqual(JSON.parse(await read(root, "data/state.json")), {checkedAt: newer.asOf});
  await assert.rejects(send(root, {...newer, date: older.date}), /实际北京时间/);
});

test("offline daily collection publishes the verified submission note and falls back to the discovered note", async context => {
  const root = await project(context);
  const snapshot = edition("2026-11-26T02:00:00Z", "独立报名赛事");
  const seed = {...snapshot.open[0], submissionNote: "报名须在 11 月 25 日完成",
    verification: {url: snapshot.open[0].url, requiredText: ["open for submissions"]}};
  const discovered = {...snapshot.open[0], lastVerified: snapshot.date, submissionNote: "平台报名待确认"};
  const inputs = {
    root, now: new Date(snapshot.asOf), fetchImpl: async () => new Response("Open for submissions"),
    announcementsImpl: async () => ({observations: [], leads: []}),
    discoverImpl: async () => ({records: [discovered], observations: [{source: "测试赛事平台", ok: true}]})
  };
  await put(root, "index.html", "独立首页");
  await put(root, "data/curated.json", JSON.stringify([seed]));
  await put(root, "data/watchlist.json", JSON.stringify([{id: "manual", title: "手工登记线索", url: "https://organizer.test/product", urlRole: "reference"}]));
  await runDaily(inputs);
  await assert.rejects(read(root, "data/latest.json"), {code: "ENOENT"});
  const verified = await finalize(inputs);
  assert.equal(verified.open[0].submissionNote, seed.submissionNote);
  assert.deepEqual(verified.leads.map(item => item.id), ["manual"]);
  await put(root, "data/curated.json", JSON.stringify([{...seed, submissionNote: null}]));
  await runDaily(inputs);
  const fallback = await finalize(inputs);
  assert.equal(fallback.open[0].submissionNote, discovered.submissionNote);
  assert.deepEqual(JSON.parse(await read(root, "data/latest.json")), fallback);
  assert.equal(await read(root, "reports/weekly/latest.md"), renderMarkdown(fallback, isoWeek(snapshot.date)));
  const state = await read(root, "data/state.json");
  await assert.rejects(runDaily({...inputs, now: new Date("2026-11-27T02:00:00Z"),
    fetchImpl: async () => { throw new Error("离线"); },
    discoverImpl: async () => ({records: [], observations: [{source: "测试赛事平台", ok: false}]})
  }), /保留上一期/);
  assert.equal(await read(root, "data/state.json"), state);
  const pendingOnly = await runDaily({...inputs, now: new Date("2026-11-27T04:00:00Z"),
    discoverImpl: async () => ({records: [], observations: []}),
    fetchImpl: async () => { throw new Error("详情暂时离线"); },
    announcementsImpl: async () => ({leads: [{title: "新公告", url: "https://organizer.test/new"}], observations: [{source: "目录", ok: true}]})
  });
  assert.equal(pendingOnly.deferred, true);
  assert.deepEqual(JSON.parse(await read(root, "data/latest.json")), fallback);
  assert.ok(JSON.parse(await read(root, "data/state.json")).leads.some(item => item.title === "新公告"));
  assert.deepEqual(await readArchive(root), {daily: [snapshot.date], weekly: [isoWeek(snapshot.date)]});
  assert.equal(await read(root, "index.html"), "独立首页");
});
