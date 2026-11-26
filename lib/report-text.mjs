const hanNumber = "[〇零一二两兩三四五六七八九十百千万萬亿億]+";
const numberParts = new RegExp(`(${[
  String.raw`\p{Nd}+(?:[,，.．:：/／-]\p{Nd}+)*(?:[%％‰万萬亿億])?`,
  `(?<=[第周前共约近至达超对择唯、（(])${hanNumber}`,
  `${hanNumber}(?=[年月日周届季期轮场时点分秒天元块项个组队位名人件款种类档等奖强次份套节章对至角处段字倍岁方面万萬亿億、）)])`,
  "首(?=[届季期轮])"
].join("|")})`, "gu");

export const numberStyle = "color:#1d4ed8;font-weight:800;font-size:1.08em;font-variant-numeric:tabular-nums;";

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[char]);
}

function escapeMarkdown(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/([\\`*_[\]#|~])/g, "\\$1");
}

function formatText(value, escape, wrapNumber) {
  return String(value).replace(/[ \t\r\n]+/gu, " ").trim().split(numberParts)
    .map((part, index) => index % 2 ? wrapNumber(escape(part)) : escape(part)).join("");
}

export function htmlText(value) {
  return formatText(value, escapeHtml, number => `<strong class="report-number" style="${numberStyle}">${number}</strong>`);
}

export function markdownText(value) {
  return formatText(value, escapeMarkdown, number => `<strong>${number}</strong>`);
}
