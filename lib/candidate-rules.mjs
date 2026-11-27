import {boundary, cleanRecord} from "./catalog.mjs";
import {readDate, submissionDates} from "./adapters/dates.mjs";
import {relevance, rewards, terminalState} from "./adapters/evidence.mjs";
import {elements, linesOf, parseHtml, textOf} from "./adapters/html.mjs";

const otherStage = /报名|注册|组队|评审|评选|投票|公示|颁奖|入围|赛后|练习|补交|往届|上届|去年|合作赛事|\b(?:registration|judging|voting|practice|post-contest|late submissions?|last year|previous edition)\b/i;
const uncertain = /暂定|预计|拟于|待定|待公布|另行通知|原定|若|如果|假如|[?？]|\b(?:tentative|proposed|if|previously)\b/i;
const track = /赛道|组别|游戏[组类]|\b(?:track|category|division)\b/i;
const ai = String.raw`(?:\b(?:AI(?:GC)?|LLMs?)\b|人工智能|大(?:语言)?模型|机器学习|强化学习|智能体)`;
const game = "(?:小?游戏|围棋|象棋|国际象棋|棋牌)";
const pair = `(?:${ai}\\s*[×+]?\\s*(?:(?:驱动|辅助|生成|原生)的?)?\\s*${game}|${game}\\s*[×+]?\\s*${ai})`;
const namedTrack = new RegExp(`${pair}[\\p{Script=Han} ]{0,8}?(?:赛道|组别|组|类)`, "iu");
const make = "(?:创作|制作|开发|设计|构建|实现|训练|编写|提交|完成)";
const use = "(?:使用|运用|采用|利用|借助|基于|结合|集成|融入|包含|用)";
const usesAI = `${use}\\s*(?:生成式\\s*)?${ai}`;
const mandate = new RegExp(`(?:必须|须|需(?:要)?|应当|要求)\\s*${usesAI}`, "i");
const task = new RegExp(`${make}[^，,、：:]{0,16}${pair}|${usesAI}[^，,、：:]{0,20}${make}[^，,、：:]{0,12}${game}|(?:作品|提交物)(?:必须|须|应)(?:是|为)[^，,、：:]{0,12}${pair}`, "i");
const gameWork = new RegExp(`${make}[^，,、：:]{0,15}${game}|(?:参赛作品|提交物)(?:必须|须|应)?为[^，,、：:]{0,10}${game}`, "i");
const gameTrack = /游戏(?:创作|开发|设计)?(?:赛道|组别|组|类)/;
const optionalAI = /可选|可自行|可(?:以|使用|用|借助|利用|采用)|允许|鼓励|无需|无须|不必|不要求|非必[须需]|不强制|禁止|不得|未使用/;
const weak = /不设|未设|取消|例如|比如|示例|赞助|游戏(?:化|行业|营销|宣传片|(?:主题)?(?:插画|海报))|任选|[、或]/;
const aiTerm = new RegExp(ai, "i");
const plainHeading = /^(?:(?:赛后(?:练习|补交)|练习赛|报名|注册|评审|投票)(?:时间|阶段|安排)?|往届回顾|合作赛事|正式投稿|正式赛程|[^，,。；：:]{1,25}赛道|(?:(?:post[- ](?:contest|competition) )?practice|registration|judging)(?: period| phase| window| schedule)?|submissions?)\s*[:：]?$/i;

function prune(node, omitHeading) {
  let skippedLevel = 7;
  node.children = node.children.filter(child => {
    if (typeof child === "string") return skippedLevel === 7;
    if (/^(?:head|nav|aside|footer)$/.test(child.tag) || child.attrs["aria-hidden"] === "true") return false;
    const heading = /^h[1-6]$/.test(child.tag);
    const label = heading || /^(?:p|b|strong)$/.test(child.tag) ? textOf(child) : "";
    const level = heading ? Number(child.tag[1]) : plainHeading.test(label) ? 6 : 0;
    if (level && level <= skippedLevel) {
      skippedLevel = omitHeading(label) ? level : 7;
    }
    if (skippedLevel !== 7) return false;
    prune(child, omitHeading);
    return true;
  });
}

function clauses(body) {
  return linesOf(body).flatMap(line => line.split(/(?<=[。！？；;])\s*/u)).filter(Boolean);
}

function subject(lines) {
  const credible = line => !weak.test(line) && !optionalAI.test(line) && !uncertain.test(line) && !otherStage.test(line);
  const firstTrack = lines.findIndex(line => track.test(line));
  const intro = (firstTrack < 0 ? lines : lines.slice(0, firstTrack)).filter(credible);
  const universal = intro.find(line => /所有|全部|每[件款支个]|参赛作品/.test(line) && mandate.test(line));
  for (const [index, line] of lines.entries()) {
    if (!track.test(line) || !credible(line)) continue;
    const named = line.match(namedTrack)?.[0];
    if (named) return {tracks: [named], notes: [line]};
    const label = line.match(gameTrack)?.[0];
    const next = lines[index + 1];
    const local = line.split(/[:：]/)[1] || (next && !track.test(next) && next);
    if (label && local && credible(local) && mandate.test(local)) return {tracks: [label], notes: [line, local]};
    if (label && universal) return {tracks: [label], notes: [universal, line]};
  }
  if (!lines.some(line => optionalAI.test(line) && aiTerm.test(line))) {
    const direct = lines.filter(credible).find(line => task.test(line) || line.split(/[,，：:]/).some(part => /游戏(?:作品|玩法|机制)/.test(part) && mandate.test(part)));
    if (direct) return {tracks: [], notes: [direct]};
    const deliverable = intro.find(line => gameWork.test(line));
    if (universal && deliverable) return {tracks: [], notes: [universal, deliverable]};
  }
  const english = relevance(lines.filter(line => !/\p{Script=Han}/u.test(line)));
  return english && {tracks: english.tracks, notes: [english.ai, english.game]};
}

const work = /作品(?:征集|提交|投稿|上传|收件)|(?:征集|接收|接受|提交|上传)(?:参赛)?作品|投稿|截稿|交稿|征稿/;
const periodLabel = new RegExp(`(?:${work.source})(?:阶段|窗口|期间|期|起止)?(?:时间|日期|安排)?(?:自|从|为)?$`);
const milestone = `(?:${work.source})(?:通道|窗口|时间)?`;
const endLabel = new RegExp(`(?:${milestone}截[至止]|截稿)(?:时间|日期)?(?:为|至|到|于)?$`);
const startLabel = new RegExp(`${milestone}(?:开始|开启|开放)(?:时间|日期)?(?:为|于|自|从)?$`);
const openNow = /即日起[至到]|(?:即日起|正在|现已|目前|现可|现正|现在)(?:正式)?(?:开放|接[受收]|可以)?(?:投稿|提交(?:参赛)?作品|作品(?:投稿|提交|征集)|征集(?:参赛)?作品)|(?:投稿|作品(?:提交|征集))(?:通道|入口|窗口)?(?:现已|已经|已)(?:正式)?(?:开放|开启)|(?:投稿|作品征集)(?:进行)?中/;
const openEnglish = /\b(?:submissions are (?:now |currently )?open|now accepting (?:game |competition )?submissions)\s*(?:[.!;]|$)/i;
const closedChinese = /(?:本[届次](?:活动|赛事|比赛|大赛)?|赛事|活动|比赛|大赛|投稿(?:通道)?|作品(?:征集|提交)(?:通道)?)\s*(?:状态\s*[：:]?\s*)?(?:现已|已经|已)(?:正式|圆满)?(?:结束|截止|关闭|取消|落幕|收官)/;
const closedNotice = line => !uncertain.test(line) && (/^(?:现已?|目前)?不再接[收受](?:参赛作品|作品投稿|投稿)/.test(line) ||
  line.split(/[,，]/).some(part => !otherStage.test(part) && closedChinese.test(part)));
const dayStart = /\d{4}\s*[年./-]/;
const zone = String.raw`北京时间|中国标准时间|(?:UTC|GMT)(?:\s*[+-]\d{1,2}(?::?\d{2})?)?|[+-]\d{2}:?\d{2}`;
const zoneInLabel = new RegExp(zone, "i");
const dateToken = new RegExp(`^(\\d{4}-\\d{2}-\\d{2})(?:[ T]*(\\d{1,2}:\\d{2}(?::\\d{2})?))?\\s*(${zone}|Z)?$`, "i");

function calendarDate(text, defaultZone) {
  const padded = (year, month, day) => `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const normalized = text.replace(/^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/, (_, year, month, day) => padded(year, month, day))
    .replace(/^(\d{4})([-./])(\d{1,2})\2(\d{1,2})(?!\d)/, (_, year, separator, month, day) => padded(year, month, day))
    .replace(/[()]/g, " ").trim();
  const parts = normalized.match(dateToken);
  if (!parts) return null;
  const [, date, clock, localZone = defaultZone] = parts;
  if (!clock) return !localZone || /^(?:北京时间|中国标准时间|(?:(?:UTC|GMT)\s*)?\+0?8(?::?00)?)$/i.test(localZone) ? readDate(date) : null;
  if (!localZone) return null;
  return readDate(`${date} ${clock} ${localZone.replace(/北京时间|中国标准时间/, "+08:00")}`);
}

function submissionWindow(lines) {
  const formal = lines.filter(line => !otherStage.test(line) && !uncertain.test(line));
  const dates = submissionDates(formal.filter(line => !/\p{Script=Han}/u.test(line)));
  const open = formal.find(line => (work.test(line) && openNow.test(line)) || openEnglish.test(line));
  const defaultZone = formal.some(line => /^(?:所有|以下|上述|赛程|以上)时间均(?:为|以)北京时间(?:为准)?[。；]?$/.test(line)) ? "北京时间" : "";
  let invalid = Object.values(dates).some(part => part?.ambiguous ||
    (part?.value?.length === 10 && /\d:\d{2}|\d\s*(?:am|pm)\b|\bnoon|midnight\b/i.test(part.note)));
  function add(field, value, note) {
    if (!value || (dates[field] && dates[field].value !== value)) invalid = true;
    else dates[field] = {value, note};
  }
  for (const [index, line] of lines.entries()) {
    if (!work.test(line) || otherStage.test(line) || uncertain.test(line)) continue;
    let note = line;
    if (!/\d/.test(line) && /(?:时间|期间|日期|截止|开始|征集|提交|投稿)[：: ]*$/.test(line) &&
        /^\s*\d{4}[年./-]/.test(lines[index + 1] ?? "")) note += ` ${lines[index + 1]}`;
    const text = note.normalize("NFKC").replace(/[|。；;]+$/u, "").trim();
    const indexOfDate = text.search(dayStart);
    if (indexOfDate < 0) {
      if (/\d{1,2}\s*(?:月|[./-]\d)/.test(text) && /截止|开始|时间|期间/.test(text)) invalid = true;
      continue;
    }
    const prefix = text.slice(0, indexOfDate);
    if (!work.test(prefix)) continue;
    const clockZone = prefix.match(zoneInLabel)?.[0] || defaultZone;
    const label = prefix.replace(zoneInLabel, "").replace(/[():|\s]/g, "");
    const values = text.slice(indexOfDate).replace(/(?:截止|止)$/, "").trim().split(/\s*(?:至|到|[~—–]|-(?=\s*\d{4}[年./-]))\s*/);
    if (values.length === 2 && periodLabel.test(label)) {
      const start = calendarDate(values[0], clockZone);
      const end = start && /^\d{1,2}\s*月/.test(values[1]) ? `${start.slice(0, 4)}年${values[1]}` : values[1];
      add("start", start, note);
      add("end", calendarDate(end, clockZone), note);
    } else if (values.length === 1 && (endLabel.test(label) || (openNow.test(label) && /(?:截[至止](?:时间|日期)?为?|至|到)$/.test(label)) ||
        (periodLabel.test(label) && /截止$/.test(text)))) {
      add("end", calendarDate(values[0], clockZone), note);
    } else if (values.length === 1 && startLabel.test(label) && !openNow.test(label)) {
      add("start", calendarDate(values[0], clockZone), note);
    }
  }
  return {...dates, open, invalid};
}

const amount = String.raw`[：:\s]*(?:为\s*)?(?:人民币\s*)?[¥￥]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(?:万|亿)?元(?:人民币)?[。；;]?$`;
const total = new RegExp(`^(?:(?:本届|本次)?(?:赛事|大赛|比赛))?(?:总奖金池?|奖金池|奖金总额|总奖池)${amount}`);
const winner = new RegExp(`^(?:全场|赛事|大赛)?(?:最高单项奖金|冠军奖金)${amount}`);

function prizes(lines) {
  const english = rewards(lines.filter(line => !otherStage.test(line) && !uncertain.test(line)));
  const scoped = lines.some(line => track.test(line) || /合作赛事|赞助奖/.test(line));
  const clear = lines.filter(line => !scoped || /^(?:(?:本届|本次)?(?:赛事|大赛|比赛)|全场)/.test(line));
  const single = values => values.length === 1 ? values[0] : null;
  const pool = [...new Set([english.prizePool, ...clear.filter(line => total.test(line))].filter(Boolean))];
  const top = [...new Set([english.topPrize, ...clear.filter(line => winner.test(line))].filter(Boolean))];
  return {prizePool: single(pool), topPrize: single(top), awards: english.awards};
}

export function assessCandidate({id, title, url}, html, now) {
  const instant = new Date(now);
  if (!Number.isFinite(+instant) || typeof html !== "string") return {reason: "缺少有效的复核时刻或赛事正文"};
  const root = parseHtml(html);
  prune(root, heading => otherStage.test(heading) && !closedNotice(heading));
  const body = elements(root, node => node.tag === "article" || node.tag === "main").next().value ?? root;
  const lines = clauses(body);
  const titles = new Set([title, ...[...elements(body, node => node.tag === "h1")].map(textOf)]);
  const scope = subject(lines.filter(line => !titles.has(line)));
  const otherTrack = line => track.test(line) && !scope?.tracks.some(label => line.includes(label));
  prune(body, otherTrack);
  const applicable = clauses(body).filter(line => !otherTrack(line));
  const closed = applicable.find(closedNotice) ?? terminalState("", applicable.filter(line => !uncertain.test(line)))?.note;
  function result(fields, notes) {
    const evidence = [...new Set(notes.filter(Boolean))].map(note => ({url, note}));
    try {
      return {record: cleanRecord({id, title, url, lastVerified: instant.toISOString(), evidence, ...fields})};
    } catch (error) {
      return {reason: error.message};
    }
  }
  if (closed) return result({status: "closed"}, [closed]);
  if (!scope) return {reason: "正文未确认同一游戏任务的核心 AI 要求或专门赛道"};
  const paused = applicable.find(line => !uncertain.test(line) && !otherStage.test(line) &&
    /暂停(?:接[受收])?(?:投稿|作品提交)|(?:投稿|作品提交)(?:通道)?(?:已暂停|尚未开放|暂未开放)|\bsubmissions are (?:paused|not yet open)\b/i.test(line));
  if (paused) return {reason: paused};
  const {start, end, open, invalid} = submissionWindow(applicable);
  if (invalid || (start && end && boundary(start.value) >= boundary(end.value, true))) {
    return {reason: "作品投稿日期、时区或起止顺序无法确认"};
  }
  if (!end) return {reason: "缺少明确的作品投稿截止日期"};
  const expired = +instant >= boundary(end.value, true);
  if (!expired && !start && !open) return {reason: "仅有投稿截止，缺少投稿开始日期或当前可投的原文"};
  const status = expired ? "closed" : start && +instant < boundary(start.value) ? "upcoming" : "open";
  const money = prizes(lines);
  return result({...money, status, tracks: scope.tracks, summary: [...new Set(scope.notes)].join(" "),
    submissionStart: start?.value, submissionEnd: end.value
  }, [...scope.notes, start?.note, open, end.note, money.prizePool, money.topPrize]);
}
