export type EvaluatedForecastPoint = {
  horizon: number;
  modelVersion?:string;
  targetDate: string;
  currentPrice: number;
  targetPrice: number;
  actualClose: number;
  low75: number;
  high75: number;
};

export type TrackingMetrics = {
  evaluated: number;
  mae: number | null;
  directionAccuracy: number | null;
  coverage75: number | null;
  latestEvaluatedDate: string | null;
};

export type HorizonTracking = {
  all: TrackingMetrics;
  last30: TrackingMetrics;
  last90: TrackingMetrics;
};

function rounded(value: number, digits: number) {
  return Number(value.toFixed(digits));
}

export function summarizeTracking(points: EvaluatedForecastPoint[]): TrackingMetrics {
  if (!points.length) {
    return {
      evaluated: 0,
      mae: null,
      directionAccuracy: null,
      coverage75: null,
      latestEvaluatedDate: null,
    };
  }

  let absoluteError = 0;
  let correctDirection = 0;
  let directionCount = 0;
  let covered = 0;
  for (const point of points) {
    absoluteError += Math.abs(point.actualClose - point.targetPrice) / Math.max(1, Math.abs(point.currentPrice)) * 100;
    const forecastChange = point.targetPrice - point.currentPrice;
    const actualChange = point.actualClose - point.currentPrice;
    if(forecastChange!==0 || !point.modelVersion?.startsWith("POLICY-V3.")) {
      directionCount++;
      if(forecastChange * actualChange > 0 || (forecastChange===0 && actualChange===0))correctDirection++;
    }
    if (point.actualClose >= point.low75 && point.actualClose <= point.high75) covered += 1;
  }

  return {
    evaluated: points.length,
    mae: rounded(absoluteError / points.length, 2),
    directionAccuracy: directionCount ? rounded(correctDirection / directionCount * 100, 1) : null,
    coverage75: rounded(covered / points.length * 100, 1),
    latestEvaluatedDate: points.reduce((latest, point) => point.targetDate > latest ? point.targetDate : latest, points[0].targetDate),
  };
}

export function trackingByHorizon(points: EvaluatedForecastPoint[], horizons = [1, 3, 5, 10, 20, 30]) {
  return Object.fromEntries(horizons.map((horizon) => {
    const matching = points
      .filter((point) => point.horizon === horizon)
      .sort((left, right) => left.targetDate.localeCompare(right.targetDate));
    return [String(horizon), {
      all: summarizeTracking(matching),
      last30: summarizeTracking(matching.slice(-30)),
      last90: summarizeTracking(matching.slice(-90)),
    } satisfies HorizonTracking];
  })) as Record<string, HorizonTracking>;
}
