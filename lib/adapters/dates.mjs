const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const month = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?";
const day = "\\d{1,2}(?:st|nd|rd|th)?";
const datePattern = `\\b(?:\\d{4}-\\d{2}-\\d{2}|${month}\\s+${day},?\\s+\\d{4}|${day}\\s+${month},?\\s+\\d{4})(?!\\d)`;
const clock = /^(?:T|[\s,(]+(?:at\s+)?)(\d{1,2})(?::(\d{2})(?::(\d{2})(\.\d+)?)?|(?=\s*(?:AM|PM)\b))\s*(AM|PM)?\s*((?:(?:UTC|GMT)\s*)?[+-]\d{1,2}(?::?\d{2})?|Z\b|UTC\b|GMT\b)?/i;
const submissionEnds = /\b(?:final\s+)?(?:submissions?\s+(?:deadline|end(?:s)?|clos(?:e[sd]?|ing)|due)|deadline\s+for\s+(?:final\s+)?submissions?|last day to submit)\b/i;
const submissionStarts = /\b(?:submissions?\s+(?:open[s]?|start[s]?|begin[s]?)|start accepting submissions)\b/i;
const otherMilestone = /\b(?:registr(?:ation|ations)|team (?:merger|freeze)|entry deadline|conference|workshop|practice|late submissions?|winner announcement|evaluation (?:ends?|deadline)|qualif(?:ier|ying)|round\s+\d+|phase\s+\d+)\b/i;

export function readDate(text, defaultTime = "") {
  const matches = [...text.matchAll(new RegExp(datePattern, "ig"))];
  if (matches.length !== 1) return null;
  const [match] = matches;
  const literal = match[0];
  let calendar = literal;
  if (!/^\d{4}-/.test(calendar)) {
    const tokens = literal.toLowerCase().replace(/(\d)(st|nd|rd|th)\b|[,.]/g, "$1").split(/\s+/);
    const monthIndex = tokens.findIndex(token => /^[a-z]/.test(token));
    const monthNumber = months.indexOf(tokens[monthIndex].slice(0, 3)) + 1;
    calendar = `${tokens[2]}-${String(monthNumber).padStart(2, "0")}-${tokens[1 - monthIndex].padStart(2, "0")}`;
  }
  const midnight = new Date(`${calendar}T00:00:00Z`);
  if (!Number.isFinite(+midnight) || midnight.toISOString().slice(0, 10) !== calendar) return null;
  const tail = text.slice(match.index + literal.length);
  const time = tail.match(clock) ?? (defaultTime && ` ${defaultTime}`.match(clock));
  if (!time) return calendar;
  let hour = Number(time[1]);
  const [, , minute = "00", second = "00", fraction = "", period, zone] = time;
  if (hour > 23 || Number(minute) > 59 || Number(second) > 59 || (period && (hour < 1 || hour > 12))) return null;
  if (period) hour = hour % 12 + (period.toUpperCase() === "PM" ? 12 : 0);
  if (!zone) return calendar;
  const parts = zone.match(/([+-])(\d{1,2})(?::?(\d{2}))?$/);
  const offset = parts ? `${parts[1]}${parts[2].padStart(2, "0")}:${parts[3] ?? "00"}` : "Z";
  const timestamp = `${calendar}T${String(hour).padStart(2, "0")}:${minute}:${second}${fraction}${offset}`;
  return Number.isFinite(Date.parse(timestamp)) ? timestamp : null;
}

function choose(values) {
  if (!values.length) return null;
  const extended = values.filter(item => item.extended);
  const relevant = extended.length ? extended : values;
  const distinct = [...new Set(relevant.map(item => item.value))];
  if (distinct.length === 1) return relevant[0];
  const precise = relevant.find(item => item.value.length > 10);
  if (precise && distinct.every(value => value === precise.value || value === precise.value.slice(0, 10))) return precise;
  return {ambiguous: true};
}

export function submissionDates(lines, {kaggle = false, fields = {}} = {}) {
  const deadlineTime = lines.join(" ").match(/\ball deadlines are at (\d{1,2}:\d{2}\s*(?:AM|PM)?\s*(?:UTC|GMT))\b/i)?.[1] ?? "";
  const starts = [];
  const eventStarts = [];
  const ends = [];
  let excludedSection = false;
  for (const line of lines) {
    if (/^(?:[^\p{L}\d]{0,6})(?:(?:post[- ](?:competition|contest|deadline) )?practice|late submissions?|registration|conference|workshop|judging|voting)(?: (?:round|period|phase|stage|dates|window|schedule))?\s*[:–-]?$/iu.test(line)) excludedSection = true;
    if (/^(?:[^\p{L}\d]{0,6})(?:(?:official |competition |contest |ranked )?(?:timeline|schedule|submissions?|submission (?:period|window))|important dates)\s*[:–-]?$/iu.test(line)) excludedSection = false;
    if (excludedSection) continue;
    if (otherMilestone.test(line) || /\b(?:if|originally|previously|was formerly|tentative|proposed|TBD|to be announced|will (?:be )?(?:announce|confirm)|announcement of)\b/i.test(line)) continue;
    const isEnd = submissionEnds.test(line) || (/\bdeadline extended (?:to|until)\b/i.test(line) && /\b(?:final submission|submission package)\b/i.test(line));
    const isStart = submissionStarts.test(line);
    const isEventStart = kaggle && /\bstart date\b/i.test(line);
    if ((isEnd && isStart) || !(isEnd || isStart || isEventStart)) continue;
    const replacement = line.match(/\b(?:extended|moved|changed|postponed)\s+(?:to|until)\s+(.+)/i);
    let text = replacement?.[1] ?? line;
    if (/\$\{[^}]+\}/.test(text)) {
      const token = isEnd ? "${competition.Deadline}" : "${competition.DateEnabled}";
      const field = isEnd ? fields.deadline : fields.dateEnabled;
      if (!kaggle || !text.includes(token) || typeof field !== "string") continue;
      text = text.replace(token, field);
    }
    const value = readDate(text, isEnd ? deadlineTime : "");
    const target = isEnd ? ends : isStart ? starts : eventStarts;
    if (value) target.push({value, note: line, extended: !!replacement || /\b(?:new|revised) (?:final )?submission deadline\b/i.test(line)});
  }
  return {start: choose(starts.length ? starts : eventStarts), end: choose(ends)};
}

export function itchDate(value) {
  if (typeof value !== "string") return null;
  if (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)) return readDate(`${value.replace(" ", "T")}Z`);
  if (/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))?$/.test(value)) return readDate(value);
  return null;
}

export function windowStatus(start, end, now) {
  const dayMs = 86_400_000;
  const uncertainEnd = end?.length === 10;
  const uncertainStart = start?.length === 10;
  if (end && +now >= Date.parse(end) + (uncertainEnd ? dayMs * 1.5 : 0)) return "ended";
  if (start && +now < Date.parse(start) - (uncertainStart ? 14 * 3_600_000 : 0)) return "upcoming";
  if (uncertainEnd && +now >= Date.parse(end) + 10 * 3_600_000) return "review";
  if (uncertainStart && +now < Date.parse(start) + dayMs / 2) return "review";
  return start && end ? "open" : null;
}
