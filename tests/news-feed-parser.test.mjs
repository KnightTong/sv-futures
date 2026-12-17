import assert from "node:assert/strict";
import test from "node:test";
import {
  parseCcmnHtml,
  parseCcmnMarkdown,
  parseCnalHtml,
  parseCnalMarkdown,
  parseCnmnHtml,
  parseCnmnMarkdown,
  parseRssItems,
  parseSinaRollJson,
} from "../app/news-feed-parser.ts";

test("parses an aggregated RSS item and preserves the original publisher", () => {
  const xml = `<?xml version="1.0"?><rss><channel><item>
    <title><![CDATA[Aluminum smelter cuts output - Reuters]]></title>
    <link>https://news.example/article-1</link>
    <pubDate>Mon, 13 Jul 2026 08:00:00 GMT</pubDate>
    <source url="https://www.reuters.com/">Reuters</source>
  </item></channel></rss>`;
  const items = parseRssItems(xml, {
    url: "https://news.example/feed",
    language: "en",
    fallbackSourceName: "News aggregator",
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "Aluminum smelter cuts output");
  assert.equal(items[0].sourceName, "Reuters");
  assert.equal(items[0].sourceDomain, "reuters.com");
  assert.equal(items[0].publishedAt, "2026-07-13T08:00:00.000Z");
});

test("parses an Atom entry from a fixed first-party industry feed", () => {
  const xml = `<?xml version="1.0"?><feed><entry>
    <title>International aluminium inventory update</title>
    <link href="/news/inventory-update" />
    <updated>2026-07-13T09:30:00Z</updated>
  </entry></feed>`;
  const items = parseRssItems(xml, {
    url: "https://industry.example/feed/",
    language: "en",
    fallbackSourceName: "Industry body",
    fixedSourceName: "Industry body",
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].url, "https://industry.example/news/inventory-update");
  assert.equal(items[0].sourceName, "Industry body");
  assert.equal(items[0].sourceDomain, "industry.example");
});

test("drops feed items whose publication time is missing", () => {
  const xml = `<rss><channel><item><title>Aluminum outage</title><link>https://example.com/a</link></item></channel></rss>`;
  const items = parseRssItems(xml, {
    url: "https://example.com/feed",
    language: "en",
    fallbackSourceName: "Example",
  });
  assert.deepEqual(items, []);
});

test("parses current aluminum headlines from Changjiang Nonferrous Metals", () => {
  const html = `<div class="finance_box"><div class="finance_content">
    <p class="finance_title"><a href="https://alu.ccmn.cn/news/202607/example.html">氧化铝项目正式复产</a></p>
    <p class="finance_others"><span>2026-07-13</span></p>
  </div></div>`;
  const items = parseCcmnHtml(html);
  assert.equal(items.length, 1);
  assert.equal(items[0].sourceName, "长江有色金属网");
  assert.equal(items[0].publishedAt, "2026-07-12T16:00:00.000Z");
});

test("parses Changjiang headlines from the public reader fallback", () => {
  const markdown = `[氧化铝项目正式复产](https://alu.ccmn.cn/news/ZX018/202607/example.html)\n\n行业要闻 2026-07-13`;
  const items = parseCcmnMarkdown(markdown);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "氧化铝项目正式复产");
});

test("uses the embedded publication timestamp from CNAL links", () => {
  const html = `<h3 class="cnal-tit2"><a href="https://news.cnal.com/2026/07-14/1783988930666300.shtml">国家电投电解铝产量创历史新高</a></h3>`;
  const items = parseCnalHtml(html);
  assert.equal(items.length, 1);
  assert.equal(items[0].sourceName, "世铝网");
  assert.equal(items[0].publishedAt, new Date(1_783_988_930_000).toISOString());
});

test("parses CNAL headlines from the public reader fallback", () => {
  const markdown = `### [国家电投电解铝产量创历史新高](https://news.cnal.com/2026/07-14/1783988930666300.shtml "标题")`;
  const items = parseCnalMarkdown(markdown);
  assert.equal(items.length, 1);
  assert.equal(items[0].sourceName, "世铝网");
});

test("parses Beijing publication time from China Nonferrous Metals", () => {
  const html = `<h4><a href="/ShowNews1.aspx?id=472287">中州铝业氧化铝生产提质增效</a></h4>
    <div class="info"><span class="time">2026/7/13 10:27:00</span><span>613次浏览</span></div>`;
  const items = parseCnmnHtml(html);
  assert.equal(items.length, 1);
  assert.equal(items[0].url, "https://www.cnmn.com.cn/ShowNews1.aspx?id=472287");
  assert.equal(items[0].publishedAt, "2026-07-13T02:27:00.000Z");
});

test("parses China Nonferrous Metals headlines from the public reader fallback", () => {
  const markdown = `#### [中州铝业氧化铝生产提质增效](https://www.cnmn.com.cn/ShowNews1.aspx?id=472287)\n\n2026/7/13 10:27:00 616次浏览`;
  const items = parseCnmnMarkdown(markdown);
  assert.equal(items.length, 1);
  assert.equal(items[0].publishedAt, "2026-07-13T02:27:00.000Z");
});

test("parses Sina Finance roll JSON without changing the headline", () => {
  const items = parseSinaRollJson(JSON.stringify({ result: { data: [{
    title: "国内电解铝库存下降",
    url: "https://finance.sina.com.cn/futures/2026-07-14/example.shtml",
    ctime: "1783989000",
    media_name: "新浪期货",
  }] } }));
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "国内电解铝库存下降");
  assert.equal(items[0].sourceName, "新浪财经 · 新浪期货");
});
