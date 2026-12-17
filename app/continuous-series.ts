export type MarketContractRow = {
  tradeDate: string;
  contract: string;
  previousSettlement: number;
  open: number;
  high: number;
  low: number;
  close: number;
  settlement: number;
  volume: number;
  openInterest: number;
  turnover: number;
  sourceUrl: string;
  source: "SHFE" | "SINA";
};

export type ContinuousSeriesRow = MarketContractRow & {
  modelClose: number;
  adjustment: number;
  selectionMethod: "VENDOR_CONTINUOUS" | "VENDOR_FALLBACK" | "OFFICIAL_DOMINANT";
  qualityStatus: "unaligned" | "vendor_match" | "unverified" | "official_only" | "verified" | "warning" | "critical";
  secondaryClose?: number;
  sourceGapPct?: number;
};

export type RollEvent = {
  tradeDate: string;
  fromContract: string;
  toContract: string;
  gap: number;
  cumulativeAdjustment: number;
  confirmationDays: number;
};

export type SeriesQualityEvent = {
  tradeDate: string;
  eventType: "source_gap";
  severity: "warning" | "critical";
  primarySource: string;
  secondarySource: string;
  primaryValue: number;
  secondaryValue: number;
  deviationPct: number;
  message: string;
};

type Anchor = {
  contract?: string | null;
  adjustment?: number | null;
};

function contractRank(contract: string) {
  const match = contract.match(/(\d{4})$/);
  return match ? Number(match[1]) : 0;
}

function byDominance(left: MarketContractRow, right: MarketContractRow) {
  return right.volume - left.volume || right.openInterest - left.openInterest || contractRank(right.contract) - contractRank(left.contract);
}

export function validateMarketRow(row: MarketContractRow) {
  const issues: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.tradeDate)) issues.push("交易日期格式无效");
  if (![row.open, row.high, row.low, row.close, row.settlement].every((value) => Number.isFinite(value) && value > 0)) issues.push("价格字段包含无效值");
  if (row.low > Math.min(row.open, row.close) || row.high < Math.max(row.open, row.close) || row.high < row.low) issues.push("OHLC价格关系异常");
  if (row.volume < 0 || row.openInterest < 0) issues.push("成交量或持仓量为负");
  return issues;
}

export function buildContinuousSeries(rows: MarketContractRow[], anchor: Anchor = {}) {
  const days = new Map<string, MarketContractRow[]>();
  for (const row of rows) {
    const list = days.get(row.tradeDate) ?? [];
    list.push(row);
    days.set(row.tradeDate, list);
  }

  let activeContract = anchor.contract && !/^[A-Z]{2}0$/.test(anchor.contract) ? anchor.contract : null;
  let cumulativeAdjustment = Number(anchor.adjustment ?? 0);
  let pendingCandidate: string | null = null;
  let pendingDays = 0;
  let previousOfficial = new Map<string, MarketContractRow>();
  const continuous: ContinuousSeriesRow[] = [];
  const rolls: RollEvent[] = [];
  const qualityEvents: SeriesQualityEvent[] = [];

  for (const tradeDate of [...days.keys()].sort()) {
    const dayRows = days.get(tradeDate) ?? [];
    const vendor = dayRows.find((row) => row.source === "SINA");
    const official = dayRows.filter((row) => row.source === "SHFE" && !/^[A-Z]{2}0$/.test(row.contract)).sort(byDominance);
    let selected: MarketContractRow | undefined;
    let selectionMethod: ContinuousSeriesRow["selectionMethod"];

    if (official.length) {
      const candidate = official[0];
      const activeRow = activeContract ? official.find((row) => row.contract === activeContract) : undefined;
      let shouldSwitch = !activeContract || !activeRow;

      if (activeContract && activeRow && candidate.contract !== activeContract && contractRank(candidate.contract) >= contractRank(activeContract)) {
        const dominates = candidate.volume >= activeRow.volume * 1.05 || candidate.openInterest >= activeRow.openInterest * 1.1;
        if (dominates) {
          if (pendingCandidate === candidate.contract) pendingDays += 1;
          else {
            pendingCandidate = candidate.contract;
            pendingDays = 1;
          }
          shouldSwitch = pendingDays >= 2;
        } else {
          pendingCandidate = null;
          pendingDays = 0;
        }
      } else if (candidate.contract === activeContract) {
        pendingCandidate = null;
        pendingDays = 0;
      }

      if (shouldSwitch) {
        const previousContract = activeContract;
        if (previousContract && previousContract !== candidate.contract) {
          const oldPrevious = previousOfficial.get(previousContract);
          const newPrevious = previousOfficial.get(candidate.contract);
          const oldToday = official.find((row) => row.contract === previousContract);
          const oldReference = oldPrevious?.close ?? oldToday?.close;
          const newReference = newPrevious?.close ?? candidate.close;
          const gap = oldReference ? newReference - oldReference : 0;
          cumulativeAdjustment += gap;
          rolls.push({
            tradeDate,
            fromContract: previousContract,
            toContract: candidate.contract,
            gap,
            cumulativeAdjustment,
            confirmationDays: activeRow ? Math.max(2, pendingDays) : 1,
          });
        }
        activeContract = candidate.contract;
        pendingCandidate = null;
        pendingDays = 0;
      }

      selected = official.find((row) => row.contract === activeContract) ?? candidate;
      activeContract = selected.contract;
      selectionMethod = "OFFICIAL_DOMINANT";
    } else if (vendor) {
      selected = vendor;
      selectionMethod = activeContract ? "VENDOR_FALLBACK" : "VENDOR_CONTINUOUS";
    } else {
      previousOfficial = new Map(official.map((row) => [row.contract, row]));
      continue;
    }

    let qualityStatus: ContinuousSeriesRow["qualityStatus"] = selected.source === "SHFE" ? "official_only" : "unverified";
    let secondaryClose: number | undefined;
    let sourceGapPct: number | undefined;
    if (selected.source === "SHFE" && vendor) {
      secondaryClose = vendor.close;
      sourceGapPct = Math.abs(selected.close - vendor.close) / selected.close * 100;
      qualityStatus = sourceGapPct > 2 ? "critical" : sourceGapPct > 1.2 ? "warning" : "verified";
      if (qualityStatus === "warning" || qualityStatus === "critical") {
        qualityEvents.push({
          tradeDate,
          eventType: "source_gap",
          severity: qualityStatus,
          primarySource: "SHFE",
          secondarySource: "SINA",
          primaryValue: selected.close,
          secondaryValue: vendor.close,
          deviationPct: sourceGapPct,
          message: `上期所主力${selected.contract}与公开${vendor.contract}收盘价偏差${sourceGapPct.toFixed(2)}%`,
        });
      }
    }

    continuous.push({
      ...selected,
      modelClose: selected.close - cumulativeAdjustment,
      adjustment: cumulativeAdjustment,
      selectionMethod,
      qualityStatus,
      secondaryClose,
      sourceGapPct,
    });
    if (official.length) previousOfficial = new Map(official.map((row) => [row.contract, row]));
  }

  return { continuous, rolls, qualityEvents };
}
