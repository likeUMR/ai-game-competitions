import {createHash} from "node:crypto";
import {boundary, reportDay, webUrl} from "./catalog.mjs";
import {elements, parseHtml} from "./adapters/html.mjs";

function readable(html) {
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;|&#x0*a0;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&quot;|&#34;/g, '"').replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/\s+/g, " ").trim().toLowerCase();
}

export function accessProblem(html, url = "") {
  const text = readable(html);
  if (/weixin110\.qq\.com\/|\/(?:wappoc_appmsgcaptcha|captcha|verifycode)(?:[/?#]|$)/i.test(url) ||
      (text.length < 2000 && /环境异常.{0,40}(?:验证|访问)|访问过于频繁|sina visitor system|verify (?:that )?you are human|checking your browser|^just a moment\b/i.test(text))) return "网站要求人工验证";
  if (!text || (text.length < 300 && /(?:enable|开启|启用)\s*javascript/i.test(text))) return "页面尚未返回可读正文";
  return null;
}

export const signatureOf = record => createHash("sha256").update(JSON.stringify(record)).digest("hex");

export async function verifyCurated(records, previousChecks, now, fetchImpl = fetch) {
  const checked = await Promise.all(records.map(async record => {
    const rule = record.verification;
    if (!rule) return {record, observation: null};
    const page = webUrl(rule.url || record.url);
    if (!page || !Array.isArray(rule.requiredText) || !rule.requiredText.length ||
        !rule.requiredText.every(text => typeof text === "string" && text.trim().length > 0)) {
      throw new Error(`${record.id} 的官方复核条件不完整`);
    }
    const signature = signatureOf(record);
    const saved = previousChecks[record.id];
    const check = saved?.signature === signature ? {...saved} : {signature, date: record.lastVerified};
    const observation = {source: record.title, url: page, ok: false, detail: ""};
    try {
      const response = await fetchImpl(page, {
        headers: {"User-Agent": "AI-Game-Competitions/1.0", Accept: "text/html,application/json;q=0.8"},
        signal: AbortSignal.timeout(16_000)
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const html = await response.text();
      const description = rule.includeDescription === true
        ? elements(parseHtml(html), n => n.tag === "meta" && n.attrs.name?.toLowerCase() === "description").next().value?.attrs.content
        : null;
      const document = description ? `${html} ${description}` : html;
      const unavailable = accessProblem(document, response.url);
      if (unavailable) throw new Error(unavailable);
      const content = readable(document);
      if ((rule.closedText || []).some(text => content.includes(readable(text)))) {
        Object.assign(check, {status: "closed", date: reportDay(now), reason: null});
        observation.detail = "主办方已标记结束";
        observation.ok = true;
      } else if (rule.requiredText.every(text => content.includes(readable(text)))) {
        const opensOnSchedule = rule.openDuringWindow === true && record.status === "upcoming" &&
          now.getTime() >= boundary(record.submissionStart) && now.getTime() < boundary(record.submissionEnd, true);
        Object.assign(check, {status: opensOnSchedule ? "open" : record.status, date: reportDay(now), reason: null});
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
      record: {...record, lastVerified: check.date, status: check.status ?? record.status,
        reviewReason: check.reason ?? (record.status === "review" ? record.reviewReason : null)},
      check, observation
    };
  }));
  return {
    records: checked.map(item => item.record),
    checks: Object.fromEntries(checked.filter(item => item.check).map(item => [item.record.id, item.check])),
    observations: checked.flatMap(item => item.observation ? [item.observation] : [])
  };
}
