import {markdownLines} from "./html.mjs";
import {submissionDates} from "./dates.mjs";
import {listingHint, rewards, terminalState} from "./evidence.mjs";

const home = "https://www.kaggle.com";
const listUrl = `${home}/competitions`;
const api = `${home}/api/i/competitions.`;
const listFields = ["competitions.id", "competitions.competitionName", "competitions.title", "competitions.briefDescription", "competitions.simulation", "nextPageToken", "totalResults"].join(",");
const queries = ["", "game", "agents", "chess"];

function slugOf(url) {
  return ["www.kaggle.com", "kaggle.com"].includes(url.hostname) &&
    url.pathname.match(/^\/(?:competitions|c)\/([\w-]+)(?:\/overview(?:\/[\w-]+)?|\/rules)?\/?$/i)?.[1];
}

async function list({json, report}) {
  const batches = await Promise.all(queries.map(async searchQuery => {
    const items = [];
    const seenTokens = new Set();
    let pageToken = "";
    try {
      do {
        const result = await json(`${api}CompetitionService/ListCompetitions`, {
          selector: {listOption: "LIST_OPTION_ACTIVE", searchQuery}, pageSize: 50, pageToken, readMask: listFields
        });
        if (result.error || typeof result !== "object" || Array.isArray(result) ||
            (result.competitions === undefined && Object.keys(result).some(key => !["totalResults", "nextPageToken"].includes(key))) ||
            (result.competitions !== undefined && !Array.isArray(result.competitions)) ||
            (result.totalResults > 0 && !result.competitions)) throw new Error("列表响应格式异常");
        for (const row of result.competitions ?? []) {
          if (!Number.isSafeInteger(row.id) || !/^[\w-]+$/.test(row.competitionName ?? "")) continue;
          const hint = `${row.title} ${row.briefDescription} ${row.competitionName.replaceAll("-", " ")}`;
          if (!row.simulation && !/\b(?:games?|gaming|chess|poker|RPG|duel|tournament|NPCs?|arena|bots?)\b/i.test(hint)) continue;
          items.push({slug: row.competitionName, id: `kaggle:${row.id}`, explore: !row.simulation && !listingHint(hint)});
        }
        pageToken = result.nextPageToken;
        if (pageToken && (seenTokens.has(pageToken) || seenTokens.size >= 4)) throw new Error("分页重复或达到单次分页上限");
        seenTokens.add(pageToken);
      } while (pageToken);
      report(true, `活动列表「${searchQuery || "平台精选"}」检出 ${items.length} 个待核验项目`, listUrl);
    } catch (error) {
      report(false, `活动列表「${searchQuery || "平台精选"}」读取失败（${error.message}）`, listUrl);
    }
    return items;
  }));
  return batches.flat();
}

async function detail({json, now}, {slug, id}) {
  const url = `${listUrl}/${slug}`;
  const info = await json(`${api}CompetitionService/GetCompetition`, {competitionName: slug});
  if (!Number.isSafeInteger(info.id) || info.competitionName !== slug || !info.title ||
      (id && id !== `kaggle:${info.id}`)) throw new Error("竞赛身份与官方详情不匹配");
  const {pages} = await json(`${api}PageService/ListPages`, {competitionId: info.id});
  if (!Array.isArray(pages)) throw new Error("缺少主办方发布的竞赛说明页");
  const published = pages.filter(page => page.isPublished === true && typeof page.content === "string" && (!page.competitionId || page.competitionId === info.id));
  const content = pattern => published.filter(page => pattern.test(page.name)).flatMap(page => markdownLines(page.content));
  const abstract = content(/^abstract$/i);
  const description = content(/^(?:description|overview|competition overview|task|what to build|tracks?|requirements?|submission requirements)$/i);
  const lines = [...description, ...abstract];
  if (lines.length && typeof info.briefDescription === "string") lines.push(info.briefDescription);
  const timeline = content(/^(?:competition )?(?:timeline|schedule|important dates)$/i);
  const updates = content(/^(?:announcements?|updates?|deadline updates?|cancellation)$/i);
  const revision = /\b(?:extended|moved|postponed|changed|revised|new submission deadline)\b/i;
  const revisions = [...description, ...updates].filter(line => revision.test(line));
  const schedule = submissionDates([...(timeline.length ? timeline : description), ...revisions], {kaggle: !!timeline.length, fields: info});
  const dateUrl = timeline.length ? `${url}/overview/timeline` : `${url}/overview`;
  for (const boundary of Object.values(schedule)) {
    if (boundary?.note && revisions.includes(boundary.note)) boundary.url = `${url}/overview`;
  }
  const prizeLines = content(/^(?:prizes?|awards?|tracks[- ]and[- ]awards)$/i);
  const terminal = terminalState(info.title, [...lines, ...timeline, ...updates]);
  if (!lines.length && !terminal) throw new Error("缺少主办方发布的竞赛正文");
  const continuation = /\bplayground\b/i.test(info.title) &&
    lines.find(line => /\bcontinuation of (?:the |an? )?(?:featured |original |previous |completed )/i.test(line));
  const paused = info.disableSubmissions === true;
  // An API end date can designate evaluation. Use it only to retire undated, past events.
  const expired = !schedule.end && info.launched === true && info.totalSubmissions > 0 &&
    Date.parse(info.deadline) <= +now;
  return {
    id: `kaggle:${info.id}`, url, title: info.title, organizer: info.hostName || info.organization?.name || null,
    lines, ...schedule, dateUrl, bodyUrl: `${url}/overview`, awardsUrl: prizeLines.length ? `${url}/overview/prizes` : url,
    terminal: terminal ?? (expired ? {status: "ended", note: "Kaggle 已过本届截止日期 " + info.deadline} : null),
    paused, continuation, ...rewards(prizeLines, info.reward)
  };
}

export const kaggle = {source: "Kaggle", listUrl, slugOf, urlFor: slug => `${listUrl}/${slug}`, list, detail, reportsListings: true};
