import {isMain} from "../lib/entry.mjs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {eligibility, reportDay} from "../lib/catalog.mjs";
import {checkDraft, exclusionFor, validateExclusions} from "../lib/editorial.mjs";
import {publishSnapshot} from "../lib/publication.mjs";
import {readJson} from "./daily.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

// A late runner may only renew listings whose public terms were already approved.
// The new candidates and changed terms stay in the draft until editorial review.
export function carryForward(latest, draft, exclusions, now) {
  const date = reportDay(now);
  if (latest.reviewedAt && latest.date === date && latest.reviewedAt === latest.asOf) return null;
  checkDraft(draft, date, now, latest);
  validateExclusions(exclusions);
  const approvedAt = latest.reviewedAt || latest.carriedFrom;
  if (!approvedAt || !Number.isFinite(Date.parse(approvedAt)) ||
      (latest.reviewedAt && latest.asOf !== latest.reviewedAt)) throw Error("缺少可信复核基线");
  const {snapshot} = draft;
  if (!snapshot.sources.some(source => source.ok)) throw Error("当日没有可用来源");
  const open = [];
  for (const approved of latest.open) {
    const matching = snapshot.open.filter(item => item.id === approved.id);
    if (matching.length !== 1 || exclusionFor(approved, exclusions)) continue;
    const item = matching[0];
    if (["url", "submissionStart", "submissionEnd"].some(key => item[key] !== approved[key]) ||
        eligibility(item, now) !== "open" || eligibility(approved, now) !== "open") continue;
    open.push(approved);
  }
  if (!open.length) throw Error("没有可安全沿用的赛事，保留上一期并要求人工检查");
  return {date, asOf: now.toISOString(), collectedAt: snapshot.asOf, carriedFrom: approvedAt,
    open, review: [], leads: [], sources: snapshot.sources};
}

if (isMain(import.meta)) {
  const data = name => readJson(resolve(root, "data", name + ".json"));
  const next = carryForward(await data("latest"), await data("draft"), await data("exclusions"), new Date());
  if (next) {
    await publishSnapshot({root, snapshot: next});
    console.warn("::warning::尚无当日复核稿，临时沿用 " + next.open.length + " 场已复核赛事。新线索留待复核。");
  }
}
