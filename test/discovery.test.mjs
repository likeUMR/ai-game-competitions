import assert from "node:assert/strict";
import test from "node:test";
import {discover} from "../lib/discovery.mjs";
import {readDate, submissionDates} from "../lib/adapters/dates.mjs";
import {relevance, rewards, terminalState} from "../lib/adapters/evidence.mjs";

const now = new Date("2026-11-26T09:00:00Z");
const itchBase = "https://itch.io/jam";
const crowdBase = "https://www.aicrowd.com/challenges";
const kaggleBase = "https://www.kaggle.com/competitions";
const goal = "Build a game with AI tools. Every game must be playable.";
const agentGoal = "Submit an autonomous agent that plays chess under a fixed compute budget.";
const calendar = jams => `<script>ReactDOM.render(R.Jam.FilteredJamCalendar(${JSON.stringify({jams})}), document.getElementById("calendar"));</script>`;
const slot = (id, slug, title = "AI challenge") => ({id, url: `/jam/${slug}`, title, short_text: "", end_date: "2027-01-01 12:00:00"});

function itchPage({id, slug, title = "Game challenge", body = `<p>${goal}</p>`, from = "2026-11-01 10:00:00", to = "2026-12-02 18:00:00", label = "Submissions open from"}) {
  return `<h1 class="jam_title_header"><a href="/jam/${slug}">${title}</a></h1>
    <div class="jam_host_header">Hosted by <a href="https://host.itch.io">Game Studio</a> · <a href="https://bsky.app/hashtag/test">#test</a></div>
    <div class="jam_submitter_widget"><div class="date_data">${label} <span class="date_format">${from}</span> to <span class="date_format">${to}</span></div>
      <span class="date_format">2027-06-30 12:34:00</span></div>
    <div class="user_formatted jam_content">${body}</div><aside>Build a game with AI tools.</aside>
    <script>new I.ViewJam('#jam', {"id":${id},"voting_end_date":"2027-06-30 12:34:00"});</script>`;
}

function crowdCard(slug) {
  return `<div id="challenges-div"><div class="card card-challenge"><h5 class="card-title"><a href="/challenges/${slug}">Game AI Challenge</a></h5>
    <p class="card-text">Train agents to play games.</p></div></div>`;
}

function crowdPage(slug, content) {
  return `<meta property="og:title" content="AIcrowd | Chess &amp; Code | Challenges"/>
    <link rel="canonical" href="${crowdBase}/${slug}"><div class="organizer-attribution">By <a href="/organizers/club">Chess Club</a></div>
    <article class="challenge-description-md-content">${content}</article><footer>Submissions close 2099-01-01</footer>`;
}

function mock(handler) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const payload = options.body && JSON.parse(options.body);
    calls.push({url, payload});
    const value = await handler(url, payload);
    if (value instanceof Response) return value;
    if (value !== undefined) return new Response(typeof value === "string" ? value : JSON.stringify(value));
    if (url === "https://itch.io/jams") return new Response(calendar([]));
    if (url === crowdBase) return new Response('<div id="challenges-div">No challenges found</div>');
    if (url.endsWith("/ListCompetitions")) return Response.json({});
    return new Response("missing route", {status: 404});
  };
  return {calls, fetchImpl};
}

test("itch calendar discovers a previously unknown slug, deduplicates and reads only the host's submission widget and rules", async () => {
  const entry = slot(111, "new-orbit", "Orbit Sprint");
  entry.short_text = "Build with generative AI";
  const {fetchImpl, calls} = mock(url => {
    if (url.endsWith("/jams")) return calendar([entry, entry, {...entry, url: "https://unofficial.example/jam/fake"}]);
    if (url.endsWith("/new-orbit")) return itchPage({...entry, slug: "new-orbit", body: `<div><p>${goal}</p></div>
      <h2>Prizes</h2><p>Up to CAD 1,250 in the cash prize pool.</p><li>1st place: CAD 400 plus software credits.</li>`});
  });
  const {records, observations} = await discover({now, fetchImpl});
  assert.equal(records.length, 1);
  assert.equal(calls.filter(call => call.url.endsWith("/new-orbit")).length, 1);
  assert.equal(calls.some(call => call.url.includes("unofficial")), false);
  assert.deepEqual(records[0], {
    id: "itch:111", title: "Orbit Sprint", url: `${itchBase}/new-orbit`, organizer: "Game Studio", summary: "Build a game with AI tools.",
    tracks: [], awards: ["1st place: CAD 400 plus software credits."],
    submissionStart: "2026-11-01T10:00:00Z", submissionEnd: "2026-12-02T18:00:00Z",
    prizePool: "Up to CAD 1,250 in the cash prize pool.", topPrize: "1st place: CAD 400 plus software credits.",
    evidence: records[0].evidence, lastVerified: now.toISOString(), status: "open"
  });
  assert.ok(records[0].evidence.every(item => item.url === records[0].url && item.note));
  for (const label of ["AI 要求", "游戏任务", "投稿开始", "投稿截止", "官方奖项"]) assert.ok(records[0].evidence.some(item => item.note.includes(label)));
  assert.ok(observations.every(item => item.ok && item.source && item.detail));
});

test("title, sidebar, tool permission, declaration, or registration dates alone do not qualify an itch jam", async () => {
  const cases = [
    ["ai-title", "<p>Build a playable game. All engines welcome.</p>"],
    ["ai-optional", "<p>Build a game with AI tools if you want.</p><p>AI is optional.</p>"],
    ["ai-disclose", "<p>This is a game jam. Submit a playable game.</p><p>You must disclose any AI tools used.</p>"],
    ["ai-disclosure-only", "<p>Join our student game jam. Submit a playable game.</p><p>Every team needs a release form. You need to include an AI disclosure even if no AI was used.</p>"],
    ["ai-policy-only", "<p>Welcome to our game jam. Build a game with an AI-use statement attached.</p><p>All entries must include a generative AI usage declaration.</p>"],
    ["ai-prohibited", "<p>Join this game jam.</p><p>You must not use generative AI.</p>"],
    ["ai-irrelevant", "<p>Use AI to classify urban air quality. Model the best policy.</p>"],
    ["ai-registration", `<p>${goal}</p>`, "Registration open from"],
    ["ai-handmade", "<p>Make a game with AI. A game made fully by hand is welcome.</p>"],
    ["ai-missing-date", `<p>${goal}</p>`, "Submission schedule to be announced"]
  ];
  const {fetchImpl} = mock(url => {
    if (url.endsWith("/jams")) return calendar(cases.map(([slug], index) => slot(index + 10, slug)));
    const index = cases.findIndex(([slug]) => url.endsWith(`/${slug}`));
    if (index >= 0) {
      const [slug, body, label] = cases[index];
      return itchPage({id: index + 10, slug, body, label, title: "AI Game Jam"});
    }
  });
  const {records, reviewRecords, observations} = await discover({now, fetchImpl});
  assert.deepEqual(records, []);
  assert.deepEqual(reviewRecords.map(item => item.url).sort(), [`${itchBase}/ai-missing-date`, `${itchBase}/ai-registration`]);
  assert.ok(reviewRecords.every(item => item.status === "review" && !item.submissionStart && !item.submissionEnd));
  assert.equal(observations.filter(item => item.url?.startsWith(`${itchBase}/`)).length, cases.length);
});

test("a direct instruction to use AI meaningfully requires a game task and excludes optional use", () => {
  const brief = "You have ten days to build a new browser game with the help of AI.";
  const rule = "Use generative AI meaningfully.";
  assert.deepEqual(relevance([brief, rule]), {ai: rule, game: brief, tracks: []});
  assert.equal(relevance([rule, "Make an offline chatbot."]), null);
  assert.equal(relevance([brief, "If you participate with AI, use generative AI meaningfully."]), null);
  assert.equal(relevance([brief, rule, "AI is optional."]), null);
});

test("dedicated tracks qualify a game jam while disjoint tracks and mere AI resources do not", () => {
  const accepted = relevance(["A game jam. Submit a playable game.", "AI is optional.", "Game AI Track: Build an opponent that adapts to players."]);
  assert.deepEqual(accepted.tracks, ["Game AI Track"]);
  assert.equal(relevance(["Gaming Track: Make a playable game.", "AI Track: Train a model for healthcare."]), null);
  assert.equal(relevance(["Gaming Track", "Submit a playable game.", "AI Track", "Train a model for healthcare."]), null);
  assert.equal(relevance(["Join our game jam.", "There is no Game AI Track this year."]), null);
  assert.deepEqual(relevance(["All entries must use generative AI.", "Gaming Track", "Make a playable game."]).tracks, ["Gaming Track"]);
  assert.equal(relevance(["Create an AI model for hospital care.", "For example, you can build a game with AI tools."]), null);
  assert.equal(relevance(["Join this game jam.", "You must credit the AI and list all tools used."]), null);
  assert.equal(relevance(["All teams must include an AI tools disclosure.", "Gaming Track", "Make a playable game."]), null);
  assert.equal(relevance(["Submit a playable game.", "Entries must include an AI-generated content declaration."]), null);
  const realRule = "You must include an AI opponent in your game and an AI disclosure in the submission form.";
  assert.equal(relevance(["Join this game jam.", realRule]).ai, realRule);
  assert.ok(relevance(["Submit a playable game.", "You must use generative AI. Entries made without AI are not eligible."]));
  const named = ["Create a playable game.", "All eligible games must be created using StudioCat."];
  assert.ok(relevance([...named, "AI-Powered Creation: make experiences with StudioCat."]));
  assert.equal(relevance([...named, "AI-powered creation with OtherKit."]), null);
  assert.equal(relevance([named[0], "Games can be created using StudioCat.", "AI-powered creation with StudioCat."]), null);
});

test("an automatically discovered introduction describes the task without repeating the edition heading", async () => {
  const title = "AI Game Jam #8";
  const entry = slot(123, "ai-game-jam-8", title);
  const requirement = "You must use generative AI for at least one major game component.";
  const {fetchImpl} = mock(url => {
    if (url.endsWith("/jams")) return calendar([entry]);
    if (url.endsWith(entry.url)) return itchPage({id: entry.id, slug: "ai-game-jam-8", title,
      body: `<p># 🤖 ${title}</p><p>${requirement}</p>`});
  });
  const {records} = await discover({now, fetchImpl});
  assert.equal(records[0].summary, requirement);
});

test("Kaggle follows page tokens, reads published host pages and prefers the labeled final cutoff to evaluation, registration or an API end date", async () => {
  const slug = "dynamic-new-game";
  const row = {id: 222, competitionName: slug, title: "Game Agent Challenge", briefDescription: agentGoal};
  const {fetchImpl, calls} = mock((url, payload) => {
    if (url.endsWith("/ListCompetitions")) {
      if (payload.selector.searchQuery !== "game") return {};
      assert.equal(payload.selector.listOption, "LIST_OPTION_ACTIVE");
      return payload.pageToken ? {competitions: [row]} : {competitions: [row], nextPageToken: "second"};
    }
    if (url.endsWith("/GetCompetition")) return {...row, organization: {name: "Game Society"}, deadline: "2027-02-19T23:59:00Z", reward: {id: "EUR", quantity: 32000}};
    if (url.endsWith("/ListPages")) return {pages: [
      {name: "abstract", isPublished: true, content: agentGoal},
      {name: "Timeline", isPublished: true, content: "* **November 1, 2026** - Start Date.\n* December 4, 2026 - Entry Deadline.\n* December 9, 2026 - Team Merger Deadline.\n* December 20, 2026 - Final Submission Deadline.\n* February 19, 2027 - Evaluation ends.\nAll deadlines are at 11:59 PM UTC."},
      {name: "Timeline", isPublished: false, content: "2029-05-18 - Final Submission Deadline."},
      {name: "Prizes", isPublished: true, content: "1st Place - EUR 4,000 per team\n2nd Place - EUR 2,000"}
    ]};
  });
  const {records} = await discover({now, fetchImpl});
  assert.equal(records.length, 1);
  const [record] = records;
  assert.deepEqual([record.id, record.title, record.url, record.organizer], ["kaggle:222", row.title, `${kaggleBase}/${slug}`, "Game Society"]);
  assert.deepEqual([record.submissionStart, record.submissionEnd], ["2026-11-01", "2026-12-20T23:59:00Z"]);
  assert.equal(record.prizePool, "EUR 32,000");
  assert.equal(record.topPrize, "1st Place - EUR 4,000 per team");
  assert.ok(record.evidence.some(item => item.url.endsWith("/overview/timeline") && item.note.includes("Final Submission Deadline")));
  assert.equal(calls.filter(call => call.url.endsWith("/GetCompetition")).length, 1);
  assert.equal(calls.some(call => call.payload?.pageToken === "second"), true);
});

test("Kaggle rechecks known public slugs when the active index fails; only a labeled final-submission template may use the API deadline", async () => {
  const slug = "past-orbit";
  const previous = [{id: "curated-orbit", url: `${kaggleBase}/${slug}/overview/timeline?utm_source=example`, submissionEnd: "2026-10-12"}];
  const {fetchImpl} = mock(url => {
    if (url.endsWith("/ListCompetitions")) return new Response("", {status: 503});
    if (url.endsWith("/GetCompetition")) return {title: "Orbit extended", id: 90, competitionName: slug, deadline: "2026-12-19T21:00:00+01:00"};
    if (url.endsWith("/ListPages")) return {pages: [
      {isPublished: true, name: "Description", content: agentGoal},
      {isPublished: true, name: "Timeline", content: "* ${competition.Deadline} - Final Submission Deadline.\n* 2026-09-27 - Registration opens."}
    ]};
  });
  const {records, observations} = await discover({now, previous, fetchImpl});
  assert.equal(records[0].id, previous[0].id);
  assert.equal(records[0].submissionStart, null);
  assert.equal(records[0].submissionEnd, "2026-12-19T21:00:00+01:00");
  assert.equal(records[0].prizePool, null);
  assert.ok(observations.some(item => !item.ok && item.source === "Kaggle" && item.detail.includes("503")));
});

test("AIcrowd discovers a game agent challenge with an extended submission window and distinct per-track awards", async () => {
  const slug = "new-game-lab";
  const {fetchImpl} = mock(url => {
    if (url === crowdBase) return crowdCard(slug);
    if (url.endsWith(`/${slug}`)) return crowdPage(slug, `<h2>Overview</h2><p>${agentGoal}</p>
      <ul><li>Submissions open: 9 Nov 2026</li><li>Team registration deadline: 11 Nov 2026</li>
      <li>Final submission deadline: <s>15 Dec 2026</s> Extended to 18th Dec 2026 (21:45 UTC+05:30)</li>
      <li>Conference: 31 Dec 2026</li></ul><h2>Prizes</h2><p>Cash prize pool of USD 9,000 across two tracks.</p>
      <p>Track 1: Lightweight</p><li>First place: USD 2,000</li>
      <p>Track 2: Open</p><li>First place: USD 3,000 plus credits</li>`);
  });
  const {records} = await discover({now, fetchImpl});
  assert.equal(records.length, 1);
  const [record] = records;
  assert.deepEqual([record.title, record.organizer, record.submissionStart, record.submissionEnd], ["Chess & Code", "Chess Club", "2026-11-09", "2026-12-18T21:45:00+05:30"]);
  assert.deepEqual(record.tracks, ["Track 1: Lightweight", "Track 2: Open"]);
  assert.equal(record.prizePool, "Cash prize pool of USD 9,000 across two tracks.");
  assert.equal(record.topPrize, null);
  assert.deepEqual(record.awards, ["Track 1: Lightweight — First place: USD 2,000", "Track 2: Open — First place: USD 3,000 plus credits"]);
});

test("known cancellation and post-contest practice propagate without taking practice dates or interpreting a 404 as a closure", async () => {
  const slugs = ["cancelled", "practice", "missing"];
  const previous = slugs.map(slug => ({id: `old-${slug}`, url: `${crowdBase}/${slug}`, submissionEnd: "2026-10-22", status: "open"}));
  const {fetchImpl} = mock(url => {
    if (url === crowdBase) return new Response("", {status: 429});
    if (url.endsWith("/cancelled")) return crowdPage("cancelled", "<p>This challenge has been cancelled.</p>");
    if (url.endsWith("/practice")) return crowdPage("practice", "<p>The competition is now over and the leaderboard is only open for practice.</p><p>Submissions close: 2040-11-20</p>");
  });
  const {records, observations} = await discover({now, fetchImpl, previous});
  assert.deepEqual(records.map(record => [record.id, record.status, record.submissionEnd]), [
    ["old-cancelled", "cancelled", "2026-10-22"], ["old-practice", "ended", "2026-10-22"]
  ]);
  assert.ok(records.every(record => record.lastVerified === now.toISOString() && record.evidence.some(item => item.note.includes("官方状态"))));
  assert.ok(observations.some(item => item.url.endsWith("/missing") && !item.ok && item.detail.includes("404")));
  assert.ok(observations.some(item => item.url === crowdBase && !item.ok && item.detail.includes("429")));
  assert.equal(previous[0].status, "open");
});

test("known former deadlines are closed on a fresh detail read; new expired events are not offered", async () => {
  const slug = "finished-orbit";
  const {fetchImpl} = mock(url => {
    if (url.endsWith("/jams")) return calendar([slot(95, slug)]);
    if (url.endsWith(`/${slug}`)) return itchPage({id: 95, slug, to: "2026-11-22 12:00:00"});
  });
  assert.deepEqual((await discover({now, fetchImpl})).records, []);
  const previous = [{id: "custom-id", url: `${itchBase}/${slug}/results?ref=mail`, submissionEnd: "2026-12-30"}];
  const {records} = await discover({now, fetchImpl, previous});
  assert.equal(records[0].status, "ended");
  assert.equal(records[0].submissionEnd, "2026-11-22T12:00:00Z");
  assert.equal(records[0].id, "custom-id");
});

test("unreadable or changed official sources fail explicitly and cannot refresh stale data", async () => {
  const previous = [{id: "stale", url: `${itchBase}/stale`, lastVerified: "2024-02-02"}];
  const {fetchImpl} = mock(url => url.endsWith("/ListCompetitions") ? {unexpected: []} : "<html><h1>Access denied</h1></html>");
  const {observations, records} = await discover({now, fetchImpl, previous});
  assert.deepEqual(records, []);
  assert.deepEqual(new Set(observations.map(item => item.source)), new Set(["itch.io", "Kaggle", "AIcrowd"]));
  assert.ok(observations.every(item => !item.ok && item.detail && item.url));
  assert.equal(previous[0].lastVerified, "2024-02-02");
});

test("ambiguous or missing evidence stays unknown, including old rounds, practice times, absent currency, conditional cancellation and unknown offsets", () => {
  const dates = submissionDates([
    "Team registration deadline: 2026-11-30", "Round 1 submissions close: 2026-12-10", "Conference: 2027-02-01",
    "Practice submissions close: 2027-10-01", "We will announce the submission deadline on January 4, 2027.",
    "Post-competition practice", "Submissions close 2040-04-01"
  ]);
  assert.deepEqual(dates, {start: null, end: null});
  assert.ok(submissionDates(["Submissions close 2026-12-23", "Submissions close 2026-12-24"]).end.ambiguous);
  assert.equal(readDate("December 4, 2026 at 16:00 local time"), "2026-12-04");
  assert.equal(readDate("2026-02-30"), null);
  assert.equal(readDate("December 1"), null);
  assert.equal(readDate("March 3, 2027 (8 PM GMT-3)"), "2027-03-03T20:00:00-03:00");
  assert.equal(terminalState("Registration closed", ["If the competition is cancelled, updates will follow."]), null);
  assert.equal(terminalState("Arena", ["The public leaderboard is only open for practice. Final submissions open tomorrow."]), null);
  assert.deepEqual(rewards(["First place: a certificate"], {id: "SWAG"}), {awards: ["First place: a certificate"], prizePool: null, topPrize: null});
  assert.deepEqual(rewards(["No cash prizes. Our sponsors provide USD 20,000 in software to all attendees."]), {awards: [], prizePool: null, topPrize: null});
});

test("named jam awards retain individual payouts without counting sponsor credits as the overall prize", () => {
  const result = rewards([
    "Community Choice Award", "$100 to the top entry",
    "Publisher's Choice Award", "$100 each to 3 games",
    "Best use of the theme: $125", "Best physics game: $500 in credits",
    "Free tools", "$100 to each participant"
  ]);
  assert.deepEqual(result, {
    awards: ["Community Choice Award — $100 to the top entry", "Publisher's Choice Award — $100 each to 3 games",
      "Best use of the theme: $125", "Best physics game: $500 in credits"],
    prizePool: null, topPrize: null
  });
});

test("daily exploration reaches AI tracks hidden in ordinary listings within a bounded budget", async () => {
  const entries = Array.from({length: 20}, (_, index) => slot(500 + index, `festival-${index}`, "Autumn festival"));
  const {calls, fetchImpl} = mock(url => {
    if (url.endsWith("/jams")) return calendar(entries);
    const entry = entries.find(item => url.endsWith(item.url));
    if (entry) return itchPage({...entry, slug: entry.url.split("/").at(-1), body: "<p>Submit a playable game.</p><h3>Game AI Track</h3><p>Train a game opponent.</p>"});
  });
  const first = await discover({now, fetchImpl});
  const second = await discover({now: new Date(+now + 86_400_000), fetchImpl});
  assert.equal(first.records.length, 12);
  assert.equal(second.records.length, 12);
  assert.equal(new Set([...first.records, ...second.records].map(item => item.id)).size, 20);
  assert.ok(first.records.every(item => item.tracks.includes("Game AI Track")));
  assert.ok(first.observations.some(item => item.detail.includes("12/20")));
  assert.equal(calls.filter(item => item.url.startsWith(`${itchBase}/`)).length, 24);
});

test("a verified new deadline is passed for a known event whose core AI requirement needs review", async () => {
  const slug = "changing-rules";
  const previous = [{id: "old-id", url: `${itchBase}/${slug}`, summary: "An AI game jam", submissionEnd: "2026-11-10", status: "open"}];
  const {fetchImpl} = mock(url => url.endsWith(`/${slug}`) ? itchPage({id: 333, slug, body: "<p>Make a playable game. AI is optional.</p>"}) : undefined);
  const {records} = await discover({now, previous, fetchImpl});
  assert.equal(records[0].status, "review");
  assert.equal(records[0].submissionEnd, "2026-12-02T18:00:00Z");
  assert.match(records[0].reviewReason, /核心 AI/);
  assert.ok(records[0].evidence.some(item => item.note.includes("待复核")));
});

test("official status and deadline updates supersede a missing submission widget and an older timeline", async () => {
  const oldJam = {id: "custom-jam", url: `${itchBase}/removed-widget`};
  const oldContest = {id: "custom-contest", url: `${kaggleBase}/revised`};
  const {fetchImpl} = mock(url => {
    if (url === oldJam.url) return '<h1 class="jam_title_header"><a href="/jam/removed-widget">Winter Jam</a></h1><div class="jam_content">This jam has been cancelled.</div>';
    if (url.endsWith("/GetCompetition")) return {id: 993, competitionName: "revised", title: "Game Agents"};
    if (url.endsWith("/ListPages")) return {pages: [
      {isPublished: true, name: "Description", content: agentGoal},
      {isPublished: true, name: "Timeline", content: "2026-11-01 - Final Submission Deadline."},
      {isPublished: true, name: "Updates", content: "Final submission deadline extended to 2026-12-24T16:30:00-05:00."}
    ]};
  });
  const {records} = await discover({now, previous: [oldJam, oldContest], fetchImpl});
  assert.equal(records.find(item => item.id === oldJam.id).status, "cancelled");
  const revised = records.find(item => item.id === oldContest.id);
  assert.equal(revised.submissionEnd, "2026-12-24T16:30:00-05:00");
  assert.ok(revised.evidence.some(item => item.note.includes("extended") && item.url === `${oldContest.url}/overview`));
});

test("only the host's current deadline notice refines a matching day to an exact instant", () => {
  const {end} = submissionDates([
    "Final submission deadline: Extended to 8th Feb 2026",
    "Deadline extended to 8 Feb, 2026 23:55 UTC + Guideline for Submission Package.",
    "Registration deadline extended to 25 Feb, 2026 19:00 UTC."
  ]);
  assert.equal(end.value, "2026-02-08T23:55:00Z");
});

test("live official catalogs and detail pages", {skip: process.env.DISCOVERY_LIVE !== "1"}, async context => {
  const previous = [{id: "aicrowd:orak-game-agent-challenge-2025", url: `${crowdBase}/orak-game-agent-challenge-2025`}];
  const {records, observations} = await discover({previous});
  const failed = observations.filter(item => !item.ok);
  for (const source of ["Kaggle", "itch.io", "AIcrowd"]) {
    const results = observations.filter(item => item.source === source);
    assert.ok(results.some(item => item.ok), `${source} ${results.map(item => item.detail).join(" | ")}`);
  }
  for (const record of records) {
    assert.ok(record.id && record.title && URL.canParse(record.url) && record.evidence.length);
    assert.ok(record.submissionStart || record.submissionEnd || record.status === "cancelled" || record.status === "ended");
  }
  const archived = records.find(record => record.id === previous[0].id);
  assert.equal(archived?.status, "ended");
  context.diagnostic(JSON.stringify({
    checkedAt: archived.lastVerified, failures: failed.map(item => [item.source, item.url, item.detail]),
    records: records.map(item => [item.title, item.status, item.submissionEnd, item.prizePool])
  }));
});
