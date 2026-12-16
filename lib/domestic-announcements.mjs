import {byClass, elements, linesOf, parseHtml, textOf} from "./adapters/html.mjs";
import {boundary} from "./catalog.mjs";
import {craftRecord, possiblyBeforeCraftEnd} from "./domestic-craft.mjs";
import {chinaDate, dailySample, elapsed, gameScope, isContest, localDayNumber, submissionDays} from "./domestic-evidence.mjs";
import {modelscopeEntry, modelscopeRecord} from "./domestic-modelscope.mjs";

const modelscope = "https://modelscope.cn/events";
const craft = "https://craft.qq.com";
const star = "https://game.virtualoverapp.com";
const arena = "https://tencentarena.com/aiarena/zh/match";
const play = "https://aiplaylab.cn/competitions";
const academy = "https://game.academy.163.com/activity";
const academyApi = "https://game.academy.163.com/api/academy/activity";
const hack = "https://hack123.henryht.sh/topic/gaming";
const terminal = /^(?:ended|closed|finished|cancelled|canceled|offline|已结束|已截止|已取消|已完赛|公示中|评审中|已截稿)$/iu;
const detailLimit = 4;

function requireShape(value, label) {
  if (!value) throw new Error(`未识别${label}，请复核来源结构`);
}

function rows(value, valid, label) {
  requireShape(Array.isArray(value), label);
  requireShape(value.every(item => item && valid(item)), label);
  return value;
}

function anchorUrl(href, base, allowed, path) {
  if (typeof href !== "string" || !href.trim() || !URL.canParse(href, base)) return null;
  const url = new URL(href, base);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port ||
      !allowed.test(url.hostname) || !path.test(url.pathname)) return null;
  url.protocol = "https:";
  url.hash = "";
  return url.href;
}

function lead(title, url, source, evidence, official = true) {
  return {title: title.trim(), url, source, official, note: `${official ? "赛事页" : "目录线索"}收录「${evidence.slice(0, 120)}」，投稿窗口待核实`};
}

function byTag(node, tag) {
  return elements(node, child => child.tag === tag).next().value;
}

function pageContent(html) {
  const tree = parseHtml(html);
  const heading = textOf(byTag(tree, "h1")) || textOf(byTag(tree, "title"));
  const body = linesOf(byTag(tree, "main") ?? byTag(tree, "body") ?? tree);
  requireShape(heading && !/^(?:登录|访问受限|access denied|just a moment|404|error)/i.test(heading), "赛事详情");
  return {heading, body};
}

async function details(items, now, visit) {
  const leads = [];
  const problems = [];
  const keyed = new Map(items.map(item => [String(item.activityId ?? item.id ?? item.code ?? item.pcUrl), item]));
  const selected = dailySample([...keyed.keys()].sort(), detailLimit, now);
  for (const key of selected) {
    const item = keyed.get(key);
    const report = message => problems.push(`${item.title ?? item.name ?? item.code}（${message}）`);
    try {
      const found = await visit(item, report);
      if (found) leads.push(found);
    } catch (error) {
      report(error.message);
    }
  }
  return {leads, problems, checked: `轮查候选 ${selected.length}/${keyed.size}`};
}

function richLines(content) {
  if (!content) return [];
  const sections = JSON.parse(content);
  requireShape(Array.isArray(sections), "魔搭活动正文");
  const lines = [];
  function inline(node) {
    if (typeof node === "string") return node;
    return Array.isArray(node) ? node.slice(2).map(inline).join("") : "";
  }
  function visit(node) {
    if (!Array.isArray(node)) return;
    if (/^(?:p|h[1-6]|li|td)$/.test(node[0])) {
      const line = inline(node).trim();
      if (line) lines.push(line);
    } else {
      node.slice(2).forEach(visit);
    }
  }
  for (const section of sections) {
    if (section.name) lines.push(section.name);
    visit(section.content);
  }
  return lines;
}

async function modelscopeEvents(http, now) {
  const pageSize = 20;
  const leads = [];
  const problems = [];
  const entries = [];
  const seen = new Set();
  const pages = [1];
  let total = 0;
  for (const page of pages) {
    try {
      const result = await http.json("https://modelscope.cn/api/v1/dolphin/races", {
        PageNumber: page, PageSize: pageSize, Sort: "Default", Query: "", Criterion: [
          {Category: "EventType", Predicate: "contains", StringValues: ["competition"]},
          {Category: "Status", Predicate: "contains", IntValues: [1, 5]}
        ]
      });
      requireShape(result?.Code === 200 && result.Success === true && Number.isInteger(result.Data?.TotalCount), "魔搭赛事目录");
      const list = rows(result.Data.Races, row => Number.isSafeInteger(row.Id) && typeof row.Title === "string" && Number.isInteger(row.Status), "魔搭比赛条目");
      total = result.Data.TotalCount;
      requireShape(total >= 0 && list.length <= pageSize && (list.length || total <= (page - 1) * pageSize), "魔搭分页");
      for (const row of list) {
        if (seen.has(row.Id)) continue;
        seen.add(row.Id);
        if (![1, 5].includes(row.Status) || elapsed(row.EndTime * 1000, now) || !isContest(row.Title, row.CategoryCn)) continue;
        try {
          const lines = [row.Brief ?? "", ...richLines(row.Content)];
          const evidence = gameScope(row.Title, lines);
          if (!evidence) {
            http.reject(row.Title, `${modelscope}/${row.Id}`, lines);
            continue;
          }
          const cutoffs = submissionDays(lines, row.RegistrationDeadline);
          if (cutoffs.length && cutoffs.every(day => elapsed(day, now))) continue;
          const url = `${modelscope}/${row.Id}`;
          const official = row.OrganizerInfo?.some(org => /魔搭社区|ModelScope/i.test(org?.Name)) ||
            !!anchorUrl(row.SubmitUrl, url, /^(?:www\.)?modelscope\.cn$/, new RegExp(`^/events/${row.Id}(?:/|$)`));
          const clue = lead(row.Title, url, "魔搭社区", evidence, !!official);
          if (official && row.PublishStatus === 1 && boundary(row.PublishTime) <= +now) {
            clue.publishedAt = row.PublishTime;
            clue.publishedAtSource = `https://modelscope.cn/api/v1/competitions/${row.Id}/detail`;
          }
          leads.push(clue);
          const entry = modelscopeEntry(row);
          if (entry) entries.push({id: row.Id, title: row.Title, row, clue, entry});
        } catch (error) {
          problems.push(`活动 ${row.Id}（${error.message}）`);
        }
      }
      if (page === 1 && total > pageSize) {
        const laterPages = Math.ceil(total / pageSize) - 1;
        pages.push(2 + ((localDayNumber(now) % laterPages) + laterPages) % laterPages);
      }
    } catch (error) {
      if (page === 1) throw error;
      problems.push(`第 ${page} 页（${error.message}）`);
      break;
    }
  }
  const batch = await details(entries, now, async ({row, clue, entry}) => {
    const record = await modelscopeRecord(http, row, clue, entry, now);
    if (record) Object.assign(clue, {id: record.id, record, note: record.submissionNote});
  });
  return {leads, problems: [...problems, ...batch.problems], checked: `目录 ${seen.size}/${total}，检查第 ${pages.join("、")} 页，${batch.checked}`};
}

async function craftContests(http, now) {
  const endpoint = `${craft}/api/webapi/Competition`;
  const result = await http.json(`${endpoint}/List`, {});
  requireShape(result?.ret === 1, "游点灵官方活动目录");
  const list = rows(result.data?.items, row => Number.isSafeInteger(row.id) && typeof row.title === "string" && typeof row.phase === "string", "游点灵赛事条目");
  const available = row => ![row.phase, row.status].some(value => terminal.test(value)) && possiblyBeforeCraftEnd(row.end_at, now) &&
    (row.phase !== "active" || row.is_submittable !== false);
  const candidates = list.filter(row => available(row) && isContest(row.title, row.tag));
  return details(candidates, now, async row => {
    const item = await http.json(`${endpoint}/Detail`, {competition_id: row.id});
    const detail = item?.data?.competition;
    requireShape(item?.ret === 1 && detail?.id === row.id && typeof detail.title === "string" && typeof detail.content === "string", "游点灵本届详情");
    if (!available(detail)) return null;
    const tree = parseHtml(detail.content);
    const lines = linesOf(tree);
    const evidence = gameScope(detail.title, lines);
    const share = `${craft}/chat?tab=event-${row.id}`;
    if (!evidence) return http.reject(detail.title, share, lines);
    const site = [...elements(tree, node => node.tag === "a" && /赛事官网|比赛官网|赛事细则|比赛规则/.test(textOf(node)))]
      .map(node => anchorUrl(node.attrs.href, craft, /^(?:[\w-]+\.)*craft\.qq\.com$/, /./)).find(url => url && url !== `${craft}/chat` && url !== `${craft}/`);
    const itemLead = {...lead(detail.title, share, "腾讯游点灵", evidence), id: `craft:${row.id}`};
    if (site && site !== share) itemLead.rulesUrl = site;
    const record = craftRecord(itemLead, row, detail, lines, now);
    if (record) {
      itemLead.record = record;
      itemLead.note = `本届投稿开关已开放，作品提交见官方正文：${record.submissionNote}`;
    } else if (elapsed(detail.end_at, now)) {
      return null;
    }
    return itemLead;
  });
}

function starGameSubmission(lines) {
  if (lines.some(line => /(?:禁止|严禁|不得|不允许).{0,12}(?:AI|人工智能|大模型)/iu.test(line))) return null;
  const relevant = lines.filter(line => !/往届|上届|去年|无需|不用|不必|不得|不接受|海报|攻略|宣传片|截图|剪辑|短视频|抽奖|签到/.test(line));
  const entry = relevant.find(line => /立即投稿|作品投稿|投稿(?:入口|作品)|(?:提交|上传|征集).{0,16}(?:游戏|作品|可玩原型)/u.test(line));
  const game = relevant.find(line => /(?:创作|制作|开发|打造|提交|上传|征集).{0,24}(?:游戏(?:作品|项目|原型)?|可玩(?:的)?(?:原型|作品|demo))(?=$|[\s，。！？；、,.!?]|并|至|到)|(?:游戏作品|游戏原型).{0,12}(?:提交|投稿|上传)/iu.test(line));
  if (!entry || !game) return null;
  return [...new Set([game, entry])].map(line => line.slice(0, 80)).join(" · ");
}

async function starActivities(http, now) {
  const result = await http.json(`${star}/api/activity/ongoing`);
  requireShape(result?.code === 200, "星匣活动目录");
  const list = rows(result.data, row => Number.isSafeInteger(row.activityId) && typeof row.name === "string" && typeof row.activityStatus === "string", "星匣活动条目");
  const available = row => ["ongoing", "upcoming"].includes(row.activityStatus) && !elapsed(row.endTime, now);
  const candidates = list.filter(row => available(row) && isContest(row.name, row.tagLabel) &&
    !/签到|打卡|抽奖|瓜分池|应援|拉新|返利|送礼|转发有奖|(?:宣传片|海报|短视频|攻略)征集/.test(row.name)).map(row => ({...row,
      url: anchorUrl(row.activityUrl, star, /^(?:www\.)?virtualoverapp\.com$/, /^\/cms\/[\w-]+\/[\w.-]+\.html$/)
    })).filter(row => row.url);
  return details(candidates, now, async (row, report) => {
    const {url} = row;
    const id = `starbox:${row.activityId}`;
    const edition = row.tagLabel === "赛事" || /game\s*jam/iu.test(row.name);
    try {
      const {heading, body} = pageContent(await http.text(url));
      requireShape(body.length > 1, "星匣规则正文（可能为海报或脚本）");
      if (body.some(line => /(?:投稿(?:通道|入口)?|作品提交|作品征集)已(?:经)?(?:截止|结束|关闭)/u.test(line))) return null;
      const cutoffs = submissionDays(body);
      if (cutoffs.length && cutoffs.every(day => elapsed(day, now))) return null;
      const evidence = gameScope(heading, body) ?? gameScope(row.name, body);
      if (evidence) return {...lead(row.name, url, "网易星匣", evidence), id};
      const submission = edition && starGameSubmission(body);
      if (!submission) return http.reject(row.name, url, body);
      return {id, title: row.name.trim(), url, source: "网易星匣", official: false,
        note: `本届页面有游戏交件说明「${submission}」，AI 参赛要求与投稿窗口待核`};
    } catch (error) {
      report(error.message);
    }
    if (!edition) return null;
    try {
      const meta = await http.json(`${star}/api/activity/detail?activityId=${row.activityId}`);
      requireShape(meta?.code === 200 && meta.data?.activityId === row.activityId && meta.data?.name === row.name &&
        meta.data?.activityUrl === row.activityUrl && typeof meta.data?.activityStatus === "string", "星匣本届元数据");
      if (!available(meta.data)) return null;
    } catch (error) {
      report(error.message);
    }
    return {id, title: row.name.trim(), url, source: "网易星匣", official: false,
      note: `星匣官方目录收录本届赛事（活动 ${row.activityId}），详情正文未能核实，AI 游戏参赛要求与投稿窗口均待核`};
  });
}

function nextData(html) {
  const script = html.match(/<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  requireShape(script, "腾讯开悟目录数据");
  return JSON.parse(script[1])?.props?.pageProps?.initialData;
}

async function arenaMatches(http, now) {
  const data = nextData(await http.text(arena));
  const matches = rows(data?.recentMatches, row => typeof row.title === "string" && /^[\w-]+$/.test(row.code) && typeof row.status === "string", "开悟近期赛事");
  const active = item => ![item.status, item.platform_status].some(value => terminal.test(value)) &&
    item.publish_status !== "draft" && !elapsed(item.competition_end_time, now);
  return details(matches.filter(active), now, async row => {
    const url = `${arena}/${row.code}`;
    const detail = nextData(await http.text(url))?.matchDetail;
    requireShape(detail?.code === row.code && typeof detail.title === "string", "开悟本届详情");
    if (!active(detail)) return null;
    const tracks = rows(detail.tracks, track => typeof track.title === "string", "开悟赛道");
    for (const track of tracks.filter(active)) {
      const evidence = gameScope(track.title, [track.description ?? "", track.title_en ?? "", track.description_en ?? ""]);
      if (evidence) return lead(detail.title, url, "腾讯开悟", `${track.title} · ${evidence}`);
    }
    const evidence = !tracks.length && gameScope(detail.title, [detail.description ?? ""]);
    return evidence ? lead(detail.title, url, "腾讯开悟", evidence) : http.reject(detail.title, url, tracks.map(t => t.title));
  });
}

async function playCompetitions(http, now) {
  const tree = parseHtml(await http.text(play));
  const main = byTag(tree, "main");
  const list = byClass(main, "competition-card-list").next().value;
  if (!list && /暂无(?:已发布的|公开|可报名的)?比赛/.test(textOf(main))) return {leads: []};
  requireShape(list, "爱玩 AI 比赛列表");
  const leads = [];
  for (const card of byClass(list, "competition-card")) {
    const title = textOf(byClass(card, "competition-card-title").next().value);
    const link = [...elements(card, node => node.tag === "a")].map(node =>
      anchorUrl(node.attrs.href, play, /^aiplaylab\.cn$/, /^\/topics\/[\w-]+\/?$/)).find(Boolean);
    requireShape(title && link, "爱玩 AI 比赛卡片");
    const status = linesOf(byClass(card, "competition-card-meta").next().value);
    const dates = byClass(card, "competition-card-dates").next().value;
    const fields = new Map([...elements(dates, node => !!byTag(node, "dt") && !!byTag(node, "dd"))]
      .map(node => [textOf(byTag(node, "dt")), textOf(byTag(node, "dd"))]));
    const date = fields.get("投稿截止");
    const end = chinaDate(date);
    if (status.some(value => terminal.test(value)) || elapsed(end, now)) continue;
    requireShape(!date || end || /待定|待公布|未公布/.test(date), "爱玩 AI 投稿截止时间");
    const evidence = isContest(title, "赛事") && gameScope(title, linesOf(byClass(card, "competition-card-description").next().value));
    if (evidence) leads.push(lead(title, link, "爱玩 AI", evidence));
    else http.reject(title, link);
  }
  requireShape(!list.children.some(child => typeof child === "object") || byClass(list, "competition-card").next().value, "爱玩 AI 比赛卡片列表");
  return {leads};
}

async function academyActivities(http, now) {
  const filter = "activityStage=2&categoryId=0";
  const count = await http.json(`${academyApi}/activity_count?${filter}`);
  const total = count?.data?.object?.count;
  requireShape(count?.status === 1 && Number.isSafeInteger(total) && total >= 0, "网易游戏学堂进行中活动总数");
  if (!total) return {leads: [], checked: "进行中活动 0 场"};
  const pageCount = Math.ceil(total / detailLimit);
  const page = ((localDayNumber(now) % pageCount) + pageCount) % pageCount;
  const offset = page * detailLimit;
  const result = await http.json(`${academyApi}/activities?${filter}&offset=${offset}&pageSize=${detailLimit}&step=${offset ? 1 : 0}&timestamp=0`);
  requireShape(result?.status === 1, "网易游戏学堂进行中活动目录");
  const list = rows(result.data?.array?.datas, row => typeof row.title === "string" && Number.isFinite(row.endTime) && typeof row.pcUrl === "string", "网易游戏学堂活动条目");
  requireShape(list.length > 0 && list.length <= detailLimit, "网易游戏学堂分页");
  const batch = await details(list.filter(row => row.stage === 2 && !elapsed(row.endTime, now) && isContest(row.title)), now, async row => {
    const url = anchorUrl(row.pcUrl, academy, /^game\.academy\.163\.com$/, /^\/(?:event|activity)\/[^/]/);
    if (!url) return null;
    const fromCard = gameScope(row.title, [row.intro ?? ""]);
    if (fromCard) return lead(row.title, url, "网易游戏学堂", fromCard);
    if (!/game\s*jam|mini[- ]?game|游戏(?:开发|创作)|智能体|黑客松/i.test(row.title)) return null;
    const {heading, body} = pageContent(await http.text(url));
    requireShape(body.length > 1, "网易游戏学堂活动正文");
    const evidence = gameScope(row.title, [heading, ...body]);
    return evidence ? lead(row.title, url, "网易游戏学堂", evidence) : http.reject(row.title, url, body);
  });
  batch.checked = `进行中活动 ${list.length}/${total}，第 ${page + 1}/${pageCount} 页`;
  return batch;
}

async function hackDirectory(http, now) {
  const tree = parseHtml(await http.text(hack));
  const list = elements(tree, node => node.tag === "ul" && node.attrs.id === "landing-list").next().value;
  requireShape(list, "黑123游戏分类目录");
  const leads = [];
  const cards = [...byClass(list, "card")];
  requireShape(cards.length || !list.children.some(node => typeof node === "object"), "黑123游戏赛事卡片");
  for (const card of cards) {
    const url = anchorUrl(byClass(card, "main").next().value?.attrs.href, hack, /^hack123\.henryht\.sh$/, /^\/h\/[\w-]+\/?$/);
    const title = textOf(byClass(card, "title").next().value);
    requireShape(title && url, "黑123赛事条目");
    const tags = byClass(card, "tags").next().value;
    const region = [...elements(tags, node => node.tag === "span")].map(textOf).find(tag => ["国内", "国外"].includes(tag));
    if (!region) continue;
    const end = chinaDate(card.attrs["data-closes"]);
    if (!end || elapsed(end, now) || !isContest(title)) continue;
    const evidence = gameScope(title);
    if (evidence) leads.push({...lead(title, url, "黑123游戏赛事目录", evidence, false), region});
    else http.reject(title, url);
  }
  return {leads};
}

export const domesticAnnouncementSources = [
  {source: "魔搭社区活动目录", url: modelscope, load: modelscopeEvents},
  {source: "腾讯游点灵官方赛事目录", url: `${craft}/api/webapi/Competition/List`, load: craftContests},
  {source: "网易星匣官方活动目录", url: `${star}/api/activity/ongoing`, load: starActivities},
  {source: "腾讯开悟赛事中心", url: arena, load: arenaMatches},
  {source: "爱玩 AI 公开比赛", url: play, load: playCompetitions},
  {source: "网易游戏学堂活动", url: academy, load: academyActivities},
  {source: "黑123游戏赛事目录", url: hack, load: hackDirectory}
];
