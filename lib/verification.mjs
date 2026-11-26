import {createHash} from "node:crypto";
import {reportDay, webUrl} from "./catalog.mjs";

function readable(html) {
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;|&#x0*a0;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&quot;|&#34;/g, '"').replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/\s+/g, " ").trim().toLowerCase();
}

export async function verifyCurated(records, previousChecks, now, fetchImpl = fetch) {
  const checked = await Promise.all(records.map(async record => {
    const rule = record.verification;
    if (!rule) return {record, observation: null};
    const page = webUrl(rule.url || record.url);
    if (!page || !Array.isArray(rule.requiredText) || !rule.requiredText.length ||
        !rule.requiredText.every(text => typeof text === "string" && text.trim().length > 0)) {
      throw new Error(`${record.id} 的官方复核条件不完整`);
    }
    const signature = createHash("sha256").update(JSON.stringify(record)).digest("hex");
    const saved = previousChecks[record.id];
    const check = saved?.signature === signature ? {...saved} : {signature, date: record.lastVerified};
    const observation = {source: record.title, url: page, ok: false, detail: ""};
    try {
      const response = await fetchImpl(page, {
        headers: {"User-Agent": "AI-Game-Competitions/1.0", Accept: "text/html,application/json;q=0.8"},
        signal: AbortSignal.timeout(16_000)
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const content = readable(await response.text());
      if ((rule.closedText || []).some(text => content.includes(readable(text)))) {
        Object.assign(check, {status: "closed", date: reportDay(now), reason: null});
        observation.detail = "主办方已标记结束";
        observation.ok = true;
      } else if (rule.requiredText.every(text => content.includes(readable(text)))) {
        Object.assign(check, {status: record.status, date: reportDay(now), reason: null});
        observation.detail = "已核对官方条款";
        observation.ok = true;
      } else {
        check.reason = "官方页面内容已变，投稿条款待复核";
        observation.detail = check.reason;
      }
    } catch (error) {
      observation.detail = `暂时无法访问，保留上次核实日期（${error.message}）`;
    }
    return {
      record: {...record, lastVerified: check.date, status: check.status ?? record.status, reviewReason: check.reason},
      check, observation
    };
  }));
  return {
    records: checked.map(item => item.record),
    checks: Object.fromEntries(checked.filter(item => item.check).map(item => [item.record.id, item.check])),
    observations: checked.flatMap(item => item.observation ? [item.observation] : [])
  };
}
