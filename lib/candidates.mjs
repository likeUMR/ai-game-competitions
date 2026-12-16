import {createHash} from "node:crypto";
import {assessCandidate} from "./candidate-rules.mjs";
import {cleanRecord, eligibility, firstPublication, pageIdentity, reportDay, sameEvent, webUrl} from "./catalog.mjs";
import {accessProblem} from "./verification.mjs";

function candidate(raw, day) {
  const url = webUrl(raw?.url);
  if (!url || typeof raw.title !== "string" || !raw.title.trim()) throw new Error("线索缺少标题或发布地址");
  const reference = raw.urlRole === "reference";
  const key = pageIdentity(url) + (reference ? `\n${raw.title}` : "");
  const id = raw.id || `lead:${createHash("sha256").update(key).digest("hex").slice(0, 20)}`;
  const source = raw.source || "人工登记";
  const evidence = (raw.evidence || []).filter(item => webUrl(item?.url) && item.note);
  if (!evidence.length || raw.sourceUrl) evidence.push({url: webUrl(raw.sourceUrl) || url, note: source});
  return {
    id, title: raw.title.trim(), url, ...(reference ? {urlRole: "reference"} : {}),
    ...(raw.region ? {region: raw.region} : {}),
    ...(!reference && raw.official === true ? firstPublication(raw) : {}),
    ...(raw.official === true && webUrl(raw.rulesUrl) ? {rulesUrl: webUrl(raw.rulesUrl)} : {}),
    aliases: (raw.aliases || []).map(webUrl).filter(Boolean), official: !reference && raw.official === true,
    source, note: raw.note || raw.summary || "", evidence, firstSeen: raw.firstSeen || raw.lastVerified?.slice(0, 10) || day
  };
}

function combine(previous, fresh) {
  const preferred = previous.official && !fresh.official ? previous : fresh;
  const history = [previous, fresh].filter(item => item.checkedAt && pageIdentity(item.url) === pageIdentity(preferred.url))
    .sort((first, second) => second.checkedAt.localeCompare(first.checkedAt))[0];
  const evidence = new Map([...previous.evidence, ...fresh.evidence].map(item => [`${item.url}\n${item.note}`, item]));
  return {
    ...preferred, id: fresh.id.startsWith("lead:") ? previous.id : fresh.id,
    ...firstPublication(preferred, previous, fresh),
    note: preferred.note || previous.note, firstSeen: [previous.firstSeen, fresh.firstSeen].sort()[0],
    aliases: [...new Set([...previous.aliases, ...fresh.aliases, ...[previous, fresh]
      .filter(item => item.url !== preferred.url && item.urlRole !== "reference").map(item => item.url)])],
    evidence: [...evidence.values()],
    ...(history ? {checkedAt: history.checkedAt, reason: history.reason, record: history.record} : {})
  };
}

async function check(lead, now, fetchImpl) {
  const page = lead.rulesUrl || lead.url;
  const observation = {source: lead.title, url: page, ok: false};
  lead.checkedAt = now.toISOString();
  try {
    const response = await fetchImpl(page, {
      headers: {"User-Agent": "AI-Game-Competitions/1.0", Accept: "text/html"}, signal: AbortSignal.timeout(12_000)
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (Number(response.headers?.get("content-length")) > 4_000_000) throw new Error("页面超出读取上限");
    const html = await response.text();
    if (html.length > 4_000_000) throw new Error("页面超出读取上限");
    const unavailable = accessProblem(html, response.url);
    if (unavailable) throw new Error(unavailable);
    let result;
    if (!lead.official) {
      result = {reason: "已检查线索出处，待取得本届主办方的投稿规则或作品表。"};
    } else if (response.url && pageIdentity(response.url) !== pageIdentity(page) && !sameEvent(lead, {url: response.url})) {
      result = {reason: "赛页跳转到了其他页面，待确认本届作品入口。"};
    } else {
      result = assessCandidate({...lead, url: page}, html, now);
    }
    if (result.record) {
      lead.record = cleanRecord({...result.record, ...firstPublication(result.record, lead, lead.record),
        id: lead.id, url: lead.url, aliases: lead.aliases});
      lead.reason = null;
    } else {
      lead.reason = result.reason;
      if (lead.record) lead.record = {...lead.record, reviewReason: lead.reason};
    }
    observation.ok = true;
    observation.detail = lead.reason || "已核实主办方的投稿状态";
    return {observation, confirmed: Boolean(result.record)};
  } catch (error) {
    observation.detail = `本次读取失败（${error.message}），保留线索并重试。`;
    lead.reason = observation.detail;
    return {observation, confirmed: false};
  }
}

export async function reviewCandidates({watchlist, announced, previous, catalogue, now, fetchImpl}) {
  const day = reportDay(now);
  const observations = [];
  const confirmations = [];
  for (const clue of announced.filter(item => item?.official && item.record)) {
    try {
      const record = cleanRecord(clue.record);
      if (!sameEvent({url: clue.url}, record) || reportDay(new Date(record.lastVerified)) !== day) {
        throw new Error("赛事详情和目录的身份或核实日期不一致");
      }
      confirmations.push(record);
    } catch (error) {
      observations.push({source: clue.title, url: clue.url, ok: false, detail: error.message});
    }
  }
  const queue = [...previous];
  for (const raw of [...announced, ...watchlist]) {
    try {
      let fresh = candidate(raw, day);
      for (let index = queue.length - 1; index >= 0; index--) {
        if (!sameEvent(queue[index], fresh)) continue;
        fresh = combine(queue[index], fresh);
        queue.splice(index, 1);
      }
      queue.push(fresh);
    } catch (error) {
      observations.push({source: raw?.title || "候选公告", ok: false, detail: error.message});
    }
  }
  const retained = queue.filter(item => !catalogue.some(record => sameEvent(record, item))).map(item => ({...item}));
  const toCheck = retained.filter(item => {
    const confirmed = confirmations.find(record => sameEvent(item, record));
    if (!confirmed) return true;
    Object.assign(item, {record: {...confirmed, ...firstPublication(confirmed, item, item.record), id: item.id},
      reason: null, checkedAt: now.toISOString()});
    observations.push({source: item.title, url: item.url, ok: true, detail: "已核实主办方的投稿状态和赛程"});
    return false;
  });
  const priority = item => item.record && eligibility(item.record, now) !== "closed" ? 0 : 1;
  const byAge = toCheck.toSorted((first, second) => priority(first) - priority(second) ||
    (first.checkedAt || "").localeCompare(second.checkedAt || ""));
  const selected = [...byAge.filter(item => priority(item) === 0), ...byAge.filter(item => priority(item) === 1).slice(0, 40)];
  const results = [];
  let next = 0;
  async function worker() {
    while (next < selected.length) {
      const index = next++;
      results[index] = await check(selected[index], now, fetchImpl);
    }
  }
  await Promise.all(Array.from({length: Math.min(4, selected.length)}, worker));
  observations.push(...results.map(result => result.observation));
  if (selected.length < toCheck.length) observations.push({source: "线索轮查", ok: true, detail: `另有 ${toCheck.length - selected.length} 条按上次检查时间排队。`});
  return {
    state: retained, observations, confirmed: confirmations.length > 0 || results.some(result => result.confirmed),
    records: retained.flatMap(item => item.record ? [item.record] : []),
    leads: retained.filter(item => !item.record).map(({id, title, url, source, note, reason, firstSeen, checkedAt, evidence, region}) =>
      ({id, title, url, source, note, reason, firstSeen, checkedAt, evidence, ...(region ? {region} : {})}))
  };
}
