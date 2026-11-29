import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {existsSync} from "node:fs";
import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import test from "node:test";
import {pathToFileURL} from "node:url";
import {promisify} from "node:util";
import {byClass, elements, parseHtml, textOf} from "../lib/adapters/html.mjs";
import {renderHtml, renderMarkdown} from "../lib/report.mjs";

const first = {
  id: "cup:42", title: "赛季 ２ <Round 3> & {{points}}", organizer: "Studio 24",
  summary: "提交 3D 游戏，每队 5 人，AI 评分占 70%。", url: "https://example.org/42?a=2&b=3#round-4",
  prizePool: "USD 12,500.50（含非现金奖）", topPrize: "EUR 2,000 现金",
  submissionStart: "2026-10-01", submissionEnd: "2026-11-26T23:59:59Z", submissionNote: "报名在 11 月 24 日结束。",
  tracks: ["3D 创作", "第二赛道"], awards: ["前 5 名"], lastVerified: "2026-11-26",
  evidence: [{url: "https://example.org/rules/7", note: "规则第十二节，修订 3 次"}]
};
const last = {...first, id: "later", title: "待确认开始日", prizePool: null, topPrize: null,
  summary: "提交游戏角色演示。", url: "https://example.org/later", submissionStart: null,
  tracks: [], awards: ["前 3 名发放实物，价值未标明"], evidence: []};
const snapshot = {asOf: "2026-11-26T03:00:00Z", date: "2026-11-26", open: [last, first],
  review: [{title: "线索 17", url: "javascript:alert(1)", reviewReason: "等待第 2 次确认"}],
  leads: [], sources: [{source: "来源 4", ok: false, detail: "HTTP 429"}]};
const week = {key: "2026-W48", start: "2026-11-23", end: "2026-11-29"};

const sortingIssue = {...snapshot, open: [
  {id: "whole-day", prizePool: "人民币 20,000 元，现金分项 17,500 元", topPrize: "人民币 1,000 元",
    submissionStart: "2026-11-25", submissionEnd: "2026-11-27", publishedAt: "2026-11-26T00:15:00+08:00"},
  {id: "unknown", prizePool: "USD 10,000", topPrize: null, lastVerified: "2026-11-20",
    submissionStart: "2026-11-08", submissionEnd: null},
  {id: "late-hour", prizePool: "20,000 元", topPrize: "EUR 200",
    submissionStart: "2026-10-27", submissionEnd: "2026-11-27T23:59:59+08:00", publishedAt: "2026-11-25T23:30:00+09:00"},
  {id: "early-hour", prizePool: null, topPrize: "USD 500",
    submissionStart: "2025-12-31T16:10:00Z", submissionEnd: "2026-11-26T19:30:00Z", publishedAt: "2026-11-25T10:00:00-08:00"},
  {id: "distant", prizePool: null, topPrize: "500 美元",
    submissionStart: "2026-11-24T23:00:00-08:00", submissionEnd: "2027-04-30", publishedAt: "2026-11-25T22:30:00+08:00"},
  {id: "same-instant", prizePool: null, topPrize: "99,999 USDC",
    submissionStart: "2026-01-01", submissionEnd: "2026-11-27T03:30:00+08:00", publishedAt: "待核实"},
  {id: "next-day", prizePool: 0, topPrize: 0,
    submissionStart: null, submissionEnd: "2026-11-28T00:00:01+08:00", publishedAt: "2026-11-24"}
].map(record => ({...first, title: record.id, ...record}))};

const orders = {
  prize: [["distant", "early-hour"], ["late-hour"], ["whole-day"], ["next-day"], ["same-instant", "unknown"]],
  deadline: [["early-hour", "same-instant"], ["late-hour"], ["whole-day"], ["next-day"], ["distant"], ["unknown"]],
  published: [["next-day"], ["distant", "late-hour"], ["whole-day"], ["early-hour"], ["same-instant", "unknown"]]
};

const byTag = (root, tag) => [...elements(root, node => node.tag === tag)];
const cardTitle = card => textOf(byTag(card, "h3")[0]);

function assertOrder(titles, mode) {
  let offset = 0;
  for (const tied of orders[mode]) {
    assert.deepEqual(titles.slice(offset, offset + tied.length).sort(), tied.toSorted(), `${mode}: ${titles.join(", ")}`);
    offset += tied.length;
  }
  assert.equal(titles.length, offset, mode);
}

function styleValue(node, property) {
  return node.attrs.style?.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`))?.[1].trim() ?? "";
}

function inlineRgb(node) {
  const ink = styleValue(node, "color");
  const hex = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(ink)?.[1];
  if (hex) {
    const expanded = hex.length === 3 ? Array.from(hex, digit => digit.repeat(2)).join("") : hex;
    return expanded.match(/../g).map(pair => Number.parseInt(pair, 16));
  }
  const rgb = /^rgb\(\s*([\d.]+%?)[,\s]+([\d.]+%?)[,\s]+([\d.]+%?)\s*\)$/i.exec(ink);
  assert.ok(rgb, `Expected an sRGB color on ${node.attrs.class}, got "${ink}"`);
  return rgb.slice(1).map(channel => channel.endsWith("%") ? 255 * parseFloat(channel) / 100 : Number(channel));
}

function normalizeMarkdownBadges(markdown) {
  return markdown.replace(/〔[^〕\n]*〕/gu, badge =>
    badge.replace(/<strong\b[^>]*>(\d+)<\/strong>(?=\/\d+〕| 天)/gu, "$1"));
}

function assertEventSection(tree, markdown) {
  assert.deepEqual(byTag(tree, "h2").map(textOf), ["在投赛事"]);
  assert.deepEqual(Array.from(markdown.matchAll(/^## (.+)$/gm), match => match[1]), ["在投赛事"]);
  assert.ok(!byTag(tree, "a").some(link => /^#(?:event-|in-submission)/.test(link.attrs.href)));
  assert.doesNotMatch(markdown, /\]\(#(?:event-|in-submission)/);
}

for (const period of [undefined, week]) {
  const edition = period ? "weekly" : "daily";
  test(`${edition} has one self-contained article per event and no summary or contents`, () => {
    const [section] = byTag(parseHtml(renderHtml(snapshot, period)), "section");
    const markdown = normalizeMarkdownBadges(renderMarkdown(snapshot, period));
    assertEventSection(section, markdown);
    const cards = [...byClass(section, "report-card")];
    assert.deepEqual(cards.map(card => card.tag), ["article", "article"]);
    assert.deepEqual(byTag(section, "h3").map(textOf), [first.title, last.title]);
    assert.equal([...byClass(section, "report-point")].length, 6);
    for (const [index, record] of [first, last].entries()) {
      const card = cards[index];
      const children = card.children.filter(child => typeof child !== "string");
      assert.deepEqual(children.map(node => node.tag), ["h3", "p", "p", "p", "p", "p"]);
      const [heading, intro, prize, dates, tracks, source] = children;
      assert.equal(textOf(heading), record.title);
      assert.ok(textOf(intro).includes(record.summary));
      assert.deepEqual([...byClass(card, "report-point")], [prize, dates, tracks]);
      assert.match(textOf(prize), /^1\. 总奖金.*最高单项奖金/u);
      assert.match(textOf(dates), /^2\. 投稿开始.*投稿截止/u);
      assert.match(textOf(tracks), /^3\. 具体赛道/u);
      assert.equal(byTag(source, "a").find(link => textOf(link) === "官方发布页")?.attrs.href, record.url);
    }
    assert.ok(!byTag(section, "a").some(link => link.attrs.href.startsWith("javascript:")));
    assert.match(textOf(section), /2026-11-27 07:59:59 北京时间/);
    assert.match(textOf(section), /报名在 11 月 24 日结束/);
    assert.match(textOf(section), /前 3 名发放实物，价值未标明/);
    assert.match(textOf(section), /具体赛道 未公布/);
    if (period) assert.match(textOf(section), /2026-11-23 to 2026-11-29 · 截至 2026-11-26 11:00/);
    assert.equal((markdown.match(/^[123]\. /gm) || []).length, 6);
    assert.ok(markdown.includes(`[官方发布页](<${first.url}>)`));
    assert.ok(markdown.includes("USD <strong>12,500.50</strong>〔1/1〕"));
    assert.ok(markdown.includes("2026-10-01〔已开始 56 天〕"));
    assert.ok(markdown.includes("2026-11-27 07:59:59 北京时间〔1 天后截止〕"));
  });

  test(`${edition} renders grand-prize order and both precomputed chronological orders`, () => {
    const tree = parseHtml(renderHtml(sortingIssue, period));
    const cards = [...byClass(tree, "report-card")];
    assertOrder(cards.map(cardTitle), "prize");
    const markdown = renderMarkdown(sortingIssue, period);
    assertOrder(Array.from(markdown.matchAll(/^### (.+)$/gm), match => match[1]), "prize");
    const radios = byTag(tree, "input").filter(node => node.attrs.type === "radio");
    assert.deepEqual(radios.map(node => node.attrs.value).sort(), ["deadline", "prize", "published"]);
    assert.ok(radios[0].attrs.name);
    assert.ok(radios.every(node => node.attrs.name === radios[0].attrs.name));
    for (const mode of ["deadline", "published"]) {
      const entries = cards.map(card => {
        const order = styleValue(card, `--${mode}-order`);
        assert.match(order, /^[+-]?\d+$/, `${cardTitle(card)}: --${mode}-order`);
        return {title: cardTitle(card), order: Number(order)};
      });
      assertOrder(entries.sort((left, right) => left.order - right.order).map(entry => entry.title), mode);
    }
  });
}

test("primary amounts retain emphasis while breakdowns and incidental numbers stay ordinary", () => {
  const mixed = {...first, prizePool: "总值 20,500 美元，现金分项 17,500 美元", topPrize: "1st place: $150，另有 3 张券"};
  const issue = {...snapshot, open: [mixed, last]};
  const html = renderHtml(issue, week);
  const tree = parseHtml(html);
  const [body] = elements(tree, node => node.tag === "body");
  const amounts = [...byClass(body, "prize-amount")];
  assert.deepEqual(amounts.map(node => [node.tag, textOf(node)]), [["strong", "20,500"], ["strong", "150"]]);
  const [prize, dates] = byClass(body, "report-point");
  assert.match(textOf(prize), /20,500 美元 1\/1，现金分项 17,500 美元/);
  assert.match(textOf(prize), /1st place: \$150 1\/1，另有 3 张券/);
  assert.deepEqual([...byClass(dates, "report-tag")].map(textOf), ["已开始 56 天", "1 天后截止"]);
  assert.equal(cardTitle([...byClass(body, "report-card")][0]), mixed.title);
  assert.match(textOf(body), /\{\{points\}\}/);
  assert.doesNotMatch(normalizeMarkdownBadges(renderMarkdown(issue)), /<strong\b[^>]*>(?:17,500|70%|429|1)<\/strong>/);
});

test("pool and grand-prize ties share rank and fill, skip the next place and use separate denominators", () => {
  const expected = {
    "whole-day": ["2/4", "4/5"], unknown: ["1/4"], "late-hour": ["2/4", "3/5"],
    "early-hour": ["1/5"], distant: ["1/5"], "same-instant": ["未参评"], "next-day": ["4/4", "5/5"]
  };
  for (const period of [undefined, week]) {
    const html = renderHtml(sortingIssue, period);
    assert.match(html, /(?:background(?:-image|-size)?|width|inline-size)\s*:[^;{}"]*var\(\s*--rank-fill\s*[,)]/i);
    const cards = [...byClass(parseHtml(html), "report-card")];
    const rankColors = new Map();
    assert.equal(cards.length, Object.keys(expected).length);
    for (const card of cards) {
      const [prize] = byClass(card, "report-point");
      const tags = [...byClass(prize, "report-tag")];
      assert.deepEqual(tags.map(textOf), expected[cardTitle(card)], cardTitle(card));
      for (const tag of tags) {
        const numerators = [...byClass(tag, "rank-numerator")];
        if (textOf(tag) === "未参评") {
          assert.equal(numerators.length, 0);
          continue;
        }
        const [rank, total] = textOf(tag).split("/").map(Number);
        assert.deepEqual(numerators.map(node => [node.tag, textOf(node)]), [["strong", String(rank)]]);
        const ink = inlineRgb(numerators[0]);
        if (rankColors.has(textOf(tag))) assert.deepEqual(ink, rankColors.get(textOf(tag)), `tied rank ${textOf(tag)}`);
        rankColors.set(textOf(tag), ink);
        assert.match(tag.attrs.title, new RegExp(`本期(?:总奖金|最高单项奖金)第 ${rank} 名，共 ${total} 场参评`));
        const fill = styleValue(tag, "--rank-fill");
        assert.match(fill, /^\d+(?:\.\d+)?%$/);
        assert.equal(parseFloat(fill), 100 * (total - rank + 1) / total, `${cardTitle(card)} ${textOf(tag)}`);
      }
    }
    for (const ranks of [["1/4", "2/4", "4/4"], ["1/5", "3/5", "4/5", "5/5"]]) {
      const colors = ranks.map(rank => rankColors.get(rank));
      const [red, green, blue] = colors[0];
      assert.ok(red >= green && green > blue, `first place has a gold hue: ${colors[0]}`);
      const chroma = color => Math.max(...color) - Math.min(...color);
      assert.ok(chroma(colors.at(-1)) < chroma(colors[0]), `last place is more neutral: ${colors.at(-1)}`);
      const goldTint = colors.map(([red, green, blue]) => (red + green - 2 * blue) / (red + green + 2 * blue || 1));
      assert.ok(goldTint.slice(1).every((tint, index) => tint < goldTint[index]), `gold to gray: ${ranks.join(", ")}`);
    }
    const markdown = normalizeMarkdownBadges(renderMarkdown(sortingIssue, period));
    assert.ok(markdown.includes("人民币 <strong>20,000</strong> 元〔2/4〕，现金分项 17,500 元"));
    assert.ok(markdown.includes("总奖金　未公布　｜　最高单项奖金　<strong>500</strong> 美元〔1/5〕"));
  }
});

test("date tags use the edition's Beijing calendar day for date-only and offset timestamps", () => {
  const issue = {...snapshot, asOf: "2026-12-31T16:02:00Z", date: "2027-01-01"};
  for (const [start, end, tags] of [
    ["2026-12-31T15:59:59Z", "2026-12-31T18:30:00Z", ["已开始 1 天", "今天截止"]],
    ["2026-12-31T08:01:00-08:00", "2027-01-02", ["今天开始", "1 天后截止"]],
    [null, "2027-01-01", ["今天截止"]],
    ["2027-01-01", null, ["今天开始"]],
    [null, null, []]
  ]) {
    const single = {...issue, open: [{...first, submissionStart: start, submissionEnd: end}]};
    for (const period of [undefined, week]) {
      const [, dates] = byClass(parseHtml(renderHtml(single, period)), "report-point");
      const badges = [...byClass(dates, "report-tag")];
      assert.deepEqual(badges.map(textOf), tags);
      for (const badge of badges) {
        const counts = [...byClass(badge, "day-count")];
        assert.deepEqual(counts.map(node => [node.tag, textOf(node)]),
          (textOf(badge).match(/\d+/g) ?? []).map(digits => ["strong", digits]));
      }
      const dateLine = normalizeMarkdownBadges(renderMarkdown(single, period)).split("\n").find(line => line.startsWith("2. "));
      assert.ok(dateLine);
      assert.deepEqual(Array.from(dateLine.matchAll(/〔([^〕]*)〕/gu), match => match[1]), tags);
    }
  }
});

test("an empty edition keeps its timestamp and pending leads outside the verified event list", () => {
  const empty = {...snapshot, open: [], leads: [{title: "新线索", note: "只有预告"}]};
  for (const period of [undefined, week]) {
    const tree = parseHtml(renderHtml(empty, period));
    const markdown = renderMarkdown(empty, period);
    assertEventSection(tree, markdown);
    assert.equal(byTag(tree, "h3").length, 0);
    for (const name of ["report-card", "report-point", "report-tag"]) assert.equal([...byClass(tree, name)].length, 0);
    assert.ok(!byTag(tree, "input").some(node => node.attrs.type === "radio"));
    assert.doesNotMatch(markdown, /^### |^[123]\. |〔[^〕]*〕/mu);
    for (const output of [textOf(tree), markdown]) {
      assert.match(output, /2026-11-26 11:00 北京时间/);
      assert.match(output, /已核实 0 场可投稿/);
      assert.match(output, /暂未核实仍可投稿的赛事/);
      assert.match(output, /等待复核 · 1 场/);
      assert.match(output, /待核赛事线索 · 1 条/);
      assert.match(output, /线索 17/);
      assert.match(output, /新线索/);
    }
  }
});

const browserPath = process.env.CHROME_BIN ?? [
  process.env.ProgramFiles && join(process.env.ProgramFiles, "Google/Chrome/Application/chrome.exe"),
  process.env["ProgramFiles(x86)"] && join(process.env["ProgramFiles(x86)"], "Microsoft/Edge/Application/msedge.exe"),
  "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
].find(path => path && existsSync(path));

function observePage() {
  const cards = [...document.querySelectorAll("article.report-card")];
  const radios = [...document.querySelectorAll('input[type="radio"]')];
  const title = card => card.querySelector("h3").textContent.trim();
  function view() {
    const positions = cards.map(card => {
      const {top, left} = card.getBoundingClientRect();
      return {title: title(card), top, left};
    });
    positions.sort((first, second) => first.top - second.top || first.left - second.left);
    return {checked: radios.filter(radio => radio.checked).map(radio => radio.value), titles: positions.map(card => card.title)};
  }
  const views = [view()];
  for (const mode of ["deadline", "published", "prize"]) {
    radios.find(radio => radio.value === mode).click();
    views.push(view());
  }

  const pixel = document.createElement("canvas").getContext("2d", {willReadFrequently: true});
  function color(node) {
    pixel.fillStyle = "white";
    pixel.fillRect(0, 0, 1, 1);
    pixel.fillStyle = getComputedStyle(node).color;
    pixel.fillRect(0, 0, 1, 1);
    return Array.from(pixel.getImageData(0, 0, 1, 1).data).slice(0, 3);
  }
  const days = {};
  for (const card of cards) {
    const counts = [...card.querySelectorAll(".day-count")];
    days[title(card)] = Object.fromEntries(counts.map(count => [
      count.closest(".report-tag").textContent.includes("截止") ? "deadline" : "start", color(count)
    ]));
  }
  const amounts = [...document.querySelectorAll(".prize-amount")].map(color);
  const unexpectedInk = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const {data, parentElement} = walker.currentNode;
    if (!data.trim() || parentElement.closest("script, style, .prize-amount, .rank-numerator, .day-count")) continue;
    if (!/\p{Nd}/u.test(data) && !parentElement.closest(".report-tag")) continue;
    const ink = color(parentElement);
    if (ink.some(channel => channel !== 0)) unexpectedInk.push({text: data, ink});
  }
  return {views, days, amounts, unexpectedInk};
}

async function inspectInBrowser(context, html) {
  const temp = resolve(tmpdir());
  const directory = await mkdtemp(join(temp, "competition-report-"));
  assert.equal(dirname(directory), temp);
  context.after(() => rm(directory, {recursive: true, force: true, maxRetries: 5, retryDelay: 100}));
  const file = join(directory, "report.html");
  const probe = `<pre id="observations"></pre><script>
    try { document.querySelector("#observations").textContent = JSON.stringify((${observePage})()); }
    catch (error) { document.querySelector("#observations").textContent = JSON.stringify({error: String(error)}); }
  </script>`;
  await writeFile(file, html.replace("</body>", () => `${probe}</body>`));
  const {stdout} = await promisify(execFile)(browserPath, [
    "--headless", "--dump-dom", "--disable-background-networking", "--no-first-run",
    ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []),
    `--user-data-dir=${join(directory, "profile")}`, pathToFileURL(file).href
  ], {windowsHide: true, timeout: 30_000, maxBuffer: 2_000_000});
  const [output] = elements(parseHtml(stdout), node => node.attrs.id === "observations");
  assert.ok(output && textOf(output), "the browser returned no observations");
  const result = JSON.parse(textOf(output));
  assert.ifError(result.error);
  return result;
}

function assertRedToGreen(colors, label) {
  const warmth = colors.map(([red, green]) => (red - green) / (red + green || 1));
  const nearest = colors[0], farthest = colors.at(-1);
  assert.ok(nearest[0] > nearest[2] && farthest[1] >= farthest[2], `${label}: ${JSON.stringify(colors)}`);
  assert.ok(warmth[0] > 0 && warmth.at(-1) < 0, `${label}: ${JSON.stringify(colors)}`);
  assert.ok(warmth.slice(1).every((value, index) => value < warmth[index]), `${label}: ${warmth}`);
}

function assertDayColors(days) {
  for (const id of ["same-instant", "late-hour", "whole-day"]) {
    assert.deepEqual(days[id].deadline, days["early-hour"].deadline, `${id} ends on the same Beijing day`);
  }
  assert.deepEqual(days["same-instant"].start, days["early-hour"].start);
  assert.deepEqual(days.distant.start, days["whole-day"].start);
  assertRedToGreen([days["early-hour"].deadline, days["next-day"].deadline, days.distant.deadline], "near to far deadline");
  assertRedToGreen([days["early-hour"].start, days["late-hour"].start, days.unknown.start, days.distant.start], "old to recent start");
}

function renderedDayColors(issue, period) {
  const days = {};
  for (const card of byClass(parseHtml(renderHtml(issue, period)), "report-card")) {
    const [, datePoint] = byClass(card, "report-point");
    const colors = {};
    for (const tag of byClass(datePoint, "report-tag")) {
      const [count] = byClass(tag, "day-count");
      if (count) colors[textOf(tag).includes("截止") ? "deadline" : "start"] = inlineRgb(count);
    }
    days[cardTitle(card)] = colors;
  }
  return days;
}

test("rendered day colors follow both gradients and Beijing-day ties, including a wholly tied edition", () => {
  const allTied = {...sortingIssue, open: sortingIssue.open.filter(record => ["early-hour", "same-instant"].includes(record.id))};
  for (const period of [undefined, week]) {
    assertDayColors(renderedDayColors(sortingIssue, period));
    const tied = renderedDayColors(allTied, period);
    assert.deepEqual(Object.keys(tied["early-hour"]).sort(), ["deadline", "start"]);
    assert.deepEqual(tied["early-hour"], tied["same-instant"]);
  }
});

for (const period of [undefined, week]) {
  test(`${period ? "weekly" : "daily"} radio clicks reorder visible cards and only the intended digits take color`,
    {skip: !browserPath && "set CHROME_BIN to run the browser checks"}, async context => {
      const {views, days, amounts, unexpectedInk} = await inspectInBrowser(context, renderHtml(sortingIssue, period));
      const modes = ["prize", "deadline", "published", "prize"];
      assert.deepEqual(views.map(view => view.checked), modes.map(mode => [mode]));
      views.forEach((view, index) => assertOrder(view.titles, modes[index]));
      assert.deepEqual(unexpectedInk, [], "rank denominators, day labels and ordinary digits must be black");
      assert.ok(amounts.length > 0 && amounts.every(([red, green, blue]) => blue > red && blue > green));
      assertDayColors(days);
    });
}
