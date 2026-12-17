import { recordNews } from "../../news-signals";
import { classifyAndDedupe, type ClassifiedMarketEvent, type RawNewsItem } from "../../event-engine";
import {
  decodeEntities,
  domainFrom,
  parseCcmnHtml,
  parseCcmnMarkdown,
  parseCnalHtml,
  parseCnalMarkdown,
  parseCnmnHtml,
  parseCnmnMarkdown,
  parsePublishedAt,
  parseRssItems,
  parseSinaRollJson,
  safeUrl,
  type RssOptions,
} from "../../news-feed-parser";

export const dynamic = "force-dynamic";

type D1 = D1Database;

type SourceResult = {
  name: string;
  items: RawNewsItem[];
  fetchedItemCount: number;
  durationMs: number;
  error?: string;
};

const SOURCE_NAMES = [
  "全球新闻索引（GDELT）",
  "中文新闻聚合（Google）",
  "英文新闻聚合（Google）",
  "中文新闻聚合（Bing）",
  "英文新闻聚合（Bing）",
  "矿业行业新闻（MINING.COM）",
  "国际铝业协会（IAI）",
  "长江有色金属网（国内）",
  "世铝网（国内）",
  "中国有色网（国内）",
  "新浪财经滚动（国内）",
] as const;

const LEGACY_SOURCE_NAMES = [
  "全球公开新闻（GDELT）",
  "中文新闻聚合（Google News）",
  "英文新闻聚合（Google News）",
] as const;

const PREVIOUS_SOURCE_NAMES = SOURCE_NAMES.slice(0, 7);

async function getDatabase() {
  const { env } = await import("cloudflare:workers");
  return env.DB as D1 | undefined;
}

async function repairStalePipelineState(db: D1) {
  const staleError = JSON.stringify([{ source: "同步管道", error: "上一轮同步超过2分钟未结束，已自动终止；请重新更新" }]);
  await db.batch([
    db.prepare(`UPDATE event_sync_runs
      SET status = 'failed', errors_json = ?, finished_at = CURRENT_TIMESTAMP
      WHERE status = 'running' AND datetime(started_at) < datetime('now', '-2 minutes')`).bind(staleError),
    db.prepare(`UPDATE pipeline_locks
      SET locked_until = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE name = 'event-sync' AND datetime(updated_at) < datetime('now', '-2 minutes')`),
  ]);
}

function safeRequestError(error: unknown, fallback = "公开源暂不可用") {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : fallback;
  if (/timeout|timed out|aborted|aborterror/i.test(message)) return "请求超时";
  if (/fetch failed|network|request failed|connection|socket/i.test(message)) return "网络连接失败";
  if (/internal error|reference\s*=/i.test(message)) return fallback;
  return message.replace(/[\r\n]+/g, " ").slice(0, 160);
}

function parseGdeltDate(value: string) {
  const match = value.match(/^(\d{4})(\d{2})(\d{2})T?(\d{2})(\d{2})(\d{2})Z?$/);
  if (!match) return parsePublishedAt(value);
  return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z`;
}

async function fetchText(url: URL | string, accept: string, timeoutMs = 8_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: { accept, "user-agent": "SV-AI-Aluminum-Event-Radar/1.1" },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = (await response.text()).replace(/^\uFEFF/, "").trim();
    if (text.length > 3_000_000) throw new Error("返回内容过大");
    return text;
  } finally {
    clearTimeout(timer);
  }
}

async function loadRssItems(options: RssOptions) {
  const xml = await fetchText(options.url, "application/rss+xml,application/atom+xml,application/xml,text/xml;q=0.9,*/*;q=0.5");
  return parseRssItems(xml, options);
}

async function loadHtmlItems(
  url: string,
  htmlParser: (html: string, sourceUrl?: string) => RawNewsItem[],
  markdownParser: (markdown: string) => RawNewsItem[],
) {
  try {
    const html = await fetchText(url, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", 3_000);
    const items = htmlParser(html, url);
    if (items.length) return items;
  } catch {
    // Continue with a second public read path so a regional connection failure does not empty the channel.
  }
  const source = new URL(url);
  const readerUrl = `https://r.jina.ai/http://${source.host}${source.pathname}${source.search}`;
  const markdown = await fetchText(readerUrl, "text/markdown,text/plain;q=0.9,*/*;q=0.5");
  const items = markdownParser(markdown);
  if (!items.length) throw new Error("直连及备用读取均未解析到公开标题");
  return items;
}

async function loadSinaItems() {
  const url = "https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=2516&num=100&page=1";
  return parseSinaRollJson(await fetchText(url, "application/json,text/plain;q=0.8"));
}

function googleNewsUrl(language: "zh" | "en") {
  const url = new URL("https://news.google.com/rss/search");
  if (language === "zh") {
    url.searchParams.set("q", "电解铝 OR 氧化铝 OR 铝土矿 OR 沪铝 OR 铝库存 when:3d");
    url.searchParams.set("hl", "zh-CN");
    url.searchParams.set("gl", "CN");
    url.searchParams.set("ceid", "CN:zh-Hans");
  } else {
    url.searchParams.set("q", "(aluminium OR aluminum OR alumina OR bauxite) (supply OR demand OR production OR inventory OR tariff OR outage) when:3d");
    url.searchParams.set("hl", "en-US");
    url.searchParams.set("gl", "US");
    url.searchParams.set("ceid", "US:en");
  }
  return url.toString();
}

function bingNewsUrl(language: "zh" | "en") {
  const url = new URL("https://www.bing.com/news/search");
  url.searchParams.set("q", language === "zh"
    ? "电解铝 OR 氧化铝 OR 铝土矿 OR 沪铝 OR 铝库存"
    : "(aluminum OR aluminium OR alumina OR bauxite) (supply OR demand OR production OR inventory OR tariff OR outage)");
  url.searchParams.set("format", "rss");
  url.searchParams.set("setlang", language === "zh" ? "zh-hans" : "en-us");
  url.searchParams.set("cc", language === "zh" ? "cn" : "us");
  return url.toString();
}

async function loadGdeltItems(): Promise<RawNewsItem[]> {
  const url = new URL("https://api.gdeltproject.org/api/v2/doc/doc");
  url.searchParams.set("query", '(aluminum OR aluminium OR alumina OR bauxite) (supply OR production OR demand OR inventory OR tariff OR sanction OR outage OR strike OR power OR smelter OR refinery OR mine)');
  url.searchParams.set("mode", "ArtList");
  url.searchParams.set("maxrecords", "75");
  url.searchParams.set("format", "json");
  url.searchParams.set("sort", "DateDesc");
  url.searchParams.set("timespan", "3d");
  const text = await fetchText(url, "application/json,text/plain;q=0.8");
  if (!text.startsWith("{")) throw new Error("返回内容不是 JSON");
  const payload = JSON.parse(text) as { articles?: Array<Record<string, unknown>> };
  return (payload.articles ?? []).flatMap((article): RawNewsItem[] => {
    const urlValue = safeUrl(String(article.url ?? ""));
    const title = decodeEntities(String(article.title ?? ""));
    const publishedAt = parseGdeltDate(String(article.seendate ?? ""));
    if (!urlValue || !title || !publishedAt) return [];
    const domain = String(article.domain ?? domainFrom(urlValue));
    return [{
      title,
      url: urlValue,
      sourceName: domain,
      sourceDomain: domain,
      publishedAt,
      language: String(article.language ?? "unknown"),
    }];
  });
}

function isRecentItem(item: RawNewsItem) {
  const timestamp = new Date(item.publishedAt).getTime();
  const now = Date.now();
  return Number.isFinite(timestamp) && timestamp >= now - 7 * 86_400_000 && timestamp <= now;
}

async function runSource(name: string, loader: () => Promise<RawNewsItem[]>): Promise<SourceResult> {
  const startedAt = Date.now();
  try {
    const fetchedItems = await loader();
    const items = fetchedItems.filter(isRecentItem);
    return { name, items, fetchedItemCount: fetchedItems.length, durationMs: Date.now() - startedAt };
  } catch (error) {
    return { name, items: [], fetchedItemCount: 0, durationMs: Date.now() - startedAt, error: safeRequestError(error) };
  }
}

async function fetchAllSources() {
  // Workers allow only a bounded number of simultaneous outbound connections.
  // Run the six dedicated/industry channels first, then the five broad aggregators,
  // so one slow wave cannot leave the whole synchronization in a permanent running state.
  const industrySources = await Promise.all([
    runSource(SOURCE_NAMES[5], () => loadRssItems({ url: "https://www.mining.com/feed/", language: "en", fallbackSourceName: "MINING.COM", fixedSourceName: "MINING.COM" })),
    runSource(SOURCE_NAMES[6], () => loadRssItems({ url: "https://international-aluminium.org/feed/", language: "en", fallbackSourceName: "International Aluminium Institute", fixedSourceName: "International Aluminium Institute" })),
    runSource(SOURCE_NAMES[7], () => loadHtmlItems("https://alu.ccmn.cn/aluhyyw/", parseCcmnHtml, parseCcmnMarkdown)),
    runSource(SOURCE_NAMES[8], () => loadHtmlItems("https://news.cnal.com/", parseCnalHtml, parseCnalMarkdown)),
    runSource(SOURCE_NAMES[9], () => loadHtmlItems("https://www.cnmn.com.cn/metal.aspx?id=17", parseCnmnHtml, parseCnmnMarkdown)),
    runSource(SOURCE_NAMES[10], loadSinaItems),
  ]);
  const aggregatorSources = await Promise.all([
    runSource(SOURCE_NAMES[0], loadGdeltItems),
    runSource(SOURCE_NAMES[1], () => loadRssItems({ url: googleNewsUrl("zh"), language: "zh", fallbackSourceName: "Google News 收录来源" })),
    runSource(SOURCE_NAMES[2], () => loadRssItems({ url: googleNewsUrl("en"), language: "en", fallbackSourceName: "Google News source" })),
    runSource(SOURCE_NAMES[3], () => loadRssItems({ url: bingNewsUrl("zh"), language: "zh", fallbackSourceName: "Bing News 收录来源" })),
    runSource(SOURCE_NAMES[4], () => loadRssItems({ url: bingNewsUrl("en"), language: "en", fallbackSourceName: "Bing News source" })),
  ]);
  return [...aggregatorSources, ...industrySources];
}

function jsonArray(value: unknown) {
  try {
    const parsed = JSON.parse(String(value ?? "[]"));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function mapEventRow(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    eventKey: String(row.event_key),
    title: String(row.title),
    url: String(row.url),
    sourceName: String(row.source_name),
    sourceDomain: String(row.source_domain),
    language: String(row.language),
    category: String(row.category),
    direction: String(row.direction),
    riskLevel: String(row.risk_level),
    riskScore: Number(row.risk_score),
    confidence: Number(row.confidence),
    horizonLabel: String(row.horizon_label),
    whyItMatters: String(row.why_it_matters),
    reasons: jsonArray(row.reasons_json),
    matchedTerms: jsonArray(row.matched_terms_json),
    sourceTier: String(row.source_tier),
    publishedAt: String(row.published_at),
    firstSeenAt: String(row.first_seen_at),
    lastSeenAt: String(row.last_seen_at),
  };
}

async function currentResponse(db: D1) {
  const rows = await db.prepare(`SELECT * FROM market_events
    WHERE datetime(published_at) >= datetime('now', '-7 days') AND datetime(published_at) <= datetime('now')
    ORDER BY datetime(published_at) DESC, risk_score DESC LIMIT 120`).all<Record<string, unknown>>();
  const events = rows.results.map(mapEventRow);
  const lastRun = await db.prepare(`SELECT * FROM event_sync_runs ORDER BY id DESC LIMIT 1`).first<Record<string, unknown>>();
  const now = Date.now();
  const last24h = events.filter((event) => now - new Date(event.publishedAt).getTime() <= 86_400_000);
  const categoryCounts = Object.fromEntries([...new Set(events.map((event) => event.category))].map((category) => [category, events.filter((event) => event.category === category).length]));
  const runErrors = lastRun ? (() => {
    try {
      const parsed = JSON.parse(String(lastRun.errors_json ?? "[]"));
      return Array.isArray(parsed) ? parsed as Array<{ source?: string; error?: string }> : [];
    } catch {
      return [];
    }
  })() : [];
  const sourceResults = lastRun ? (() => {
    try {
      const parsed = JSON.parse(String(lastRun.source_results_json ?? "[]"));
      return Array.isArray(parsed) ? parsed as Array<{ name?: string; status?: string; fetchedItemCount?: number; itemCount?: number; eventCount?: number; durationMs?: number; error?: string }> : [];
    } catch {
      return [];
    }
  })() : [];
  const fallbackSourceNames = Number(lastRun?.source_count ?? 0) === LEGACY_SOURCE_NAMES.length
    ? LEGACY_SOURCE_NAMES
    : Number(lastRun?.source_count ?? 0) === PREVIOUS_SOURCE_NAMES.length
      ? PREVIOUS_SOURCE_NAMES
    : SOURCE_NAMES;
  const prior=await db.prepare("SELECT finished_at FROM event_sync_runs WHERE successful_sources>0 AND status IN ('success','partial') ORDER BY id DESC LIMIT 1").first<{finished_at:string}>();
  const lastSuccessfulAt=prior?.finished_at??null;
  const refreshDue = !lastSuccessfulAt || !Number.isFinite(new Date(lastSuccessfulAt.replace(" ", "T") + (lastSuccessfulAt.includes("T") ? "" : "Z")).getTime())
    || now - new Date(lastSuccessfulAt.replace(" ", "T") + (lastSuccessfulAt.includes("T") ? "" : "Z")).getTime() > 15 * 60_000;
  return {
    events,
    summary: {
      total7d: events.length,
      last24h: last24h.length,
      critical24h: last24h.filter((event) => event.riskLevel === "critical").length,
      highPriority24h: last24h.filter((event) => event.riskLevel === "critical" || event.riskLevel === "high").length,
      bullish24h: last24h.filter((event) => event.direction === "bullish").length,
      bearish24h: last24h.filter((event) => event.direction === "bearish").length,
      uncertain24h: last24h.filter((event) => event.direction === "uncertain").length,
      categoryCounts,
    },
    sync: lastRun ? {
      status: String(lastRun.status),
      sourceCount: Number(lastRun.source_count),
      successfulSources: Number(lastRun.successful_sources),
      activeSources: sourceResults.length
        ? sourceResults.filter((source) => source.status !== "error" && Number(source.itemCount ?? 0) > 0).length
        : 0,
      itemsFetched: sourceResults.length
        ? sourceResults.reduce((total, source) => total + Number(source.fetchedItemCount ?? source.itemCount ?? 0), 0)
        : Number(lastRun.items_seen),
      itemsSeen: Number(lastRun.items_seen),
      eventsUpserted: Number(lastRun.events_upserted),
      lastSuccessfulAt, startedAt: String(lastRun.started_at),
      finishedAt: lastRun.finished_at ? String(lastRun.finished_at) : null,
      errors: runErrors,
      sources: sourceResults.length ? sourceResults.map((source) => ({
        name: String(source.name ?? "未知来源"),
        status: source.status === "error" ? "error" : "ok",
        fetchedItemCount: Number(source.fetchedItemCount ?? source.itemCount ?? 0),
        itemCount: Number(source.itemCount ?? 0),
        eventCount: Number(source.eventCount ?? 0),
        durationMs: Number(source.durationMs ?? 0),
        error: source.error ? String(source.error) : undefined,
      })) : fallbackSourceNames.map((name) => {
        const sourceError = runErrors.find((item) => item.source === name)?.error;
        const pipelineError = String(lastRun.status) === "failed" ? runErrors[0]?.error ?? "同步中断" : undefined;
        return {
          name,
          status: sourceError || pipelineError ? "error" : "ok",
          fetchedItemCount: 0,
          itemCount: 0,
          eventCount: 0,
          durationMs: 0,
          error: sourceError ?? pipelineError,
        };
      }),
    } : null,
    refreshDue,
    method: {
      updateMode: "页面打开时检查，距上次成功超过15分钟则自动更新；后台任务也会尝试更新",
      formula: "风险分 = 来源可信度35% + 事件严重度35% + 铝产业暴露度15% + 时效性15%；普通价格播报与低强度模糊事件设等级上限",
      window: "显示最近7天；重点统计最近24小时",
      boundary: "事件仅在首次观察后的下一交易日起可用，积累足够样本并通过覆盖检查后进入岭回归候选，不触发自动交易",
    },
  };
}

export async function GET() {
  const db = await getDatabase();
  if (!db) return Response.json({ error: "数据库尚未配置" }, { status: 503 });
  await repairStalePipelineState(db);
  return Response.json(await currentResponse(db));
}

async function acquireLock(db: D1, owner: string) {
  await db.prepare(`INSERT INTO pipeline_locks (name, owner, locked_until, updated_at)
    VALUES ('event-sync', ?, datetime('now', '+90 seconds'), CURRENT_TIMESTAMP)
    ON CONFLICT(name) DO UPDATE SET owner = excluded.owner, locked_until = excluded.locked_until, updated_at = CURRENT_TIMESTAMP
    WHERE pipeline_locks.locked_until < CURRENT_TIMESTAMP OR pipeline_locks.owner = excluded.owner`).bind(owner).run();
  const lock = await db.prepare("SELECT owner FROM pipeline_locks WHERE name = 'event-sync'").first<{ owner: string }>();
  return lock?.owner === owner;
}

async function releaseLock(db: D1, owner: string) {
  await db.prepare("UPDATE pipeline_locks SET locked_until = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE name = 'event-sync' AND owner = ?").bind(owner).run();
}

async function upsertEvents(db: D1, events: ClassifiedMarketEvent[]) {
  const statements = events.map((event) => db.prepare(`INSERT INTO market_events
    (event_key, title, url, source_name, source_domain, language, category, direction, risk_level, risk_score,
     confidence, horizon_label, why_it_matters, reasons_json, matched_terms_json, source_tier, published_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(event_key) DO UPDATE SET
      title = excluded.title, url = excluded.url, source_name = excluded.source_name, source_domain = excluded.source_domain,
      language = excluded.language, category = excluded.category, direction = excluded.direction, risk_level = excluded.risk_level,
      risk_score = excluded.risk_score, confidence = excluded.confidence, horizon_label = excluded.horizon_label,
      why_it_matters = excluded.why_it_matters, reasons_json = excluded.reasons_json, matched_terms_json = excluded.matched_terms_json,
      source_tier = excluded.source_tier, published_at = excluded.published_at, last_seen_at = CURRENT_TIMESTAMP`).bind(
    event.eventKey, event.title, event.url, event.sourceName, event.sourceDomain, event.language, event.category, event.direction,
    event.riskLevel, event.riskScore, event.confidence, event.horizonLabel, event.whyItMatters, JSON.stringify(event.reasons),
    JSON.stringify(event.matchedTerms), event.sourceTier, event.publishedAt,
  ));
  for (let index = 0; index < statements.length; index += 40) await db.batch(statements.slice(index, index + 40));
}

export async function POST(request: Request) {
  const db = await getDatabase();
  if (!db) return Response.json({ error: "数据库尚未配置" }, { status: 503 });
  await repairStalePipelineState(db);
  const owner = crypto.randomUUID();
  if (!await acquireLock(db, owner)) return Response.json({ error: "事件源正在更新，请稍后再试" }, { status: 409 });
  const trigger = new URL(request.url).hostname === "scheduled.internal" ? "scheduled" : "manual";
  const run = await db.prepare(`INSERT INTO event_sync_runs (status, trigger, source_count)
    VALUES ('running', ?, ?) RETURNING id`).bind(trigger, SOURCE_NAMES.length).first<{ id: number }>();
  const runId = Number(run?.id ?? 0);
  try {
    const sourceResults = await fetchAllSources();
    const errors = sourceResults.flatMap((result) => result.error ? [{ source: result.name, error: result.error }] : []);
    const successfulSources = sourceResults.length - errors.length;
    const items = sourceResults.flatMap((result) => result.items);
    const events = classifyAndDedupe(items);
    const sourceResultsJson = JSON.stringify(sourceResults.map((result) => ({
      name: result.name,
      status: result.error ? "error" : "ok",
      fetchedItemCount: result.fetchedItemCount,
      itemCount: result.items.length,
      eventCount: classifyAndDedupe(result.items).length,
      durationMs: result.durationMs,
      ...(result.error ? { error: result.error } : {}),
    })));
    if (successfulSources === 0) {
      await db.prepare(`UPDATE event_sync_runs SET status = 'failed', successful_sources = 0, items_seen = ?, events_upserted = 0,
        errors_json = ?, source_results_json = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(items.length, JSON.stringify(errors), sourceResultsJson, runId).run();
      return Response.json({ ...(await currentResponse(db)), error: "本轮所有公开新闻源均暂不可用，已保留上次成功数据", sourceErrors: errors }, { status: 502 });
    }
    await upsertEvents(db, events);
    await recordNews(db, items, events);
    await db.prepare("DELETE FROM market_events WHERE datetime(published_at) < datetime('now', '-180 days')").run();
    const status = errors.length ? "partial" : "success";
    await db.prepare(`UPDATE event_sync_runs SET status = ?, successful_sources = ?, items_seen = ?, events_upserted = ?,
      errors_json = ?, source_results_json = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(status, successfulSources, items.length, events.length, JSON.stringify(errors), sourceResultsJson, runId).run();
    return Response.json(await currentResponse(db));
  } catch (error) {
    const safeError = safeRequestError(error, "事件更新失败");
    if (runId) await db.prepare(`UPDATE event_sync_runs SET status = 'failed', errors_json = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(JSON.stringify([{ source: "处理管道", error: safeError }]), runId).run();
    return Response.json({ ...(await currentResponse(db)), error: safeError }, { status: 500 });
  } finally {
    await releaseLock(db, owner);
  }
}
