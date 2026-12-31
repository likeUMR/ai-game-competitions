const ai = /\b(?:AI|artificial intelligence|machine learning|reinforcement learning|LLMs?|language models?|neural networks?|generative models?|bots?|agents?)\b/i;
const game = /\b(?:games?|gameplay|gaming|game[- ]playing|NPCs?|chess|poker|checkers|RPGs?|RTS|turn-based duel|platformer)\b|游戏/i;
const gameGoal = /\b(?:build|make|create|develop|design|submit|ship|play|master|win|control|generate|balance|compete in|learn to play)(?:s|ing)?\b.{0,110}\b(?:games?|gameplay|chess|poker|checkers|NPCs?|platformer|RPGs?)\b|\b(?:playable (?:in|game|prototype)|game jam|game development|game AI research)\b/i;
const gameAgent = /\b(?:build|train|design|submit|program|develop|create|implement|write|evaluate|control|improve|test|developing)\b.{0,110}\b(?:agents?|bots?|game AI|AI (?:players?|opponents?|controllers?)|language models?|LLMs?)\b.{0,110}\b(?:plays?|games?|chess|poker|checkers|RPGs?|competes?|gameplay|NPCs?)\b|\b(?:agents?|bots?)\s+(?:that |to |must |will |can )(?:can |learn to )?play(?:s)?\b.{0,45}\b(?:games?|chess|poker|checkers)\b/i;
const mandate = /\b(?:must|required to|have to|need to)\s+(?:be (?:heavily |primarily )?AI[- ]assisted|(?:use|integrate|incorporate|implement|train|build (?:with|using)|include)\s+(?:(?:at least one|some|an?|generative|in-game|your own|trained|autonomous)\s+){0,3}(?:AI|LLMs?|machine learning|artificial intelligence|reinforcement learning|language models?))\b|\b(?:AI(?: use| usage| tools?)?|artificial intelligence)\s+(?:is |are )?(?:mandatory|required|must be (?:used|part))\b|\b(?:majority of the game.{0,35}AI[- ]generated|AI jam,? so yes)\b/i;
const makingWithAI = /\b(?:build|make|create|develop|making|building|creating|developing)\b.{0,60}\b(?:games?|gameplay)\b.{0,30}\b(?:with|using|powered by)\s+(?:generative |an? |free )?(?:AI|LLMs?|artificial intelligence)\b|\buse (?:generative )?AI tools? as part of (?:making|building|creating) your game\b/i;
const aiMission = /\b(?:goal|focus|built around|spirit of this jam|challenge is|objective)\b.{0,80}\b(?:co-creating|experiment(?:ing)? with|creat(?:e|ing)|building|designing|developing|making)\b.{0,45}\b(?:AI[- ]assisted|AI tools?|generative AI|free AI assistants?|artificial intelligence)\b/i;
const aiPaperwork = /\b(?:AI|artificial intelligence|LLMs?|language models?|machine learning)(?:[-\s]+(?:tools?|use|usage|assistance|generated[-\s]+content))*[-\s]+(?:disclosures?|declarations?|statements?|disclaimers?|attributions?|acknowledgements?|acknowledgments?)\b/gi;
const optional = /\b(?:AI(?: use| usage| assistance| tools?)? (?:is |are )?(?:entirely |completely )?optional|AI(?: use| tools?)? (?:is |are )?not (?:needed|required)|(?:do not|don't|don’t) (?:need|have) to use AI|without (?:using )?AI (?:are |is )?(?:also |equally )?(?:welcome|eligible|accepted)|(?:fully by hand|hand[- ]made) (?:is |are )?(?:also )?(?:welcome|eligible)|use of AI is optional)\b/i;
const weak = /\b(?:for (?:example|instance)|e\.g\.|sponsors?|just an example|if you (?:want|wish)|you (?:may|can|could) (?:also )?use|(?:AI|tools?) (?:is |are )?(?:allowed|permitted|welcome|encouraged)|(?:don't|do not|must not|never|cannot|not to) (?:use|build|make|create|submit)|(?:last|previous) (?:year|jam))\b/i;
const trackLabel = /\b(?:track\s*(?:\d+\s*)?[:–—-]|(?:AI|LLM|intelligence|agents?|games?|gaming|generation)(?:[- ](?:powered|development|assisted|design|based|agent|game|AI)){0,3}\s+(?:track|category|division)\b)|(?:赛道|组别)/i;
const namedTrack = /^(?:[^\p{L}\d]{0,6})track\s+\d+\s*[:—–-]\s*[^.!?]{1,85}$/iu;
const unrelated = /\b(?:video|film|music|business|health|finance|education)\b.{0,30}\b(?:or|and)\b.{0,20}\bgames?\b|\bgames?\b.{0,30}\b(?:or|and)\b.{0,20}\b(?:film|medicine|music videos?|healthcare|finance)\b/i;

export function listingHint(text) {
  return ai.test(text) || /人工智能|生成式|智能体|神经网络|\b(?:PCG|MARL|NPCs?|game[- ]playing)\b/i.test(text);
}

function relevantText(line) {
  return !line.endsWith("?") && !weak.test(line) && !unrelated.test(line) && !optional.test(line) && !prohibitsAI.test(line) &&
    !/\b(?:if (?:you|an entrant|anyone) (?:use|choose|decide)|if (?:AI|such tools) (?:is|are) used|when using AI)\b/i.test(line);
}

function trackHeading(line) {
  return line.length <= 240 && trackLabel.test(line) && !/\b(?:no|not|previous|past|formerly|cancelled|removed|would|could)\b/i.test(line);
}

function taskMentions(pattern, line) {
  return pattern.test(line.replace(aiPaperwork, "paperwork"));
}

const prohibitsAI = /\b(?:no (?:generative )?AI(?: tools?)?(?=[.!,:;]|$)|(?:must|should|may|can)\s+not\s+(?:use|make|create|build|develop)\b.{0,120}\b(?:AI|LLMs?)\b|(?:generative )?AI(?: tools?)? (?:is|are) (?:prohibited|banned|not allowed))/i;
const aiCreation = /^(?:please )?use (?:generative )?AI meaningfully[.!]?$|\b(?:only (?:projects|games|entries) (?:created|made|built) exclusively (?:via|using|with) AI (?:are )?(?:permitted|allowed)|must use any amount of AI|please use AI somewhere in your (?:project|game))\b/i;
const generatedAssets = /\b(?:code|visuals|art|audio|assets|games?) must (?:100% be |be (?:100% |entirely )?)AI[- ]generated[.!]?\s*$/i;
const agentTask = /\b(?:(?:pick|choose) (?:one|a single) AI coding agent\b.{0,65}\b(?:write|build|create) your (?:whole|entire) game|(?:build|train|submit|program) an? (?:AI )?agent\b.{0,100}\branked \d+\s*v(?:s\.?)?\s*\d+ (?:matches|battles|games)|(?:prepar\w+|train\w+) agentic AI to win\b.{0,40}\bgame)\b/i;

export function relevance(lines) {
  const sentences = lines.flatMap(line => line.split(/(?<=[.!?])\s+(?=[A-Z“"‘'])/)).filter(Boolean);
  const credible = sentences.filter(relevantText);
  const gameBrief = credible.find(line => gameGoal.test(line)) ??
    credible.find(line => /\b(?:your game|games are judged|entries must be (?:free and )?playable)\b/i.test(line));
  const firstTrack = lines.findIndex(trackHeading);
  const introduction = firstTrack < 0 ? lines : lines.slice(0, firstTrack);
  const globalGame = introduction.find(line => relevantText(line) && /\b(?:game jam|every (?:game|entry).{0,40}playable|your game must|submit a playable game)\b/i.test(line));
  const globalAI = introduction.find(line => relevantText(line) && taskMentions(mandate, line));
  const tracks = [];
  let trackEvidence;
  for (const [index, line] of lines.entries()) {
    if (!trackHeading(line) || !relevantText(line)) continue;
    const next = lines[index + 1] ?? "";
    const context = !trackLabel.test(next) && relevantText(next) ? `${line} ${next}` : line;
    const label = line.split(/\s[—–]\s|:\s+(?=(?:build|make|develop|submit|create|use|train|design)\b)/i)[0].trim();
    const labelAI = taskMentions(ai, label);
    const localAI = labelAI || [mandate, gameAgent, makingWithAI].some(pattern => taskMentions(pattern, context));
    if (!labelAI && !(game.test(label) && (localAI || globalAI))) continue;
    if (!game.test(label) && !gameGoal.test(context) && !globalGame) continue;
    if (/\b(?:allowed|optional|sponsor|example)\b/i.test(label)) continue;
    tracks.push(label);
    trackEvidence ??= {ai: localAI ? context : globalAI, game: gameGoal.test(context) || game.test(label) ? context : globalGame};
  }
  if (trackEvidence) return {...trackEvidence, tracks: [...new Set(tracks)]};
  if (sentences.some(line => optional.test(line) || prohibitsAI.test(line))) return null;
  const listedTracks = [...new Set(lines.filter(line => namedTrack.test(line)))];
  const explicitAgent = credible.find(line => agentTask.test(line));
  if (explicitAgent) return {ai: explicitAgent, game: explicitAgent, tracks: listedTracks};
  const creation = sentences.find(line => (aiCreation.test(line) || (generatedAssets.test(line) && !conditional.test(line))) &&
    relevantText(line.replace(/\bexclusively (?:via|using|with) AI are permitted\b/i, "exclusively via AI")));
  const deliverable = gameBrief ?? credible.find(line => /\bgames? must be submitted\b|\b(?:code|graphics|models) for your game\b/i.test(line));
  if (creation && deliverable) return {ai: creation, game: deliverable, tracks: listedTracks};
  const linked = credible.find(line => taskMentions(gameAgent, line) && game.test(line)) ??
    credible.find(line => taskMentions(makingWithAI, line) && !/\b(?:could|can|maybe|want to|welcome to)\b/i.test(line)) ??
    credible.find(line => taskMentions(/\b(?:chess|poker|games?) as (?:an? )?.{0,30}(?:testbed|benchmark).{0,75}\b(?:language models?|agents?|AI)\b/i, line));
  if (linked) return {ai: linked, game: linked, tracks: listedTracks};
  for (const rule of credible) {
    const tool = /\b(?:games?|entries|submissions?)\s+must be (?:made|built|created|developed)\s+(?:with|using)\s+([A-Za-z][\w-]{2,})\b/i.exec(rule)?.[1];
    if (!tool || !gameBrief) continue;
    const named = new RegExp(`\\b${tool}\\b`, "i");
    const description = credible.find(line => named.test(line) && /\bAI[- ]powered (?:creation|game|platform|tool)|\b(?:AI (?:game (?:creation|development)|game-making) (?:platform|tool))\b/i.test(line));
    if (description) return {ai: description, game: rule, tracks: listedTracks};
  }
  const requirement = credible.find(line => taskMentions(mandate, line)) ?? credible.find(line => taskMentions(aiMission, line));
  if (gameBrief && requirement && (globalGame || game.test(requirement) || (taskMentions(aiMission, requirement) && /this jam/i.test(requirement)))) {
    return {ai: requirement, game: gameBrief, tracks: listedTracks};
  }
  return null;
}

const conditional = /\b(?:if|unless|might|could|may|would|last year|previous (?:jam|competition)|prior edition|registration|sign[- ]ups?)\b/i;

export function terminalState(title, lines) {
  if (/^\s*[\[(]cancel(?:l)?ed[\])]/i.test(title)) return {status: "cancelled", note: title};
  for (const line of lines) {
    if (conditional.test(line)) continue;
    if (/\b(?:this|the|our) (?:jam|competition|challenge|contest|tournament|event) (?:is|was|has been) (?:officially )?cancel(?:l)?ed\b/i.test(line)) return {status: "cancelled", note: line};
  }
  const practice = lines.find(line => !conditional.test(line) && (
    /\b(?:competition|contest|jam|challenge) (?:is|has) (?:now )?(?:over|ended|concluded).{0,100}\b(?:practice|late submissions)\b/i.test(line) ||
    /\b(?:this (?:competition|challenge|contest)|(?:all |new |further )submissions|submissions here)\s+(?:are |is )?(?:now )?(?:(?:only (?:open |available )?for (?:practice|training|late submissions))|(?:for (?:practice|training) only)|practice[- ]only)\b/i.test(line)
  ));
  if (practice) return {status: "ended", note: practice, practice: true};
  const ended = lines.find(line => !conditional.test(line) && /\b(?:this|the|our) (?:jam|competition|challenge|tournament|contest) (?:is (?:now )?(?:over|closed)|has (?:now )?(?:concluded|ended|finished))\b|\b(?:final )?submissions (?:are (?:now )?closed|have closed)\b/i.test(line) && !/\b(?:phase|round|qualifier)\b/i.test(line));
  return ended ? {status: "ended", note: ended} : null;
}

const money = /(?:[$£€¥₹]\s*\d|\b(?:USD|EUR|GBP|JPY|CNY|RMB|CAD|AUD|NZD|CHF|KRW|INR|SGD|HKD|BRL)\s*[\d.,]+|\d[\d,.]*\s*(?:USD|EUR|GBP|JPY|CNY|RMB|dollars?|euros?|pounds?|yuan|credits)\b)/i;
const first = /^(?:[^\p{L}\d]{0,8})(?:(?:overall|joint)\s+)?(?:1st\s+(?:place|prize)|first\s+(?:place|prize)|grand prize|champion)\b/iu;
const rank = /^(?:[^\p{L}\d]{0,8})(?:(?:overall|joint)\s+)?(?:\d+(?:st|nd|rd|th)\s+(?:place|prize)|(?:first|second|third)\s+(?:place|prize)|grand prize|champion)\b/iu;
const currencies = new Set(Intl.supportedValuesOf("currency"));

export function rewards(lines, declared) {
  const awards = [];
  const pools = [];
  const winners = [];
  let scope = "";
  for (const [index, line] of lines.entries()) {
    if (line.length > 380) continue;
    if (trackLabel.test(line) || /^(?:bonus|sponsor|special|community|side) (?:prize|award)/i.test(line)) scope = line;
    if (/^(?:overall|main|competition[- ]wide|overall prizes?)(?: awards?| prizes?)?[:\s]*$/i.test(line)) scope = "";
    const hasMoney = money.test(line);
    if (hasMoney && /\b(?:prize pool|prize purse|total (?:cash )?prizes?|total prize money)\b/i.test(line) && !/\b(?:if|target|seeking|hope to)\b/i.test(line)) {
      if (!scope && !/\b(?:track|bonus|sponsor[- ]specific)\b/i.test(line.replace(/\bacross (?:all|\w+) tracks\b/i, ""))) pools.push(line);
    }
    if (/^(?:bonus|sponsor|special|community|side) (?:prizes?|awards?)\b/i.test(line) && hasMoney) awards.push(line);
    // A named award can have its own payout on the next line. Keep it out of overall totals.
    const heading = lines[index - 1];
    if (heading && heading.length <= 100 && /\saward:?$/i.test(heading) &&
        /^[$£€¥₹]\s*[\d,.]+\s+(?:each\s+)?to\b/i.test(line)) {
      awards.push(`${heading} — ${line}`);
    }
    if (/^best\s+[^:]{1,80}:/i.test(line) && hasMoney) awards.push(line);
    if (rank.test(line)) {
      const award = scope ? `${scope} — ${line}` : line;
      awards.push(award);
      if (first.test(line) && hasMoney && (!scope || /\boverall\b/i.test(line))) winners.push(line);
    }
  }
  const distinctPools = [...new Set(pools)];
  const distinctWinners = [...new Set(winners)];
  let pool = distinctPools.length === 1 ? distinctPools[0] : null;
  if (!pool && !distinctPools.length && currencies.has(declared?.id) && Number.isFinite(declared.quantity) && declared.quantity > 0) {
    pool = `${declared.id} ${declared.quantity.toLocaleString("en-US")}${declared.clarification ? ` (${declared.clarification})` : ""}`;
  }
  if (declared?.clarification && !awards.includes(declared.clarification)) awards.push(declared.clarification);
  return {awards: [...new Set(awards)].slice(0, 16), prizePool: pool, topPrize: distinctWinners.length === 1 ? distinctWinners[0] : null};
}
