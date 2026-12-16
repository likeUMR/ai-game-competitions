import assert from "node:assert/strict";
import test from "node:test";
import {findAnnouncements} from "../lib/announcements.mjs";
import {cleanRecord, eligibility} from "../lib/catalog.mjs";
import {chinaDate, elapsed, gameScope, submissionDays} from "../lib/domestic-evidence.mjs";
import {buildSnapshot} from "../scripts/daily.mjs";

const now = new Date("2026-11-27T04:00:00Z");
const ms = "https://modelscope.cn/api/v1/dolphin/races";
const craft = "https://craft.qq.com/api/webapi/Competition";
const star = "https://game.virtualoverapp.com/api/activity";
const arena = "https://tencentarena.com/aiarena/zh/match";
const play = "https://aiplaylab.cn/competitions";
const academy = "https://game.academy.163.com/api/academy/activity";
const academyCount = `${academy}/activity_count?activityStage=2&categoryId=0`;
const hack = "https://hack123.henryht.sh/topic/gaming";
const g4c = "https://www.gamesforchange.org/wp-json/wp/v2/search?search=game%20challenge&per_page=30";
const dayMs = 86_400_000;

const msList = (Races, TotalCount = Races.length) => ({Code: 200, Success: true, Data: {Races, TotalCount}});
const next = initialData => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({props: {pageProps: {initialData}}})}</script>`;
const empty = new Map([
  [ms, msList([])], [`${craft}/List`, {ret: 1, data: {items: []}}], [`${star}/ongoing`, {code: 200, data: []}],
  [arena, next({recentMatches: [], pastMatches: []})], [play, '<main><ul class="competition-card-list"></ul></main>'],
  [academyCount, {status: 1, data: {object: {count: 0}}}], [hack, '<main><ul id="landing-list"></ul></main>'], [g4c, []]
]);

function harness(handler = () => undefined) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const payload = options.body && JSON.parse(options.body);
    calls.push({url, payload, method: options.method});
    const value = await handler(url, payload) ?? empty.get(url);
    if (value instanceof Response) return value;
    if (value === undefined) return new Response("unknown fixture URL", {status: 404});
    return typeof value === "string" ? new Response(value) : Response.json(value);
  };
  return {calls, fetchImpl, run: (instant = now) => findAnnouncements(fetchImpl, {now: instant})};
}

function race(Id, Title, lines = [], extra = {}) {
  return {Id, Title, Brief: "", CategoryCn: "应用开发赛", Status: 1, EndTime: 0,
    Content: JSON.stringify([{name: "比赛介绍", content: ["root", {}, ...lines.map(text => ["p", {}, ["span", {}, text]])]}]),
    ...extra};
}

test("validated empty directories succeed; HTTP-200 login shells, quota errors, schema changes and oversized bodies fail independently", async () => {
  const valid = await harness().run();
  assert.deepEqual(valid.leads, []);
  assert.equal(valid.observations.length, 8);
  assert.ok(valid.observations.every(item => item.ok && item.detail.includes("0 条")));
  const invalid = await harness(url => {
    if (url === ms) return {Code: 500, Success: false, Data: {Races: [], TotalCount: 0}};
    if (url === `${craft}/List`) return {ret: 1, data: {items: [{headline: "changed"}]}};
    if (url === `${star}/ongoing`) return new Response("", {status: 429});
    if (url === play) return new Response("chunk".repeat(430_000));
    if (url === hack) return '<ul id="landing-list"><li class="new-card">changed layout</li></ul>';
    return "<title>登录</title><div id=\"app\"></div>";
  }).run();
  assert.deepEqual(invalid.leads, []);
  assert.ok(invalid.observations.every(item => item.ok === false && item.detail.length));
  assert.match(invalid.observations.find(item => item.url === play).detail, /2 MiB/);
  assert.match(invalid.observations.find(item => item.url.endsWith("/ongoing")).detail, /429/);
});

test("ModelScope reads a game track from the rich rules, retains only independent current editions and marks third-party listings", async () => {
  const registration = Date.parse("2026-05-31T16:00:00+08:00") / 1000;
  const list = [
    race(1001, "开发者综合挑战赛", ["医疗赛道", "训练用于医疗分析的模型", "赛道二：游戏开发", "参赛者须使用生成式 AI 创作可玩的作品"], {OrganizerInfo: [{Name: "魔搭社区"}]}),
    race(1002, "全球 AI 创新大赛", ["游戏创作赛道：提交原创作品"], {RegistrationDeadline: registration}),
    race(1003, "分开的两项比赛", ["AI 医疗赛道：诊断病症，游戏开发赛道：不限工具"]),
    race(1004, "第二届全球AI创新大赛", ["比赛赛道", "AI游戏、AI应用、AI智能体", "作品征集4月2日 - 5月31日"], {RegistrationDeadline: registration}),
    race(1005, "智能计算挑战赛", ["基于统一AI软件栈完成算子优化", "2.3 游戏可视化策略", "平台展示各赛题状态"]),
    race(1006, "AI 游戏开发大赛", [], {EndTime: +now / 1000}),
    race(1007, "AI 游戏大赛获奖名单"), race(1008, "AI 游戏作品征集", [], {Status: 3})
  ];
  const result = await harness(url => url === ms ? msList(list) : undefined).run();
  assert.ok(result.observations.every(item => item.ok));
  assert.deepEqual(result.leads.map(item => [item.url, item.official]), [
    ["https://modelscope.cn/events/1001", true], ["https://modelscope.cn/events/1002", false]
  ]);
  assert.match(result.leads[0].note, /游戏开发.*生成式 AI/);
  assert.ok(result.leads.every(item => !("submissionEnd" in item)));
});

const portal = "https://modelscope.cn/active/winter-lab";
const studio = "https://winter-lab.ms.show";
const studioStatus = `${studio}/api/competition/status`;
const studioEdition = `${studio}/editions/73`;
const series = "冬季创作挑战赛";
const theme = "AI 做游戏";
const modelscopeNow = new Date("2031-01-03T07:00:00Z");
const workPeriod = {key: "SUBMISSION", start: "2030-12-28T09:30", end: "2031-01-03T17:15"};
const signupPeriod = {key: "REGISTRATION", start: "2030-12-20T12:00", end: "2031-01-03T10:00"};
const printedWork = "<p><span>作品提交</span><span>12.28 – 01.03 17:15</span></p>";
function studioRules({edition = "第十二期", topic = theme, brief = "使用 AI 完成一款原创、可运行、可公开试玩的游戏作品。",
  window = printedWork, form = "/submit", rules = "<p>允许使用 AI 生成素材及开源资源，但须披露素材来源。</p>"} = {}) {
  return `<title>${series}</title><section id="sec-challenge"><h2>本期赛题</h2><p>${edition}主题</p><h3>${topic} /「冬季挑战」</h3>
    <p>${brief}</p><h3>灵感库</h3><p>必须使用 AI 创作一款小游戏。</p></section><section id="sec-rules">${rules}</section>
    <section id="sec-howtoplay"><h2>比赛日程</h2><p>报名12.20 – 01.03 10:00</p>${window}
    <p>作品评审01.04 – 01.10 11:00</p><a href="${form}">提交作品 →</a></section>`;
}
function modelscopeFixture({row = {}, frame = `<iframe src="${studio}/"></iframe>`, live = studioRules(), pinned = live, status = {}, response} = {}) {
  const entry = race(7185, `${series}第十二期｜${theme}`, ["本期邀请开发者用 AI 创作一款原创游戏。"], {
    SignUpUrl: portal, SignUpStart: Date.parse(`${signupPeriod.start}+08:00`) / 1000,
    RegistrationDeadline: Date.parse(`${signupPeriod.end}+08:00`) / 1000, OrganizerInfo: [{Name: "魔搭社区"}], ...row});
  return harness(url => {
    if (url === ms) return msList([entry]);
    if (url === portal) return `<title>${series}</title>${frame}`;
    if (url === `${studio}/`) return live;
    if (url === studioEdition) return pinned;
    if (url === studioStatus) return response ?? {success: true, data: {current_edition_id: 73, current_phase: "REGISTRATION",
      registration_open: false, submission_open: true, phase_schedule: [signupPeriod, workPeriod], ...status}};
  });
}

test("ModelScope promotes an unseen cross-year edition through buildSnapshot with no seeds, watchlist or history", async () => {
  const publishedAt = "2030-12-16T08:21:51Z";
  const mock = modelscopeFixture({row: {PublishTime: publishedAt, PublishStatus: 1}});
  const {snapshot} = await buildSnapshot({curated: [], watchlist: [], state: {}, now: modelscopeNow, fetchImpl: mock.fetchImpl,
    discoverImpl: async () => ({records: [], observations: []})});
  assert.equal(snapshot.open.length, 1);
  assert.deepEqual(snapshot.leads, []);
  const [record] = snapshot.open;
  assert.deepEqual(record, cleanRecord(record));
  assert.equal(record.id, "modelscope:7185");
  assert.equal(record.url, "https://modelscope.cn/events/7185");
  assert.equal(record.publishedAt, publishedAt);
  assert.equal(record.publishedAtSource, "https://modelscope.cn/api/v1/competitions/7185/detail");
  assert.equal(record.aliases, undefined);
  assert.match(record.summary, /可公开试玩的游戏作品/);
  assert.equal(record.submissionStart, "2030-12-28T09:30:00+08:00");
  assert.equal(record.submissionEnd, "2031-01-03T17:15:00+08:00");
  assert.equal(record.lastVerified, modelscopeNow.toISOString());
  assert.equal(record.prizePool, null);
  assert.match(record.submissionNote, /作品提交.*17:15.*北京时间推定/);
  assert.ok(record.evidence.some(item => item.url === studioEdition && item.note.includes("第十二期")));
  assert.ok(record.evidence.some(item => item.url === studioStatus && item.note.includes("SUBMISSION")));
  assert.equal(eligibility(record, new Date("2031-01-03T09:15:00Z")), "closed");
  assert.deepEqual(mock.calls.filter(call => call.url === portal || call.url.startsWith(studio)).map(({url, method}) => [url, method]),
    [portal, `${studio}/`, studioStatus, studioEdition].map(url => [url, "GET"]));
  const zoned = {...workPeriod, start: "2030-12-28T01:30Z", end: "2031-01-03T09:15Z"};
  const {leads} = await modelscopeFixture({row: {SignUpStart: null}, status: {phase_schedule: [zoned]}}).run(modelscopeNow);
  assert.equal(leads[0].record.submissionEnd, record.submissionEnd);
  assert.equal(leads[0].record.publishedAt, undefined);
  for (const row of [{PublishTime: publishedAt, PublishStatus: 0},
    {PublishTime: "2032-01-01", PublishStatus: 1}, {UpdatedTime: publishedAt, PublishStatus: 1}]) {
    const {leads} = await modelscopeFixture({row}).run(modelscopeNow);
    assert.equal(leads[0].record.publishedAt, undefined);
    assert.equal(leads[0].record.publishedAtSource, undefined);
  }
});

test("ModelScope retains leads when work hours, edition, AI game rules, or submission switch cannot be verified independently", async () => {
  for (const [name, patch, instant] of [
    ["registration schedule only", {live: studioRules({window: ""})}],
    ["registration API only", {status: {registration_open: true, phase_schedule: [signupPeriod]}}],
    ["closed for works", {status: {registration_open: true, submission_open: false}}],
    ["unknown switch", {status: {submission_open: "true"}}],
    ["manual override", {status: {force_override: true}}],
    ["duplicate submission phase", {status: {phase_schedule: [signupPeriod, workPeriod, {...workPeriod, end: signupPeriod.end}]}}],
    ["conflicting printed cutoff", {live: studioRules({window: `${printedWork}<p>第二步｜完成并提交作品12.28 – 01.03 15:15</p>`})}],
    ["printed suspension", {live: studioRules({window: `${printedWork}<p>本届投稿通道已关闭</p>`})}],
    ["contradictory zone", {live: studioRules({window: `${printedWork}<p>以上时间均为 UTC</p>`})}],
    ["missing zone anchor", {row: {SignUpStart: 0}}],
    ["invalid day", {status: {phase_schedule: [signupPeriod, {...workPeriod, start: "2030-12-32T09:30"}]}}],
    ["earlier edition of a reusable portal", {live: studioRules({edition: "第十一期"})}],
    ["different current topic", {live: studioRules({topic: "AI 游戏素材"})}],
    ["stale status edition", {pinned: studioRules({edition: "第十一期"})}],
    ["stale edition schedule", {pinned: studioRules({window: "<p>作品提交12.28 – 01.03 16:15</p>"})}],
    ["optional AI and a strict example", {live: studioRules({brief: "可使用 AI 制作游戏。"})}],
    ["optional AI in competition rules", {live: studioRules({rules: "<p>参赛者无需使用 AI 工具。</p>"})}],
    ["asset permission followed by a game exemption", {live: studioRules({rules: "<p>可以使用 AI 生成内容，参赛者无需使用 AI。</p>"})}],
    ["game marketing only", {live: studioRules({brief: "使用 AI 创作游戏海报。"})}],
    ["start is still ahead", {}, new Date("2030-12-28T01:29:59.999Z")],
    ["exact submission cutoff", {}, new Date("2031-01-03T09:15:00Z")]
  ]) {
    const {leads, observations} = await modelscopeFixture(patch).run(instant ?? modelscopeNow);
    assert.ok(observations.find(item => item.url === "https://modelscope.cn/events").ok, name);
    assert.equal(leads.length, 1, name);
    assert.equal(leads[0].record, undefined, name);
  }
});

test("ModelScope follows only the host's official entry and single embedded site; failed rules keep the edition in the queue", async () => {
  for (const [patch, forbidden] of [
    [{row: {OrganizerInfo: [{Name: "外部主办方"}], SubmitUrl: "https://modelscope.cn/events/7185/submit"}}, portal],
    [{row: {SignUpUrl: "https://modelscope.cn.other.example/active/event"}}, "other.example"],
    [{frame: '<iframe src="https://winter-lab.ms.show.other.example/"></iframe>'}, "other.example"],
    [{frame: `<iframe src="${studio}"></iframe><iframe src="${studio}"></iframe>`}, studio],
    [{live: studioRules({form: "https://other.example/submit"})}, studioStatus]
  ]) {
    const mock = modelscopeFixture(patch);
    const {leads} = await mock.run(modelscopeNow);
    assert.equal(leads.length, 1);
    assert.equal(leads[0].record, undefined);
    assert.ok(!mock.calls.some(call => call.url.includes(forbidden)));
  }
  const failure = await modelscopeFixture({response: new Response("", {status: 503})}).run(modelscopeNow);
  assert.equal(failure.leads.length, 1);
  assert.equal(failure.leads[0].record, undefined);
  const observation = failure.observations.find(item => item.source.includes("魔搭"));
  assert.equal(observation.ok, false);
  assert.match(observation.detail, /503/);
});

test("local track evidence does not borrow AI from other tracks, sponsors, examples, disallowed tools or last year's rules", () => {
  for (const [heading, body] of [
    ["开放创新大赛", ["医疗 AI 赛道、游戏创作赛道"]],
    ["全球 AI 创新大赛", ["医疗AI方向与游戏开发方向"]],
    ["全球 AI 创新大赛", ["游戏创作赛道", "参赛者可使用 AI 工具"]],
    ["创新比赛", ["游戏开发赛道", "医疗赛道", "须使用 AI 完成肺片诊断"]],
    ["AI 创新大赛", ["例如：用 AI 做游戏"]], ["开放创新大赛", ["合作伙伴：AI 游戏创作平台"]],
    ["游戏创作大赛", ["AI工具可选"]], ["AI 游戏创作大赛", ["禁止使用AI工具"]],
    ["创新比赛", ["上届开设 AI 游戏赛道"]], ["科技创新大赛", ["本届不设 AI 游戏赛道"]],
    ["网易游戏高校原画设计大赛", ["可用 AI 生成海报"]], ["电竞内容创意比赛", ["运用腾讯AI产品制作电竞文旅海报"]]
  ]) assert.equal(gameScope(heading, body), null, `${heading}: ${body}`);
  for (const [heading, body] of [
    ["跨学科作品征集", ["所有作品必须使用人工智能", "游戏创作赛道"]],
    ["全球 AI 创作大赛", ["游戏作品类"]], ["全球 AI 创作大赛", ["游戏分赛道：原创互动作品"]],
    ["高校AIGameJam", []], ["文化黑客松", ["专设 AI 游戏赛道"]],
    ["魔搭 AI 公开赛", ["开放世界智能体、长程通用任务与游戏 Agent"]],
    ["开放创作大赛", ["请使用大模型开发可玩的小游戏"]],
    ["Game Jam", ["AI 工具可选", "AIGC专项赛道：制作原创关卡"]]
  ]) assert.ok(gameScope(heading, body), `${heading}: ${body}`);
});

test("calendar days and exact Shanghai instants differ; ambiguous years and registration or judging dates do not become submission dates", () => {
  assert.equal(chinaDate("2026年2月30日"), null);
  assert.equal(chinaDate("2026.11.27 12:00"), "2026-11-27T12:00:00+08:00");
  assert.equal(elapsed(chinaDate("2026.11.27 12:00"), now), true);
  assert.equal(elapsed("2026-11-27", new Date("2026-11-27T15:59:59Z")), false);
  assert.equal(elapsed("2026-11-27", new Date("2026-11-27T16:00:00Z")), true);
  assert.deepEqual(submissionDays(["报名截止2026-11-20", "作品评审截止2026-11-21", "投稿截止12月5日"], 0), []);
  assert.deepEqual(submissionDays(["作品征集2026年12月20日 - 1月5日"], 0), []);
  assert.deepEqual(submissionDays(["作品提交截止：2026年12月1日", "投稿期2026-12-20 至 2027-01-05"], 0), ["2026-12-01", "2027-01-05"]);
});

function craftRow(id, patch = {}) {
  return {id, title: `第 ${id} 届全国 AI 游戏创作大赛`, status: "active", phase: "active", is_submittable: true,
    end_at: "2026-12-08T23:59:59+08:00", tag_end_at: "2027-11-30T00:00:00+08:00", ...patch};
}

test("CraftBuddy uses the organizer's shareable edition ID, keeps its reusable rules site separate and respects the actual cutoff and submission switch", async () => {
  const entries = [craftRow(17), craftRow(18), craftRow(19, {end_at: now.toISOString()}), craftRow(20, {phase: "ended"}), craftRow(21, {is_submittable: false})];
  const mock = harness((url, payload) => {
    if (url === `${craft}/List`) return {ret: 1, data: {items: [...entries, entries[0]]}};
    if (url === `${craft}/Detail`) {
      const row = entries.find(item => item.id === payload.competition_id);
      const link = row.id === 17 ? "http://awards.craft.qq.com" : "https://craft.qq.com.other.example/";
      return {ret: 1, data: {competition: {...row, content: `<p>用 AI 制作游戏。</p><a href="${link}">赛事官网</a>`}}};
    }
  });
  const {leads} = await mock.run();
  assert.deepEqual(leads.map(item => item.url), ["https://craft.qq.com/chat?tab=event-17", "https://craft.qq.com/chat?tab=event-18"]);
  assert.equal(leads[0].rulesUrl, "https://awards.craft.qq.com/");
  assert.equal(leads[1].rulesUrl, undefined);
  assert.ok(leads.every(item => item.official === true && !item.aliases));
  assert.deepEqual(mock.calls.filter(item => item.url.endsWith("/Detail")).map(item => item.payload.competition_id), [17, 18]);
});

function craftWindow(content, listPatch = {}, detailPatch = {}) {
  const entry = craftRow(81, {start_at: "2026-11-24T09:22:53+08:00", work_created_start_at: "2026-11-24T00:00:00+08:00",
    work_created_end_at: "2026-12-09T08:00:00+08:00", ...listPatch});
  return harness(url => {
    if (url === `${craft}/List`) return {ret: 1, data: {items: [entry]}};
    if (url === `${craft}/Detail`) return {ret: 1, data: {competition: {...entry, content, ...detailPatch}}};
  });
}

test("without a seed the official CraftBuddy API produces a clean open record from its own edition rules, with a half-open midnight cutoff", async () => {
  const rule = "<p>用游点灵制作游戏。</p><p>创作及作品提交：<strong>11月24日 – 12月8日 24:00</strong></p><p>12月8日17:00前报名领取激活码。</p>";
  const mock = craftWindow(rule);
  const [lead] = (await mock.run()).leads;
  assert.equal(lead.id, "craft:81");
  assert.equal(lead.record.id, lead.id);
  assert.equal(lead.record.url, lead.url);
  assert.equal(lead.record.lastVerified, now.toISOString());
  assert.deepEqual(lead.record, cleanRecord(lead.record));
  assert.equal(eligibility(lead.record, now), "open");
  assert.equal(lead.record.submissionStart, "2026-11-24T09:22:53+08:00");
  assert.equal(lead.record.submissionEnd, "2026-12-09T00:00:00+08:00");
  assert.equal(lead.record.prizePool, null);
  assert.deepEqual(lead.record.tracks, []);
  assert.ok(lead.record.evidence.some(item => item.url === lead.url && item.note.includes("is_submittable=true")));
  assert.ok(lead.record.evidence.some(item => item.note.includes("12月8日 24:00")));
  assert.equal((await mock.run(new Date("2026-12-08T15:59:59.500Z"))).leads[0].record.status, "open");
  assert.equal((await mock.run(new Date("2026-12-08T16:00:00Z"))).leads.length, 0);
  assert.ok(mock.calls.filter(call => call.method === "POST").every(call => [ms, `${craft}/List`, `${craft}/Detail`].includes(call.url)));
});

test("CraftBuddy does not promote a registration-only schedule, conflicting time, unknown submission switch or future start; date-only prose adds no last second", async () => {
  const defined = "<p>作品提交：11月24日 – 12月8日</p>";
  for (const [rule, patch, instant] of [
    ["<p>报名及激活码领取：11月24日 – 12月8日 24:00</p><p>提交作品参与活动。</p>"],
    ["<p>作品提交：11月25日 – 12月8日 24:00</p>"],
    ["<p>作品提交：11月24日 – 12月8日 17:00</p>"],
    [defined, {is_submittable: null}], [defined, {start_at: "2026-11-23T23:00:00+08:00"}],
    [defined, {phase: "upcoming"}], [defined, {}, new Date("2026-11-24T01:22:52Z")]
  ]) {
    const {leads} = await craftWindow(rule, {}, patch).run(instant);
    assert.equal(leads.length, 1);
    assert.equal(leads[0].record, undefined);
  }
  const record = (await craftWindow(defined).run()).leads[0].record;
  assert.equal(record.submissionEnd, "2026-12-08T23:59:59+08:00");
  assert.equal((await craftWindow(defined).run(new Date("2026-12-08T15:59:59Z"))).leads.length, 0);
});

test("four-per-source detail rotation covers every ID across Shanghai days with stable results within the same day", async () => {
  const items = Array.from({length: 11}, (_, index) => craftRow(index + 100));
  const mock = harness((url, data) => {
    if (url === `${craft}/List`) return {ret: 1, data: {items}};
    if (url === `${craft}/Detail`) return {ret: 1, data: {competition: {...craftRow(data.competition_id), content: "<p>参赛作品需为游戏。</p>"}}};
  });
  const found = new Set();
  const day = async instant => (await mock.run(instant)).leads.map(item => item.url);
  const first = await day(new Date("2026-11-26T16:00:00Z"));
  assert.deepEqual(first, await day(new Date("2026-11-27T15:59:59Z")));
  for (let index = 0; index < 3; index++) {
    const sample = await day(new Date(+now + index * dayMs));
    assert.equal(sample.length, 4);
    sample.forEach(url => found.add(url));
  }
  assert.equal(found.size, 11);
});

test("ModelScope refreshes page one and rotates all later pages, retaining good leads on partial failure", async () => {
  const first = race(80, "AI 游戏创作比赛");
  const pages = new Set();
  const mock = harness((url, payload) => {
    if (url !== ms) return;
    pages.add(payload.PageNumber);
    return msList(payload.PageNumber === 1 ? [first] : [race(payload.PageNumber, "新一届 AI 游戏大赛")], 93);
  });
  for (let index = 0; index < 4; index++) {
    const {leads, observations} = await mock.run(new Date(+now + index * dayMs));
    assert.equal(leads.length, 2);
    assert.match(observations.find(item => item.source.includes("魔搭")).detail, /\/93/);
  }
  assert.deepEqual([...pages].sort(), [1, 2, 3, 4, 5]);
  assert.equal(mock.calls.filter(item => item.url === ms).length, 8);
  const partial = await harness((url, payload) => url === ms ? payload.PageNumber === 1 ? msList([first], 40) : new Response("", {status: 503}) : undefined).run();
  assert.equal(partial.leads.length, 1);
  assert.equal(partial.observations.find(item => item.source.includes("魔搭")).ok, false);
  assert.match(partial.observations.find(item => item.source.includes("魔搭")).detail, /503/);
});

test("StarBox checks the actual CMS, keeps an image-only official listing pending by activity ID, and ignores promotion and partner links", async () => {
  const row = (activityId, name, tagLabel, patch = {}) => ({activityId, name, tagLabel, activityStatus: "ongoing", endTime: +now + dayMs,
    activityUrl: `https://www.virtualoverapp.com/cms/889/edition-${activityId}.html`, ...patch});
  const items = [row(501, "高校AIGameJam活动", "赛事"), row(502, "星匣秋季赛", "赛事"), row(503, "签到抽奖赛", "赛事"),
    row(504, "上届高校AI Game Jam", "赛事", {activityStatus: "ended"}), row(505, "星匣 AI 游戏大赛", "赛事", {endTime: +now}),
    row(506, "合作 AI 游戏大赛", "合作赛事", {activityUrl: "https://elsewhere.example/cms/888/game.html"})];
  const mock = harness(url => {
    if (url === `${star}/ongoing`) return {code: 200, data: items};
    if (url === items[0].activityUrl) return "<title>高校 AI GameJam</title><body><h1>第二届高校 AI GameJam</h1><p>上传参赛游戏</p></body>";
    if (url === items[1].activityUrl) return "<title>星匣秋季赛</title><body><div id='app'></div></body>";
    if (url === `${star}/detail?activityId=502`) return {code: 200, data: items[1]};
  });
  const {leads, observations} = await mock.run();
  assert.deepEqual(leads.map(item => [item.id, item.official]), [["starbox:501", true], ["starbox:502", false]]);
  assert.match(leads[1].note, /投稿窗口均待核/);
  assert.ok(observations.some(item => item.source.includes("星匣") && !item.ok && item.detail.includes("海报")));
  assert.ok(mock.calls.some(call => call.url === `${star}/detail?activityId=502`));
  assert.ok(!mock.calls.some(call => items.slice(2).some(item => call.url === item.activityUrl)));
});

test("星匣可读的当届 Game Jam 和官方赛事保留游戏交件线索，营销和已截稿页面不入列", async () => {
  const game = "<p>全新创作、模板创新均可参与，打造属于你的模拟经营游戏！</p><p>开始探索 立即投稿</p>";
  const cases = [
    ["【星匣】模拟经营Game Jam", "活动", game, true],
    ["星匣春季赛", "赛事", "<p>提交你的可玩游戏作品。</p>", true],
    ["主题 Game Jam", "活动", "<p>提交游戏截图，即可参与海报评选。</p><p>立即投稿</p>", false],
    ["创意比拼", "活动", game, false],
    ["经营 Game Jam 短视频征集", "活动", game, false],
    ["经营 Game Jam", "活动", `${game}<p>投稿通道已经关闭。</p>`, false],
    ["经营 Game Jam", "活动", `${game}<p>作品提交截止：2026年11月26日</p>`, false],
    ["经营 Game Jam", "活动", `${game}<p>禁止使用 AI 工具。</p>`, false]
  ];
  for (const [index, [name, tagLabel, body, expected]] of cases.entries()) {
    const activityId = 8000 + index;
    const activityUrl = `https://www.virtualoverapp.com/cms/883/jam-${activityId}.html`;
    const mock = harness(url => {
      if (url === `${star}/ongoing`) return {code: 200, data: [{activityId, name, tagLabel, activityUrl, activityStatus: "ongoing", endTime: +now + dayMs}]};
      if (url === activityUrl) return `<main><h1>创作者街区</h1>${body}</main>`;
    });
    const {leads, observations} = await mock.run();
    assert.equal(observations.find(item => item.source.includes("星匣")).ok, true);
    assert.equal(leads.length, Number(expected), `${name}: ${body}`);
    if (expected) {
      assert.equal(leads[0].id, `starbox:${activityId}`);
      assert.equal(leads[0].url, activityUrl);
      assert.equal(leads[0].official, false);
      assert.equal(leads[0].record, undefined);
      assert.match(leads[0].note, /游戏交件说明.+待核/u);
    }
  }
});

test("Kaiwu skips archived years and closed individual tracks, without mistaking AI in an unrelated track for game AI", async () => {
  const match = (code, status) => ({code, title: `公开赛 ${code}`, status});
  const list = [match("old", "ended"), match("new", "ongoing"), match("unrelated", "ongoing")];
  const tracks = [{title: "电竞创意内容", description: "用 AI 制作电竞文旅海报", status: "open"},
    {title: "公开棋类对弈", description: "提交围棋游戏智能体", platform_status: "ended"}];
  const mock = harness(url => {
    if (url === arena) return next({recentMatches: list, pastMatches: [list[0]]});
    const row = list.find(item => url === `${arena}/${item.code}`);
    if (row) return next({matchDetail: {...row, tracks: row.code === "new" ?
      [...tracks, {title: "游戏智能体对战", description: "提交决策算法"}] : tracks}});
  });
  const {leads, observations} = await mock.run();
  assert.ok(observations.every(item => item.ok));
  assert.deepEqual(leads.map(item => item.url), [`${arena}/new`]);
  assert.equal(leads[0].official, true);
  assert.match(leads[0].note, /游戏智能体对战/);
  assert.ok(!mock.calls.some(call => call.url === `${arena}/old`));
});

test("AIPlayLab reads the submission cutoff and Hack123 preserves region on dated AI game leads", async () => {
  const card = (slug, date) => `<li class="competition-card"><h2 class="competition-card-title">城市 AI 游戏创作大赛</h2><div class="competition-card-meta">报名中</div>
    <dl class="competition-card-dates"><div><dt>比赛日期</dt><dd>2026年11月1日 – 2027年1月9日</dd></div>
    <div><dt>报名截止</dt><dd>2026.10.01</dd></div><div><dt>投稿截止</dt><dd>${date}</dd></div></dl><a href="/topics/${slug}">查看比赛</a></li>`;
  const hackCard = (slug, title, date, region) => `<li class="card" data-closes="${date}"><a class="main" href="/h/${slug}"><span class="title">${title}</span>
    <div class="tags"><span>${region}</span><span>AIGC</span><span>游戏</span></div></a><a class="go" href="https://craft.qq.com/chat">报名</a></li>`;
  const mock = harness(url => {
    if (url === play) return `<main><ul class="competition-card-list">${card("summer", "2026.11.27 12:00")}${card("winter", "2026.11.27 12:01")}</ul></main>`;
    if (url === hack) return `<ul id="landing-list">${hackCard("new", "全国 AI 游戏创作大赛", "2026-11-27", "国内")}${hackCard("old", "AI 游戏创作赛", "2026-11-26", "国内")}
      ${hackCard("other", "开放创新黑客松", "2026-12-10", "国内")}${hackCard("overseas", "AI Game Jam", "2026-12-10", "国外")}</ul>`;
  });
  const {leads, observations} = await mock.run();
  assert.ok(observations.every(item => item.ok));
  assert.deepEqual(leads.map(item => [item.url, item.official]), [
    ["https://aiplaylab.cn/topics/winter", true], ["https://hack123.henryht.sh/h/new", false],
    ["https://hack123.henryht.sh/h/overseas", false]
  ]);
  assert.equal(leads[2].region, "国外");
  assert.equal(leads[1].aliases, undefined);
});

test("NetEase Academy uses per-activity dates; Games for Change returns a first-party competition page", async () => {
  const candidate = {id: 46, title: "高校 MINI-GAME 挑战赛", pcUrl: "https://game.academy.163.com/event/next", intro: "高校游戏创作", stage: 2, endTime: +now + dayMs};
  const g4cProject = "https://www.gamesforchange.org/professional_service/next-game-makers-challenge/";
  const mock = harness(url => {
    if (url === academyCount) return {status: 1, data: {object: {count: 2}}};
    if (url.startsWith(`${academy}/activities?`)) return {status: 1, data: {array: {datas: [candidate,
      {...candidate, id: 45, endTime: +now, pcUrl: "https://game.academy.163.com/event/old"}]}}};
    if (url === candidate.pcUrl) return "<title>高校挑战赛</title><main><h1>高校挑战赛</h1><p>专设 AI 游戏开发赛道。</p></main>";
    if (url === g4c) return [{title: "Game Makers Challenge", url: g4cProject}];
    if (url === g4cProject) return "<h1>Game Makers Challenge</h1><p>Use AI tools to make games. Submit your game.</p>";
  });
  const result = await mock.run();
  assert.deepEqual(result.leads.map(item => [item.url, item.official]), [[candidate.pcUrl, true], [g4cProject, true]]);
  assert.ok(!mock.calls.some(item => item.url.endsWith("/old")));
});

test("Games for Change carries only the published date of this exact project into its confirmed record", async () => {
  const url = "https://www.gamesforchange.org/professional_service/example-game-challenge/";
  const publishedAt = "2026-10-10T14:17:06+00:00";
  const graph = [
    {"@type": "WebPage", url: `${url}other/`, datePublished: "2020-01-03"},
    {"@type": "WebSite", url, datePublished: "2003-01-01"},
    {"@type": "WebPage", url, dateModified: "2026-11-20", startDate: "2026-11-01"}
  ];
  for (const date of [undefined, publishedAt]) {
    const mock = harness(address => {
      if (address === g4c) return [{title: "Example AI Game Challenge", url}];
      if (address === url) return `<script type="application/ld+json">{broken</script>
        <script type="application/ld+json">${JSON.stringify({"@graph": [...graph, {"@type": "WebPage", url, datePublished: date}]})}</script>
        <main><p>Use AI tools. Submit an autonomous agent that plays chess.</p>
        <p>Submissions open November 1, 2026.</p><p>Final submission deadline December 3, 2026.</p></main>`;
    });
    const {snapshot, state} = await buildSnapshot({curated: [], state: {}, now, fetchImpl: mock.fetchImpl,
      discoverImpl: async () => ({records: [], observations: []})});
    assert.equal(snapshot.open.length, 1);
    assert.equal(snapshot.open[0].publishedAt, date);
    assert.equal(snapshot.open[0].publishedAtSource, date && url);
    assert.equal(state.leads[0].record.publishedAt, date);
  }
});
