const entities = {
  amp: "&", apos: "'", quot: '"', lt: "<", gt: ">", nbsp: " ", ndash: "–", mdash: "—",
  rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", hellip: "…", euro: "€", pound: "£", yen: "¥"
};

function decode(text) {
  return text.replace(/&(#[\dx]+|#x[\da-f]+|[a-z]+);/gi, (original, key) => {
    if (!key.startsWith("#")) return entities[key.toLowerCase()] ?? original;
    const value = /^#x/i.test(key) ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
    return Number.isInteger(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : original;
  });
}

const voidTags = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
const blockTags = new Set("article blockquote br dd div dl dt h1 h2 h3 h4 h5 h6 hr li ol p section table tr ul".split(" "));

export function parseHtml(input) {
  const html = input.replace(/<!--[\s\S]*?-->|<(script|style|noscript|template|del|strike|s)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  const root = {tag: "", attrs: {}, children: []};
  const stack = [root];
  for (const [token] of html.matchAll(/<\/?[a-z][\w:-]*(?:[^>"']|"[^"]*"|'[^']*')*>|<![^>]*>|[^<]+|</gi)) {
    if (token.startsWith("<!")) continue;
    const tag = token.match(/^<(\/?)([\w:-]+)/)?.[2].toLowerCase();
    if (!tag) {
      stack.at(-1).children.push(decode(token));
    } else if (token.startsWith("</")) {
      const index = stack.findLastIndex(node => node.tag === tag);
      if (index > 0) stack.length = index;
    } else {
      if (["p", "li", "tr", "td", "th"].includes(tag) && stack.at(-1).tag === tag) stack.pop();
      const attrs = Object.create(null);
      for (const attr of token.matchAll(/\s+([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
        attrs[attr[1].toLowerCase()] = decode(attr[2] ?? attr[3] ?? attr[4]);
      }
      const node = {tag, attrs, children: []};
      stack.at(-1).children.push(node);
      if (!voidTags.has(tag) && !token.endsWith("/>")) stack.push(node);
    }
  }
  return root;
}

export function* elements(root, predicate) {
  if (!root) return;
  for (const child of root.children) {
    if (typeof child === "string") continue;
    if (predicate(child)) yield child;
    yield* elements(child, predicate);
  }
}

export function byClass(root, name) {
  return elements(root, node => (node.attrs.class ?? "").split(/\s+/).includes(name));
}

function innerText(node) {
  if (typeof node === "string") return node.replace(/\s+/g, " ");
  if (!node) return "";
  const content = node.children.map(innerText).join("");
  if (blockTags.has(node.tag)) return `\n${content}\n`;
  return ["td", "th"].includes(node.tag) ? `${content} | ` : content;
}

export function linesOf(node) {
  return innerText(node).split(/\n+/).map(line => line.replace(/\s+/g, " ").trim()).filter(Boolean);
}

export function textOf(node) {
  return linesOf(node).join(" ");
}

export function markdownLines(markdown) {
  return markdown.replace(/```[\s\S]*?```|<!--[\s\S]*?-->|~~[^\n]+?~~/g, " ")
    .replace(/!\[[^\]]*\]\([^\n]*?\)/g, " ").replace(/\[([^\]]+)\]\(https?:\/\/[^\s]+?\)(?=[\s.,;:]|$)/g, "$1")
    .replace(/<\/?(?:br|p|li)\b[^>]*>/gi, "\n").replace(/<[^>\n]+>/g, " ")
    .split(/\n+/).map(line => decode(line).replace(/^\s*(?:#{1,6}|[-*>])\s+/, "")
      .replace(/[*`]/g, "").replace(/\s+/g, " ").trim()).filter(Boolean);
}
