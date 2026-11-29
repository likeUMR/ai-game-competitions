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

function fragment(id) {
  return `#${encodeURIComponent(id)}`;
}

function htmlAppendix({label, rows}) {
  const lines = rows.map(row => {
    const links = row.links?.map(link => `<li>${htmlLink(link)}</li>`).join("\n");
    return `<li>${htmlLink(row)}${row.detail ? `　${htmlText(row.detail)}` : ""}${links ? fill(layout.nestedList, {items: links}) : ""}</li>`;
  });
  return fill(layout.appendix, {label: htmlText(label), items: lines.join("\n")});
}

export function newsHtml(edition) {
  const {title, period, weekly, category, items, note, empty, appendices} = edition;
  const summary = [], contents = [], articles = [];
  for (const item of items) {
    const heading = htmlText(item.title);
    const shortcut = `<a href="${fragment(item.id)}">${heading}</a>`;
    const intro = htmlText(item.intro);
    summary.push(fill(layout.summaryItem, {title: shortcut, intro}));
    contents.push(fill(layout.contentsItem, {title: shortcut}));
    articles.push(fill(layout.article, {
      id: escapeHtml(item.id), title: heading, intro,
      points: item.points.map((point, index) => fill(layout.point, {text: htmlPoint([`${index + 1}. `, ...point])})).join("\n"),
      source: htmlLink(item.source) + (item.organizer ? ` · ${htmlText(item.organizer)}` : "")
    }));
  }
  if (articles.length) articles.unshift(fill(layout.category, {title: htmlText(category)}), fill(layout.note, {text: htmlText(note)}));
  const body = fill(layout.frame, {
    title: htmlText(title), period: htmlText(period), highlights: weekly ? layout.weeklyHighlights : layout.dailyHighlights,
    summary: summary.length ? fill(layout.summary, {items: summary.join("\n")}) : fill(layout.paragraph, {text: htmlText(empty)}),
    contents: contents.length ? fill(layout.contents, {category: `<a href="#in-submission">${htmlText(category)}</a>`, items: contents.join("\n")}) : "",
    articles: articles.join("\n"), appendices: appendices.map(htmlAppendix).join("\n")
  });
  const extras = `section{overflow-wrap:anywhere}ol>li::marker{color:#000}a[href^="#"]{color:inherit;text-decoration:none}a[href^="#"]:is(:hover,:focus-visible){text-decoration:underline}summary{cursor:pointer}`;
  return `<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>${extras}</style></head><body>${body}</body></html>\n`;
}

export function newsMarkdown(edition) {
  const {title, period, weekly, category, items, note, empty, appendices} = edition;
  const highlights = weekly ? layout.weeklyHighlights : layout.dailyHighlights;
  const lines = [`# ${markdownText(title)}`, "", markdownText(period), "", `## ${highlights}`, ""];
  for (const item of items) lines.push(`- **${markdownText(item.title)}**: ${markdownText(item.intro)}`);
  if (!items.length) lines.push(empty);
  lines.push("", `## ${layout.contentsHeading}`, "");
  if (items.length) {
    lines.push(`- [${markdownText(category)}](#in-submission)`);
    for (const item of items) lines.push(`  - [${markdownText(item.title)}](${fragment(item.id)})`);
    lines.push("", '<a id="in-submission"></a>', "", `## ${markdownText(category)}`, "", markdownText(note), "");
  }
  for (const item of items) {
    lines.push(`<a id="${escapeHtml(item.id)}"></a>`, "", `### ${markdownText(item.title)}`, "",
      `*简介：${markdownText(item.intro)}*`, "");
    item.points.forEach((point, index) => lines.push(`${index + 1}. ${markdownPoint(point)}`, ""));
    lines.push(`**Sources:** ${markdownLink(item.source)}${item.organizer ? ` · ${markdownText(item.organizer)}` : ""}`, "");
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
