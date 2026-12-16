import {aicrowd} from "./adapters/aicrowd.mjs";
import {itch} from "./adapters/itch.mjs";
import {kaggle} from "./adapters/kaggle.mjs";
import {windowStatus} from "./adapters/dates.mjs";
import {relevance, terminalState} from "./adapters/evidence.mjs";
import {eligibility} from "./catalog.mjs";
import {setTimeout as wait} from "node:timers/promises";

const sources = [kaggle, itch, aicrowd];
const dailyHintLimit = 40;
const dailyExploreLimit = 12;
const dayMs = 86_400_000;

function compact(text, limit = 320) {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

function taskSummary(scope, title) {
  if (!scope) return null;
  const words = text => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const heading = words(title);
  const sentences = [...new Set([scope.game, scope.ai])].filter(sentence => words(sentence) !== heading);
  return compact(sentences.join(" ")) || null;
}

function client(fetchImpl) {
  async function request(url, payload) {
    const headers = {Accept: payload ? "application/json" : "text/html", "User-Agent": "AI-Game-Competitions/1.0"};
    if (payload) headers["Content-Type"] = "application/json";
    const send = () => fetchImpl(url, {
      method: payload ? "POST" : "GET", headers, body: payload && JSON.stringify(payload),
      redirect: "error", signal: AbortSignal.timeout(15_000)
    });
    let response = await send();
    if (!payload && response.status === 429) {
      const after = response.headers?.get("retry-after");
      const delay = !after ? 1500 : /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now();
      if (Number.isFinite(delay) && delay <= 12_000) {
        await response.body?.cancel();
        await wait(Math.max(0, delay));
        response = await send();
      }
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const limit = 4_000_000;
    if (Number(response.headers?.get("content-length")) > limit) throw new Error("页面超出读取上限");
    const text = await response.text();
    if (text.length > limit) throw new Error("页面超出读取上限");
    return payload ? JSON.parse(text) : text;
  }
  return {text: url => request(url), json: (url, payload) => request(url, payload)};
}

function knownEntries(adapter, previous) {
  const entries = new Map();
  for (const old of previous) {
    if (!old?.url || !URL.canParse(old.url)) continue;
    const url = new URL(old.url);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port) continue;
    const slug = adapter.slugOf(url);
    if (slug) entries.set(slug, {slug, old});
  }
  return entries;
}

function dailySlice(items, now, limit) {
  if (items.length <= limit) return items;
  const sorted = items.toSorted((left, right) => left.slug.localeCompare(right.slug, "en"));
  const offset = Math.floor(+now / dayMs) * limit % sorted.length;
  return Array.from({length: limit}, (_, index) => sorted[(index + offset) % sorted.length]);
}

function prepare(page, old, now) {
  const terminal = terminalState(page.title, page.lines) ?? page.terminal;
  if (terminal && !old) return {reason: terminal.practice ? "主办方标明为练习或赛后延续" : `赛事已结束或取消（${compact(terminal.note, 120)}）`};
  if (page.continuation && !old) return {reason: "后续 Playground 有独立页面，保留为候选，原赛按原网址复核"};
  const start = page.start?.value ?? null;
  const end = page.end?.value ?? null;
  const scope = relevance(page.lines);
  function pendingWindow(reason) {
    if (!scope || (old && eligibility(old, now) === "closed")) return {reason};
    return {reason, reviewRecord: {
      id: old?.id || page.id, title: page.title, url: page.url, organizer: page.organizer,
      summary: taskSummary(scope, page.title), tracks: scope.tracks, awards: page.awards,
      status: "review", reviewReason: reason, lastVerified: now.toISOString(),
      evidence: [{url: page.bodyUrl || page.url, note: compact(scope.game)}, {url: page.bodyUrl || page.url, note: compact(scope.ai)}]
    }};
  }
  const reversed = start && end && (start.length === 10 || end.length === 10 ? start.slice(0, 10) > end.slice(0, 10) : Date.parse(start) >= Date.parse(end));
  if (!terminal && (reversed || page.start?.ambiguous || page.end?.ambiguous)) return pendingWindow("主办方的投稿日期相互矛盾，待复核");
  const status = windowStatus(start, end, now);
  if (!old && status === "ended") return {reason: `已过正式投稿截止 ${end}`};
  if (old && !terminal && /^(?:cancelled|canceled)$/i.test(old.status ?? "") &&
      !page.lines.some(line => /\b(?:submissions (?:have )?reopened|competition (?:has been |is )?reinstated)\b/i.test(line))) {
    return {reason: "已记录取消，未发现主办方恢复投稿的公告"};
  }
  const evidence = [];
  function cite(url, note) {
    evidence.push({url, note: compact(note)});
  }
  const closed = terminal || (old && status === "ended");
  if (!closed && !scope && !old) return {reason: "候选正文未同时证实游戏任务及核心 AI 要求或专门赛道"};
  if (!closed && !end && !start) return pendingWindow("候选缺少明确的投稿起始或截止日期");
  if (scope) {
    cite(page.bodyUrl ?? page.url, `AI 要求：${scope.ai}`);
    cite(page.bodyUrl ?? page.url, `游戏任务：${scope.game}`);
  }
  const useWindow = !terminal?.practice && !reversed && !page.start?.ambiguous && !page.end?.ambiguous;
  if (useWindow && start) cite(page.start.url ?? page.dateUrl ?? page.url, `投稿开始 ${start}；${page.start.note}`);
  if (useWindow && end) cite(page.end.url ?? page.dateUrl ?? page.url, `投稿截止 ${end}；${page.end.note}`);
  if (/\bregistration (?:is |has )?(?:now )?closed\b/i.test(page.title)) cite(page.url, "主办方在标题中标明报名已关闭，投稿窗口按官方投稿日期显示");
  if (terminal) cite(page.url, `官方状态：${terminal.note}`);
  const scopeReviewReason = !closed && old && !scope ? "投稿窗口已核实，游戏任务与核心 AI 要求或独立赛道仍待复核" : null;
  if (scopeReviewReason) cite(page.url, scopeReviewReason);
  if (page.continuation && old) cite(page.url, `后续 Playground：${page.continuation}`);
  if (page.paused && !closed) cite(page.url, "Kaggle 官方提交开关 disableSubmissions 已关闭");
  if (page.prizePool || page.topPrize || page.awards.length) {
    cite(page.awardsUrl ?? page.url, `官方奖项：${[page.prizePool, page.topPrize, page.awards[0]].filter(Boolean).join(" / ")}`);
  }
  const record = {
    id: old?.id || page.id, title: page.title, url: page.url, organizer: page.organizer,
    summary: taskSummary(scope, page.title) || old?.summary || null,
    tracks: scope?.tracks ?? old?.tracks ?? [], awards: page.awards,
    submissionStart: (useWindow && start) || (terminal ? old?.submissionStart : null) || null,
    submissionEnd: (useWindow && end) || (terminal ? old?.submissionEnd : null) || null,
    prizePool: page.prizePool, topPrize: page.topPrize, evidence, lastVerified: now.toISOString(),
    ...(scopeReviewReason ? {reviewReason: scopeReviewReason} : {}),
    status: closed ? terminal?.status ?? "ended" : page.paused ? "paused" : !scope || page.continuation ? "review" : status
  };
  return {record};
}

async function run(adapter, http, now, previous) {
  const observations = [];
  const report = (ok, detail, url) => observations.push({source: adapter.source, ok, detail, url});
  const context = {...http, now, report};
  const known = knownEntries(adapter, previous);
  const fresh = new Map();
  try {
    for (const item of await adapter.list(context)) {
      if (known.has(item.slug)) Object.assign(known.get(item.slug), item);
      else if (!fresh.has(item.slug) || !item.explore) fresh.set(item.slug, item);
    }
    if (!adapter.reportsListings) report(true, `官方列表检出 ${known.size ? fresh.size + " 个新候选，另复核已知赛事" : fresh.size + " 个候选"}`, adapter.listUrl);
  } catch (error) {
    report(false, `官方列表读取失败（${error.message}）`, adapter.listUrl);
  }
  const items = [...fresh.values()];
  const hinted = items.filter(item => !item.explore);
  const explore = items.filter(item => item.explore);
  const selected = [...dailySlice(hinted, now, dailyHintLimit), ...dailySlice(explore, now, dailyExploreLimit)];
  if (explore.length || fresh.size > selected.length) {
    report(true, `正文核验 ${Math.min(hinted.length, dailyHintLimit)}/${hinted.length} 个关键词候选，轮查 ${Math.min(explore.length, dailyExploreLimit)}/${explore.length} 个其他项目`, adapter.listUrl);
  }
  const queue = [...known.values(), ...selected];
  const results = new Array(queue.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < queue.length) {
      const index = nextIndex++;
      const item = queue[index];
      const url = adapter.urlFor(item.slug);
      try {
        const page = await adapter.detail(context, item);
        const result = prepare(page, item.old, now);
        // Reviewers need the surrounding rule, not just a generic rejection or an entire page.
        const clue = result.reason && !result.record && !result.reviewRecord && !page.terminal && {
          id: page.id, title: compact(page.title, 150), url, reason: compact(result.reason, 100),
          start: page.start?.value, end: page.end?.value, hinted: !item.explore,
          excerpt: page.lines.filter(line => /\b(?:AI|agents?|bots?|LLMs?|strategy|strategies|generated|prompt)\b|智能体|游戏/i.test(line))
            .slice(0, 2).map(line => compact(line, 155)).join(" ")
        };
        results[index] = {
          record: result.record, reviewRecord: result.reviewRecord, clue, ok: true, url,
          detail: result.reason ?? `${item.old ? "已复核" : "已发现"} ${page.title}（${result.record.status ?? "投稿窗口部分已核实"}）`
        };
      } catch (error) {
        results[index] = {ok: false, url, detail: `赛事详情读取失败（${error.message}）`};
      }
    }
  }
  await Promise.all(Array.from({length: Math.min(3, queue.length)}, worker));
  for (const result of results) report(result.ok, result.detail, result.url);
  return {
    records: results.flatMap(result => result.record ? [result.record] : []),
    rejected: results.flatMap(result => result.clue ? [result.clue] : []),
    reviewRecords: results.flatMap(result => result.reviewRecord ? [result.reviewRecord] : []), observations
  };
}

export async function discover({now = new Date(), fetchImpl = fetch, previous = []} = {}) {
  const instant = new Date(now);
  if (!Number.isFinite(+instant)) throw new TypeError("now 必须是有效日期");
  const http = client(fetchImpl);
  const batches = await Promise.all(sources.map(adapter => run(adapter, http, instant, previous)));
  const records = new Map(batches.flatMap(batch => batch.records).map(record => [record.id, record]));
  return {records: [...records.values()], reviewRecords: batches.flatMap(batch => batch.reviewRecords),
    rejected: batches.flatMap(batch => batch.rejected), observations: batches.flatMap(batch => batch.observations)};
}
