import {boundary, cleanRecord, reportDay} from "./catalog.mjs";

const dateToken = /(?<!\d)(?:(\d{4})\s*[-./年]\s*)?(\d{1,2})\s*[-./月]\s*(\d{1,2})日?(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?(?!\d)/gu;
const work = /作品提交|提交(?:参赛)?作品|作品征集|投稿(?:时间|期|开始|开放|截止|截至|通道|窗口|日期)|(?:项目|作品)及问卷.{0,32}提交/u;

function instant(value) {
  return typeof value === "string" && value.includes("T") ? boundary(value) : NaN;
}

function localClock(timestamp) {
  return new Date(timestamp + 8 * 3_600_000).toISOString().slice(11, 23);
}

export function possiblyBeforeCraftEnd(value, now) {
  const end = instant(value);
  if (!Number.isFinite(end)) return true;
  return +now < end + (localClock(end) === "23:59:59.000" ? 1000 : 0);
}

function matchesEndpoint(match, timestamp, end) {
  const [, year, month, day, hour, minute, second] = match;
  const calendar = reportDay(new Date(timestamp));
  const suffix = `${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const clock = localClock(timestamp);
  const isMidnight = end && hour === "24" && minute === "00" && (!second || second === "00");
  const ruleDay = isMidnight && clock === "00:00:00.000" ? reportDay(new Date(timestamp - 1)) : calendar;
  if (!ruleDay.endsWith(`-${suffix}`) || (year && !ruleDay.startsWith(`${year}-`))) return null;
  if (!hour) return timestamp;
  if (isMidnight && clock === "23:59:59.000") return timestamp + 1000;
  if (isMidnight && clock === "00:00:00.000") return timestamp;
  const time = `${hour.padStart(2, "0")}:${minute}${second ? `:${second}` : ""}`;
  return clock.startsWith(time) ? timestamp : null;
}

export function craftRecord(lead, listed, detail, lines, now) {
  if (detail.phase !== "active" || detail.status !== "active" || detail.is_submittable !== true ||
      listed.phase !== "active" || listed.is_submittable === false) return null;
  const start = instant(detail.start_at);
  const end = instant(detail.end_at);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || +now < start) return null;
  if ((listed.start_at && instant(listed.start_at) !== start) || (listed.end_at && instant(listed.end_at) !== end)) return null;

  let startRule;
  let endRule;
  let verifiedEnd = end;
  const clauses = lines.flatMap(line => line.normalize("NFKC").split(/[。！？；;\n]/u));
  for (const clause of clauses) {
    if (!work.test(clause) || /报名|激活码|公示|获奖|评审|原定|暂定|拟定|另行通知|预计|作品创建/u.test(clause)) continue;
    const dates = [...clause.matchAll(dateToken)];
    if (!dates.length) continue;
    const range = dates.length === 2 && /[-–—~至到]/.test(clause.slice(dates[0].index + dates[0][0].length, dates[1].index));
    const isStart = range || (dates.length === 1 && /开始|开放|开通/.test(clause));
    const isEnd = range || (dates.length === 1 && /截止|截至|前(?:修改|完成|提交)/.test(clause));
    if (isStart) {
      if (matchesEndpoint(dates[0], start, false) === null) return null;
      startRule = clause.trim();
    }
    if (isEnd) {
      const matched = matchesEndpoint(dates.at(-1), end, true);
      if (matched === null) return null;
      verifiedEnd = Math.max(verifiedEnd, matched);
      endRule = clause.trim();
    }
  }
  if (!startRule || !endRule || +now >= verifiedEnd) return null;
  const cutoff = verifiedEnd === end ? detail.end_at : `${reportDay(new Date(verifiedEnd))}T00:00:00+08:00`;
  const evidence = [
    {url: lead.url, note: `本届详情 ${detail.id} 标题：${detail.title.trim()}。phase=active，is_submittable=true。`},
    {url: lead.url, note: `作品收件字段 start_at=${detail.start_at}，end_at=${detail.end_at}。`},
    ...[...new Set([startRule, endRule])].map(rule => ({url: lead.url, note: `作品提交原文：${rule.slice(0, 240)}`}))
  ];
  const task = clauses.find(clause => /(?:使用|用|通过|基于).{0,18}(?:AI|游点灵|人工智能).{0,18}(?:制作|创作|生成|开发).{0,8}游戏/iu.test(clause));
  return cleanRecord({id: lead.id, url: lead.url, title: lead.title, summary: task?.trim().slice(0, 240),
    submissionStart: detail.start_at, submissionEnd: cutoff, submissionNote: endRule.slice(0, 180),
    lastVerified: now.toISOString(), status: "open", evidence});
}
