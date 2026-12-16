const dayMs = 86_400_000;
const shanghaiDay = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit"
});
const plainDate = /^\d{4}-\d{2}-\d{2}$/;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i;

export function reportDay(instant) {
  return shanghaiDay.format(instant);
}

export function webUrl(value) {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function pageIdentity(value) {
  const url = new URL(value);
  for (const key of [...url.searchParams.keys()]) {
    if (/^utm_|^(?:gclid|fbclid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  const host = url.host.toLowerCase().replace(/^www\./, "");
  let path = url.pathname.replace(/\/$/, "");
  if (host === "modelscope.cn") path = path.replace(/^(\/events\/\d+)\/.*$/, "$1");
  return `${host}${path}${url.search}${url.hash.split(":~:text=")[0].replace(/^#$/, "")}`;
}

export function sameEvent(first, second) {
  if (first.id && first.id === second.id) return true;
  const pages = item => [...(item.urlRole === "reference" ? [] : [item.url]), ...(item.aliases || [])].map(pageIdentity);
  const known = new Set(pages(first));
  return pages(second).some(page => known.has(page));
}

export function boundary(value, end = false) {
  if (!value || typeof value !== "string") return NaN;
  if (plainDate.test(value)) {
    const midnight = Date.parse(`${value}T00:00:00+08:00`);
    if (!Number.isFinite(midnight) || reportDay(new Date(midnight)) !== value) return NaN;
    return midnight + (end ? dayMs : 0);
  }
  if (!timestamp.test(value) || !Number.isFinite(boundary(value.slice(0, 10)))) return NaN;
  return Date.parse(value);
}

function strings(values) {
  return Array.isArray(values) ? [...new Set(values.filter(item => typeof item === "string").map(item => item.trim()).filter(Boolean))] : [];
}

export function firstPublication(...records) {
  let earliest = Infinity;
  let fields = {};
  for (const record of records) {
    const instant = boundary(record?.publishedAt);
    if (!Number.isFinite(instant) || instant >= earliest || typeof record.publishedAtSource !== "string") continue;
    const source = webUrl(record.publishedAtSource);
    if (!source) continue;
    earliest = instant;
    fields = {publishedAt: record.publishedAt, publishedAtSource: source};
  }
  return fields;
}

export function cleanRecord(raw) {
  if (!raw || typeof raw !== "object") throw new Error("缺少赛事记录");
  const url = webUrl(raw.url);
  const evidence = (Array.isArray(raw.evidence) ? raw.evidence : []).filter(item => webUrl(item?.url) && typeof item.note === "string" && item.note.trim())
    .map(item => ({url: webUrl(item.url), note: item.note.trim()}));
  if (typeof raw.id !== "string" || !/^[a-z0-9][a-z0-9._:-]*$/i.test(raw.id) ||
      typeof raw.title !== "string" || !raw.title.trim() || !url || !evidence.length) {
    throw new Error(`赛事缺少可核对的身份、标题或官方依据：${raw.id || "(无编号)"}`);
  }
  for (const field of ["submissionStart", "submissionEnd"]) {
    if (raw[field] != null && !Number.isFinite(boundary(raw[field]))) throw new Error(`${raw.id} 的 ${field} 日期无法识别`);
  }
  if (raw.submissionStart && raw.submissionEnd && boundary(raw.submissionStart) >= boundary(raw.submissionEnd, true)) {
    throw new Error(`${raw.id} 的投稿时间顺序有误`);
  }
  if (!Number.isFinite(boundary(raw.lastVerified))) throw new Error(`${raw.id} 缺少核实日期`);
  const text = value => typeof value === "string" && value.trim() ? value.trim() : null;
  const prizeText = value => value === 0 ? "0" : text(value);
  const submissionNote = text(raw.submissionNote);
  const aliases = strings(raw.aliases).map(webUrl).filter(Boolean);
  return {
    id: raw.id, title: raw.title.trim(), url, organizer: text(raw.organizer), summary: text(raw.summary),
    ...(raw.region === "国外" || raw.region === "国内" ? {region: raw.region} : {}),
    ...firstPublication(raw),
    ...(aliases.length ? {aliases} : {}),
    ...(submissionNote ? {submissionNote} : {}),
    tracks: strings(raw.tracks), awards: strings(raw.awards), submissionStart: raw.submissionStart || null,
    submissionEnd: raw.submissionEnd || null, prizePool: prizeText(raw.prizePool), topPrize: prizeText(raw.topPrize),
    evidence, lastVerified: raw.lastVerified, status: text(raw.status), reviewReason: text(raw.reviewReason)
  };
}

export function mergeRecords(...groups) {
  const merged = [];
  for (const raw of groups.flat()) {
    const record = cleanRecord(raw);
    const index = merged.findIndex(old => sameEvent(old, record));
    if (index < 0) {
      merged.push(record);
      continue;
    }
    const existing = merged[index];
    const incomingIsNewer = boundary(record.lastVerified) >= boundary(existing.lastVerified);
    const [newest, older] = incomingIsNewer ? [record, existing] : [existing, record];
    const submissionNote = newest.submissionNote ?? older.submissionNote;
    const evidence = [...existing.evidence, ...record.evidence];
    const uniqueEvidence = new Map(evidence.map(item => [`${item.url}\n${item.note}`, item]));
    const aliases = [...new Set([...(existing.aliases || []), ...(record.aliases || []), older.url])]
      .filter(url => pageIdentity(url) !== pageIdentity(newest.url));
    merged[index] = {
      ...newest, organizer: newest.organizer || older.organizer, summary: newest.summary || older.summary,
      ...firstPublication(newest, older),
      ...(aliases.length ? {aliases} : {}),
      ...(submissionNote ? {submissionNote} : {}),
      prizePool: newest.prizePool || older.prizePool, topPrize: newest.topPrize || older.topPrize,
      tracks: newest.tracks.length ? newest.tracks : older.tracks,
      awards: newest.awards.length ? newest.awards : older.awards, evidence: [...uniqueEvidence.values()]
    };
  }
  return merged;
}

export function eligibility(record, now) {
  const instant = now.getTime();
  const start = boundary(record.submissionStart);
  const end = boundary(record.submissionEnd, true);
  if (/^(closed|ended|completed|cancelled|canceled|archived|withdrawn)$/i.test(record.status || "") || instant >= end) {
    return "closed";
  }
  if (instant < start) return "upcoming";
  if (record.reviewReason) return "review";
  const verifiedDay = reportDay(new Date(boundary(record.lastVerified)));
  const daysAgo = (boundary(reportDay(now)) - boundary(verifiedDay)) / dayMs;
  if (daysAgo < 0 || daysAgo > 14) return "review";
  if (/^(upcoming|scheduled|announced|unconfirmed|unknown|paused|postponed|review|pending)$/i.test(record.status || "")) return "review";
  if (Number.isFinite(start) && Number.isFinite(end)) return "open";
  if (/^(open|active|ongoing)$/i.test(record.status || "") && daysAgo <= 2) return "open";
  return "review";
}

export function compareSubmissionStart(first, second) {
  const firstStart = first.submissionStart ? boundary(first.submissionStart) : Infinity;
  const secondStart = second.submissionStart ? boundary(second.submissionStart) : Infinity;
  return firstStart - secondStart || first.title.localeCompare(second.title, "zh-CN");
}

export function classify(records, now) {
  const result = {open: [], upcoming: [], review: [], closed: []};
  for (const record of records) result[eligibility(record, now)].push(record);
  for (const list of Object.values(result)) list.sort(compareSubmissionStart);
  return result;
}
