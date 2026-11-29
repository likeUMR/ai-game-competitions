import {elements, linesOf, parseHtml, textOf} from "./adapters/html.mjs";
import {cleanRecord} from "./catalog.mjs";
import {chinaDate, gameScope} from "./domestic-evidence.mjs";

const entryUrl = /^https:\/\/(?:www\.)?modelscope\.cn\/active\/[\w-]+\/?$/i;
const hostedSite = /^https:\/\/[a-z\d](?:[a-z\d-]*[a-z\d])?\.ms\.show\/?$/i;
const gameBrief = /^(?:(?:参赛者|参赛选手|参赛作品)?(?:必须|须|需要?|应当)|请)?(?:使用|运用|借助|用|基于)\s*(?:生成式\s*)?(?:AI(?:GC)?|人工智能|大模型)\s*(?:工具)?(?:完成|创作|制作|开发|构建|生成)(?:一款|一个|原创|可运行|可公开试玩|可试玩|可玩|的|、|\s)*(?:小?游戏)(?:作品|原型)?[。！.!]?$/iu;
const workLabel = /^(?:第[\d一二三四五六七八九十]+步\s*[|:·]\s*)?(?:完成并)?(?:作品提交|提交(?:参赛)?作品|作品投稿|投稿)(?:阶段|窗口|时间|期)?\s*:?\s*/u;
const printedDate = String.raw`(?:(\d{4})[-./年])?(\d{1,2})[-./月](\d{1,2})日?(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?`;
const printedRange = new RegExp(`^${printedDate}\\s*[-–—~至到]\\s*${printedDate}$`, "u");
const offset = /(?:Z|[+-]\d{2}:\d{2})$/u;
const compact = value => value.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
const only = items => items.length === 1 ? items[0] : null;
const tagged = (tree, tag) => [...elements(tree, node => node.tag === tag)];
const section = (page, id) => only([...elements(page, node => node.tag === "section" && node.attrs.id === id)]);

export function modelscopeEntry(row) {
  const organizer = row.OrganizerInfo?.some(org => typeof org?.Name === "string" && /^(?:魔搭社区|ModelScope(?:社区| Community)?)$/iu.test(org.Name.trim()));
  return organizer && entryUrl.test(row.SignUpUrl) ? row.SignUpUrl : null;
}

function editionRules(page, title, series) {
  if (compact(textOf(only(tagged(page, "title")))) !== compact(series)) return null;
  const challenge = section(page, "sec-challenge");
  const lines = linesOf(challenge);
  const edition = only(title.match(/第[\d一二三四五六七八九十百零〇]+(?:期|届)/gu) ?? []);
  const [theme, next] = tagged(challenge, "h3").map(textOf);
  const heading = lines.indexOf(theme);
  if (!edition || heading < 1 || lines[heading - 1] !== `${edition}主题`) return null;
  const topic = theme.split(/[/／]/u)[0].trim();
  const notes = linesOf(section(page, "sec-rules")).flatMap(line => line.split(/[，,。！？；;]/u))
    .filter(clause => !/^(?:允许|可以?)使用\s*(?:AI|人工智能)\s*生成的?(?:内容|素材)(?:[及和与]开源(?:资源|素材))?$/iu.test(clause.trim()));
  if (!topic || !compact(title).includes(compact(topic)) || !gameScope(topic, [...lines, ...notes])) return null;
  const intro = lines.slice(heading + 1, next ? lines.indexOf(next) : lines.length);
  const task = intro.find(line => gameBrief.test(line.normalize("NFKC")));
  const schedule = section(page, "sec-howtoplay");
  return task && schedule && {edition, topic, task, schedule};
}

function phaseTime(value) {
  const parts = typeof value === "string" && value.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?)(Z|[+-]\d{2}:\d{2})?$/u);
  const local = parts && chinaDate(parts[1]);
  if (!local || !parts[2]) return local || null;
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? `${new Date(instant + 8 * 3_600_000).toISOString().slice(0, 19)}+08:00` : null;
}

function matchesDate(parts, timestamp, requireClock) {
  const [year, month, day, hour, minute, second = "00"] = parts;
  if ((year && year !== timestamp.slice(0, 4)) || +month !== +timestamp.slice(5, 7) || +day !== +timestamp.slice(8, 10)) return false;
  if (!hour) return !requireClock;
  return `${hour.padStart(2, "0")}:${minute}:${second}` === timestamp.slice(11, 19);
}

function workSchedule(schedule, start, end) {
  let rule;
  for (const line of linesOf(schedule)) {
    const text = line.normalize("NFKC");
    if (/(?:作品提交|投稿)(?:通道|窗口)?\s*(?:已经?|现已|暂停|暂未|尚未)(?:关闭|截止|结束|开放)|暂停(?:作品提交|投稿)/u.test(text)) return null;
    if (/\b(?:UTC|GMT|P[DS]T|E[DS]T)\b/iu.test(text.replace(/(?:UTC|GMT)\s*\+0?8(?::?00)?(?![\d:])/giu, ""))) return null;
    if (!workLabel.test(text)) continue;
    const dates = text.replace(workLabel, "");
    if (/待定|另行通知|暂定|预计|暂停|延期|(?:已|暂未|尚未)(?:经)?(?:结束|截止|关闭|开放)/u.test(dates)) return null;
    if (!/\d/u.test(dates)) continue;
    const range = dates.match(printedRange);
    if (!range || !matchesDate(range.slice(1, 7), start, false) || !matchesDate(range.slice(7), end, true)) return null;
    rule ??= line;
  }
  return rule;
}

export async function modelscopeRecord(http, row, lead, entry, now) {
  const wrapper = parseHtml(await http.text(entry));
  const frame = only(tagged(wrapper, "iframe"))?.attrs.src;
  const series = textOf(only(tagged(wrapper, "title")));
  if (!hostedSite.test(frame) || !series || !compact(row.Title).includes(compact(series))) return null;
  const site = new URL(frame).origin;
  const live = editionRules(parseHtml(await http.text(`${site}/`)), row.Title, series);
  const hasForm = tagged(live?.schedule, "a").some(node => /^(?:提交作品|作品提交|作品投稿)\s*(?:→)?$/u.test(textOf(node)) &&
    URL.canParse(node.attrs.href, site) && new URL(node.attrs.href, site).href === `${site}/submit`);
  if (!hasForm) return null;

  const statusUrl = `${site}/api/competition/status`;
  const result = await http.json(statusUrl);
  const status = result?.data;
  if (result?.success !== true || !Array.isArray(status?.phase_schedule)) throw new Error("未识别魔搭作品投稿状态");
  if (status.submission_open !== true || status.force_override || !Number.isSafeInteger(status.current_edition_id) || status.current_edition_id < 1) return null;
  const phase = key => only(status.phase_schedule.filter(item => item?.key === key));
  const submission = phase("SUBMISSION");
  const registration = phase("REGISTRATION");
  const start = phaseTime(submission?.start);
  const end = phaseTime(submission?.end);
  if (!start || !end || +now < Date.parse(start) || +now >= Date.parse(end)) return null;
  const zoned = offset.test(submission.start) && offset.test(submission.end);
  const matchedSignUp = !offset.test(registration?.start) && Number.isSafeInteger(row.SignUpStart) &&
    Date.parse(phaseTime(registration?.start)) === row.SignUpStart * 1000;
  if (!zoned && !matchedSignUp) return null;
  const rule = workSchedule(live.schedule, start, end);
  if (!rule) return null;

  const editionUrl = `${site}/editions/${status.current_edition_id}`;
  const pinned = editionRules(parseHtml(await http.text(editionUrl)), row.Title, series);
  if (pinned?.topic !== live.topic || !workSchedule(pinned.schedule, start, end)) return null;
  const zoneNote = zoned ? "按接口标注的时区换算为北京时间" : "接口未标时区，按北京时间推定，并与本届报名开始时间戳核对";
  const submissionNote = `${rule}。${zoneNote}。`;
  const organizer = row.OrganizerInfo.map(org => org?.Name).filter(name => typeof name === "string" && name.trim()).join("、");
  return cleanRecord({id: `modelscope:${row.Id}`, title: lead.title, url: lead.url, organizer, summary: live.task, submissionNote,
    publishedAt: lead.publishedAt, publishedAtSource: lead.publishedAtSource,
    submissionStart: start, submissionEnd: end, status: "open", lastVerified: now.toISOString(),
    evidence: [
      {url: lead.url, note: `本届目录「${row.Title}」指定魔搭活动入口。`},
      {url: entry, note: `「${series}」官方活动页内嵌本系列官网。`},
      {url: editionUrl, note: `${live.edition}赛题：${pinned.task} 作品赛程：${rule}`},
      {url: statusUrl, note: `submission_open=true，SUBMISSION ${submission.start} 至 ${submission.end}。${zoned ? zoneNote : `REGISTRATION.start=${registration.start} 与目录 SignUpStart=${row.SignUpStart} 按 UTC+08:00 吻合`}。`}
    ]});
}
