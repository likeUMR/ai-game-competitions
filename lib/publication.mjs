import {mkdir, readFile, readdir, rename, rm, rmdir, writeFile} from "node:fs/promises";
import {dirname, join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {boundary, reportDay} from "./catalog.mjs";
import * as report from "./report.mjs";

const dayMs = 86_400_000;
const dayString = milliseconds => new Date(milliseconds).toISOString().slice(0, 10);
const json = value => `${JSON.stringify(value, null, 2)}\n`;

function calendarDay(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(boundary(value)) ? value : null;
}

export function isoWeek(date) {
  if (!calendarDay(date)) throw new RangeError(`无效的刊期日期 ${date}`);
  const midnight = Date.parse(`${date}T00:00:00Z`);
  const monday = midnight - ((new Date(midnight).getUTCDay() + 6) % 7) * dayMs;
  const thursday = monday + 3 * dayMs;
  const year = dayString(thursday).slice(0, 4);
  const number = 1 + Math.floor((thursday - Date.parse(`${year}-01-01T00:00:00Z`)) / (7 * dayMs));
  return {key: `${year}-W${String(number).padStart(2, "0")}`, start: dayString(monday), end: dayString(monday + 6 * dayMs)};
}

function weekFromKey(key) {
  const match = /^(\d{4})-W(0[1-9]|[1-4]\d|5[0-3])$/.exec(key);
  if (!match) return null;
  const january4 = Date.parse(`${match[1]}-01-04T00:00:00Z`);
  const day = calendarDay(dayString(january4 + (Number(match[2]) - 1) * 7 * dayMs));
  const week = day && isoWeek(day);
  return week?.key === key ? week : null;
}

function checkSnapshot(snapshot, date = snapshot?.date) {
  if (!calendarDay(date) || snapshot?.date !== date || typeof snapshot.asOf !== "string" ||
      !snapshot.asOf.includes("T") || !Number.isFinite(boundary(snapshot.asOf)) || reportDay(new Date(snapshot.asOf)) !== date) {
    throw new Error(`快照刊期与实际北京时间不符 ${date} / ${snapshot?.asOf}`);
  }
  if (!Array.isArray(snapshot.open)) throw new Error(`赛事快照缺少在投名单 ${date}`);
  return snapshot;
}

async function orMissing(operation, fallback) {
  try {
    return await operation;
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

const entries = path => orMissing(readdir(path, {withFileTypes: true}), []);
const readText = path => readFile(path, "utf8");

async function datesFromFiles(folder, extension) {
  return (await entries(folder)).filter(item => item.isFile() && item.name.endsWith(extension))
    .map(item => calendarDay(item.name.slice(0, -extension.length))).filter(Boolean);
}

async function replace(path, text) {
  if (await orMissing(readText(path), null) === text) return;
  await mkdir(dirname(path), {recursive: true});
  const draft = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(draft, text, "utf8");
    await rename(draft, path);
  } finally {
    await rm(draft, {force: true});
  }
}

async function withPublicationLock(root, action) {
  const lock = join(root, ".publication-lock.tmp");
  const deadline = Date.now() + 30_000;
  while (true) {
    try {
      await mkdir(lock);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (Date.now() >= deadline) throw new Error(`发布锁占用超时 ${lock}。若上次进程已中止，可清除此空目录后重试。`);
      await delay(50);
    }
  }
  try {
    return await action();
  } finally {
    await rmdir(lock);
  }
}

async function completeEditions(folder, parseName, requiredFiles) {
  const result = [];
  const names = (await entries(folder)).filter(item => item.isDirectory()).map(item => item.name).sort().reverse();
  for (const name of names) {
    const edition = parseName(name);
    if (!edition) continue;
    const files = new Set((await entries(join(folder, name))).filter(item => item.isFile()).map(item => item.name));
    if (requiredFiles.every(file => files.has(file))) result.push(edition);
  }
  return result;
}

async function renderDaily(root, snapshot, renderer) {
  const directory = join(root, "output", snapshot.date);
  const html = renderer.renderHtml(snapshot);
  const markdown = renderer.renderMarkdown(snapshot);
  await replace(join(directory, "wechat.html"), html);
  await replace(join(directory, "daily.md"), markdown);
  await replace(join(root, "reports", `${snapshot.date}.md`), markdown);
}

async function renderWeekly(root, snapshot, week, renderer) {
  const directory = join(root, "output", "weekly", week.key);
  const html = renderer.renderHtml(snapshot, week);
  const markdown = renderer.renderMarkdown(snapshot, week);
  await replace(join(directory, "weekly.html"), html);
  await replace(join(directory, "weekly.md"), markdown);
}

async function generate({root, incoming, state, renderer}) {
  const output = join(root, "output");
  const reports = join(root, "reports");
  const snapshots = join(root, "data", "snapshots");
  const latestPath = join(root, "data", "latest.json");
  const snapshotPath = date => join(snapshots, `${date}.json`);
  const dates = new Set(await datesFromFiles(snapshots, ".json"));
  const selected = new Map();
  const snapshotFor = async date => selected.get(date) ?? checkSnapshot(JSON.parse(await readText(snapshotPath(date))), date);
  const latestText = await orMissing(readText(latestPath), null);
  const latest = latestText === null ? null : checkSnapshot(JSON.parse(latestText));
  for (const candidate of [latest, incoming].filter(Boolean)) {
    const date = candidate.date;
    const stored = dates.has(date) ? await snapshotFor(date) : null;
    selected.set(date, stored && Date.parse(stored.asOf) > Date.parse(candidate.asOf) ? stored : candidate);
    dates.add(date);
  }
  if (!dates.size) throw new Error("没有可供排版的赛事快照，请检查 data/latest.json");
  for (const [date, snapshot] of selected) await replace(snapshotPath(date), json(snapshot));

  const newest = [...dates].sort().at(-1);
  const toRender = incoming ? new Set([...selected.keys(), newest]) : dates;
  const weeksToRender = new Set();
  for (const date of toRender) {
    await renderDaily(root, await snapshotFor(date), renderer);
    weeksToRender.add(isoWeek(date).key);
  }
  const daily = await completeEditions(output, calendarDay, ["wechat.html", "daily.md"]);
  const publishedDays = [...new Set([...daily, ...await datesFromFiles(reports, ".md")])].sort().reverse();
  for (const date of [...new Set([...dates, ...publishedDays])].sort().reverse()) {
    const week = isoWeek(date);
    if (!weeksToRender.has(week.key)) continue;
    weeksToRender.delete(week.key);
    if (dates.has(date)) await renderWeekly(root, await snapshotFor(date), week, renderer);
  }
  const weekly = await completeEditions(join(output, "weekly"), weekFromKey, ["weekly.html", "weekly.md"]);
  const archive = {daily, weekly};
  const latestDay = publishedDays[0];
  const latestMarkdown = latestDay === daily[0] ? join(output, latestDay, "daily.md") : join(reports, `${latestDay}.md`);
  await replace(join(reports, "latest.md"), await readText(latestMarkdown));
  if (weekly.length) {
    await replace(join(reports, "weekly", "latest.md"), await readText(join(output, "weekly", weekly[0].key, "weekly.md")));
  }
  if (incoming && incoming.date === latestDay && Date.parse(incoming.asOf) === Date.parse(selected.get(incoming.date).asOf)) {
    await replace(latestPath, json(incoming));
    if (state !== undefined) {
      const statePath = join(root, "data", "state.json");
      if (state.leadsCheckedAt) {
        const stored = JSON.parse(await orMissing(readText(statePath), "{}"));
        if (stored.leadsCheckedAt > state.leadsCheckedAt) state = {...state, leadsCheckedAt: stored.leadsCheckedAt, leads: stored.leads};
      }
      await replace(statePath, json(state));
    }
  }
  await replace(join(root, "display", "archive.js"), `globalThis.REPORT_ARCHIVE = ${JSON.stringify(archive, null, 2)};\n`);
  return archive;
}

export async function publishSnapshot({root, snapshot, state, renderer = report}) {
  checkSnapshot(snapshot);
  return withPublicationLock(root, () => generate({root, incoming: snapshot, state, renderer}));
}

export function rebuildPublications({root, renderer = report}) {
  return withPublicationLock(root, () => generate({root, renderer}));
}

export function saveUnpublishedLeads(root, leads, asOf) {
  return withPublicationLock(root, async () => {
    const path = join(root, "data", "state.json");
    const stored = JSON.parse(await orMissing(readText(path), "{}"));
    const latest = JSON.parse(await orMissing(readText(join(root, "data", "latest.json")), "{}"));
    if (latest.asOf > asOf || stored.leadsCheckedAt > asOf) return;
    await replace(path, json({...stored, version: 2, leadsCheckedAt: asOf, leads}));
  });
}
