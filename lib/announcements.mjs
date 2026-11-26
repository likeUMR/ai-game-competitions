const modelscope = "https://modelscope.cn/events";
const gamesForChange = "https://www.gamesforchange.org/wp-json/wp/v2/search?search=game%20challenge&per_page=30";

function plain(html) {
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

function modelscopeLeads(html) {
  const leads = [];
  for (const match of html.matchAll(/<a\b[^>]*\bhref="(\/events\/(\d+)(?:[/?][^"]*)?)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const text = plain(match[3]);
    const title = text.split(/\s+(?=进行中|报名中|未开始|已结束|即将开始|报名截止)/u)[0];
    if (/已结束/.test(text) || !/(?:AI|人工智能|智能体|智能算法|强化学习|大模型)/i.test(title) ||
        !/(游戏|电竞|博弈|棋类)/.test(title) || !/(赛|挑战|Game\s*Jam|黑客松)/i.test(title)) continue;
    leads.push({title, url: `${modelscope}/${match[2]}`, source: "魔搭社区", note: "活动列表已收录，投稿窗口以主办规则为准"});
  }
  return leads;
}

async function request(fetchImpl, url) {
  const response = await fetchImpl(url, {headers: {"User-Agent": "AI-Game-Competitions/1.0"}, signal: AbortSignal.timeout(10_000)});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}

async function g4cLeads(fetchImpl) {
  const list = await (await request(fetchImpl, gamesForChange)).json();
  const candidates = list.filter(item => item.url?.startsWith("https://www.gamesforchange.org/professional_service/") && /challenge|competition/i.test(item.title)).slice(0, 10);
  const results = await Promise.allSettled(candidates.map(async item => {
    const body = plain(await (await request(fetchImpl, item.url)).text());
    if (!/\b(?:generative AI|game AI|use AI tools|AI tools|AI design tools|artificial intelligence|playground\.google)\b/i.test(body) ||
        !/\b(?:submissions?|submit|entries)\b/i.test(body) || /\b(?:submissions are closed|winners have been announced)\b/i.test(body)) return null;
    return {title: plain(item.title), url: item.url, source: "Games for Change", note: "主办方提到 AI 作品或工具，投稿状态待核实"};
  }));
  return {leads: results.flatMap(item => item.status === "fulfilled" && item.value ? [item.value] : []),
    failures: results.filter(item => item.status === "rejected").length};
}

export async function findAnnouncements(fetchImpl = fetch) {
  const tasks = [
    {source: "魔搭社区活动目录", url: modelscope, load: async () => ({leads: modelscopeLeads(await (await request(fetchImpl, modelscope)).text()), failures: 0})},
    {source: "Games for Change 主办项目", url: "https://www.gamesforchange.org/", load: () => g4cLeads(fetchImpl)}
  ];
  const results = await Promise.all(tasks.map(async ({source, url, load}) => {
    try {
      const {leads, failures} = await load();
      return {leads, observation: {source, url, ok: !failures, detail: `发现 ${leads.length} 条相关公告${failures ? `，${failures} 个详情页待重试` : ""}`}};
    } catch (error) {
      return {leads: [], observation: {source, url, ok: false, detail: error.message}};
    }
  }));
  return {leads: results.flatMap(result => result.leads), observations: results.map(result => result.observation)};
}
