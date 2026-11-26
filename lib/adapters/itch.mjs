import {byClass, elements, linesOf, parseHtml, textOf} from "./html.mjs";
import {itchDate, windowStatus} from "./dates.mjs";
import {listingHint, rewards, terminalState} from "./evidence.mjs";

const home = "https://itch.io";
const listUrl = `${home}/jams`;

function slugOf(url) {
  return url.origin === home && url.pathname.match(/^\/jam\/([\w-]+)(?:\/(?:entries|results))?\/?$/i)?.[1];
}

function first(root, name) {
  return byClass(root, name).next().value;
}

async function list({text, now}) {
  const html = await text(listUrl);
  const calendar = html.match(/\bR\.Jam\.FilteredJamCalendar\((\{[\s\S]*?\})\),\s*document\.getElementById\(/);
  if (!calendar) throw new Error("页面缺少官方 Jam Calendar");
  const {jams} = JSON.parse(calendar[1]);
  if (!Array.isArray(jams)) throw new Error("日历缺少 jams 数组");
  const entries = jams.filter(jam => typeof jam?.url === "string" && /^\/jam\/[\w-]+\/?$/.test(jam.url));
  if (jams.length && !entries.length) throw new Error("日历条目缺少可识别的赛事网址");
  const items = [];
  for (const jam of entries) {
    if (windowStatus(null, itchDate(jam.end_date), now) === "ended") continue;
    const hinted = listingHint(`${jam.title} ${jam.short_text} ${jam.url.replaceAll("-", " ")}`);
    if (!hinted && Date.parse(itchDate(jam.start_date)) > +now + 90 * 86_400_000) continue;
    items.push({slug: slugOf(new URL(jam.url, home)), id: Number.isSafeInteger(jam.id) ? `itch:${jam.id}` : null, explore: !hinted});
  }
  return items;
}

function submissionWindow(widget) {
  const window = first(widget, "date_data") ?? widget;
  const label = textOf(window);
  if (!/\bsubmissions? (?:open|opened|ran) from\b|\bthis jam (?:is now over\.? it )?ran from\b/i.test(label)) return {};
  const dates = [...byClass(window, "date_format")];
  if (dates.length !== 2) return {};
  const [start, end] = dates.map(node => itchDate(node.attrs.datetime ?? textOf(node)));
  return {
    start: start && {value: start, note: `itch.io 投稿窗口起点 ${start}`},
    end: end && {value: end, note: `itch.io 投稿窗口终点 ${end}`}
  };
}

async function detail({text}, {slug, id}) {
  const url = `${home}/jam/${slug}`;
  const html = await text(url);
  const root = parseHtml(html);
  const header = first(root, "jam_title_header");
  const headingLink = elements(header, node => node.tag === "a").next().value;
  if (!headingLink || slugOf(new URL(headingLink.attrs.href, home)) !== slug) throw new Error("详情页缺少匹配的赛事标题");
  const title = textOf(header);
  const host = first(root, "jam_host_header");
  const organizer = [...elements(host, node => node.tag === "a" && /^(?:https:\/\/[\w-]+\.itch\.io\b|\/profile\/)/i.test(node.attrs.href ?? ""))]
    .map(textOf).filter(Boolean).join(", ") || null;
  const body = first(root, "jam_content");
  const widget = first(root, "jam_submitter_widget");
  const lines = linesOf(body);
  const terminal = terminalState(title, lines);
  if (!title || (!terminal && (!body || !widget))) throw new Error("详情页缺少正文或投稿组件");
  const schedule = submissionWindow(widget);
  const view = html.match(/\bnew I\.ViewJam\([^,]+,\s*(\{[^<]*?\})\s*\)/);
  const numericId = view && JSON.parse(view[1]).id;
  if (numericId && id && id !== `itch:${numericId}`) throw new Error("日历与详情的赛事编号不一致");
  const closed = /\b(?:is_over|after_voting|during_voting)\b/.test(widget?.attrs.class ?? "") &&
    /\b(?:jam is now over|submissions? (?:are |is )?closed)\b/i.test(textOf(widget));
  return {
    id: numericId ? `itch:${numericId}` : id || `itch:${slug}`, title, organizer, url, lines, ...schedule,
    terminal: terminal ?? (closed ? {status: "ended", note: "itch.io 投稿组件已关闭正式投稿"} : null),
    ...rewards(lines)
  };
}

export const itch = {source: "itch.io", listUrl, slugOf, urlFor: slug => `${home}/jam/${slug}`, list, detail};
