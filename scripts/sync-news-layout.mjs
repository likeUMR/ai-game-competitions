import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {elements, parseHtml, textOf} from "../lib/adapters/html.mjs";

const upstream = resolve(process.argv[2] || "../ai-game-news-daily", "dist/src/render/markdownRenderer.js");
const {renderWeChatHtml, renderWeeklyHtml} = await import(pathToFileURL(upstream).href);
const instant = "2026-11-26T00:00:00Z";
const sample = {
  id: "sample", articleTitle: "title", summary: "intro", introSummary: "intro", articleBody: "1. point",
  category: "category", sourceName: "label", sourceUrl: "https://example.org/", publishedAt: instant,
  crossRelevanceScore: 0, officialSources: []
};

function layoutFrom(html) {
  const section = [...elements(parseHtml(html), element => element.tag === "section")][0];
  const children = node => node.children.filter(child => typeof child !== "string");
  const blocks = children(section);
  assert.deepEqual(blocks.map(block => block.tag), ["h1", "p", "h2", "ul", "h2", "ol", "h2", "h3", "p", "p", "p", "p"]);
  const [title, period, , summary, , toc, category, articleTitle, intro, metadata, point, source] = blocks;
  const [tocGroup] = children(toc);
  const [tocList] = children(tocGroup);
  const [sourceLabel, sourceLink] = children(source);
  function tag(node, content, attrs = "") {
    return `<${node.tag}${attrs}${node.attrs.style ? ` style="${node.attrs.style}"` : ""}>${content}</${node.tag}>`;
  }
  return {
    frame: tag(section, [
      tag(title, "{{title}}"), tag(period, "{{period}}"), "{{articles}}", "{{appendices}}"
    ].join("\n")),
    category: tag(category, "{{title}}", ' id="in-submission"'),
    note: tag(metadata, "{{text}}"),
    article: [
      tag(articleTitle, "{{title}}", ' id="{{id}}"'),
      tag(intro, `${tag(children(intro)[0], "简介：")} {{intro}}`),
      "{{points}}", tag(source, `${tag(sourceLabel, textOf(sourceLabel))} {{source}}`)
    ].join("\n"),
    point: tag(point, "{{text}}", ' class="report-point"'),
    paragraph: tag(point, "{{text}}"),
    link: tag(sourceLink, "{{label}}", ' href="{{url}}" target="_blank" rel="noopener noreferrer"'),
    appendix: `<details style="${source.attrs.style}"><summary>{{label}}</summary>${tag(summary, "{{items}}")}</details>`,
    nestedList: tag(tocList, "{{items}}")
  };
}

const daily = layoutFrom(renderWeChatHtml([sample], instant));
const weekly = layoutFrom(renderWeeklyHtml([sample], instant, "2026-11-23", "2026-11-29"));
assert.deepEqual(daily, weekly, "新闻日报与周报版式已有差异，请核对原版。");
await writeFile(new URL("../lib/news-layout.json", import.meta.url), `${JSON.stringify(daily, null, 2)}\n`);
