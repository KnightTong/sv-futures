import assert from "node:assert/strict";
import test from "node:test";
import { summarizeTracking, trackingByHorizon } from "../app/tracking-metrics.ts";

test("reports live accuracy independently by horizon and window", () => {
  const points = Array.from({ length: 35 }, (_, index) => ({
    horizon: 1,
    targetDate: `2026-06-${String(index + 1).padStart(2, "0")}`,
    currentPrice: 100,
    targetPrice: index < 5 ? 90 : 110,
    actualClose: 110,
    low75: 105,
    high75: 115,
  }));
  points.push({ horizon: 3, targetDate: "2026-07-01", currentPrice: 100, targetPrice: 95, actualClose: 90, low75: 85, high75: 96 });

  const total = summarizeTracking(points);
  const byHorizon = trackingByHorizon(points);
  assert.equal(total.evaluated, 36);
  assert.equal(byHorizon["1"].all.evaluated, 35);
  assert.equal(byHorizon["1"].all.directionAccuracy, 85.7);
  assert.equal(byHorizon["1"].last30.directionAccuracy, 100);
  assert.equal(byHorizon["3"].all.directionAccuracy, 100);
  assert.equal(byHorizon["30"].all.evaluated, 0);
});
