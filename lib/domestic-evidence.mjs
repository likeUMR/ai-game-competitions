import {readDate} from "./adapters/dates.mjs";

const ai = /(?<![a-z])(?:ai(?:gc)?|llms?|rl)(?![a-z])|(?:intelligent|autonomous|game.playing) agents?|人工智能|生成式模型|大模型|智能体|强化学习|机器学习|神经网络|智能算法/iu;
const game = /游戏(?!化|行业|产业|协会|公司)|棋类|棋手|对弈|围棋|象棋|棋牌|麻将|五子棋|游戏博弈|\b(?:game(?:s|\s*jam)?|gaming|chess|moba)\b/iu;
const contest = /(?:比|大|竞|挑[战戰]|公开|创作|创意|征集|编程|算法|联|设计|开发|邀请|锦标|季|选拔|总决|对抗|擂台)赛|赛事|黑客(?:松|马拉松)|作品征集|game\s*jam|\b(?:contest|competition|hackathon|challenge)\b/iu;
const archive = /往届|上届|上期|去年|赛事回顾|获奖(?:名单|公示|作品展)|获奖者揭晓|获奖结果|战报|圆满(?:落幕|收官)|赛后复盘|测试专用|内部测试/u;
const tangential = /游戏化|博弈论|金融博弈|赛事(?:直播|解说|转播|营销)|游戏(?:攻略|推广|营销|宣发|宣传片)|电竞(?:解说|文旅|海报)|同人(?:绘画|插画)|原画(?:设计)?大赛|瓜分池/u;
const optional = /(?:禁止|严禁|不得|不允许|可选用|允许使用|可(?:以|自由|选择)?使用|不要求使用|不强制使用|无需使用).{0,14}(?:AI|人工智能|大模型)|(?:AI|人工智能)\s*(?:工具)?\s*(?:仅供参考|可选|非必需)|例如|举例|比如|包括但不限于/iu;
const artifact = /(?:原创|可玩|制作|设计|创作|开发|构建|搭建|生成|实现|提交|训练|竞技|对战|决策|对弈|编写|打榜|收集|征集|赛道|赛题|方向|组别|类别|挑战)|\b(?:build|make|create|train|submit|track|jam|agent)\b/iu;
const gameTrack = /(?:游戏|棋类|game)(?:\s*创作|\s*开发|设计|智能体|应用|生成|作品|\s*AI)?\s*(?:分?赛道|赛题|方向|类(?:别)?|组(?:别)?|track)|(?:赛道|赛题|方向|类别|组别)[一二三四五六七八九十\d\s：:·｜|-]{0,8}(?:AI\s*)?(?:小游戏|游戏|棋类)/iu;
const aiTrack = /(?:AI(?:GC)?|人工智能|智能体|大模型)(?:应用|创作|开发|工具|专项)?\s*(?:赛道|赛题|方向|类别|组别|组|track)/iu;
const aiTheme = /(?:AI(?:GC)?|人工智能|大模型|智能体)\s*[+×·∞\s]*(?:开发者|应用|创新|创作|开发|生成|创意|挑战|编程|黑客松|hackathon)/iu;
const gameTask = /game\s*jam|(?:小?游戏|棋类|对弈)(?:创作|开发|制作|设计|生成|智能体|编程|竞技|对战)|(?:造|做|创作|开发|制作|提交|生成)(?:一款|一个|原创的?|可玩的?){0,3}(?:小?游戏)|(?:游戏|棋牌|围棋|象棋|麻将|五子棋).{0,10}(?:对弈|对战|决策)|(?:playing|gaming) (?:agent|algorithm)/iu;
const direct = /(?:AI(?:GC)?|人工智能|智能体|大模型|强化学习)\s*[×+·-]?\s*(?:驱动的?|生成的?|原生|互动|对战|造|做|玩)?\s*(?:小?游戏|棋手|对弈|game|gaming)|(?:游戏|game|棋类|围棋|象棋|对弈)\s*[×+·-]?\s*(?:AI|智能体|人工智能|agent)|算法棋手/iu;

function normalized(value) {
  return value.normalize("NFKC").replace(/AI(?=Game|Gaming|NPC)/gi, "AI ")
    .replace(/(?:腾讯|网易|盛趣)游戏(?!(?:创作|开发)大赛)|网络游戏行业协会/g, "").trim();
}

export function isContest(title, category = "") {
  return !!title?.trim() && !archive.test(title) && (contest.test(title) || contest.test(category));
}

export function gameScope(title, body = []) {
  const heading = normalized(title);
  const clauses = body.flatMap(line => line.split(/[。！？；;\n|｜]+/u)).map(normalized).filter(Boolean);
  const clean = line => !optional.test(line) && !tangential.test(line) && !archive.test(line) &&
    !/^(?:合作伙伴|赞助商|嘉宾介绍|推广案例)|(?:(?:本届|本次)?(?:不设|取消了?|撤销)|非本期).{0,16}(?:赛道|赛题)/u.test(line);
  const segments = clauses.flatMap(line => clean(line) ? line.split(/[,，、]|(?:以及|与|和)(?=[^,，、]{0,14}(?:赛道|赛题|方向))/u).map(value => value.trim()).filter(Boolean) : [""]);
  const trackLabel = /赛道|赛题|组别|类别|方向|\btrack\b/iu;
  const core = line => /(?:游戏|对弈|棋类)\s*agents?\b/iu.test(line) ||
    ai.test(line) && game.test(line) && (direct.test(line) || gameTask.test(line));
  const aiRule = line => ai.test(line) && /(?:须|需|要求|统一|请|参赛者|参赛选手|使用|运用|基于|训练|构建|开发|设计)|\b(?:must|use|train|build)\b/iu.test(line);
  const commonAI = clauses.some(line => clean(line) && aiRule(line) && /(?:所有|全部|每(?:一)?个|各赛道)(?:参赛)?作品|所有参赛者|各赛道均/u.test(line));
  const separateAI = segments.some(line => ai.test(line) && trackLabel.test(line) && !game.test(line));
  const optionalAI = clauses.some(line => optional.test(line) && ai.test(line) && !/例如|比如|举例|包括但不限于/.test(line));
  for (const [index, segment] of segments.entries()) {
    if (!segment || !gameTrack.test(segment)) continue;
    if (core(segment) || aiRule(segment)) return segment;
    const next = segments[index + 1];
    if (next && !trackLabel.test(next) && aiRule(next)) return `${segment} · ${next}`;
    if (commonAI || (aiTheme.test(heading) && !separateAI && !optionalAI)) return segment;
  }
  const dedicated = segments.find(line => aiTrack.test(line) && (game.test(line) || gameTask.test(heading)));
  if (dedicated) return dedicated;
  if (optionalAI) return null;
  if (clean(heading) && (core(heading) || /算法棋手/.test(heading))) return title.trim();
  for (const segment of segments) {
    if (core(segment) && (artifact.test(segment) || direct.test(segment))) return segment;
  }
  if (gameTask.test(heading) && commonAI) return title.trim();
  return null;
}

export function beijingDay(now) {
  return new Date(+now + 8 * 3_600_000).toISOString().slice(0, 10);
}

export function localDayNumber(now) {
  return Math.floor((+now + 8 * 3_600_000) / 86_400_000);
}

export function dailySample(items, limit, now) {
  if (items.length <= limit) return items;
  const offset = ((localDayNumber(now) * limit) % items.length + items.length) % items.length;
  return Array.from({length: limit}, (_, index) => items[(offset + index) % items.length]);
}

export function chinaDate(value) {
  const match = typeof value === "string" && value.trim().match(/^(\d{4})[-年./](\d{1,2})[-月./](\d{1,2})日?(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/u);
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const calendar = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  if (!readDate(calendar)) return null;
  if (hour === undefined) return calendar;
  if (+hour > 23 || +minute > 59 || +(second ?? 0) > 59) return null;
  return `${calendar}T${hour.padStart(2, "0")}:${minute}:${second ?? "00"}+08:00`;
}

export function elapsed(value, now) {
  if (typeof value === "number") return value > 0 && value <= +now;
  if (!value) return false;
  return value.length === 10 ? value < beijingDay(now) : Date.parse(value) <= +now;
}

export function submissionDays(lines, registrationSeconds) {
  const days = new Set();
  const registration = registrationSeconds > 0 ? beijingDay(registrationSeconds * 1000) : "";
  for (const line of lines) {
    if (!/(?:投稿|交稿|提交作品|作品提交|作品征集|征稿)(?:时间|阶段|期|日期|截止|于|至|从|[：:\s\d])/.test(line) ||
        /报名|评审|公示|颁奖|决赛入围|待定|原定|预计/.test(line)) continue;
    const dates = [...line.matchAll(/(?:(\d{4})\s*[-./年]\s*)?(\d{1,2})\s*[-./月]\s*(\d{1,2})(?:日)?/g)];
    if (!dates.length || dates.length > 2 || (dates.length === 1 && !/截止|截至/.test(line))) continue;
    if (dates.length === 2 && !/[-–—~至到]/.test(line.slice(dates[0].index + dates[0][0].length, dates[1].index))) continue;
    const [, year, month, day] = dates.at(-1);
    const suffix = `${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    const start = dates[0];
    const startSuffix = `${start[2].padStart(2, "0")}-${start[3].padStart(2, "0")}`;
    const sameYear = start[1] && startSuffix <= suffix ? start[1] : null;
    const dated = year || sameYear ? chinaDate(`${year || sameYear}-${suffix}`) : null;
    if (dated) days.add(dated);
    else if (registration.endsWith(`-${suffix}`)) days.add(registration);
  }
  return [...days];
}
