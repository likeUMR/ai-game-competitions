const fields = ["prizePool", "topPrize"];
const labels = {
  prizePool: /奖[金品]总[值额]|总奖[金品池]|奖金?池|奖金合计|全赛(?:现金|人民币)|\b(?:prize (?:pool|purse)|total (?:cash |prize )?(?:prizes?|money|value))\b/i,
  topPrize: /一等奖|第一名|冠军|最高单项|\b(?:(?:1st|first) (?:place|prize)|grand prize|champion|top prize)\b/i
};
const secondary = /报名费|参赛费|入场费|上届|往届|亚军|季军|[二三]等奖|第[二三2345]名|入围奖|(?:现金|奖[金品])(?:分项|明细)|\b(?:entry fee|registration fee|last year|runner[- ]up|(?:2nd|3rd|second|third) (?:place|prize))\b/i;
const subtotal = /^\s*总值|总额|合计|总计/u;
const perWinner = /每[名人队组位]|\b(?:per (?:team|winner)|each winner)\b/i;
const undisclosed = /未(?:公布|公开|披露|标价|定价|确定|单列)|待(?:定|公布)|不详|\b(?:TBD|TBA|undisclosed|not (?:disclosed|announced))\b/i;
const unclearCurrency = /币种\s*(?:未(?:注明|说明|公布)|不[明详]|待[定确])|\bcurrency (?:unknown|unspecified|TBD)\b/i;
const detail = /其中|另(?:有|加|设|赠|送|附)|\b(?:including|plus)\b/i;
const clauses = /(?:[^;。、\n,.]|[,.](?=\d))+/gu;

const names = new Map(Object.entries({
  CNY: ["人民币", "元人民币", "元", "RMB", "CN¥", "YUAN"],
  USD: ["美元", "美金", "US$", "US DOLLARS", "US DOLLAR"],
  EUR: ["欧元", "€", "EUROS", "EURO"], GBP: ["英镑", "£", "POUNDS", "POUND"],
  JPY: ["日元", "日圆", "JP¥", "YEN"], HKD: ["港元", "港币", "HK$"],
  CAD: ["加元", "加币", "CA$", "C$"], AUD: ["澳元", "澳币", "AU$", "A$"],
  NZD: ["新西兰元", "NZ$"], SGD: ["新加坡元", "S$"], TWD: ["新台币", "NT$"],
  INR: ["印度卢比", "₹"], KRW: ["韩元", "₩"], BRL: ["R$"],
  "$": ["$"], "¥": ["¥"]
}).flatMap(([code, aliases]) => aliases.map(alias => [alias, code])));
const codes = new Set([...Intl.supportedValuesOf("currency"), "USDC", "USDT", "BTC", "ETH"]);
const symbols = {"$": ["USD", "CAD", "AUD", "HKD", "NZD", "SGD", "TWD", "USDC", "USDT"], "¥": ["CNY", "JPY"]};
const literals = [...names.keys()].sort((left, right) => right.length - left.length)
  .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const unit = `(?<![a-z_])(${literals.join("|")}|[a-z]+)(?![a-z_])`;
const prefix = new RegExp(`${unit}\\s*$`, "iu");
const suffix = new RegExp(`^\\s*${unit}`, "iu");

const powers = {千: 3, 万: 4, 萬: 4, 亿: 8, 億: 8, k: 3, thousand: 3, m: 6, million: 6, b: 9, billion: 9};
const numbers = /(\d+(?:[,.]\d+)*)(?:\s*(千|万|萬|亿|億|(?:thousand|million|billion|[kmb])(?![a-z])))?/giu;
const validNumber = /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/u;
const rangeJoin = /^\s*(?:[-~–—/至到或]|to|and|or)\s*$/iu;

function currencyAt(text, pattern, rates) {
  const match = pattern.exec(text);
  if (!match) return null;
  const name = match[1].toUpperCase();
  const code = names.get(name) ?? name;
  return names.has(name) || codes.has(code) || rates.has(code) ? {code, length: match[0].length} : null;
}

function currencyOf(left, right) {
  if (!left || !right || left === right) return left ?? right;
  if (symbols[left]?.includes(right)) return right;
  if (symbols[right]?.includes(left)) return left;
  return null;
}

function readClause(text, offset, rates, isolated = false) {
  const tokens = [...text.matchAll(numbers)].map(match => {
    const start = match.index;
    const end = start + match[0].length;
    const left = currencyAt(text.slice(0, start), prefix, rates);
    const right = currencyAt(text.slice(end), suffix, rates);
    const unitStart = start - (left?.length ?? 0);
    const unitEnd = end + (right?.length ?? 0);
    const before = text.slice(0, unitStart);
    const after = text.slice(unitEnd);
    const bare = (!before.trim() || /(?:奖金池?|奖池|冠军|第一名|prize(?: pool)?|place)\s*[:为]?\s*$/i.test(before)) &&
      /^[\s·]*(?:现金|cash)?[\s·]*$/i.test(after);
    let currency = currencyOf(left?.code, right?.code);
    const leadingChoice = /(?:\/|或|\bor)\s*$/iu.exec(before);
    const trailingChoice = /^\s*(?:\/|或|or\b)\s*/iu.exec(after);
    if ((leadingChoice && currencyAt(before.slice(0, leadingChoice.index), prefix, rates)) ||
        (trailingChoice && currencyAt(after.slice(trailingChoice[0].length), suffix, rates))) currency = null;
    return {start, end, unitStart, unitEnd, currency, money: left || right || bare,
      digits: match[1], power: powers[match[2]?.toLowerCase()] ?? 0};
  });
  const amounts = tokens.filter(token => token.money);
  if (amounts.length !== 1) return null;
  const amount = amounts[0];
  const lead = text.slice(0, amount.unitStart).trim();
  if (!validNumber.test(amount.digits) || undisclosed.test(lead)) return null;
  if (isolated && (!/^(?:价值|标价|零售价|worth|valued at)?$/i.test(lead) ||
      !/^(?:现金|税前现金|cash)?$/i.test(text.slice(amount.unitEnd).trim()))) return null;
  const index = tokens.indexOf(amount);
  const previous = tokens[index - 1];
  const next = tokens[index + 1];
  if ((previous && rangeJoin.test(text.slice(previous.unitEnd, amount.unitStart))) ||
      (next && rangeJoin.test(text.slice(amount.unitEnd, next.unitStart)))) return null;
  return {start: offset + amount.start, end: offset + amount.end, unitEnd: offset + amount.unitEnd,
    digits: amount.digits.replaceAll(",", ""), power: amount.power, currency: amount.currency};
}

function bracketAmount(text, offset, field, rates) {
  const match = /^([^()]*)\(([^()]*)\)\s*$/du.exec(text);
  if (!match) return null;
  const label = match[1].trim();
  if ((label && !labels[field].test(label)) || undisclosed.test(label) || /\d/u.test(label.replace(labels[field], ""))) return null;
  return readClause(match[2], offset + match.indices[2][0], rates, true);
}

function mainAmount(value, field, rates) {
  if (value === 0) value = "0";
  if (typeof value !== "string") return null;
  const normalized = value.replace(/[！-～￥]/gu, char => char.normalize("NFKC"));
  const headline = normalized.replace(/\([^()]*\)/gu, note => "·".repeat(note.length)).split(detail, 1)[0];
  const other = field === "prizePool" ? labels.topPrize : labels.prizePool;
  let first = true;
  let fallback = null;
  for (const match of headline.matchAll(clauses)) {
    const text = match[0];
    if (!text.trim()) continue;
    const leading = first;
    first = false;
    const labelled = labels[field].test(text);
    const sum = field === "prizePool" && subtotal.test(text);
    if (sum && !labelled && fallback) continue;
    if (!labelled && !sum && (other.test(text) || secondary.test(text) || (field === "prizePool" && perWinner.test(text)))) continue;
    const source = normalized.slice(match.index, match.index + text.length);
    const amount = readClause(text, match.index, rates) ?? bracketAmount(source, match.index, field, rates);
    if (amount && unclearCurrency.test(source)) amount.currency = null;
    if (labelled || sum || (leading && undisclosed.test(text))) return amount;
    if (leading) fallback = amount;
    else if (amount) fallback = null;
  }
  return fallback;
}

function fraction(value, power = 0) {
  const [mantissa, exponent = "0"] = String(value).toLowerCase().split("e");
  const [whole, decimals = ""] = mantissa.split(".");
  const digits = BigInt(whole + decimals);
  const shift = power + Number(exponent) - decimals.length;
  return shift < 0 ? [digits, 10n ** BigInt(-shift)] : [digits * 10n ** BigInt(shift), 1n];
}

function euroValue(amount, companion, rates) {
  const [numerator, denominator] = fraction(amount.digits, amount.power);
  if (!numerator) return [0n, 1n];
  const currency = symbols[amount.currency]?.includes(companion?.currency) ? companion.currency : amount.currency;
  const rate = rates.get(currency);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const [rateNumerator, rateDenominator] = fraction(rate);
  return [numerator * rateDenominator, denominator * rateNumerator];
}

function descending(left, right) {
  const [leftNumerator, leftDenominator] = left.value;
  const [rightNumerator, rightDenominator] = right.value;
  return Number(rightNumerator * leftDenominator - leftNumerator * rightDenominator);
}

export function rankedPrizes(records, unitsPerEuro) {
  const rates = new Map(unitsPerEuro instanceof Map ? unitsPerEuro : Object.entries(unitsPerEuro ?? {}));
  rates.set("EUR", 1);
  const result = new Map();
  for (const record of records) {
    const row = {prizePool: mainAmount(record.prizePool, "prizePool", rates), topPrize: mainAmount(record.topPrize, "topPrize", rates)};
    for (const field of fields) {
      if (row[field]) row[field].value = euroValue(row[field], row[field === "prizePool" ? "topPrize" : "prizePool"], rates);
    }
    result.set(record.id, row);
  }
  for (const field of fields) {
    const comparable = [...result.values()].map(row => row[field]).filter(amount => amount?.value).sort(descending);
    for (const [index, amount] of comparable.entries()) {
      const previous = comparable[index - 1];
      amount.rank = previous && descending(previous, amount) === 0 ? previous.rank : index + 1;
    }
    for (const row of result.values()) {
      if (!row[field]) continue;
      const {start, end, unitEnd, rank = null} = row[field];
      row[field] = {start, end, unitEnd, rank, total: comparable.length};
    }
  }
  return result;
}
