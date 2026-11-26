import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {findAnnouncements} from "../lib/announcements.mjs";
import {classify, cleanRecord, mergeRecords, reportDay} from "../lib/catalog.mjs";
import {discover} from "../lib/discovery.mjs";
import {publishSnapshot} from "../lib/publication.mjs";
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
      submissionNote: checked.submissionNote || record.submissionNote,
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

export async function runDaily({root = project, now = new Date(), discoverImpl, announcementsImpl, fetchImpl} = {}) {
  const [curated, state] = await Promise.all([
    readJson(resolve(root, "data/curated.json")),
    readJson(resolve(root, "data/state.json"), {version: 1, discovered: [], checks: {}})
  ]);
  const {snapshot, state: nextState} = await buildSnapshot({curated, state, now, discoverImpl, announcementsImpl, fetchImpl});
  await publishSnapshot({root, snapshot, state: nextState});
  return snapshot;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const snapshot = await runDaily();
  console.log(`${snapshot.date} · 可投稿 ${snapshot.open.length} 场 · 待复核 ${snapshot.review.length} 场 · 来源检查 ${snapshot.sources.filter(item => item.ok).length}/${snapshot.sources.length}`);
}
