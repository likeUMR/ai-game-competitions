import {compareSubmissionStart} from "./catalog.mjs";
import {newsHtml, newsMarkdown} from "./news-edition.mjs";

const unknown = "未公布";
const timeFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit"
});

function dateLabel(value) {
  if (!value) return unknown;
  if (value.length === 10) return value;
  return `${timeFormatter.format(new Date(value)).replace(/:00$/, "")} 北京时间`;
}

function article(record) {
  const tracks = record.tracks.join("、");
  const intro = record.summary || (tracks ? `赛题涉及${tracks}，具体提交要求见官方发布页。` : "赛题介绍待核实，详见官方发布页。");
  let prize = `总奖金　${record.prizePool || unknown}　｜　最高单项奖金　${record.topPrize || unknown}`;
  if ((!record.prizePool || !record.topPrize) && record.awards.length) {
    prize += `。已公布的奖项　${record.awards.join("；")}`;
  }
  const window = `投稿开始　${dateLabel(record.submissionStart)}　｜　投稿截止　${dateLabel(record.submissionEnd)}`;
  return {
    id: `event-${record.id}`, title: record.title, intro, organizer: record.organizer,
    points: [prize, record.submissionNote ? `${window}。${record.submissionNote}` : window, `具体赛道　${tracks || unknown}`],
    source: {label: "官方发布页", url: record.url}
  };
}

function edition(snapshot, week) {
  const records = [...snapshot.open].sort(compareSubmissionStart);
  const asOf = timeFormatter.format(new Date(snapshot.asOf)).slice(0, 16);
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
    items: records.map(article), appendices, empty: "本期覆盖的来源中，暂未核实仍可投稿的赛事。",
    note: "按投稿开始时间从早到晚排列，开始时间待确认的排在最后。精确时刻按北京时间显示，仅列日期的沿用官方日期。"
  };
}

export function renderHtml(snapshot, week) {
  return newsHtml(edition(snapshot, week));
}

export function renderMarkdown(snapshot, week) {
  return newsMarkdown(edition(snapshot, week));
}
