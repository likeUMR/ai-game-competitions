import {webUrl} from "./catalog.mjs";
import layout from "./news-layout.json" with {type: "json"};
import {escapeHtml, htmlPoint, htmlText, markdownPoint, markdownText} from "./report-text.mjs";

function fill(template, slots) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => slots[key]);
}

function htmlLink({label, url}) {
  const safe = webUrl(url);
  return safe ? fill(layout.link, {url: escapeHtml(safe), label: htmlText(label)}) : htmlText(label);
}

function markdownLink({label, url}) {
  const safe = webUrl(url);
  return safe ? `[${markdownText(label)}](<${safe.replace(/\\/g, "%5C").replace(/</g, "%3C").replace(/>/g, "%3E")}>)` : markdownText(label);
}

function htmlAppendix({label, rows}) {
  const lines = rows.map(row => {
    const links = row.links?.map(link => `<li>${htmlLink(link)}</li>`).join("\n");
    return `<li>${htmlLink(row)}${row.detail ? `　${htmlText(row.detail)}` : ""}${links ? fill(layout.nestedList, {items: links}) : ""}</li>`;
  });
  return fill(layout.appendix, {label: htmlText(label), items: lines.join("\n")});
}

const sortOptions = [
  ["prize", "大奖从高到低"],
  ["deadline", "截止时间从近到远"],
  ["published", "发布时间从早到晚"]
];

function sortControls() {
  const radios = sortOptions.map(([value, label]) =>
    `<label><input type="radio" id="sort-${value}" name="report-sort" value="${value}"${value === "prize" ? " checked" : ""}> ${label}</label>`);
  return `<fieldset class="report-sort"><legend>赛事排序</legend>${radios.join("\n")}</fieldset>`;
}

const reportCss = `
section{overflow-wrap:anywhere}
ol>li::marker{color:#000}
summary{cursor:pointer}
.report-sort{display:flex;flex-wrap:wrap;gap:.45rem;border:0;padding:0;margin:16px 0 0;min-width:0}
.report-sort legend{padding:0;margin:0 0 6px;color:#475569;font-size:13px;font-weight:600}
.report-sort label{display:inline-flex;align-items:center;gap:.4em;padding:4px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:14px;cursor:pointer}
.report-sort input{margin:0;accent-color:#1d4ed8}
.report-sort label:has(:checked){color:#1e40af;background:#eff6ff;border-color:#93b4ef}
.report-sort label:focus-within{outline:2px solid #1d4ed8;outline-offset:2px}
.report-list{display:flex;flex-direction:column;reading-flow:flex-visual}
.report-sort:has(#sort-deadline:checked) + .report-list > article{order:var(--deadline-order)}
.report-sort:has(#sort-published:checked) + .report-list > article{order:var(--published-order)}
@media print{.report-sort{display:none}}
`;

export function newsHtml(edition) {
  const {title, period, category, items, note, empty, appendices} = edition;
  const cards = items.map(item => {
    const article = fill(layout.article, {
      id: escapeHtml(item.id), title: (item.foreign ? '<span class="region-tag" style="display:inline-block;vertical-align:2px;padding:1px 7px;margin-right:8px;color:#155e75;background:#ecfeff;border:1px solid #a5e3ea;border-radius:5px;font-size:12px;font-weight:600;line-height:1.55">国外</span>' : "") + htmlText(item.title), intro: htmlText(item.intro),
      points: item.points.map((point, index) => fill(layout.point, {text: htmlPoint([`${index + 1}. `, ...point])})).join("\n"),
      source: [htmlLink(item.source), item.organizer && htmlText(item.organizer), htmlLink(item.publication)].filter(Boolean).join(" · ")
    });
    return `<article class="report-card" aria-labelledby="${escapeHtml(item.id)}" style="--deadline-order:${item.deadlineOrder};--published-order:${item.publishedOrder}">${article}</article>`;
  });
  const articles = [fill(layout.category, {title: htmlText(category)})];
  if (cards.length) {
    articles.push(fill(layout.note, {text: htmlText(note)}), sortControls(), `<div class="report-list">${cards.join("\n")}</div>`);
  } else {
    articles.push(fill(layout.paragraph, {text: htmlText(empty)}));
  }
  const body = fill(layout.frame, {
    title: htmlText(title), period: htmlText(period),
    articles: articles.join("\n"), appendices: appendices.map(htmlAppendix).join("\n")
  });
  return `<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>${reportCss}</style></head><body>${body}</body></html>\n`;
}

export function newsMarkdown(edition) {
  const {title, period, category, items, note, empty, appendices, webEdition} = edition;
  const lines = [`# ${markdownText(title)}`, "", markdownText(period), "", `## ${markdownText(category)}`, ""];
  if (items.length) {
    lines.push(`按大奖从高到低排列。[在网页版切换排序](${webEdition})`, "", markdownText(note), "");
  } else {
    lines.push(markdownText(empty), "");
  }
  for (const item of items) {
    lines.push(`<a id="${escapeHtml(item.id)}"></a>`, "", `### ${item.foreign ? "〔国外〕" : ""}${markdownText(item.title)}`, "",
      `*简介：${markdownText(item.intro)}*`, "");
    item.points.forEach((point, index) => lines.push(`${index + 1}. ${markdownPoint(point)}`, ""));
    const sources = [markdownLink(item.source), item.organizer && markdownText(item.organizer), markdownLink(item.publication)];
    lines.push(`**来源**　${sources.filter(Boolean).join(" · ")}`, "");
  }
  for (const {label, rows} of appendices) {
    lines.push(`<details><summary>${markdownText(label)}</summary>`, "");
    for (const row of rows) {
      lines.push(`- ${markdownLink(row)}${row.detail ? `　${markdownText(row.detail)}` : ""}`);
      for (const link of row.links || []) lines.push(`  - ${markdownLink(link)}`);
    }
    lines.push("", "</details>", "");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
