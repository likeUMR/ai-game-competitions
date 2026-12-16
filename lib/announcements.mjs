import {domesticAnnouncementSources} from "./domestic-announcements.mjs";
import {dailySample} from "./domestic-evidence.mjs";
import {boundary, firstPublication} from "./catalog.mjs";

const gamesForChange = "https://www.gamesforchange.org/wp-json/wp/v2/search?search=game%20challenge&per_page=30";
const sizeLimit = 2 * 1024 * 1024;

function plain(html) {
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

async function boundedText(response) {
  if (Number(response.headers?.get("content-length")) > sizeLimit) {
    await response.body?.cancel();
    throw new Error("响应超过 2 MiB 上限");
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    if (Buffer.byteLength(text) > sizeLimit) throw new Error("响应超过 2 MiB 上限");
    return text;
  }
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      length += value.length;
      if (length > sizeLimit) {
        await reader.cancel();
        throw new Error("响应超过 2 MiB 上限");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, length).toString("utf8");
}

function client(fetchImpl) {
  let freeSlots = 4;
  const waiting = [];
  async function request(url, json, data) {
    if (freeSlots) freeSlots--;
    else await new Promise(resolve => waiting.push(resolve));
    try {
      const headers = {"User-Agent": "AI-Game-Competitions/1.0", Accept: json ? "application/json" : "text/html"};
      if (data !== undefined) headers["Content-Type"] = "application/json";
      const response = await fetchImpl(url, {method: data === undefined ? "GET" : "POST", headers,
        body: JSON.stringify(data), redirect: "error", signal: AbortSignal.timeout(10_000)});
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`HTTP ${response.status}`);
      }
      const text = await boundedText(response);
      return json ? JSON.parse(text) : text;
    } finally {
      if (waiting.length) waiting.shift()();
      else freeSlots++;
    }
  }
  return {text: url => request(url, false), json: (url, data) => request(url, true, data)};
}

function projectPublication(html, url, now) {
  const matches = html.matchAll(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  const dates = [];
  for (const match of matches) {
    let data;
    try {
      data = JSON.parse(match[1]);
    } catch {
      continue;
    }
    for (const node of [data?.["@graph"] ?? data].flat()) {
      if (node?.["@type"] === "WebPage" && node.url === url && boundary(node.datePublished) <= +now) {
        dates.push({publishedAt: node.datePublished, publishedAtSource: url});
      }
    }
  }
  return firstPublication(...dates);
}

async function g4cLeads(http, now) {
  const list = await http.json(gamesForChange);
  if (!Array.isArray(list) || !list.every(item => typeof item?.title === "string" && typeof item.url === "string")) throw new Error("未识别 Games for Change 项目目录");
  const entries = list.filter(item => item.url.startsWith("https://www.gamesforchange.org/professional_service/") && /challenge|competition/i.test(item.title));
  const candidates = dailySample(entries.toSorted((left, right) => left.url.localeCompare(right.url)), 10, now);
  const results = await Promise.allSettled(candidates.map(async item => {
    const html = await http.text(item.url);
    const body = plain(html);
    if (!body || /^(?:access denied|just a moment|checking your browser)\b/i.test(body)) throw new Error("未识别项目正文");
    if (/\b(?:submissions are closed|winners have been announced)\b/i.test(body)) return null;
    if (!/\b(?:generative AI|game AI|use AI tools|AI tools|AI design tools|artificial intelligence|playground\.google)\b/i.test(body) ||
        !/\b(?:submissions?|submit|entries)\b/i.test(body)) return http.reject(plain(item.title), item.url, [body]);
    return {title: plain(item.title), url: item.url, source: "Games for Change", official: true,
      ...projectPublication(html, item.url, now), note: "主办方提到 AI 作品或工具，投稿状态待核实"};
  }));
  return {leads: results.flatMap(item => item.status === "fulfilled" && item.value ? [item.value] : []),
    problems: results.filter(item => item.status === "rejected").map(item => item.reason.message)};
}

export async function findAnnouncements(fetchImpl = fetch, {now = new Date()} = {}) {
  const instant = new Date(now);
  if (!Number.isFinite(+instant)) throw new TypeError("now 必须是有效日期");
  const http = client(fetchImpl);
  const tasks = [
    ...domesticAnnouncementSources,
    {source: "Games for Change 主办项目", url: "https://www.gamesforchange.org/", load: g4cLeads}
  ];
  const rejected = [];
  const results = await Promise.all(tasks.map(async ({source, url, load}) => {
    function reject(title, link, lines = []) {
      const hint = /游戏|对弈|棋手|棋类|\b(?:games?|gaming|chess|gameplay|gamejam)\b/i;
      const line = lines.find(value => hint.test(value)) || "";
      const start = Math.max(0, line.search(hint) - 65);
      const excerpt = line.slice(start, start + 180);
      if (hint.test(title) || excerpt) rejected.push({title: title.slice(0, 150), url: link, excerpt, hinted: true,
        reason: source + "未证实 AI 游戏任务或专项"});
      return null;
    }
    try {
      const {leads, problems = [], checked} = await load({...http, reject}, instant);
      const detail = [`发现 ${leads.length} 条相关公告`, checked,
        problems.length && `${problems.length} 处待复核：${problems.slice(0, 2).join("、").slice(0, 220)}`].filter(Boolean).join("，");
      return {leads, observation: {source, url, ok: !problems.length, detail}};
    } catch (error) {
      return {leads: [], observation: {source, url, ok: false, detail: error.message}};
    }
  }));
  return {leads: results.flatMap(result => result.leads), observations: results.map(result => result.observation),
    rejected: rejected.sort((a, b) => a.url.localeCompare(b.url))};
}
