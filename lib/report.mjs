import prizeRates from "../data/prize-reference-rates.json" with {type: "json"};
import {boundary, compareSubmissionStart, reportDay} from "./catalog.mjs";
import {newsHtml, newsMarkdown} from "./news-edition.mjs";
import {rankedPrizes} from "./prize-ranking.mjs";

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
    {kind: "tag", text: rank === null ? "未参评" : `${rank}/${total}`,
      title: rank === null ? `${label}缺少可比较的金额或汇率` : `本期${label}第 ${rank} 名，共 ${total} 场参评`},
    value.slice(badgeAt)
  ];
}

function dateParts(value, issueDay, isDeadline = false) {
  const instant = boundary(value);
  if (!Number.isFinite(instant)) return [unknown];
  const eventDay = reportDay(new Date(instant));
  const delta = (Date.parse(eventDay) - Date.parse(issueDay)) / dayMs;
  const action = isDeadline ? "截止" : "开始";
  let text = `今天${action}`;
  if (delta < 0) text = `已${action} ${-delta} 天`;
  if (delta > 0) text = `${delta} 天后${action}`;
  return [dateLabel(value), {kind: "tag", text}];
}

function article(record, prizes, issueDay) {
  const tracks = record.tracks.join("、");
  const intro = record.summary || (tracks ? `赛题涉及${tracks}，具体提交要求见官方发布页。` : "赛题介绍待核实，详见官方发布页。");
  const pool = String(record.prizePool ?? ""), top = String(record.topPrize ?? "");
  const prize = [...prizeParts("总奖金", pool, prizes.prizePool), "　｜　",
    ...prizeParts("最高单项奖金", top, prizes.topPrize)];
  if ((!pool || !top) && record.awards.length) {
    prize.push(`。已公布的奖项　${record.awards.join("；")}`);
  }
  const dates = ["投稿开始　", ...dateParts(record.submissionStart, issueDay), "　｜　投稿截止　",
    ...dateParts(record.submissionEnd, issueDay, true)];
  if (record.submissionNote) dates.push(`。${record.submissionNote}`);
  return {
    id: `event-${record.id}`, title: record.title, intro, organizer: record.organizer,
    points: [prize, dates, [`具体赛道　${tracks || unknown}`]],
    source: {label: "官方发布页", url: record.url}
  };
}

function edition(snapshot, week) {
  const records = [...snapshot.open].sort(compareSubmissionStart);
  const instant = new Date(snapshot.asOf);
  const issueDay = reportDay(instant);
  const asOf = timeFormatter.format(instant).slice(0, 16);
  const rateTable = prizeRates.findLast(table => table.date <= issueDay);
  const prizes = rankedPrizes(records, rateTable?.unitsPerEuro || {EUR: 1});
  const count = `已核实 ${records.length} 场可投稿`;
  const sources = snapshot.sources || [];
  const unavailable = sources.filter(source => !source.ok).length;
  const appendices = [
    {
      label: "奖项明细与官方依据",
      rows: records.map(record => ({
        label: record.title, url: record.url,
        detail: `核实于 ${dateLabel(record.lastVerified)}。${record.awards.join("；") || "奖项设置待公布。"}`,
        links: record.evidence.map(item => ({label: item.note, url: item.url}))
      }))
    },
    {
      label: `等待复核 · ${snapshot.review?.length || 0} 场`,
      rows: (snapshot.review || []).map(item => ({label: item.title, url: item.url, detail: item.reviewReason || "等待主办方更新投稿信息"}))
    },
    {
      label: `待核赛事线索 · ${snapshot.leads?.length || 0} 条`,
      rows: (snapshot.leads || []).map(item => ({
        label: item.title, url: item.url,
        detail: [item.note, item.reason, item.checkedAt && `最近检查于 ${dateLabel(item.checkedAt)}。`].filter(Boolean).join(" "),
        links: item.evidence?.map(link => ({label: link.note, url: link.url}))
      }))
    },
    {
      label: `来源检查 · ${sources.length} 项，${unavailable} 项待复核`,
      rows: sources.map(item => ({label: item.source, url: item.url, detail: `${item.ok ? "已检查" : "待复核"}　${item.detail || ""}`}))
    }
  ].filter(section => section.rows.length);
  return {
    title: `智游镜 | ${week ? "每周" : "每日"}AI游戏赛事速递 ${week?.key || snapshot.date.replaceAll("-", "")}`,
    period: week ? `Period: ${week.start} to ${week.end} · 截至 ${asOf} 北京时间 · ${count}` : `${asOf} 北京时间 · ${count}`,
    weekly: Boolean(week), category: "在投赛事",
    items: records.map(record => article(record, prizes.get(record.id), issueDay)), appendices, empty: "本期覆盖的来源中，暂未核实仍可投稿的赛事。",
    note: `按投稿开始时间排序，开始日期待确认的排在最后。天数以本期北京时间为准。奖金标签为本期同项名次/参评场数。按公布金额（含标示的上限或下限）排名，同额并列。${rateTable ? `跨币种按 ${rateTable.date} 欧洲央行参考汇率折算。` : ""}`
  };
}

export function renderHtml(snapshot, week) {
  return newsHtml(edition(snapshot, week));
}

export function renderMarkdown(snapshot, week) {
  return newsMarkdown(edition(snapshot, week));
}
