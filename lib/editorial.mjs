import {boundary, reportDay, sameEvent, webUrl} from "./catalog.mjs";
import translations from "../data/translations.json" with {type: "json"};

const han = /\p{Script=Han}/u;
const fields = ["title", "summary", "tracks", "awards", "prizePool", "topPrize", "submissionNote", "note", "organizer", "region"];
const foreignSource = /^https?:\/\/(?:www\.)?(?:itch\.io|kaggle\.com|aicrowd\.com|gamesforchange\.org)\//i;

export function localize(item, dictionary = translations, strict = false) {
  const copy = {...item};
  const text = Object.hasOwn(dictionary, item.id) ? dictionary[item.id] : {};
  for (const key of fields) if (text[key] !== undefined) copy[key] = text[key];
  if (copy.title !== item.title && !copy.originalTitle) copy.originalTitle = item.title;
  if (strict) {
    if (!han.test(copy.title) || (!copy.region && (foreignSource.test(copy.url) || !han.test(item.title)))) {
      throw new Error(item.id + " 请核对所属地区并填写中文标题");
    }
    if (copy.region === "国外") {
      const visible = [copy.summary, copy.note, copy.submissionNote, ...(copy.tracks || []), ...(copy.awards || []),
        copy.prizePool, copy.topPrize];
      for (const value of visible) {
        if (value && !han.test(value) && /[a-z]{2,}/i.test(value)) throw new Error(item.id + " 仍需中文说明：" + value);
      }
    }
  }
  return copy;
}

export function exclusionFor(item, exclusions) {
  return exclusions.find(entry => sameEvent(entry, item));
}

export function validateExclusions(exclusions) {
  for (const item of exclusions) {
    if (!item.id || !webUrl(item.url) || !item.reason?.trim()) throw new Error("剔除记录须写明届次编号、依据地址和理由");
  }
}

// Bind review to this Shanghai issue, even if a delayed scheduler wakes up after midnight.
export function checkDraft(draft, date, now, latest) {
  const snapshot = draft?.snapshot;
  if (snapshot?.date !== date || !(boundary(snapshot.asOf) <= +now) ||
      reportDay(new Date(snapshot.asOf)) !== date || !draft.state) {
    throw new Error("没有当日有效初稿，请先运行 npm run daily");
  }
  if (boundary(latest?.asOf) > +now || boundary(latest?.collectedAt) > boundary(snapshot.asOf)) {
    throw new Error("已有更新的刊期，请重新同步初稿");
  }
}
