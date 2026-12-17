import { parseProduct, quotesFor, lockName, type Product } from "../../../instruments";
import { monitoredSeries,acquireFactors,thirdQuote,getCache,commitCache,withFactors } from "../../../evidence";
import { newsSummary } from "../../../news-signals";
import { validateMarketRow, type MarketContractRow } from "../../../continuous-series";
import {
  TRADING_CALENDAR_VERSION,
  addExchangeTradingDays,
  calendarEntriesBetween,
  exchangeTradingDatesBetween,
  latestExpectedTradingDate,
  nextScheduledRun, missingSessions, validDay,
  previousExchangeTradingDay,
} from "../../../trading-calendar";

export const dynamic = "force-dynamic";

type D1 = D1Database;

async function getDatabase() {
  const { env } = await import("cloudflare:workers");
  return env.DB as D1 | undefined;
}

type ShfeRow = MarketContractRow;

function numberValue(record: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const raw = record[key] ?? record[key.toLowerCase()];
    if (raw === null || raw === undefined || raw === "") continue;
    const value = Number(String(raw).replaceAll(",", "").trim());
    if (Number.isFinite(value)) return value;
  }
  return 0;
}

function stringValue(record: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const raw = record[key] ?? record[key.toLowerCase()];
    if (raw !== null && raw !== undefined) return String(raw).trim();
  }
  return "";
}

function safeRequestError(error: unknown, fallback = "请求暂不可用") {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : fallback;
  if (/internal error|reference\s*=|request failed/i.test(message)) return fallback;
  return message.replace(/[\r\n]+/g, " ").slice(0, 180);
}

async function fetchShfeDay(date: string, code: Product): Promise<{ rows: ShfeRow[]; error?: string }> {
  const compact = date.replaceAll("-", "");
  const urls = [
    `https://www.shfe.com.cn/data/tradedata/future/dailydata/kx${compact}.dat`,
    `https://www.shfe.com.cn/data/dailydata/kx/kx${compact}.dat`,
    `https://tsite.shfe.com.cn/data/dailydata/kx/kx${compact}.dat`,
  ];
  let lastError = "no data";
  for (const url of urls) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(6000),
        headers: {
          accept: "application/json,text/plain,*/*",
          referer: "https://www.shfe.com.cn/reports/tradedata/dailyandweeklydata/",
          "user-agent": "SV-Commodity-Monitor/2.0",
        },
      });
      if (response.status === 404) {
        lastError = "not published";
        continue;
      }
      if (!response.ok) {
        lastError = `HTTP ${response.status}`;
        continue;
      }
      const text = (await response.text()).replace(/^\uFEFF/, "").trim();
      if (!text.startsWith("{")) {
        lastError = "official endpoint returned non-JSON content";
        continue;
      }
      const payload = JSON.parse(text) as { o_curinstrument?: Array<Record<string, unknown>>; o_cursor?: Array<Record<string, unknown>> };
      const records = payload.o_curinstrument ?? payload.o_cursor ?? [];
      const rows = records.flatMap((record): ShfeRow[] => {
        const product = stringValue(record, "PRODUCTID", "PRODUCTGROUPID", "PRODUCT").toLowerCase().replaceAll(" ", "");
        const delivery = stringValue(record, "DELIVERYMONTH", "DELIVERY_MONTH");
        if (product.replace(/_f$/,"") !== code.toLowerCase() || !/^\d{4}$/.test(delivery)) return [];
        const close = numberValue(record, "CLOSEPRICE", "CLOSE_PRICE");
        const settlement = numberValue(record, "SETTLEMENTPRICE", "SETTLEMENT_PRICE");
        if (close <= 0) return [];
        const effectiveClose = close;
        return [{
          tradeDate: date,
          contract: `${code}${delivery}`,
          previousSettlement: numberValue(record, "PRESETTLEMENTPRICE", "PRE_SETTLEMENT_PRICE"),
          open: numberValue(record, "OPENPRICE", "OPEN_PRICE") || effectiveClose,
          high: numberValue(record, "HIGHESTPRICE", "HIGH_PRICE") || effectiveClose,
          low: numberValue(record, "LOWESTPRICE", "LOW_PRICE") || effectiveClose,
          close: effectiveClose,
          settlement: settlement || effectiveClose,
          volume: Math.round(numberValue(record, "VOLUME")),
          openInterest: Math.round(numberValue(record, "OPENINTEREST", "OPEN_INTEREST")),
          turnover: numberValue(record, "TURNOVER"),
          sourceUrl: url,
          source: "SHFE",
        }];
      });
      if (rows.length) return { rows };
      lastError = code + " rows not found";
    } catch (error) {
      lastError = safeRequestError(error, "官方行情请求暂不可用");
    }
  }
  return { rows: [], error: lastError };
}

async function fetchSinaRange(startDate: string, endDate: string, code: Product) {
  const url = "https://stock2.finance.sina.com.cn/futures/api/json.php/InnerFuturesNewService.getDailyKLine?symbol=" + code + "0";
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(8000),
      headers: { accept: "application/json,text/plain,*/*" },
    });
    if (!response.ok) return { rows: [] as ShfeRow[], error: `HTTP ${response.status}` };
    const payload = await response.json() as Array<Record<string, unknown>>;
    const rows = payload.flatMap((record): ShfeRow[] => {
      const date = stringValue(record, "d", "date").slice(0, 10);
      const close = numberValue(record, "c", "close");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < startDate || date > endDate || close <= 0) return [];
      return [{
        tradeDate: date,
        contract: code + "0",
        previousSettlement: 0,
        open: numberValue(record, "o", "open") || close,
        high: numberValue(record, "h", "high") || close,
        low: numberValue(record, "l", "low") || close,
        close,
        settlement: close,
        volume: Math.round(numberValue(record, "v", "volume")),
        openInterest: Math.round(numberValue(record, "p", "position", "open_interest")),
        turnover: 0,
        sourceUrl: url,
        source: "SINA",
      }];
    });
    return rows.length ? { rows } : { rows, error: code + "0 rows not found" };
  } catch (error) {
    return { rows: [] as ShfeRow[], error: safeRequestError(error, "公开行情请求暂不可用") };
  }
}

function shiftCalendarDate(dateText: string, days: number) {
  const date = new Date(`${dateText}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function inspectWindow(db: D1, end: string, code: Product) {
  const floor = shiftCalendarDate(end, -730);
  const present = await db.prepare(`SELECT trade_date FROM ${quotesFor(code)} WHERE trade_date BETWEEN ? AND ? AND close > 0 ORDER BY trade_date`)
    .bind(floor, end).all<{trade_date: string}>();
  const { gaps, missing, expectedCount } = missingSessions(present.results.map(r => r.trade_date), floor, end);
  return { start: floor, end, gaps, missing, expectedCount };
}

function databaseMarketRow(row: Record<string, unknown>): MarketContractRow {
  const contract = String(row.contract);
  return {
    tradeDate: String(row.trade_date),
    contract,
    previousSettlement: Number(row.previous_settlement),
    open: Number(row.open),
    high: Number(row.high),
    low: Number(row.low),
    close: Number(row.close),
    settlement: Number(row.settlement),
    volume: Number(row.volume),
    openInterest: Number(row.open_interest),
    turnover: Number(row.turnover),
    sourceUrl: String(row.source_url),
    source: /^[A-Z]{2}0$/.test(contract) ? "SINA" : String(row.source) === "SINA" ? "SINA" : "SHFE",
  };
}

async function acquirePipelineLock(db: D1, owner: string, code: Product) {
  await db.prepare(`INSERT INTO pipeline_locks (name, owner, locked_until, updated_at)
    VALUES (?, ?, datetime('now', '+5 minutes'), CURRENT_TIMESTAMP)
    ON CONFLICT(name) DO UPDATE SET owner=excluded.owner, locked_until=excluded.locked_until, updated_at=CURRENT_TIMESTAMP
    WHERE pipeline_locks.locked_until < CURRENT_TIMESTAMP`).bind(lockName(code), owner).run();
  const lock = await db.prepare("SELECT owner FROM pipeline_locks WHERE name = ?").bind(lockName(code)).first<{ owner: string }>();
  return lock?.owner === owner;
}

async function releasePipelineLock(db: D1, owner: string, code: Product) {
  await db.prepare("DELETE FROM pipeline_locks WHERE name = ? AND owner = ?").bind(lockName(code), owner).run();
}

async function runBatches(db: D1, statements: D1PreparedStatement[]) {
  for (let index = 0; index < statements.length; index += 70) await db.batch(statements.slice(index, index + 70));
}

async function rebuildContinuous(db: D1, startDate: string, endDate: string, code: Product, other:Awaited<ReturnType<typeof thirdQuote>>, prior:Awaited<ReturnType<typeof getCache>>) {
  const rebuildStart = shiftCalendarDate(startDate, -120);
  const market = await db.prepare(`SELECT trade_date, contract, previous_settlement, open, high, low, close, settlement,
      volume, open_interest, turnover, source_url, source
    FROM market_daily WHERE product=? AND trade_date >= ? AND trade_date <= ? ORDER BY trade_date ASC, contract ASC`)
    .bind(code, rebuildStart, endDate).all<Record<string, unknown>>();
  const built=monitoredSeries(market.results.map(databaseMarketRow),code,endDate,other,prior?.brief.verification);
  await db.batch([
    db.prepare("DELETE FROM roll_events WHERE product=? AND trade_date >= ? AND trade_date <= ?").bind(code, startDate, endDate),
    db.prepare("DELETE FROM data_quality_events WHERE product=? AND event_type = 'source_gap' AND trade_date >= ? AND trade_date <= ?").bind(code, startDate, endDate),
  ]);

  const statements: D1PreparedStatement[] = [];
  if (code !== "AL") {
    const series = built.continuous.filter(r => r.tradeDate >= startDate);
    for (let i=0; i<series.length; i+=60) {
      statements.push(db.prepare(`INSERT INTO futures_daily
        (product, trade_date, contract, open, high, low, close, settlement, volume, open_interest, source,
         model_close, adjustment, selection_method, quality_status, secondary_close, source_gap_pct)
        SELECT ?, value->>'tradeDate',value->>'contract',value->>'open',value->>'high',value->>'low',
          value->>'close',value->>'settlement',value->>'volume',value->>'openInterest',value->>'source',
          value->>'modelClose',value->>'adjustment',value->>'selectionMethod',value->>'qualityStatus',
          value->>'secondaryClose', value->>'sourceGapPct' FROM json_each(?) WHERE 1
        ON CONFLICT(product,trade_date) DO UPDATE SET contract=excluded.contract, open=excluded.open,
          high=excluded.high,low=excluded.low,close=excluded.close,settlement=excluded.settlement,
          volume=excluded.volume,open_interest=excluded.open_interest,source=excluded.source,
          model_close=excluded.model_close,adjustment=excluded.adjustment,selection_method=excluded.selection_method,
          quality_status=excluded.quality_status,secondary_close=excluded.secondary_close,
          source_gap_pct=excluded.source_gap_pct,fetched_at=CURRENT_TIMESTAMP`)
        .bind(code, JSON.stringify(series.slice(i,i+60))));
    }
  } else for (const row of built.continuous) {
    if (row.tradeDate < startDate) continue;
    statements.push(db.prepare(`INSERT INTO continuous_daily
      (trade_date, contract, open, high, low, close, settlement, volume, open_interest, source,
       model_close, adjustment, selection_method, quality_status, secondary_close, source_gap_pct, fetched_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(trade_date) DO UPDATE SET contract=excluded.contract, open=excluded.open, high=excluded.high,
        low=excluded.low, close=excluded.close, settlement=excluded.settlement, volume=excluded.volume,
        open_interest=excluded.open_interest, source=excluded.source, model_close=excluded.model_close,
        adjustment=excluded.adjustment, selection_method=excluded.selection_method,
        quality_status=excluded.quality_status, secondary_close=excluded.secondary_close,
        source_gap_pct=excluded.source_gap_pct, fetched_at=CURRENT_TIMESTAMP`).bind(
      row.tradeDate, row.contract, row.open, row.high, row.low, row.close, row.settlement,
      row.volume, row.openInterest, row.source, row.modelClose, row.adjustment, row.selectionMethod,
      row.qualityStatus, row.secondaryClose ?? null, row.sourceGapPct ?? null,
    ));
    statements.push(db.prepare(`INSERT INTO trading_calendar
      (trade_date, is_trading_day, status, name, source, confirmed_at, updated_at)
      VALUES (?, 1, 'observed', '实际有成交', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT(trade_date) DO UPDATE SET is_trading_day=1, status='observed', name='实际有成交',
        source=excluded.source, confirmed_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP`).bind(row.tradeDate, row.source));
  }
  for (const roll of built.rolls) {
    if (roll.tradeDate < startDate) continue;
    statements.push(db.prepare(`INSERT INTO roll_events
      (product, trade_date, from_contract, to_contract, gap, cumulative_adjustment, confirmation_days)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(product,trade_date) DO UPDATE SET from_contract=excluded.from_contract, to_contract=excluded.to_contract,
        gap=excluded.gap, cumulative_adjustment=excluded.cumulative_adjustment,
        confirmation_days=excluded.confirmation_days`).bind(
      code, roll.tradeDate, roll.fromContract, roll.toContract, roll.gap, roll.cumulativeAdjustment, roll.confirmationDays,
    ));
  }
  for (const event of built.qualityEvents) {
    if (event.tradeDate < startDate) continue;
    statements.push(db.prepare(`INSERT INTO data_quality_events
      (product, trade_date, event_type, severity, primary_source, secondary_source, primary_value, secondary_value, deviation_pct, message)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(product, trade_date, event_type) DO UPDATE SET severity=excluded.severity,
        primary_source=excluded.primary_source, secondary_source=excluded.secondary_source,
        primary_value=excluded.primary_value, secondary_value=excluded.secondary_value,
        deviation_pct=excluded.deviation_pct, message=excluded.message, created_at=CURRENT_TIMESTAMP`).bind(
      code, event.tradeDate, event.eventType, event.severity, event.primarySource, event.secondarySource,
      event.primaryValue, event.secondaryValue, event.deviationPct, event.message,
    ));
  }
  await runBatches(db, statements);
  return {
    evidence:built.evidence, continuousRows: built.continuous.filter(r => r.tradeDate >= startDate).length,
    rollEvents: built.rolls.filter(r => r.tradeDate >= startDate).length,
    qualityEvents: built.qualityEvents.filter(r => r.tradeDate >= startDate).length,
    latest: built.continuous.at(-1) ?? null,
  };
}

async function recordSyncRun(db: D1, code: Product, details: {
  startDate: string;
  endDate: string;
  status: string;
  fetchedDates: number;
  rowsUpserted: number;
  error: string | null;
  trigger: string;
  qualityEvents: number;
  rollEvents: number;
  durationMs: number;
}) {
  await db.prepare(`INSERT INTO sync_runs
    (product, start_date, end_date, status, fetched_dates, rows_upserted, error, trigger,
     quality_events, roll_events, duration_ms, calendar_version, finished_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`).bind(
    code, details.startDate, details.endDate, details.status, details.fetchedDates, details.rowsUpserted,
    details.error, details.trigger, details.qualityEvents, details.rollEvents, details.durationMs,
    TRADING_CALENDAR_VERSION,
  ).run();
}

export async function GET(request: Request) {
  const code = parseProduct(new URL(request.url).searchParams.get("symbol"));
  if (!code) return Response.json({error:"不支持的期货品种"},{status:400});
  const db = await getDatabase();
  if (!db) return Response.json({ error: "数据库尚未配置" }, { status: 503 });
  const countResult = await db.prepare(`SELECT COUNT(*) AS count, MAX(trade_date) AS latest_date FROM ${quotesFor(code)}`).first<{ count: number; latest_date: string | null }>();
  const sourceResult = await db.prepare(`SELECT source, contract, selection_method, quality_status, source_gap_pct
    FROM ${quotesFor(code)} ORDER BY trade_date DESC LIMIT 1`).first<Record<string, unknown>>();
  const rowsResult = await db.prepare(`SELECT trade_date, contract, open, high, low, close, settlement, volume, open_interest,
      model_close, quality_status
    FROM (SELECT * FROM ${quotesFor(code)} ORDER BY trade_date DESC LIMIT 630)
    ORDER BY trade_date ASC`).all<Record<string, unknown>>();
  const recentRuns = await db.prepare(`SELECT status, fetched_dates, rows_upserted, error, trigger, quality_events,
      roll_events, duration_ms, calendar_version, started_at, finished_at
    FROM sync_runs WHERE product=? ORDER BY id DESC LIMIT 10`).bind(code).all<Record<string, unknown>>();
  const qualityWindow = await db.prepare(`SELECT
      SUM(CASE WHEN quality_status = 'verified' THEN 1 ELSE 0 END) AS official_days,
      SUM(CASE WHEN source_gap_pct IS NOT NULL THEN 1 ELSE 0 END) AS compared_days,
      SUM(CASE WHEN quality_status = 'verified' THEN 1 ELSE 0 END) AS verified_days,
      AVG(source_gap_pct) AS average_gap,
      MAX(source_gap_pct) AS maximum_gap
    FROM (SELECT source, source_gap_pct, quality_status FROM ${quotesFor(code)} ORDER BY trade_date DESC LIMIT 30)`).first<Record<string, unknown>>();
  const latestIssue = await db.prepare(`SELECT trade_date, severity, deviation_pct, message
    FROM data_quality_events WHERE product=? ORDER BY trade_date DESC, id DESC LIMIT 1`).bind(code).first<Record<string, unknown>>();
  const latestRoll = await db.prepare(`SELECT trade_date, from_contract, to_contract, gap, cumulative_adjustment
    FROM roll_events WHERE product=? ORDER BY trade_date DESC, id DESC LIMIT 1`).bind(code).first<Record<string, unknown>>();
  const rollCount = await db.prepare("SELECT COUNT(*) AS count FROM roll_events WHERE product=?").bind(code).first<{ count: number }>();
  const latest = countResult?.latest_date ?? null;
  const expectedDate = latestExpectedTradingDate();
  const window = await inspectWindow(db, expectedDate, code);
  const recommendedStartDate = window.missing[0] ?? previousExchangeTradingDay(expectedDate);
  const lastRun = recentRuns.results[0] ?? null;
  const lastSuccess = await db.prepare("SELECT finished_at FROM sync_runs WHERE product=? AND status='succeeded' ORDER BY id DESC LIMIT 1").bind(code).first<{finished_at:string}>();
  const scheduled = await db.prepare("SELECT finished_at, status, end_date FROM sync_runs WHERE product=? AND trigger='scheduled' ORDER BY id DESC LIMIT 1").bind(code).first<{finished_at:string;status:string;end_date:string}>();
  const recentAttempt = await db.prepare("SELECT id FROM sync_runs WHERE product=? AND end_date=? AND calendar_version=? AND finished_at > datetime('now','-15 minutes') LIMIT 1")
    .bind(code,expectedDate,TRADING_CALENDAR_VERSION).first();
  const busy = Boolean(await db.prepare("SELECT 1 FROM pipeline_locks WHERE name=? AND locked_until>CURRENT_TIMESTAMP").bind(lockName(code)).first());
  let consecutiveFailures = 0;
  for (const run of recentRuns.results) {
    if (run.status === "succeeded" || run.status === "partial") break;
    consecutiveFailures += 1;
  }
  const staleTradingDays = latest && latest < expectedDate
    ? exchangeTradingDatesBetween(shiftCalendarDate(latest, 1), expectedDate).length
    : 0;
  const comparedDays = Number(qualityWindow?.compared_days ?? 0);
  const latestGap = sourceResult?.source_gap_pct == null ? null : Number(sourceResult.source_gap_pct);
  const maximumGap = qualityWindow?.maximum_gap == null ? null : Number(qualityWindow.maximum_gap);
  const cache=await getCache(db,code);
  const signals=cache ? {...cache.brief,news:(await newsSummary(db,code,expectedDate)).info} : null;
  const qualityStatus = sourceResult?.quality_status === "critical"
    ? "critical"
    : (maximumGap ?? 0) > 1.2 || comparedDays < 30 || sourceResult?.quality_status !== "verified"
      ? "warning"
      : "healthy";
  const pipelineStatus = !latest || staleTradingDays || window.missing.length || consecutiveFailures >= 2
    ? "critical" : busy || lastRun?.status !== "succeeded" || !scheduled || scheduled.end_date < expectedDate || scheduled.status !== "succeeded"
      ? "warning" : "healthy";
  const upcomingClosures = calendarEntriesBetween(shiftCalendarDate(expectedDate, 1), shiftCalendarDate(expectedDate, 60))
    .filter((entry) => entry.isHoliday && !entry.isWeekend)
    .slice(0, 4)
    .map((entry) => ({ date: entry.date, name: entry.name }));
  return Response.json({
    code,
    source: sourceResult?.source ?? "SHFE/SINA",
    rowCount: Number(countResult?.count ?? 0),
    latestDate: latest,
    expectedDate,
    syncDue: !latest || latest < expectedDate,
    signals, validationDue: !cache || (comparedDays === 0 && lastRun?.calendar_version !== TRADING_CALENDAR_VERSION),
    backfillDue: window.missing.length > 0,
    retryDue: !recentAttempt,
    busy,
    coverage: { start: window.start, end: window.end, expectedCount: window.expectedCount,
      missing: window.missing.length, gaps: window.gaps },
    recommendedStartDate,
    schedule: "工作日 16:20（北京时间）",
    calendar: {
      version: TRADING_CALENDAR_VERSION,
      nextTradingDate: latest ? addExchangeTradingDays(latest, 1) : expectedDate,
      upcomingClosures,
    },
    pipeline: {
      status: pipelineStatus,
      consecutiveFailures,
      staleTradingDays,
      lastSuccessAt: lastSuccess?.finished_at ?? null,
      lastAttemptAt: lastRun?.finished_at ?? lastRun?.started_at ?? null,
      nextRunAt: nextScheduledRun(),
      scheduledAt: scheduled?.finished_at ?? null,
      scheduledStatus: scheduled?.status ?? null,
    },
    quality: {
      status: qualityStatus,
      currentContract: sourceResult?.contract ?? null,
      selectionMethod: sourceResult?.selection_method ?? null,
      latestStatus: sourceResult?.quality_status ?? null,
      latestGapPct: latestGap,
      officialDays30: Number(qualityWindow?.official_days ?? 0),
      comparedDays30: comparedDays,
      verifiedDays30: Number(qualityWindow?.verified_days ?? 0),
      averageGapPct: qualityWindow?.average_gap == null ? null : Number(Number(qualityWindow.average_gap).toFixed(3)),
      maximumGapPct: qualityWindow?.maximum_gap == null ? null : Number(Number(qualityWindow.maximum_gap).toFixed(3)),
      rollCount: Number(rollCount?.count ?? 0),
      latestRoll: latestRoll ? {
        tradeDate: String(latestRoll.trade_date),
        fromContract: String(latestRoll.from_contract),
        toContract: String(latestRoll.to_contract),
        gap: Number(latestRoll.gap),
        cumulativeAdjustment: Number(latestRoll.cumulative_adjustment),
      } : null,
      latestIssue: latestIssue ? {
        tradeDate: String(latestIssue.trade_date),
        severity: String(latestIssue.severity),
        deviationPct: Number(latestIssue.deviation_pct),
        message: String(latestIssue.message),
      } : null,
    },
    lastRun,
    rows: withFactors(rowsResult.results.map((row) => ({
      date: row.trade_date,
      contract: row.contract,
      open: row.open,
      high: row.high,
      low: row.low,
      close: row.close,
      settlement: row.settlement,
      volume: row.volume,
      openInterest: row.open_interest,
      modelClose: row.model_close ?? row.close,
      qualityStatus: row.quality_status,
    })) as import("../../../forecast-engine").AluminumRow[], cache),
  });
}

export async function POST(request: Request) {
  const code = parseProduct(new URL(request.url).searchParams.get("symbol"));
  if (!code) return Response.json({error:"不支持的期货品种"},{status:400});
  const db = await getDatabase();
  if (!db) return Response.json({ error: "数据库尚未配置" }, { status: 503 });
  const owner = crypto.randomUUID();
  if (!await acquirePipelineLock(db, owner, code)) {
    return Response.json({ status: "busy", message: "已有行情同步任务正在运行，当前请求将使用最近一次成功数据" }, { status: 202 });
  }

  const startedAt = Date.now();
  const trigger = new URL(request.url).hostname === "scheduled.internal" ? "scheduled"
    : request.headers.get("x-pipeline-trigger") === "manual" ? "manual" : "page";
  let startDate = "";
  let endDate = "";
  let runRecorded = false;
  try {
    const body = (await request.json().catch(() => ({})) ?? {}) as { startDate?: string; endDate?: string };
    // Public clients may request a refresh, never inject quotes or ask the
    // server to overwrite a historical range or score an unfinished session.
    endDate = latestExpectedTradingDate();
    if ((body.endDate && body.endDate !== endDate) || (body.startDate && !validDay(body.startDate))) {
      return Response.json({ error: "收盘日期已变化，请刷新后重试" }, { status: 400 });
    }
    const window = await inspectWindow(db, endDate, code);
    startDate = [window.missing[0] ?? endDate, previousExchangeTradingDay(endDate)].sort()[0];
    const dates = exchangeTradingDatesBetween(startDate, endDate);
    const wanted = new Set([...window.missing, ...dates.slice(-2)]);
    const recentlyFinished = await db.prepare(`SELECT status, error FROM sync_runs WHERE product=? AND end_date=? AND calendar_version=?
      AND finished_at > datetime('now','-60 seconds') ORDER BY id DESC LIMIT 1`).bind(code,endDate, TRADING_CALENDAR_VERSION).first<{status:string;error:string|null}>();
    if (trigger !== "scheduled" && recentlyFinished) {
      return Response.json({ status: recentlyFinished.status, cached: true, missing: window.missing.length,
        errors: recentlyFinished.error ? [recentlyFinished.error] : [] });
    }

    const fetched = new Map<string, ShfeRow[]>();
    const errors: string[] = [];
    const addRows = (rows: ShfeRow[]) => {
      for (const row of rows) {
        if (!wanted.has(row.tradeDate)) continue;
        const list = fetched.get(row.tradeDate) ?? [];
        list.push(row);
        fetched.set(row.tradeDate, list);
      }
    };

    const prior=await getCache(db,code);
    const extra=Promise.all([thirdQuote(code,endDate),acquireFactors(code,endDate,prior)]);
    const sina = await fetchSinaRange(startDate, endDate, code);
    addRows(sina.rows);
    if (sina.error) errors.push(`公开连续主力源: ${sina.error}`);

    const officialDates = [...new Set([...dates.slice(-2), ...window.missing.filter(day => !fetched.has(day)).slice(0, 3)])];
    for (let index = 0; index < officialDates.length; index += 5) {
      const results = await Promise.all(officialDates.slice(index, index + 5).map(async (date) => ({ date, result: await fetchShfeDay(date, code) })));
      for (const item of results) {
        addRows(item.result.rows);
        if (!item.result.rows.length) errors.push(`上期所 ${item.date}: ${item.result.error}`);
      }
    }

    const validRows: ShfeRow[] = [];
    for (const rows of fetched.values()) {
      for (const row of rows) {
        const issues = validateMarketRow(row);
        if (issues.length) errors.push(`${row.tradeDate} ${row.contract}: ${issues.join("、")}`);
        else validRows.push(row);
      }
    }
    const fetchedDates = new Set(validRows.map((row) => row.tradeDate)).size;
    if (!validRows.some(r=>r.source==='SINA')) {
      await recordSyncRun(db, code, {
        startDate, endDate, status: "failed", fetchedDates: 0, rowsUpserted: 0,
        error: errors.slice(0, 8).join("; ") || "全部行情源均未返回有效数据",
        trigger, qualityEvents: 0, rollEvents: 0, durationMs: Date.now() - startedAt,
      });
      runRecorded = true;
      return Response.json({ error: "未能从公开行情源取得有效数据", details: errors.slice(0, 5) }, { status: 502 });
    }

    const statements: D1PreparedStatement[] = [];
    if (code === "AL") for (const entry of calendarEntriesBetween(startDate, endDate)) {
      statements.push(db.prepare(`INSERT INTO trading_calendar
        (trade_date, is_trading_day, status, name, source, updated_at)
        VALUES (?, ?, 'scheduled', ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(trade_date) DO UPDATE SET
          is_trading_day=CASE WHEN trading_calendar.status='observed' THEN 1 ELSE excluded.is_trading_day END,
          status=CASE WHEN trading_calendar.status='observed' THEN trading_calendar.status ELSE excluded.status END,
          name=CASE WHEN trading_calendar.status='observed' THEN trading_calendar.name ELSE excluded.name END,
          source=CASE WHEN trading_calendar.status='observed' THEN trading_calendar.source ELSE excluded.source END,
          updated_at=CURRENT_TIMESTAMP`).bind(entry.date, entry.isTradingDay ? 1 : 0, entry.name, entry.source));
    }
    for (let i=0; i<validRows.length; i+=60) {
      statements.push(db.prepare(`INSERT INTO market_daily
        (trade_date, contract, product, previous_settlement, open, high, low, close, settlement,
         volume, open_interest, turnover, source, source_url, fetched_at)
        SELECT value->>'tradeDate',value->>'contract',?,value->>'previousSettlement',value->>'open',value->>'high',
          value->>'low',value->>'close',value->>'settlement',value->>'volume',value->>'openInterest',
          value->>'turnover',value->>'source',value->>'sourceUrl',CURRENT_TIMESTAMP FROM json_each(?) WHERE 1
        ON CONFLICT(trade_date, contract) DO UPDATE SET
          previous_settlement=excluded.previous_settlement, open=excluded.open, high=excluded.high, low=excluded.low,
          close=excluded.close, settlement=excluded.settlement, volume=excluded.volume,
          open_interest=excluded.open_interest, turnover=excluded.turnover, source=excluded.source,
          source_url=excluded.source_url, fetched_at=CURRENT_TIMESTAMP WHERE market_daily.product=excluded.product`)
        .bind(code,JSON.stringify(validRows.slice(i,i+60))));
    }
    await runBatches(db, statements);
    const [other,aux]=await extra;
    const rebuilt = await rebuildContinuous(db, startDate, endDate, code,other,prior);
    const signal=await newsSummary(db,code,endDate);
    await commitCache(db,code,endDate,{brief:{sources:aux.sources,verification:rebuilt.evidence,news:signal.info},
      series:{...aux.series,events:signal.series}});
    if(rebuilt.evidence?.status!=="verified")errors.push(rebuilt.evidence?.detail??"同日主力未核验");
    const remaining = await inspectWindow(db, endDate, code);
    if (remaining.missing.length) errors.unshift(`还有 ${remaining.missing.length} 个交易日缺少收盘价，最早 ${remaining.missing[0]}`);
    const status = errors.length || rebuilt.qualityEvents ? "partial" : "succeeded";
    await recordSyncRun(db, code, {
      startDate, endDate, status, fetchedDates, rowsUpserted: validRows.length,
      error: errors.slice(0, 8).join("; ") || null, trigger,
      qualityEvents: rebuilt.qualityEvents, rollEvents: rebuilt.rollEvents,
      durationMs: Date.now() - startedAt,
    });
    runRecorded = true;

    return Response.json({
      status,
      startDate,
      endDate,
      fetchedDates,
      rowsUpserted: validRows.length,
      missing: remaining.missing.length,
      filled: Math.max(0, window.missing.length - remaining.missing.length),
      officialDatesRequested: officialDates.length,
      continuousRows: rebuilt.continuousRows,
      rollEvents: rebuilt.rollEvents,
      qualityEvents: rebuilt.qualityEvents,
      currentContract: rebuilt.latest?.contract ?? null,
      calendarVersion: TRADING_CALENDAR_VERSION,
      errors: errors.slice(0, 5),
    });
  } catch (error) {
    const message = safeRequestError(error, "行情同步发生未知错误");
    if (!runRecorded && startDate && endDate) {
      await recordSyncRun(db, code, {
        startDate, endDate, status: "failed", fetchedDates: 0, rowsUpserted: 0,
        error: message, trigger, qualityEvents: 0, rollEvents: 0, durationMs: Date.now() - startedAt,
      }).catch(() => undefined);
    }
    return Response.json({ error: "行情同步失败", details: [message] }, { status: 500 });
  } finally {
    await releasePipelineLock(db, owner, code).catch(() => undefined);
  }
}
