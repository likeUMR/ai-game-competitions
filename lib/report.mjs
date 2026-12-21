import prizeRates from "../data/prize-reference-rates.json" with {type: "json"};
import {boundary, reportDay} from "./catalog.mjs";
import {newsHtml, newsMarkdown} from "./news-edition.mjs";
import {rankedPrizes} from "./prize-ranking.mjs";
import {localize} from "./editorial.mjs";
import curated from "../data/curated.json" with {type: "json"};
import exclusions from "../data/exclusions.json" with {type: "json"};

const unknown = "未公布";
const dayMs = 86_400_000;
const timeFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit"
});

function dateLabel(value) {
  if (!value) return unknown;
  if (value.length === 10) return value;
  return `${timeFormatter.format(new Date(value)).replace(/:00$/, "")} 北京时间`;
}

function prizeParts(label, value, amount) {
  if (!amount) return [`${label}　${value || unknown}`];
  const {start, end, unitEnd, rank, total} = amount;
  const qualifier = value.slice(unitEnd).match(/^(?:以上|以下|起)/u)?.[0] || "";
  const badgeAt = unitEnd + qualifier.length;
  return [
    `${label}　${value.slice(0, start)}`, {kind: "amount", text: value.slice(start, end)}, value.slice(end, badgeAt),
    rank === null ? {kind: "tag", text: "未参评", title: `${label}缺少可比较的金额或汇率`} :
      {kind: "rank", rank, total, title: `本期${label}第 ${rank} 名，共 ${total} 场参评`},
    value.slice(badgeAt)
  ];
}

function rankedDays(records, field, issueDay) {
  const issueMidnight = boundary(issueDay);
  const byId = new Map();
  for (const record of records) {
    const instant = boundary(record[field]);
    if (Number.isFinite(instant)) {
      const day = reportDay(new Date(instant));
      byId.set(record.id, (boundary(day) - issueMidnight) / dayMs);
    }
  }
  const ordered = [...byId.values()].sort((left, right) => left - right);
  const firstIndex = new Map();
  ordered.forEach((days, index) => {
    if (!firstIndex.has(days)) firstIndex.set(days, index);
  });
  const lastRank = firstIndex.get(ordered.at(-1));
  return new Map([...byId].map(([id, delta]) => [id, {delta, position: lastRank ? firstIndex.get(delta) / lastRank : 0.5}]));
}

function dateParts(value, relative, isDeadline = false) {
  if (!relative) return [unknown];
  const {delta, position} = relative;
  const action = isDeadline ? "截止" : "开始";
  if (delta === 0) return [dateLabel(value), {kind: "tag", text: `今天${action}`}];
  const [before, after] = delta < 0 ? [`已${action} `, " 天"] : ["", ` 天后${action}`];
  return [dateLabel(value), {kind: "days", before, count: Math.abs(delta), after, position}];
}

function orderForDate(records, field, endOfDay = false) {
  const entries = records.map(record => {
    const time = boundary(record[field], endOfDay);
    return {id: record.id, time: Number.isFinite(time) ? time : Infinity};
  });
  entries.sort((left, right) => left.time - right.time || 0);
  return new Map(entries.map((entry, index) => [entry.id, index]));
}

function article(record, prizes, start, deadline) {
  const tracks = record.tracks.join("、");
  const intro = record.summary || (tracks ? `赛题涉及${tracks}，具体提交要求见官方发布页。` : "赛题介绍待核实，详见官方发布页。");
  const pool = String(record.prizePool ?? ""), top = String(record.topPrize ?? "");
  const prize = [...prizeParts("总奖金", pool, prizes.prizePool), "　｜　",
    ...prizeParts("最高单项奖金", top, prizes.topPrize)];
  if ((!pool || !top) && record.awards.length) {
    prize.push(`。已公布的奖项　${record.awards.join("；")}`);
  }
  const dates = ["投稿开始　", ...dateParts(record.submissionStart, start), "　｜　投稿截止　",
    ...dateParts(record.submissionEnd, deadline, true)];
  if (record.submissionNote) dates.push(`。${record.submissionNote}`);
  return {
    id: `event-${record.id}`, title: record.title, foreign: record.region === "国外", intro, organizer: record.organizer,
    points: [prize, dates, [`具体赛道　${tracks || unknown}`]],
    source: {label: "官方发布页", url: record.url},
    publication: Number.isFinite(boundary(record.publishedAt))
      ? {label: `发布于 ${dateLabel(record.publishedAt)}`, url: record.publishedAtSource}
      : {label: "发布日期待核实"}
  };
}

const labelOf = item => (item.region === "国外" ? "〔国外〕" : "") + item.title;
const corrections = new Set(exclusions.filter(item => item.hideInArchive).map(item => item.id));
const sourceNames = new Map(curated.map(record => [record.title, labelOf(localize(record))]));
const statuses = {open: "投稿中", ended: "已结束", upcoming: "尚未开放", review: "待复核", paused: "已暂停", cancelled: "已取消"};

function checkDetail(detail = "") {
  const found = detail.match(/^(已复核|已发现) (.*)（([^（）]+)）$/);
  if (found) return found[1] + " · " + (statuses[found[3]] || "投稿窗口待核实");
  return detail.replace(/^赛事已结束或取消（.*）$/, "主办方已宣布结束或取消");
}

function evidenceLinks(record) {
  const links = new Map();
  for (const {url, note} of record.evidence || []) {
    let label = note;
    if (record.region === "国外") {
      if (/^投稿开始 /.test(note)) label = "官方投稿开始时间";
      else if (/^投稿截止 /.test(note)) label = "官方投稿截止时间";
      else if (/^AI 要求：|^游戏任务：/.test(note) || !/\p{Script=Han}/u.test(note)) label = "官方赛题与参赛要求";
      else if (/^官方奖项：/.test(note)) label = "官方奖项说明";
    }
    links.set(url + "\n" + label, {label, url});
  }
  return [...links.values()];
}

function edition(snapshot, week) {
  const display = items => (items || []).filter(item => !corrections.has(item.id))
    .map(item => snapshot.reviewedAt || snapshot.carriedFrom ? item : localize(item));
  const records = display(snapshot.open);
  const review = display(snapshot.review);
  const leads = display(snapshot.leads);
  const instant = new Date(snapshot.asOf);
  const issueDay = reportDay(instant);
  const asOf = timeFormatter.format(instant).slice(0, 16);
  const rateTable = prizeRates.findLast(table => table.date <= issueDay);
  const prizes = rankedPrizes(records, rateTable?.unitsPerEuro || {EUR: 1});
  const grandPrizeRank = record => prizes.get(record.id).topPrize?.rank ?? Infinity;
  records.sort((left, right) => grandPrizeRank(left) - grandPrizeRank(right) ||
    left.title.localeCompare(right.title, "zh-CN") || left.id.localeCompare(right.id));
  const deadlineOrder = orderForDate(records, "submissionEnd", true);
  const publishedOrder = orderForDate(records, "publishedAt");
  const starts = rankedDays(records, "submissionStart", issueDay);
  const deadlines = rankedDays(records, "submissionEnd", issueDay);
  const count = snapshot.carriedFrom
    ? `临时版 · 仅沿用 ${reportDay(new Date(snapshot.carriedFrom))} 已核准的 ${records.length} 场，今日复核未完成`
    : (snapshot.backfilledAt ? "历史补刊 · " : "") + `已核实 ${records.length} 场可投稿`;
  const foreignCount = records.filter(record => record.region === "国外").length;
  const sources = snapshot.sources || [];
  const unavailable = sources.filter(source => !source.ok).length;
  const appendices = [
    {
      label: "奖项明细与官方依据",
      rows: records.map(record => ({
        label: labelOf(record), url: record.url,
        detail: `核实于 ${dateLabel(record.lastVerified)}。${record.awards.join("；") || "奖项设置待公布。"}`,
        links: evidenceLinks(record)
      }))
    },
    {
      label: `等待复核 · ${review.length} 场`,
      rows: review.map(item => ({label: labelOf(item), url: item.url, detail: item.reviewReason || "等待主办方更新投稿信息"}))
    },
    {
      label: `待核赛事线索 · ${leads.length} 条`,
      rows: leads.map(item => ({
        label: labelOf(item), url: item.url,
        detail: [item.note, item.reason, item.checkedAt && `最近检查于 ${dateLabel(item.checkedAt)}。`].filter(Boolean).join(" "),
        links: evidenceLinks(item)
      }))
    },
    {
      label: `来源检查 · ${sources.length} 项，${unavailable} 项待复核`,
      rows: sources.map(item => ({label: sourceNames.get(item.source) || item.source, url: item.url,
        detail: `${item.ok ? "已检查" : "待复核"}　${checkDetail(item.detail)}`}))
    }
  ].filter(section => section.rows.length);
  return {
    title: `智游镜 | ${week ? "每周" : "每日"}AI游戏赛事速递 ${week?.key || snapshot.date.replaceAll("-", "")}`,
    period: (week ? `${week.start} 至 ${week.end} · 截至 ` : "") + `${asOf} 北京时间 · ${count}` +
      (foreignCount ? `（国外 ${foreignCount} 场）` : ""),
    category: "在投赛事",
    webEdition: `https://likeumr.github.io/ai-game-competitions/output/${week ? `weekly/${week.key}/weekly.html` : `${snapshot.date}/wechat.html`}`,
    items: records.map(record => ({
      ...article(record, prizes.get(record.id), starts.get(record.id), deadlines.get(record.id)),
      deadlineOrder: deadlineOrder.get(record.id), publishedOrder: publishedOrder.get(record.id)
    })),
    appendices, empty: "本期覆盖的来源中，暂未核实仍可投稿的赛事。",
    note: `日期以本期北京时间为准。名次按本期同项奖金计算，同额并列，未披露或不可比较的排在最后。${rateTable ? `跨币种按 ${rateTable.date} 欧洲央行参考汇率折算。` : ""}`
  };
}

export function renderHtml(snapshot, week) {
  return newsHtml(edition(snapshot, week));
}

export function renderMarkdown(snapshot, week) {
  return newsMarkdown(edition(snapshot, week));
}
