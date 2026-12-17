import assert from "node:assert/strict";
import test from "node:test";
import { classifyAndDedupe, classifyMarketEvent } from "../app/event-engine.ts";

const now = new Date("2026-07-13T12:00:00Z");

function news(title, overrides = {}) {
  return {
    title,
    url: "https://example.com/news/aluminum-event",
    sourceName: "Reuters",
    sourceDomain: "reuters.com",
    publishedAt: "2026-07-13T10:00:00Z",
    language: "English",
    ...overrides,
  };
}

test("classifies a bauxite shutdown as a high-priority potential bullish event", () => {
  const event = classifyMarketEvent(news("Guinea bauxite mine shutdown disrupts aluminum supply"), now);
  assert.ok(event);
  assert.equal(event.direction, "bullish");
  assert.ok(["supply", "raw_material"].includes(event.category));
  assert.ok(event.riskScore >= 65);
  assert.ok(event.matchedTerms.includes("shutdown"));
  assert.match(event.whyItMatters, /供应|成本|交付/);
});

test("classifies a smelter expansion as potential bearish supply", () => {
  const event = classifyMarketEvent(news("Alcoa announces aluminum smelter expansion and new capacity", {
    sourceName: "Alcoa",
    sourceDomain: "alcoa.com",
  }), now);
  assert.ok(event);
  assert.equal(event.category, "supply");
  assert.equal(event.direction, "bearish");
  assert.equal(event.sourceTier, "official");
  assert.match(event.whyItMatters, /增加可交付供应/);
});

test("recognizes domestic wording for record aluminum output", () => {
  const event = classifyMarketEvent(news("国家电投电解铝产量创历史新高", {
    sourceName: "世铝网",
    sourceDomain: "news.cnal.com",
  }), now);
  assert.ok(event);
  assert.equal(event.category, "supply");
  assert.equal(event.direction, "bearish");
  assert.equal(event.sourceTier, "industry");
});

test("recognizes a weekly aluminum inventory reduction", () => {
  const event = classifyMarketEvent(news("沪铝库存六年高位但本周周减2.4万吨"), now);
  assert.ok(event);
  assert.equal(event.category, "inventory");
  assert.equal(event.direction, "bullish");
});

test("keeps an aluminum tariff investigation uncertain when execution details are missing", () => {
  const event = classifyMarketEvent(news("EU opens aluminum tariff investigation and policy hearing"), now);
  assert.ok(event);
  assert.equal(event.category, "policy");
  assert.equal(event.direction, "uncertain");
  assert.match(event.whyItMatters, /不能确认价格方向/);
});

test("rejects news without an aluminum-industry term", () => {
  assert.equal(classifyMarketEvent(news("Copper mine shutdown disrupts global supply"), now), null);
});

test("keeps background news from an aluminum-only industry channel", () => {
  const event = classifyMarketEvent(news("Industry launches new emissions measurement guidance", {
    sourceName: "International Aluminium Institute",
    sourceDomain: "international-aluminium.org",
  }), now);
  assert.ok(event);
  assert.equal(event.riskLevel, "info");
  assert.match(event.whyItMatters, /行业背景/);
});

test("does not treat generic mining headlines as aluminum news", () => {
  assert.equal(classifyMarketEvent(news("Gold mine announces new emissions guidance", {
    sourceName: "MINING.COM",
    sourceDomain: "mining.com",
  }), now), null);
});

test("keeps a plain aluminum price headline below the warning threshold", () => {
  const event = classifyMarketEvent(news("Aluminum price update for the Asian session"), now);
  assert.ok(event);
  assert.equal(event.category, "market");
  assert.equal(event.riskLevel, "info");
  assert.ok(event.riskScore < 50);
});

test("deduplicates repeated headlines while keeping the stronger source", () => {
  const items = [
    news("Aluminum smelter shutdown after power outage", { sourceName: "Small Blog", sourceDomain: "blog.example" }),
    news("Aluminum smelter shutdown after power outage", { sourceName: "Reuters", sourceDomain: "reuters.com" }),
  ];
  const events = classifyAndDedupe(items, now);
  assert.equal(events.length, 1);
  assert.equal(events[0].sourceDomain, "reuters.com");
});
