const hanNumber = "[〇零一二两兩三四五六七八九十百千万萬亿億]+";
const numberParts = new RegExp(`(${[
  String.raw`\p{Nd}+(?:[,，.．:：/／-]\p{Nd}+)*(?:[%％‰万萬亿億])?`,
  `(?<=[第周前共约近至达超对择唯、（(])${hanNumber}`,
  `${hanNumber}(?=[年月日周届季期轮场时点分秒天元块项个组队位名人件款种类档等奖强次份套节章对至角处段字倍岁方面万萬亿億、）)])`,
  "首(?=[届季期轮])"
].join("|")})`, "gu");

const amountStyle = "color:#1d4ed8;font-weight:800;font-size:1.08em;font-variant-numeric:tabular-nums;";
const digitStyle = "color:#000;font-weight:650;font-variant-numeric:tabular-nums;";
const tagStyle = "display:inline-block;margin:0 .3em;padding:0 .5em;border:1px solid #d1d5db;border-radius:1em;background:#f8fafc;color:#000;font-size:.82em;font-weight:600;line-height:1.5;white-space:nowrap;font-variant-numeric:tabular-nums;";
const gold = [139, 94, 0], gray = [91, 99, 108];
const urgent = [177, 36, 28], relaxed = [12, 116, 66];

function mixColor(start, end, position) {
  return "#" + start.map((channel, index) => Math.round(channel + (end[index] - channel) * position)
    .toString(16).padStart(2, "0")).join("");
}

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[char]);
}

function escapeMarkdown(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/([\\`*_[\]#|~])/g, "\\$1");
}

function cleanText(value) {
  return String(value).replace(/[ \t\r\n]+/gu, " ");
}

export function htmlText(value) {
  return cleanText(value).split(numberParts).map((part, index) => index % 2
    ? `<span style="${digitStyle}">${escapeHtml(part)}</span>` : escapeHtml(part)).join("");
}

export function markdownText(value) {
  return escapeMarkdown(cleanText(value));
}

export function htmlPoint(parts) {
  return parts.map(part => {
    if (typeof part === "string") return htmlText(part);
    if (part.kind === "amount") return `<strong class="prize-amount" style="${amountStyle}">${escapeHtml(part.text)}</strong>`;
    const title = part.title ? ` title="${escapeHtml(part.title)}"` : "";
    if (part.kind === "rank") {
      const {rank, total} = part;
      const color = mixColor(gold, gray, total === 1 ? 0 : (rank - 1) / (total - 1));
      const fill = Number((100 * (total - rank + 1) / total).toFixed(4));
      const background = `--rank-fill:${fill}%;background-image:linear-gradient(to right,#dbeafe var(--rank-fill),transparent var(--rank-fill));`;
      return ` <span class="report-tag prize-rank"${title} style="${tagStyle}${background}"><strong class="rank-numerator" style="color:${color};font-weight:800;">${rank}</strong>/${total}</span>`;
    }
    if (part.kind === "days") {
      const color = mixColor(urgent, relaxed, part.position);
      return ` <span class="report-tag" style="${tagStyle}">${escapeHtml(part.before)}<strong class="day-count" style="color:${color};font-weight:800;">${part.count}</strong>${escapeHtml(part.after)}</span>`;
    }
    return ` <span class="report-tag"${title} style="${tagStyle}">${escapeHtml(part.text)}</span>`;
  }).join("");
}

export function markdownPoint(parts) {
  return parts.map(part => {
    if (typeof part === "string") return markdownText(part);
    if (part.kind === "rank") return `〔<strong>${part.rank}</strong>/${part.total}〕`;
    if (part.kind === "days") return `〔${part.before}<strong>${part.count}</strong>${part.after}〕`;
    const text = markdownText(part.text);
    return part.kind === "amount" ? `<strong>${text}</strong>` : `〔${text}〕`;
  }).join("");
}
