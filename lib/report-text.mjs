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
    const text = escapeHtml(part.text);
    if (part.kind === "amount") return `<strong class="prize-amount" style="${amountStyle}">${text}</strong>`;
    const title = part.title ? ` title="${escapeHtml(part.title)}"` : "";
    return ` <span class="report-tag"${title} style="${tagStyle}">${text}</span>`;
  }).join("");
}

export function markdownPoint(parts) {
  return parts.map(part => {
    if (typeof part === "string") return markdownText(part);
    const text = markdownText(part.text);
    return part.kind === "amount" ? `<strong>${text}</strong>` : `〔${text}〕`;
  }).join("");
}
