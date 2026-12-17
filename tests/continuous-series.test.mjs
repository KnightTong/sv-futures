import assert from "node:assert/strict";
import test from "node:test";
import { buildContinuousSeries, validateMarketRow } from "../app/continuous-series.ts";

function row(tradeDate, contract, close, volume, openInterest, source = "SHFE") {
  return {
    tradeDate,
    contract,
    previousSettlement: close - 10,
    open: close - 5,
    high: close + 20,
    low: close - 20,
    close,
    settlement: close,
    volume,
    openInterest,
    turnover: 0,
    sourceUrl: "test://fixture",
    source,
  };
}

test("rolls after two dominant days and removes the contract gap from model returns", () => {
  const rows = [
    row("2026-07-01", "AL2608", 20000, 1000, 1500), row("2026-07-01", "AL2609", 20200, 900, 1400), row("2026-07-01", "AL0", 20000, 0, 0, "SINA"),
    row("2026-07-02", "AL2608", 20020, 900, 1400), row("2026-07-02", "AL2609", 20220, 1100, 1600), row("2026-07-02", "AL0", 20020, 0, 0, "SINA"),
    row("2026-07-03", "AL2608", 20040, 800, 1300), row("2026-07-03", "AL2609", 20240, 1200, 1700), row("2026-07-03", "AL0", 20240, 0, 0, "SINA"),
  ];

  const result = buildContinuousSeries(rows);
  assert.deepEqual(result.continuous.map((item) => item.contract), ["AL2608", "AL2608", "AL2609"]);
  assert.equal(result.rolls.length, 1);
  assert.deepEqual(result.rolls[0], {
    tradeDate: "2026-07-03",
    fromContract: "AL2608",
    toContract: "AL2609",
    gap: 200,
    cumulativeAdjustment: 200,
    confirmationDays: 2,
  });
  assert.equal(result.continuous[2].close, 20240);
  assert.equal(result.continuous[2].modelClose, 20040);
  assert.equal(result.continuous[2].modelClose - result.continuous[1].modelClose, 20);
  assert.equal(result.continuous[2].qualityStatus, "verified");
});

test("flags cross-source deviations and invalid OHLC rows", () => {
  const official = row("2026-07-06", "AL2609", 20260, 1200, 1700);
  const vendor = row("2026-07-06", "AL0", 19800, 0, 0, "SINA");
  const result = buildContinuousSeries([official, vendor]);
  assert.equal(result.continuous[0].qualityStatus, "critical");
  assert.equal(result.qualityEvents[0].severity, "critical");

  const invalid = { ...official, low: 20300 };
  assert.deepEqual(validateMarketRow(invalid), ["OHLC价格关系异常"]);
});
