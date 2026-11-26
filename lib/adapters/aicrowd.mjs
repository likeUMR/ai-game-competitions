import {byClass, elements, linesOf, parseHtml, textOf} from "./html.mjs";
import {submissionDates} from "./dates.mjs";
import {listingHint, rewards} from "./evidence.mjs";

const home = "https://www.aicrowd.com";
const listUrl = `${home}/challenges`;

function slugOf(url) {
  return ["www.aicrowd.com", "aicrowd.com"].includes(url.hostname) &&
    url.pathname.match(/^\/challenges\/([\w-]+)(?:\/(?:challenge_rules|leaderboards))?\/?$/i)?.[1];
}

async function list({text}) {
  const root = parseHtml(await text(listUrl));
  const cards = [...byClass(root, "card-challenge")];
  if (!cards.length && !/\bno challenges (?:found|available)\b/i.test(textOf(root))) throw new Error("页面缺少公开挑战列表");
  const items = [];
  for (const card of cards) {
    const title = byClass(card, "card-title").next().value;
    const link = elements(title, node => node.tag === "a" && node.attrs.href).next().value;
    const hint = `${textOf(title)} ${textOf(byClass(card, "card-text").next().value)}`;
    if (!link) continue;
    const slug = slugOf(new URL(link.attrs.href, home));
    const gameHint = /\b(?:games?|gaming|chess|poker|Minecraft|platformer|NPCs?)\b/i.test(hint);
    if (slug && (listingHint(hint) || gameHint)) items.push({slug, explore: !gameHint || !listingHint(hint)});
  }
  return items;
}

async function detail({text}, {slug}) {
  const url = `${listUrl}/${slug}`;
  const root = parseHtml(await text(url));
  const fallback = byClass(root, "challenge-react-overview-fallback").next().value;
  const body = byClass(root, "challenge-description-md-content").next().value ?? byClass(fallback, "md-content").next().value;
  const heading = elements(root, node => node.tag === "meta" && node.attrs.property === "og:title").next().value;
  const title = heading?.attrs.content?.replace(/^AIcrowd\s*\|\s*/i, "").replace(/\s*\|\s*Challenges\s*$/i, "").trim();
  const identity = elements(root, node => node.tag === "link" && node.attrs.rel === "canonical" || node.tag === "meta" && node.attrs.property === "og:url").next().value;
  if (identity && slugOf(new URL(identity.attrs.href ?? identity.attrs.content, home)) !== slug) throw new Error("挑战详情指向其他赛事");
  if (!title || !body) throw new Error("详情页缺少官方赛事标题或挑战正文");
  const owners = byClass(root, "organizer-attribution").next().value;
  const organizer = [...new Set([...elements(owners, node => node.tag === "a")].map(textOf).filter(Boolean))].join(", ") || null;
  const lines = linesOf(body);
  return {id: `aicrowd:${slug}`, title, url, organizer, lines, ...submissionDates(lines), ...rewards(lines)};
}

export const aicrowd = {source: "AIcrowd", listUrl, slugOf, urlFor: slug => `${listUrl}/${slug}`, list, detail};
