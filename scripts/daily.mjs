import {readFile, rename, writeFile} from "node:fs/promises";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {findAnnouncements} from "../lib/announcements.mjs";
import {reviewCandidates} from "../lib/candidates.mjs";
import {classify, cleanRecord, firstPublication, mergeRecords, reportDay, sameEvent} from "../lib/catalog.mjs";
import {discover} from "../lib/discovery.mjs";
import {saveUnpublishedLeads} from "../lib/publication.mjs";
import {verifyCurated} from "../lib/verification.mjs";

const project = fileURLToPath(new URL("../", import.meta.url));

export async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" && fallback !== undefined) return fallback;
    throw error;
  }
}

export async function buildSnapshot({curated, watchlist = [], state, now, discoverImpl = discover, announcementsImpl = findAnnouncements, fetchImpl = fetch}) {
  const [verified, discovery, announcements] = await Promise.all([
    verifyCurated(curated, state.checks || {}, now, fetchImpl),
    discoverImpl({now, fetchImpl, previous: state.discovered || []}),
    announcementsImpl(fetchImpl, {now})
  ]);
  const observations = [...discovery.observations, ...verified.observations];
  const accepted = [];
  for (const raw of [...discovery.records, ...(discovery.reviewRecords || [])]) {
    try {
      accepted.push(cleanRecord(raw));
    } catch (error) {
      observations.push({source: raw?.title || "赛事记录", ok: false, detail: error.message});
    }
  }
  const publishedLeads = [...(state.leads || []), ...announcements.leads]
    .filter(lead => lead?.official === true && lead.urlRole !== "reference" && lead.publishedAt);
  function withPublication(record, previous) {
    const matches = publishedLeads.filter(lead => sameEvent(record, lead));
    return {...record, ...firstPublication(record, previous, ...matches)};
  }
  const discovered = mergeRecords(state.discovered || [], accepted).map(record => withPublication(record));
  const seeds = verified.records.map(record => {
    const check = verified.checks[record.id];
    const enriched = withPublication(record, check);
    if (check) Object.assign(check, firstPublication(enriched));
    return enriched;
  });
  const catalogue = mergeRecords(discovered, seeds, accepted).map(record => {
    const checked = verified.records.find(seed => sameEvent(seed, record));
    if (!checked || checked.reviewReason || reportDay(new Date(checked.lastVerified)) !== reportDay(now)) return record;
    // Keep a verified official submission window if the adapter could not extract any dates.
    if (checked.status === "closed") return {...record, status: "closed"};
    const fillWindow = record.status === "review" && !record.submissionStart && !record.submissionEnd &&
      record.reviewReason === "候选缺少明确的投稿起始或截止日期" && checked.submissionStart && checked.submissionEnd;
    return {
      ...record, ...(checked.region ? {region: checked.region} : {}),
      ...(fillWindow ? {submissionStart: checked.submissionStart, submissionEnd: checked.submissionEnd,
        status: checked.status, reviewReason: null} : {}),
      organizer: checked.organizer || record.organizer, summary: checked.summary || record.summary,
      submissionNote: checked.submissionNote || record.submissionNote,
      prizePool: checked.prizePool || record.prizePool, topPrize: checked.topPrize || record.topPrize,
      tracks: checked.tracks?.length ? checked.tracks : record.tracks,
      awards: checked.awards?.length ? checked.awards : record.awards
    };
  });
  const candidates = await reviewCandidates({
    watchlist, announced: announcements.leads, previous: state.leads || [], catalogue: [...catalogue, ...verified.records], now, fetchImpl
  });
  const {open, review, upcoming} = classify([...catalogue, ...candidates.records], now);
  const nextState = {version: 2, checks: verified.checks, discovered, leads: candidates.state, leadsCheckedAt: now.toISOString()};
  if (!observations.some(item => item.ok) && !candidates.confirmed) {
    if (candidates.state.length && (announcements.leads.length || candidates.observations.some(item => item.ok))) {
      return {snapshot: null, state: nextState};
    }
    throw new Error("正式赛事来源均未能复核，已保留上一期日报");
  }
  const snapshot = {
    date: reportDay(now), asOf: now.toISOString(), open, review, leads: candidates.leads,
    sources: [...observations, ...announcements.observations, ...candidates.observations]
  };
  return {snapshot, state: nextState, upcoming, rejected: [...(discovery.rejected || []), ...(announcements.rejected || [])]};
}

export async function runDaily({root = project, now = new Date(), discoverImpl, announcementsImpl, fetchImpl} = {}) {
  const [curated, watchlist, state] = await Promise.all([
    readJson(resolve(root, "data/curated.json")),
    readJson(resolve(root, "data/watchlist.json"), []),
    readJson(resolve(root, "data/state.json"), {version: 1, discovered: [], checks: {}})
  ]);
  const draft = await buildSnapshot({curated, watchlist, state, now, discoverImpl, announcementsImpl, fetchImpl});
  const {snapshot, state: nextState} = draft;
  if (!snapshot) {
    await saveUnpublishedLeads(root, nextState.leads, now.toISOString());
    return {deferred: true, date: reportDay(now), leads: nextState.leads};
  }
  const path = resolve(root, "data/draft.json");
  const temp = path + "." + process.pid + ".tmp";
  await writeFile(temp, JSON.stringify(draft, null, 2) + "\n", "utf8");
  await rename(temp, path);
  return snapshot;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const latest = await readJson(resolve(project, "data/latest.json"), {});
  if (process.argv.includes("--if-needed") && latest.reviewedAt && latest.date === reportDay(new Date())) {
    console.log("今日已复核，跳过延迟的采集。");
    process.exit(0);
  }
  const snapshot = await runDaily();
  if (snapshot.deferred) process.exitCode = 1;
  console.log(snapshot.deferred ? `${snapshot.date} · 正式赛事复核未成功，保留上一期并保存 ${snapshot.leads.length} 条线索` :
    `初稿 ${snapshot.date} · 可投稿 ${snapshot.open.length} 场 · 待复核 ${snapshot.review.length} 场 · 线索 ${snapshot.leads.length} 条 · 来源检查 ${snapshot.sources.filter(item => item.ok).length}/${snapshot.sources.length}`);
}
