import assert from "node:assert/strict";
import test from "node:test";
import {rankedPrizes} from "../lib/prize-ranking.mjs";

const rates = {EUR: 1, USD: 2, CNY: 10};

function expected(text, digits, suffix, rank, total) {
  const start = text.indexOf(digits + suffix);
  assert.notEqual(start, -1, text);
  const end = start + digits.length;
  return {start, end, unitEnd: end + suffix.length, rank, total};
}

test("编辑样文中的总奖品价值、标价权益、现金分项与单一门槛按各栏主金额排名", () => {
  const cases = [
    ["总奖品价值超过 100,000 美元（官网宣传口径，含非现金奖励）；正式规则列名次现金奖合计最高 93,000 美元",
      "每名 15,000 美元现金（大奖）", ["100,000", " 美元", 1], ["15,000", " 美元", 1]],
    ["游戏分部官方列出奖品总值 20,500 美元，五类逐项列明的现金合计 17,500 美元，另有服务及旅行奖",
      "最高单项现金为 2,000 美元，另设 Meshy 年度游戏奖，含最高价值 3,000 美元的不可折现旅行礼包及一年 Meshy 服务",
      ["20,500", " 美元", 2], ["2,000", " 美元", 3]],
    ["全赛人民币 100,000 元现金，含 AI 游戏与 AI 视频两条赛道及全场奖",
      "游戏赛道一等奖 15,000 元。另有赛后社媒运营奖池 20,000 元，个人分配金额未公布", ["100,000", " 元", 3], ["15,000", " 元", 2]],
    ["三个 AI 专项的计划与服务额度合计价值 9,888 美元（2,388＋5,000＋2,500 美元），均为非现金", null, ["9,888", " 美元", 4], null],
    ["人民币 30,000 元税前现金（两个赛道合计）", "每名人民币 6,000 元税前现金（每个赛道一等奖）", ["30,000", " 元", 5], ["6,000", " 元", 4]],
    ["全赛现金人民币 20,000 元（佳作奖各档合计 15,000 元、参与奖池 5,000 元），游戏方向单独金额未公布",
      "全赛一等奖人民币 5,000 元现金，另加纳逗 Pro 3,000 积分和奖杯", ["20,000", " 元", 6], ["5,000", " 元", 5]],
    ["人民币 10,000 元以上的综合奖励，含现金、工具报销、平台资源和实习机会。现金总额未单列",
      "总赛道冠军人民币 1,500 元，另有 GPT Pro 20× 和官方证书", ["10,000", " 元", 7], ["1,500", " 元", 6]],
    ["人民币 10,000 元标称奖励价值（两条路线各 5,000 元，含订阅权益和现金）",
      "主题创作第一名获价值人民币 1,400 元的订阅权益，成熟作品入驻分档奖励单款最高 500 元现金", ["10,000", " 元", 7], ["1,400", " 元", 7]],
    ["$500 USD cash prize pool", "1st place: $150", ["500", " USD", 9], ["150", "", 8]],
    ["0（无现金或实物奖品）", "0（名次仅代表互评结果）", ["0", "", 10], ["0", "", 9]],
    ["250 USDC 稳定币（加密资产奖品，以 USDC 发放）", "150 USDC 稳定币（第一名）", ["250", " USDC", null], ["150", " USDC", null]]
  ];
  const ranked = rankedPrizes(cases.map(([prizePool, topPrize], index) => ({id: index, prizePool, topPrize})), rates);
  for (const [id, [prizePool, topPrize, pool, top]] of cases.entries()) {
    assert.deepEqual(ranked.get(id), {
      prizePool: pool && expected(prizePool, ...pool, 10),
      topPrize: top && expected(topPrize, ...top, 9)
    }, prizePool);
  }
});

test("原文偏移包含数量单位和币种前的间距，保留全角、前缀和说明", () => {
  const records = [
    {id: "wide", prizePool: "🏆 赛事总奖金：人民币 １．２５ 万元以上", topPrize: "1st Place - EUR 1,250.00 per team"},
    {id: "scaled", prizePool: "Up to CAD 2.5k in prizes", topPrize: "冠军奖金 €1.25 thousand"},
    {id: "after", prizePool: "奖池 2,500美元（含硬件）", topPrize: "第 1 名获 1,250.00 EUR"},
    {id: "capped", prizePool: "总奖池为 0.0000125 亿人民币，另有参赛礼包"}
  ].map(record => Object.freeze(record));
  const ranked = rankedPrizes(Object.freeze(records), {...rates, CAD: 2});
  const [wide, scaled, after, capped] = records;
  assert.deepEqual(ranked.get(wide.id), {
    prizePool: expected(wide.prizePool, "１．２５ 万", "元", 1, 4),
    topPrize: expected(wide.topPrize, "1,250.00", "", 1, 3)
  });
  assert.deepEqual(ranked.get(scaled.id), {
    prizePool: expected(scaled.prizePool, "2.5k", "", 1, 4),
    topPrize: expected(scaled.topPrize, "1.25 thousand", "", 1, 3)
  });
  assert.deepEqual(ranked.get(after.id), {
    prizePool: expected(after.prizePool, "2,500", "美元", 1, 4),
    topPrize: expected(after.topPrize, "1,250.00", " EUR", 1, 3)
  });
  assert.deepEqual(ranked.get(capped.id).prizePool, expected(capped.prizePool, "0.0000125 亿", "人民币", 4, 4));
});

test("按传入的每欧元单位数比较，跨币种小数精确并列，两栏各用自己的分母", () => {
  const records = [
    {id: "usd", prizePool: "0.30 USD", topPrize: "USD 0"},
    {id: "eur", prizePool: "EUR 3", topPrize: null},
    {id: "near", prizePool: "EUR 2.9999999999999999", topPrize: "0（仅互评）"},
    {id: "coin", prizePool: "USDC 0.30", topPrize: "150 USDC"}
  ];
  const ranked = rankedPrizes(records, {USD: 0.1, EUR: 1});
  for (const [id, rank] of [["usd", 1], ["eur", 1], ["near", 3], ["coin", null]]) {
    assert.equal(ranked.get(id).prizePool.rank, rank);
    assert.equal(ranked.get(id).prizePool.total, 3);
  }
  assert.deepEqual(ranked.get("usd").topPrize, expected("USD 0", "0", "", 1, 2));
  assert.deepEqual(ranked.get("near").topPrize, expected(records[2].topPrize, "0", "", 1, 2));
  assert.deepEqual(ranked.get("coin").topPrize, expected("150 USDC", "150", " USDC", null, 2));
  const withCoin = rankedPrizes(records, {EUR: 1, USD: 0.1, USDC: 0.2});
  assert.deepEqual(withCoin.get("coin").prizePool, expected("USDC 0.30", "0.30", "", 4, 4));
  assert.deepEqual(withCoin.get("coin").topPrize, expected("150 USDC", "150", " USDC", 1, 3));
});

test("没有主金额时保留空栏，参赛费用、名次、积分与分项不能代替主奖", () => {
  assert.deepEqual(rankedPrizes([], rates), new Map());
  const records = [
    {id: "absent", awards: ["奖杯价值 500 美元"]},
    {id: "blank", prizePool: " \t ", topPrize: null},
    {id: "goods", prizePool: "3 个奖杯、2 年订阅，未披露价值", topPrize: "1st place: 3,000 credits"},
    {id: "zero-count", prizePool: "0 名得主", topPrize: "0 积分"},
    {id: "detail", prizePool: "奖金池未公布（参与奖 500 元）", topPrize: "冠军待定，另有价值 5,000 元的工具包"},
    {id: "fees", prizePool: "总额待定，报名费 USD 30", topPrize: "1st place: trophy; runner-up: USD 150"},
    {id: "tiers", prizePool: "一等奖 1,000 元、二等奖 800 元", topPrize: "总奖池 50,000 美元，个人分配未公布"},
    {id: "components", prizePool: "USD 100 + EUR 250", topPrize: "亚军 600 美元"}
  ];
  const ranked = rankedPrizes(records, rates);
  assert.equal(ranked.size, records.length);
  for (const {id} of records) assert.deepEqual(ranked.get(id), {prizePool: null, topPrize: null}, id);
});

test("已有分项或数量出现在主金额前时，仍取明示总额或冠军金额", () => {
  const record = {
    id: "labels", prizePool: "报名礼包价值 USD 50，两个组别的奖金池合计 2,500 美元",
    topPrize: "亚军 800 元；冠军 1,200 元现金，另有价值 5,000 元的设备"
  };
  const ranked = rankedPrizes([record], rates);
  assert.deepEqual(ranked.get(record.id), {
    prizePool: expected(record.prizePool, "2,500", " 美元", 1, 1),
    topPrize: expected(record.topPrize, "1,200", " 元", 1, 1)
  });
});

test("孤立括号内的主金额和括号后的主金额均沿用原文偏移", () => {
  const bracket = {id: "bracket", prizePool: "奖金池（人民币 800 元）", topPrize: "1st place ($150 USD)"};
  const outside = {id: "outside", prizePool: "总奖池（税前，两个赛道）：人民币 1,000 元", topPrize: "1st place (1 winner): US$180"};
  const hardware = {id: "hardware", topPrize: "冠军获一台主机（价值 300 美元）"};
  const ranked = rankedPrizes([bracket, outside, hardware], rates);
  assert.deepEqual(ranked.get(bracket.id), {
    prizePool: expected(bracket.prizePool, "800", " 元", 2, 2),
    topPrize: expected(bracket.topPrize, "150", " USD", 3, 3)
  });
  assert.deepEqual(ranked.get(outside.id), {
    prizePool: expected(outside.prizePool, "1,000", " 元", 1, 2),
    topPrize: expected(outside.topPrize, "180", "", 2, 3)
  });
  assert.deepEqual(ranked.get(hardware.id).topPrize, expected(hardware.topPrize, "300", " 美元", 1, 3));
});

test("未披露的主金额、括号内的次要分项和并列选项都留空", () => {
  const records = [
    {id: "unknown", prizePool: "奖金池未公布（人民币 800 元）", topPrize: "1st place TBD ($150 USD)"},
    {id: "unpriced", prizePool: "奖金池（参与奖人民币 800 元）", topPrize: "1st place (runner-up $150 USD)"},
    {id: "parts", prizePool: "每名 500 元，现金总额未单列", topPrize: "200 USD、300 EUR"},
    {id: "interval", prizePool: "奖金池 500 至 800 元（600 元）", topPrize: "1st place ($150–$300 USD)"}
  ];
  const ranked = rankedPrizes(records, rates);
  for (const {id} of records) assert.deepEqual(ranked.get(id), {prizePool: null, topPrize: null}, id);
});

test("双端区间和可选金额没有唯一主数，区间后的明细不能代填", () => {
  const values = ["1 至 2 万元", "USD 100–200", "between €100 and €200", "100 元至 200 元，另有礼品",
    "$100 or $200", "1,000–2,000 USD（入围另奖 50 USD）"];
  for (const value of values) {
    assert.deepEqual(rankedPrizes([{id: "range", prizePool: value, topPrize: value}], rates).get("range"),
      {prizePool: null, topPrize: null}, value);
  }
});

test("币种冲突、无参考率与缺币种的主数保留范围，明确零照常参评", () => {
  const records = [
    {id: "conflict", prizePool: "USD 500 EUR", topPrize: "¥500"},
    {id: "missing", prizePool: "2,000 CHF", topPrize: "800"},
    {id: "clear", prizePool: "$900 CAD", topPrize: "¥100 JPY"},
    {id: "free", prizePool: "0 USDC", topPrize: 0}
  ];
  const ranked = rankedPrizes(records, {...rates, CAD: 1.5, JPY: 120});
  const [conflict, missing, clear, free] = records;
  assert.deepEqual(ranked.get(conflict.id), {
    prizePool: expected(conflict.prizePool, "500", " EUR", null, 2),
    topPrize: expected(conflict.topPrize, "500", "", null, 2)
  });
  assert.deepEqual(ranked.get(missing.id), {
    prizePool: expected(missing.prizePool, "2,000", " CHF", null, 2),
    topPrize: expected(missing.topPrize, "800", "", null, 2)
  });
  assert.deepEqual(ranked.get(clear.id), {
    prizePool: expected(clear.prizePool, "900", " CAD", 1, 2),
    topPrize: expected(clear.topPrize, "100", " JPY", 1, 2)
  });
  assert.deepEqual(ranked.get(free.id), {
    prizePool: expected(free.prizePool, "0", " USDC", 2, 2),
    topPrize: expected("0", "0", "", 2, 2)
  });
  assert.deepEqual(rankedPrizes([missing], {}).get(missing.id).prizePool,
    expected(missing.prizePool, "2,000", " CHF", null, 0));
});

test("显式存疑或列出备选币种时保留主数字", () => {
  for (const [text, suffix] of [["奖池 100 元（币种未注明）", " 元"], ["CNY/USD 100", ""], ["100 USD / CAD", " USD"]]) {
    const row = rankedPrizes([{id: "ambiguous", prizePool: text}], {...rates, CAD: 1.5}).get("ambiguous");
    assert.deepEqual(row.prizePool, expected(text, "100", suffix, null, 0), text);
  }
});
