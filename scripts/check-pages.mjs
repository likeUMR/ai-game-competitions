import {readFile} from "node:fs/promises";
import {setTimeout as wait} from "node:timers/promises";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {isoWeek} from "../lib/publication.mjs";
import {reportDay} from "../lib/catalog.mjs";

const base = "https://likeumr.github.io/ai-game-competitions/";
const normalize = text => text.replaceAll("\r\n", "\n");
const local = async name => normalize(await readFile(new URL("../" + name, import.meta.url), "utf8"));

export async function expectedPages(today) {
  const latest = JSON.parse(await local("data/latest.json"));
  if (today && latest.date !== today) throw Error("缺少当天发布稿，当前刊期 " + latest.date);
  const week = isoWeek(latest.date).key;
  const archive = await local("display/archive.js");
  const manifest = JSON.parse(archive.slice(archive.indexOf("{"), archive.lastIndexOf("}") + 1));
  if (manifest.daily[0] !== latest.date || manifest.weekly[0]?.key !== week)
    throw Error("首页默认日报或周报与最新刊期不一致");
  const pages = new Map();
  for (const name of ["", "display/archive.js", "display/js/main.js", "data/latest.json",
    "output/" + latest.date + "/wechat.html", "output/weekly/" + week + "/weekly.html"]) {
    pages.set(name, await local(name || "index.html"));
  }
  if (!pages.get("").includes("./display/archive.js") || !pages.get("").includes("./display/js/main.js"))
    throw Error("正式入口缺少归档或阅读脚本");
  return pages;
}

export async function checkPages(pages, fetchImpl = fetch) {
  const errors = [];
  for (const [name, expected] of pages) {
    const url = base + name;
    try {
      const response = await fetchImpl(url, {cache: "no-store", signal: AbortSignal.timeout(15000)});
      if (!response.ok) throw Error("HTTP " + response.status);
      if (normalize(await response.text()) !== expected) throw Error("线上内容与发布稿不同");
    } catch (e) {
      errors.push(url + " " + e.message);
    }
  }
  if (errors.length) throw Error(errors.join("\n"));
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const pages = await expectedPages(process.argv.includes("--today") && reportDay(new Date()));
  const latest = JSON.parse(pages.get("data/latest.json"));
  const deadline = Date.now() + (process.argv.includes("--wait") ? 720000 : 0);
  for (;;) {
    try {
      await checkPages(pages);
      console.log(base, latest.date, latest.reviewedAt || "仅延续已复核赛事", "首页、索引、脚本、数据和日报周报一致");
      break;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      console.warn(error.message, "等待部署或缓存刷新");
      await wait(20000);
    }
  }
  if (!latest.reviewedAt || latest.reviewedAt !== latest.asOf)
    throw Error("当日 AI 复核稿未到达 main。已上线的临时版仅延续上次核准的赛事，必须补做复核。");
}
