import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parseAluminumCsv, trainForecastModels } from "../app/forecast-engine.ts";

test("builds deterministic multi-horizon forecasts with nested empirical intervals", async () => {
  const csv = await readFile(new URL("./fixtures/aluminum-180.csv", import.meta.url), "utf8");
  const rows = parseAluminumCsv(csv);
  const first = trainForecastModels(rows);
  const second = trainForecastModels(rows);

  assert.equal(first.modelVersion, second.modelVersion);
  assert.match(first.modelVersion, /^POLICY-V3\.0-AL-/);
  assert.equal(first.path.length, 6);

  for (const horizon of [1, 3, 5, 10, 20, 30]) {
    const result = first.results[horizon];
    assert.ok(Number.isFinite(result.target));
    assert.ok(result.metrics.samples >= 12);
    assert.ok(result.metrics.coverage >= 0 && result.metrics.coverage <= 100);
    assert.ok(result.intervals[95].low <= result.intervals[75].low);
    assert.ok(result.intervals[75].low <= result.intervals[50].low);
    assert.ok(result.intervals[50].low <= result.intervals[50].high);
    assert.ok(result.intervals[50].high <= result.intervals[75].high);
    assert.ok(result.intervals[75].high <= result.intervals[95].high);
  }
});
