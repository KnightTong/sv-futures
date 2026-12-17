export type EventCategory = "supply" | "raw_material" | "demand" | "inventory" | "policy" | "logistics" | "energy" | "macro" | "market";
export type EventDirection = "bullish" | "bearish" | "uncertain";
export type EventRiskLevel = "critical" | "high" | "watch" | "info";
export type SourceTier = "official" | "major_media" | "industry" | "other";

export type RawNewsItem = {
  title: string;
  url: string;
  sourceName: string;
  sourceDomain: string;
  publishedAt: string;
  language: string;
};

export type ClassifiedMarketEvent = RawNewsItem & {
  eventKey: string;
  category: EventCategory;
  direction: EventDirection;
  riskLevel: EventRiskLevel;
  riskScore: number;
  confidence: number;
  horizonLabel: string;
  whyItMatters: string;
  reasons: string[];
  matchedTerms: string[];
  sourceTier: SourceTier;
};

type SignalRule = {
  category: EventCategory;
  terms: string[];
  direction: EventDirection;
  severity: number;
  reason: string;
};

const aluminumTerms = [
  "电解铝", "氧化铝", "铝土矿", "沪铝", "铝锭", "再生铝", "铝材", "铝价", "铝业", "铝厂", "铝冶炼", "铝库存", "铝",
  "aluminium", "aluminum", "alumina", "bauxite",
];

const rules: SignalRule[] = [
  { category: "supply", direction: "bullish", severity: 96, terms: ["停产", "关停", "减产", "限产", "产能退出", "供应中断", "供应收紧", "供给扰动", "force majeure", "shutdown", "shut down", "closure", "production cut", "curtailment", "supply disruption"], reason: "出现停产、减产或供应中断信号" },
  { category: "supply", direction: "bullish", severity: 88, terms: ["罢工", "事故", "爆炸", "洪水", "洪灾", "制裁", "禁运", "strike", "accident", "explosion", "flood", "sanction", "embargo"], reason: "突发事件可能压缩可交付供应" },
  { category: "supply", direction: "bearish", severity: 82, terms: ["复产", "重启", "投产", "试生产", "试运行", "送电焙烧", "扩产", "新增产能", "产能释放", "产量增加", "产量上升", "产量创纪录", "产量创新高", "产量创历史新高", "供给修复", "restart", "resume production", "ramp-up", "ramp up", "expansion", "new capacity", "output rises", "record output"], reason: "复产、扩产或增产可能增加供应" },
  { category: "raw_material", direction: "bullish", severity: 92, terms: ["铝土矿禁令", "铝土矿出口禁令", "矿山停产", "氧化铝减产", "氧化铝停产", "bauxite ban", "mine shutdown", "alumina cut", "refinery shutdown"], reason: "上游原料供应收紧可能抬升冶炼成本" },
  { category: "raw_material", direction: "bullish", severity: 72, terms: ["氧化铝涨价", "氧化铝价格上涨", "原料短缺", "alumina price rises", "raw material shortage"], reason: "原料价格或可得性正在恶化" },
  { category: "raw_material", direction: "bearish", severity: 68, terms: ["氧化铝价格下跌", "原料价格下跌", "alumina price falls", "bauxite supply rises"], reason: "原料成本下降可能减轻铝价的成本支撑" },
  { category: "demand", direction: "bullish", severity: 76, terms: ["需求增长", "需求回升", "订单增长", "消费回暖", "汽车销量增长", "光伏装机增长", "基建刺激", "demand growth", "demand rises", "orders rebound", "sales growth", "infrastructure stimulus"], reason: "终端需求或订单改善" },
  { category: "demand", direction: "bearish", severity: 78, terms: ["需求下滑", "需求疲软", "订单下降", "消费放缓", "地产下滑", "汽车销量下降", "demand falls", "weak demand", "orders decline", "consumption slows", "property slump"], reason: "终端需求出现走弱信号" },
  { category: "inventory", direction: "bullish", severity: 78, terms: ["去库存", "库存去化", "库存下降", "库存减少", "库存周减", "周减", "仓单下降", "stocks fall", "inventory falls", "inventory drops", "destocking", "warrant stocks fall"], reason: "显性库存下降通常意味着现货更趋紧张" },
  { category: "inventory", direction: "bearish", severity: 78, terms: ["累库存", "库存累积", "库存上升", "库存增加", "库存周增", "周增", "仓单上升", "stocks rise", "inventory rises", "inventory builds", "stock build", "warrant stocks rise"], reason: "显性库存上升可能反映供应宽松或需求不足" },
  { category: "policy", direction: "bullish", severity: 84, terms: ["出口禁令", "产能上限", "能耗双控", "碳排放限制", "提高关税", "加征关税", "export ban", "capacity cap", "emission limit", "tariff increase", "raises tariff"], reason: "政策可能限制供应或提高跨境成本" },
  { category: "policy", direction: "bearish", severity: 70, terms: ["取消关税", "下调关税", "放松产能", "remove tariff", "tariff cut", "eases capacity restrictions"], reason: "政策放松可能改善供应可得性" },
  { category: "policy", direction: "uncertain", severity: 62, terms: ["政策", "关税", "监管", "调查", "听证会", "policy", "tariff", "regulation", "probe", "investigation", "hearing"], reason: "政策事件方向尚不明确，需要等待执行细节" },
  { category: "logistics", direction: "bullish", severity: 88, terms: ["港口关闭", "航运中断", "铁路中断", "封锁港口", "运费飙升", "port closure", "shipping disruption", "rail disruption", "port blockade", "freight surge"], reason: "物流受阻可能延迟原料或金属交付" },
  { category: "logistics", direction: "bearish", severity: 64, terms: ["港口恢复", "运输恢复", "航道重开", "port reopens", "transport resumes", "shipping resumes"], reason: "物流恢复有助于缓解交付紧张" },
  { category: "energy", direction: "bullish", severity: 90, terms: ["限电", "停电", "电力短缺", "电价上涨", "能源危机", "power rationing", "power outage", "power shortage", "electricity price rises", "energy crisis"], reason: "电解铝高度耗电，电力扰动可能影响产量和成本" },
  { category: "energy", direction: "bearish", severity: 64, terms: ["电力恢复", "电价下跌", "power restored", "electricity price falls"], reason: "电力恢复或成本下降可能改善冶炼供应" },
  { category: "macro", direction: "bullish", severity: 66, terms: ["降息", "美元走弱", "刺激计划", "rate cut", "dollar weakens", "stimulus package"], reason: "宏观流动性或风险偏好可能改善" },
  { category: "macro", direction: "bearish", severity: 72, terms: ["加息", "美元走强", "经济衰退", "制造业收缩", "rate hike", "dollar strengthens", "recession", "manufacturing contraction"], reason: "宏观压力可能抑制需求和风险偏好" },
  { category: "market", direction: "uncertain", severity: 48, terms: ["价格", "期货", "现货", "升水", "贴水", "price", "futures", "premium", "discount"], reason: "市场价格或基差信息发生变化" },
];

const categoryLabels: Record<EventCategory, string> = {
  supply: "供应",
  raw_material: "原材料",
  demand: "需求",
  inventory: "库存",
  policy: "政策",
  logistics: "物流",
  energy: "能源",
  macro: "宏观",
  market: "市场",
};

function normalizedText(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ").trim();
}

function includesTerm(text: string, term: string) {
  const normalized = normalizedText(term);
  if (/^[a-z0-9 -]+$/.test(normalized)) {
    const pattern = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    return new RegExp(`(?:^|[^a-z0-9])${pattern}(?:$|[^a-z0-9])`, "i").test(text);
  }
  return text.includes(normalized);
}

function stableHash(value: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function cleanTitleForKey(title: string) {
  return normalizedText(title).replace(/[\p{P}\p{S}\s]+/gu, "").slice(0, 180);
}

function sourceTier(item: RawNewsItem): { tier: SourceTier; score: number; label: string } {
  const source = normalizedText(`${item.sourceDomain} ${item.sourceName}`);
  if (/(\.gov\b|gov\.cn|shfe\.com|lme\.com|international-aluminium|worldbank|imf\.org|国家统计局|海关总署|发改委|工信部|上海期货交易所|伦敦金属交易所|中国铝业|alcoa|rio tinto|hydro\.com|rusal)/i.test(source)) {
    return { tier: "official", score: 96, label: "官方或企业一手来源" };
  }
  if (/(reuters|bloomberg|financial times|wsj|wall street journal|cnbc|associated press|xinhua|新华社|第一财经|财联社|新浪财经|sina\.com\.cn|上海证券报|证券时报|中国证券报)/i.test(source)) {
    return { tier: "major_media", score: 86, label: "主流媒体来源" };
  }
  if (/(metal|mining|mysteel|smm|fastmarkets|argus|cru|benchmark mineral|安泰科|有色网|世铝网|中国有色金属报|ccmn\.cn|cnal\.com|cnmn\.com\.cn|我的钢铁)/i.test(source)) {
    return { tier: "industry", score: 74, label: "行业信息来源" };
  }
  return { tier: "other", score: 55, label: "其他公开来源，需交叉核验" };
}

function exposureScore(text: string) {
  if (["电解铝", "铝冶炼", "aluminium smelter", "aluminum smelter"].some((term) => includesTerm(text, term))) return 98;
  if (["氧化铝", "铝土矿", "alumina", "bauxite"].some((term) => includesTerm(text, term))) return 90;
  if (["沪铝", "铝锭", "铝库存", "铝价"].some((term) => includesTerm(text, term))) return 86;
  return 72;
}

function isDedicatedAluminumSource(item: RawNewsItem) {
  const source = normalizedText(`${item.sourceDomain} ${item.sourceName}`);
  return /(international-aluminium|alu\.ccmn\.cn|news\.cnal\.com|cnmn\.com\.cn|国际铝业协会|长江有色金属网|世铝网|中国有色网)/i.test(source);
}

function recencyScore(publishedAt: string, now: Date) {
  const timestamp = new Date(publishedAt).getTime();
  if (!Number.isFinite(timestamp)) return 45;
  const hours = Math.max(0, (now.getTime() - timestamp) / 3_600_000);
  if (hours <= 6) return 100;
  if (hours <= 24) return 92;
  if (hours <= 48) return 78;
  if (hours <= 72) return 65;
  if (hours <= 168) return 48;
  return 30;
}

function horizonFor(category: EventCategory, severity: number) {
  if (category === "inventory") return "1–5个交易日";
  if (category === "logistics" || category === "energy") return severity >= 85 ? "1–10个交易日" : "3–15个交易日";
  if (category === "supply" || category === "raw_material") return severity >= 85 ? "1–15个交易日" : "3–20个交易日";
  if (category === "policy") return "5–30个交易日";
  if (category === "demand") return "10–30个交易日";
  if (category === "macro") return "1–10个交易日";
  return "1–5个交易日";
}

function impactExplanation(category: EventCategory, direction: EventDirection) {
  if (direction === "uncertain") return `这条信息与${categoryLabels[category]}有关，但仅凭标题还不能确认价格方向；应等待数量、范围和执行时间等一手细节。`;
  const bullish = direction === "bullish";
  const explanations: Record<EventCategory, [string, string]> = {
    supply: ["可能压缩可交付供应；若影响持续，现货和近月合约通常会先感受到上行压力。", "可能增加可交付供应；若需求没有同步增长，铝价可能承受下行压力。"],
    raw_material: ["可能抬升氧化铝或铝土矿成本并限制冶炼产量，为铝价带来上行压力。", "可能缓解冶炼成本或原料紧张，对铝价的成本支撑有所减弱。"],
    demand: ["下游订单和消费改善会提高金属消耗，可能带来上行压力。", "终端消费走弱会降低补库意愿，可能带来下行压力。"],
    inventory: ["库存下降通常意味着可立即交付的金属变少，短期价格更容易偏强。", "库存增加通常意味着供应宽松或需求不足，短期价格更容易偏弱。"],
    policy: ["政策可能限制供应、提高进口成本或刺激需求，具体强度取决于落地范围。", "政策放松可能改善供应或降低成本，具体强度取决于执行细节。"],
    logistics: ["运输或港口受阻会推迟交付，短期可能加剧区域性供应紧张。", "物流恢复会改善交付效率，区域性紧张可能缓解。"],
    energy: ["电解铝耗电量大，电力短缺或涨价可能同时影响产量与成本。", "电力恢复或降价有利于冶炼生产，供应压力可能缓解。"],
    macro: ["流动性或风险偏好改善可能推高有色金属估值，但传导并非一一对应。", "宏观需求或风险偏好转弱可能压制有色金属，但仍需结合基本面确认。"],
    market: ["市场结构变化可能提示短期偏紧，需要结合库存和现货升贴水确认。", "市场结构变化可能提示短期偏松，需要结合库存和现货升贴水确认。"],
  };
  return explanations[category][bullish ? 0 : 1];
}

export function classifyMarketEvent(item: RawNewsItem, now = new Date()): ClassifiedMarketEvent | null {
  const title = item.title.replace(/\s+/g, " ").trim();
  const text = normalizedText(title);
  const titleHasAluminum = aluminumTerms.some((term) => includesTerm(text, term));
  const dedicatedSource = isDedicatedAluminumSource(item);
  const explicitlyAboutAnotherMetal = ["铜", "镍", "锡", "锌", "铅", "黄金", "白银", "锂", "copper", "nickel", "tin", "zinc", "lead", "gold", "silver", "lithium"]
    .some((term) => includesTerm(text, term));
  if (!title || title.length < 6 || (!titleHasAluminum && (!dedicatedSource || explicitlyAboutAnotherMetal))) return null;

  const matches = rules.flatMap((rule) => {
    const terms = rule.terms.filter((term) => includesTerm(text, term));
    return terms.length ? [{ rule, terms }] : [];
  });
  const primary = [...matches].sort((left, right) => right.rule.severity - left.rule.severity)[0];
  const category = primary?.rule.category ?? "market";
  const categoryMatches = matches.filter((match) => match.rule.category === category);
  const directionalScore = categoryMatches.reduce((score, match) => score + (match.rule.direction === "bullish" ? match.rule.severity : match.rule.direction === "bearish" ? -match.rule.severity : 0), 0);
  const direction: EventDirection = Math.abs(directionalScore) < 20 ? "uncertain" : directionalScore > 0 ? "bullish" : "bearish";
  const severity = primary?.rule.severity ?? 44;
  const source = sourceTier(item);
  const recency = recencyScore(item.publishedAt, now);
  const exposure = exposureScore(text);
  const weightedRisk = Math.round(source.score * 0.35 + severity * 0.35 + exposure * 0.15 + recency * 0.15);
  const riskScore = !primary || category === "market" ? Math.min(49, weightedRisk) : direction === "uncertain" && severity < 65 ? Math.min(64, weightedRisk) : weightedRisk;
  const evidenceStrength = Math.min(100, 44 + matches.length * 12 + (primary ? 10 : 0));
  const confidence = Math.round(source.score * 0.5 + evidenceStrength * 0.3 + (direction === "uncertain" ? 45 : 86) * 0.2);
  const riskLevel: EventRiskLevel = riskScore >= 80 ? "critical" : riskScore >= 65 ? "high" : riskScore >= 50 ? "watch" : "info";
  const matchedTerms = [...new Set(matches.flatMap((match) => match.terms))].slice(0, 8);
  const reasons = [source.label, ...new Set(matches.map((match) => match.rule.reason))].slice(0, 5);
  if (!primary) reasons.push(titleHasAluminum
    ? "标题提到铝产业，但缺少可明确量化的事件词"
    : "来自铝行业专属频道，标题暂未给出明确的供需或政策影响词");
  const whyItMatters = !primary && dedicatedSource && !titleHasAluminum
    ? "这是一条来自铝行业专属频道的公开信息，但标题没有给出足够的供需、库存或政策细节；先作为行业背景阅读，不应直接解读为价格信号。"
    : impactExplanation(category, direction);

  return {
    ...item,
    title,
    eventKey: stableHash(cleanTitleForKey(title)),
    category,
    direction,
    riskLevel,
    riskScore,
    confidence,
    horizonLabel: horizonFor(category, severity),
    whyItMatters,
    reasons,
    matchedTerms,
    sourceTier: source.tier,
  };
}

export function classifyAndDedupe(items: RawNewsItem[], now = new Date()) {
  const deduped = new Map<string, ClassifiedMarketEvent>();
  for (const item of items) {
    const event = classifyMarketEvent(item, now);
    if (!event) continue;
    const existing = deduped.get(event.eventKey);
    if (!existing || event.riskScore > existing.riskScore || new Date(event.publishedAt) > new Date(existing.publishedAt)) deduped.set(event.eventKey, event);
  }
  return [...deduped.values()].sort((left, right) => new Date(right.publishedAt).getTime() - new Date(left.publishedAt).getTime());
}

export const EVENT_CATEGORY_LABELS = categoryLabels;
