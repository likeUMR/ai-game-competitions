import {isMain} from "../lib/entry.mjs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {boundary, classify, cleanRecord, mergeRecords, reportDay, sameEvent} from "../lib/catalog.mjs";
import {checkDraft, exclusionFor, localize, validateExclusions} from "../lib/editorial.mjs";
import {publishSnapshot} from "../lib/publication.mjs";
import {signatureOf, verifyCurated} from "../lib/verification.mjs";
import {readJson} from "./daily.mjs";

const project = fileURLToPath(new URL("../", import.meta.url));
const fingerprint = ({lastVerified, checkedAt, ...fields}) => signatureOf(fields).slice(0, 20);
const brief = item => [item.id, item.title, item.submissionStart, item.submissionEnd, item.reviewReason || item.reason].filter(Boolean).join(" · ");

async function load(root, now) {
  const data = (file, fallback) => readJson(resolve(root, "data", file + ".json"), fallback);
  const [draft, latest, previous, translations, exclusions, curated] = await Promise.all([
    data("draft", null), data("latest", {}), data("state", {}), data("translations", {}), data("exclusions", []), data("curated")
  ]);
  checkDraft(draft, reportDay(now), now, latest);
  validateExclusions(exclusions);
  return {draft, latest, previous, translations, exclusions, curated};
}

export function reviewText({draft, latest, previous, translations, exclusions, curated = []}) {
  const {snapshot, upcoming, rejected} = draft;
  const lines = [snapshot.date + " 规则初稿 " + snapshot.asOf];
  if (latest.reviewedAt && latest.collectedAt === snapshot.asOf) lines.push("本轮已复核 " + latest.reviewedAt);
  const seen = new Set(previous.reviewed || []);
  const known = item => seen.has(fingerprint(item));
  function group(label, items, show = brief) {
    lines.push("\n" + label + "（" + items.length + "）");
    lines.push(...items.map(show));
  }
  const excluded = item => exclusionFor(item, exclusions);
  const open = snapshot.open.filter(item => !excluded(item));
  group("在投，★ 表示新增或有变", open, item => {
    const entry = localize(item, translations);
    const missing = ["summary", "tracks", "prizePool", "topPrize", "submissionStart", "submissionEnd"]
      .filter(key => !entry[key]?.length);
    const detail = known(item) ? "" : "\n  " + [item.url, item.summary, item.prizePool, item.topPrize].filter(Boolean).join(" · ");
    return (known(item) ? "" : "★ ") + brief(entry) + (missing.length ? " 缺 " + missing.join("/") : "") + detail;
  });
  group("较上期复核稿移出", (latest.open || []).filter(old => !open.some(item => sameEvent(old, item))));
  group("待核及线索", [...snapshot.review, ...snapshot.leads].filter(item => !excluded(item)),
    item => brief(item) + " " + item.url);
  group("将开放或有变", upcoming.filter(item => !excluded(item) && (!known(item) ||
    boundary(item.submissionStart) < boundary(snapshot.asOf) + 2 * 86400000)));
  const visible = [...open, ...snapshot.review, ...snapshot.leads, ...upcoming];
  group("已剔除但规则又检出且内容有变", visible.filter(item => excluded(item) && !known(item)),
    item => brief(item) + " " + excluded(item).reason);
  const fresh = rejected.filter(item => !known(item) && !excluded(item) && !visible.some(row => sameEvent(row, item)));
  group("新筛除项，按需在 draft.rejected 查摘录", fresh, item =>
    (item.hinted ? "★ " : "") + item.title + " " + item.url + (item.hinted && item.excerpt ? "\n  " + item.excerpt : ""));
  const pendingUrls = new Set(visible.flatMap(item => [item.url,
    curated.find(seed => sameEvent(seed, item))?.verification?.url]).filter(Boolean));
  group("新增或影响在投和待核赛事的来源故障", snapshot.sources.filter(item => !item.ok && (!known(item) || pendingUrls.has(item.url))),
    item => [item.source, item.detail, item.url].join(" "));
  return lines.join("\n");
}

export async function finalize({root = project, now = new Date(), fetchImpl = fetch} = {}) {
  const {draft, exclusions, translations, curated} = await load(root, now);
  const {snapshot, state, upcoming, rejected} = draft;
  const visible = [...snapshot.open, ...snapshot.review, ...upcoming];
  // The collector already checked the other sites. Only visit new or edited official rules here.
  const edits = curated.filter(item => !state.checks[item.id] || state.checks[item.id].signature !== signatureOf(item));
  const fresh = await verifyCurated(edits, state.checks, now, fetchImpl);
  const changed = fresh.records.map(cleanRecord);
  const replaced = item => changed.some(record => sameEvent(record, item));
  const kept = item => !exclusionFor(item, exclusions) && !replaced(item);
  const records = mergeRecords(visible.filter(kept), changed.filter(item => !exclusionFor(item, exclusions)));
  const {open, review} = classify(records, now);
  const translate = item => localize(item, translations, true);
  // Keep draft failures in draft.json, but show the final result of each rechecked rule.
  const sources = snapshot.sources.filter(old => !fresh.observations.some(entry =>
    entry.source === old.source && entry.url === old.url));
  sources.push(...fresh.observations);
  const reviewedAt = now.toISOString();
  const result = {
    date: snapshot.date, asOf: reviewedAt, collectedAt: snapshot.asOf, reviewedAt,
    open: open.map(translate), review: review.map(translate), leads: snapshot.leads.filter(kept).map(translate), sources
  };
  const reviewed = [...visible, ...snapshot.leads, ...rejected, ...sources.filter(item => !item.ok)].map(fingerprint);
  await publishSnapshot({root, snapshot: result, state: {...state, reviewed, checks: {...state.checks, ...fresh.checks},
    leads: state.leads.filter(kept)}});
  return result;
}

if (isMain(import.meta)) {
  if (process.argv.includes("--finalize")) {
    const result = await finalize();
    console.log(result.date + " 复核稿，在投 " + result.open.length + " 场，国外 " +
      result.open.filter(item => item.region === "国外").length + " 场，待核 " + (result.review.length + result.leads.length) + " 条");
    for (const item of result.open) console.log(brief(item));
  } else {
    const options = await load(project, new Date());
    if (options.latest.carriedFrom) {
      const day = reportDay(new Date(options.latest.carriedFrom));
      const approved = await readJson(resolve(project, "data/snapshots", day + ".json"), null);
      if (approved?.reviewedAt === options.latest.carriedFrom) options.latest = approved;
    }
    console.log(reviewText(options));
  }
}
