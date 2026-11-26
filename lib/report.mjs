import {webUrl} from "./catalog.mjs";

const unknown = "未公布";
const timeFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit"
});

function dateLabel(value) {
  if (!value) return unknown;
  return value.length === 10 ? value : `${timeFormatter.format(new Date(value))} 北京时间`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[char]);
}

function md(value) {
  return String(value).replace(/[\r\n]+/g, " ").replace(/[\\`*_[\]<>|#]/g, "\\$&");
}

function link(label, url) {
  return webUrl(url) ? `[${md(label)}](<${url.replace(/</g, "%3C").replace(/>/g, "%3E")}>)` : md(label);
}

function participation(record) {
  return [
    ["主办方", record.organizer || unknown],
    ["投稿开始", dateLabel(record.submissionStart)],
    ["投稿截止", dateLabel(record.submissionEnd)],
    ["总奖金", record.prizePool || unknown],
    ["最高单项奖金", record.topPrize || unknown],
    ["主要赛道", record.tracks.join(" / ") || unknown],
    ["奖项设置", record.awards.join(" / ") || unknown]
  ];
}

function overview(snapshot) {
  return `${snapshot.date} · ${timeFormatter.format(new Date(snapshot.asOf)).slice(11)} 北京时间 · 已核实 ${snapshot.open.length} 场可投稿`;
}

const dateNote = "按投稿开始时间排序，未知开始时间排在末尾。带时分的时间已换算为北京时间，仅有日期的按官方日期展示。奖金沿用主办方币种和口径。";

export function renderMarkdown(snapshot) {
  const lines = ["# AI × 游戏 · 在投赛事", "", overview(snapshot), "", dateNote, ""];
  if (snapshot.open.length > 1) {
    lines.push("| 赛事 | 投稿开始 | 投稿截止 | 最高单项奖金 |", "| --- | --- | --- | --- |");
    for (const entry of snapshot.open) {
      lines.push(`| ${link(entry.title, entry.url)} | ${dateLabel(entry.submissionStart)} | ${dateLabel(entry.submissionEnd)} | ${md(entry.topPrize || unknown)} |`);
    }
    lines.push("");
  }
  for (const record of snapshot.open) {
    lines.push(`## ${link(record.title, record.url)}`, "");
    if (record.summary) lines.push(md(record.summary), "");
    for (const [field, value] of participation(record)) lines.push(`- ${field}　${md(value)}`);
    lines.push(`- 最近核实　${dateLabel(record.lastVerified)}`, "", "**官方依据**", "");
    for (const item of record.evidence) lines.push(`- ${link(item.note, item.url)}`);
    lines.push("");
  }
  if (!snapshot.open.length) lines.push("本次覆盖的来源中，暂未核实仍可投稿的赛事。", "");
  if (snapshot.review.length) {
    lines.push("## 等待复核", "");
    for (const record of snapshot.review) lines.push(`- ${link(record.title, record.url)}　${md(record.reviewReason || "等待主办方更新投稿窗口或开放状态")}`);
    lines.push("");
  }
  if (snapshot.leads?.length) {
    lines.push("## 新发现的赛事线索", "");
    for (const item of snapshot.leads) lines.push(`- ${link(item.title, item.url)}　${md(item.note)}`);
    lines.push("");
  }
  const unavailable = snapshot.sources.filter(item => !item.ok).length;
  lines.push("## 本次覆盖", "", `<details><summary>查看 ${snapshot.sources.length} 项来源检查，${unavailable} 项需要重试或复核</summary>`, "");
  for (const observation of snapshot.sources) {
    const label = observation.url ? link(observation.source, observation.url) : md(observation.source);
    lines.push(`- ${observation.ok ? "已检查" : "待复核"} · ${label}　${md(observation.detail || "")}`);
  }
  lines.push("", "</details>");
  return `${lines.join("\n").trimEnd()}\n`;
}

function htmlLink(label, url) {
  return `<a href="${escapeHtml(webUrl(url) || "#")}" rel="noreferrer">${escapeHtml(label)}</a>`;
}

function renderCard(record) {
  const fields = participation(record).map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join("");
  const sources = record.evidence.map(item => `<li>${htmlLink(item.note, item.url)}</li>`).join("");
  return `<article><h2>${htmlLink(record.title, record.url)}</h2><p>${escapeHtml(record.summary || "")}</p><dl>${fields}</dl>
  <details><summary>官方依据 · ${escapeHtml(dateLabel(record.lastVerified))} 核实</summary><ul>${sources}</ul></details></article>`;
}

export function renderHtml(snapshot) {
  const review = snapshot.review.map(record => `<li>${htmlLink(record.title, record.url)}　${escapeHtml(record.reviewReason || "等待投稿信息更新")}</li>`).join("");
  const leads = (snapshot.leads || []).map(item => `<li>${htmlLink(item.title, item.url)}　${escapeHtml(item.note)}</li>`).join("");
  const sources = snapshot.sources.map(item => `<li><b>${item.ok ? "已检查" : "待复核"}</b>　${item.url ? htmlLink(item.source, item.url) : escapeHtml(item.source)}　${escapeHtml(item.detail || "")}</li>`).join("");
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>AI × 游戏 · 在投赛事 · ${snapshot.date}</title>
<style>
:root{font-family:Inter,"Microsoft YaHei",sans-serif;color:#1a2927;background:#f4f5f1;font-size:16px;line-height:1.58}
*{box-sizing:border-box}body{margin:0}main{width:min(57rem,100%);margin:auto;padding:3rem 1.25rem}header{border-bottom:3px solid #286456;margin:0 0 1.7rem;padding-bottom:1rem}h1{font-size:clamp(2rem,5vw,3.4rem);letter-spacing:-.045em;line-height:1.1;margin:.5rem 0 1rem}h2{font-size:1.4rem;line-height:1.35;margin:0}p{margin:.7rem 0}a{color:#155a51;text-underline-offset:3px;overflow-wrap:anywhere}article,aside{background:white;border:1px solid #d6ddd7;border-radius:10px;margin:1rem 0;padding:clamp(1rem,3vw,1.65rem)}dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(15rem,100%),1fr));gap:.9rem;margin:1rem 0}dt,summary{font-size:.91rem;color:#465c56}dd{margin:0;overflow-wrap:anywhere}summary{cursor:pointer}ul{padding-left:1.4em}li{margin:.35rem 0}.note{color:#465c56;font-size:.92rem}
</style></head><body><main><header><h1>AI × 游戏 · 在投赛事</h1><p>${escapeHtml(overview(snapshot))}</p><p class="note">${dateNote}</p></header>
${snapshot.open.map(renderCard).join("\n") || "<article>本次覆盖的来源中，暂未核实仍可投稿的赛事。</article>"}
${review ? `<aside><details><summary>等待复核 · ${snapshot.review.length} 场</summary><ul>${review}</ul></details></aside>` : ""}
${leads ? `<aside><details><summary>新赛事线索 · ${snapshot.leads.length} 条</summary><ul>${leads}</ul></details></aside>` : ""}
<aside><details><summary>查看本次来源与抓取状态</summary><ul>${sources}</ul></details></aside>
</main></body></html>\n`;
}
