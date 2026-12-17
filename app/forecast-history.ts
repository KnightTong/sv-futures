export type HistoricalForecastPoint = {
  horizon: number;
  forecastDate: string;
  targetDate: string;
  targetPrice: number;
  actualClose: number;
  low75: number;
  high75: number;
  modelVersion: string;
};

export type HistoricalForecastComparison = HistoricalForecastPoint & {
  index: number;
  chartActualClose: number;
  difference: number;
  absoluteErrorPct: number;
  covered75: boolean;
};

export function compareHistoricalForecasts(
  forecasts: HistoricalForecastPoint[],
  horizon: number,
  marketRows: Array<{ date: string; close: number }>,
) {
  const marketByDate = new Map(marketRows.map((row, index) => [row.date, { index, close: row.close }]));

  return forecasts
    .filter((point) => point.horizon === horizon)
    .map((point): HistoricalForecastComparison | null => {
      const market = marketByDate.get(point.targetDate);
      if (!market) return null;
      const difference = point.targetPrice - market.close;
      return {
        ...point,
        index: market.index,
        chartActualClose: market.close,
        difference,
        absoluteErrorPct: Math.abs(difference) / Math.max(1, Math.abs(market.close)) * 100,
        covered75: market.close >= point.low75 && market.close <= point.high75,
      };
    })
    .filter((point): point is HistoricalForecastComparison => point !== null)
    .sort((left, right) => left.index - right.index);
}
