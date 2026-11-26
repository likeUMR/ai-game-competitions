import {mkdir, readFile, rename, writeFile} from "node:fs/promises";
import {dirname, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {findAnnouncements} from "../lib/announcements.mjs";
import {classify, cleanRecord, mergeRecords, reportDay} from "../lib/catalog.mjs";
import {discover} from "../lib/discovery.mjs";
import {renderHtml, renderMarkdown} from "../lib/report.mjs";
import {verifyCurated} from "../lib/verification.mjs";

const project = fileURLToPath(new URL("../", import.meta.url));

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" && fallback !== undefined) return fallback;
    throw error;
  }
}

async function replace(path, text) {
  await mkdir(dirname(path), {recursive: true});
  const draft = `${path}.${process.pid}.tmp`;
  await writeFile(draft, text, "utf8");
  await rename(draft, path);
}

export async function buildSnapshot({curated, state, now, discoverImpl = discover, announcementsImpl = findAnnouncements, fetchImpl = fetch}) {
  const [verified, discovery, announcements] = await Promise.all([
    verifyCurated(curated, state.checks || {}, now, fetchImpl),
    discoverImpl({now, fetchImpl, previous: state.discovered || []}),
    announcementsImpl(fetchImpl)
  ]);
  const observations = [...discovery.observations, ...verified.observations];
  if (!observations.some(item => item.ok)) throw new Error("所有信息源均未能复核，已保留上一期日报");
  const accepted = [];
  for (const raw of discovery.records) {
    try {
      accepted.push(cleanRecord(raw));
    } catch (error) {
      observations.push({source: raw?.title || "赛事记录", ok: false, detail: error.message});
    }
  }
  const discovered = mergeRecords(state.discovered || [], accepted);
  const catalogue = mergeRecords(discovered, verified.records, accepted).map(record => {
    const checked = verified.records.find(seed => seed.id === record.id || canonical(seed.url) === canonical(record.url));
    if (!checked || checked.reviewReason || reportDay(new Date(checked.lastVerified)) !== reportDay(now)) return record;
    return {
      ...record, organizer: checked.organizer || record.organizer, summary: checked.summary || record.summary,
      prizePool: checked.prizePool || record.prizePool, topPrize: checked.topPrize || record.topPrize,
      tracks: checked.tracks?.length ? checked.tracks : record.tracks,
      awards: checked.awards?.length ? checked.awards : record.awards
    };
  });
  const {open, review} = classify(catalogue, now);
  if (!open.length && !discovery.observations.some(item => item.ok)) throw new Error("赛事发现来源全部失败，已保留上一期日报");
  const known = new Set(catalogue.flatMap(record => [record.url, ...record.evidence.map(item => item.url)]).map(canonical));
  const leads = announcements.leads.filter(lead => !known.has(canonical(lead.url)));
  const snapshot = {date: reportDay(now), asOf: now.toISOString(), open, review, leads, sources: [...observations, ...announcements.observations]};
  return {snapshot, state: {version: 1, checks: verified.checks, discovered}};
}

function canonical(url) {
  const page = new URL(url);
  return page.hostname.replace(/^www\./, "") + page.pathname.replace(/^(\/events\/\d+)\/.*$/, "$1").replace(/\/$/, "");
}

async function run() {
  const now = new Date();
  const [curated, state] = await Promise.all([
    readJson(resolve(project, "data/curated.json")),
    readJson(resolve(project, "data/state.json"), {version: 1, discovered: [], checks: {}})
  ]);
  const result = await buildSnapshot({curated, state, now});
  const {snapshot} = result;
  const markdown = renderMarkdown(snapshot);
  const json = value => `${JSON.stringify(value, null, 2)}\n`;
  await Promise.all([
    replace(resolve(project, "reports", `${snapshot.date}.md`), markdown),
    replace(resolve(project, "reports/latest.md"), markdown),
    replace(resolve(project, "index.html"), renderHtml(snapshot)),
    replace(resolve(project, "data/latest.json"), json(snapshot))
  ]);
  await replace(resolve(project, "data/state.json"), json(result.state));
  console.log(`${snapshot.date} · 可投稿 ${snapshot.open.length} 场 · 待复核 ${snapshot.review.length} 场 · 来源检查 ${snapshot.sources.filter(item => item.ok).length}/${snapshot.sources.length}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await run();
}
