import assert from "node:assert/strict";
import test from "node:test";
import {
  addExchangeTradingDays,
  exchangeDayDetail,
  latestExpectedTradingDate,
} from "../app/trading-calendar.ts";

test("excludes exchange weekends and Chinese public holidays", () => {
  assert.equal(exchangeDayDetail("2026-10-01").isTradingDay, false);
  assert.equal(exchangeDayDetail("2026-10-01").isHoliday, true);
  assert.equal(exchangeDayDetail("2026-10-10").isTradingDay, false);
  assert.equal(addExchangeTradingDays("2026-07-13", 30), "2026-08-24");
});

test("uses the 16:20 Shanghai close publication cutoff", () => {
  assert.equal(latestExpectedTradingDate(new Date("2026-07-13T08:19:00Z")), "2026-07-10");
  assert.equal(latestExpectedTradingDate(new Date("2026-07-13T08:20:00Z")), "2026-07-13");
});
