import assert from "node:assert/strict";
import test from "node:test";
import { compareHistoricalForecasts } from "../app/forecast-history.ts";

const marketRows = [
  { date: "2026-07-17", close: 100 },
  { date: "2026-07-20", close: 110 },
  { date: "2026-07-21", close: 105 },
];

const forecasts = [
  {
    horizon: 1,
    forecastDate: "2026-07-17",
    targetDate: "2026-07-20",
    targetPrice: 108,
    actualClose: 110,
    low75: 104,
    high75: 112,
    modelVersion: "ridge-v2",
  },
  {
    horizon: 3,
    forecastDate: "2026-07-16",
    targetDate: "2026-07-21",
    targetPrice: 99,
    actualClose: 105,
    low75: 96,
    high75: 102,
    modelVersion: "ridge-v2",
  },
  {
    horizon: 1,
    forecastDate: "2026-07-21",
    targetDate: "2026-07-22",
    targetPrice: 111,
    actualClose: 111,
    low75: 108,
    high75: 114,
    modelVersion: "ridge-v2",
  },
];

test("matches genuine forecast snapshots to the actual target date and selected horizon", () => {
  const result = compareHistoricalForecasts(forecasts, 1, marketRows);
  assert.equal(result.length, 1);
  assert.equal(result[0].index, 1);
  assert.equal(result[0].targetPrice, 108);
  assert.equal(result[0].chartActualClose, 110);
  assert.equal(result[0].difference, -2);
  assert.equal(result[0].covered75, true);
  assert.equal(Number(result[0].absoluteErrorPct.toFixed(2)), 1.82);
});

test("does not invent historical comparison points when no saved target date exists", () => {
  assert.deepEqual(compareHistoricalForecasts(forecasts, 10, marketRows), []);
});
