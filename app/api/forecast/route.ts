import { getCache, withFactors } from "../../evidence";
import { parseProduct, quotesFor, lockName, type Product } from "../../instruments";
import { modelVersionFor, trainForecastModels, type AluminumRow, type TrainingReport } from "../../forecast-engine";
import { reconcileScores } from "../../score-ledger";
import { addExchangeTradingDays, latestExpectedTradingDate } from "../../trading-calendar";
export const dynamic = "force-dynamic";

type D1 = D1Database;

async function getDatabase() {
  const { env } = await import("cloudflare:workers");
  return env.DB as D1 | undefined;
}

async function loadRows(db: D1, code: Product) {
  const result = await db.prepare(`SELECT trade_date, contract, open, high, low, close, settlement, volume, open_interest,
      model_close, quality_status
    FROM (SELECT * FROM ${quotesFor(code)} ORDER BY trade_date DESC LIMIT 630)
    ORDER BY trade_date ASC`).all<Record<string, unknown>>();
  return result.results.map((row): AluminumRow => ({
    date: String(row.trade_date),
    contract: String(row.contract),
    open: Number(row.open),
    high: Number(row.high),
    low: Number(row.low),
    close: Number(row.close),
    settlement: Number(row.settlement),
    volume: Number(row.volume),
    openInterest: Number(row.open_interest),
    modelClose: row.model_close == null ? Number(row.close) : Number(row.model_close),
    qualityStatus: String(row.quality_status ?? "unverified"),
  }));
}

async function latestSnapshot(db: D1, code: Product) {
  return db.prepare(`SELECT id, data_date, model_version, source, row_count, report_json, created_at
    FROM forecast_snapshots WHERE product=? ORDER BY data_date DESC, id DESC LIMIT 1`).bind(code).first<Record<string, unknown>>();
}

function snapshotResponse(
  snapshot: Record<string, unknown>,
  tracking: Awaited<ReturnType<typeof reconcileScores>>["tracking"],
  history: Awaited<ReturnType<typeof reconcileScores>>["history"],
) {
  return {
    report: JSON.parse(String(snapshot.report_json)) as TrainingReport,
    snapshot: {
      id: Number(snapshot.id),
      dataDate: String(snapshot.data_date),
      modelVersion: String(snapshot.model_version),
      source: String(snapshot.source),
      rowCount: Number(snapshot.row_count),
      createdAt: String(snapshot.created_at),
    },
    tracking,
    history,
  };
}

export async function GET(request: Request) {
  const code = parseProduct(new URL(request.url).searchParams.get("symbol"));
  if (!code) return Response.json({error:"不支持的期货品种"},{status:400});
  const db = await getDatabase();
  if (!db) return Response.json({ error: "数据库尚未配置" }, { status: 503 });
  const snapshot = await latestSnapshot(db, code);
  const { tracking, history } = await reconcileScores(db, undefined, code);
  if (!snapshot) return Response.json({ error: "尚无预测快照", tracking }, { status: 404 });
  return Response.json(snapshotResponse(snapshot, tracking, history));
}

export async function POST(request: Request) {
  const code = parseProduct(new URL(request.url).searchParams.get("symbol"));
  if (!code) return Response.json({error:"不支持的期货品种"},{status:400});
  const db = await getDatabase();
  if (!db) return Response.json({ error: "数据库尚未配置" }, { status: 503 });
  const expected = latestExpectedTradingDate();
  const prior = await latestSnapshot(db, code);
  const hold = async (reason: string) => {
    const { tracking, history } = await reconcileScores(db, expected, code);
    if (!prior) return Response.json({ error: reason, tracking, history }, { status: 422 });
    return Response.json({ ...snapshotResponse(prior, tracking, history), notice: reason, held: true });
  };
  const lock = await db.prepare("SELECT 1 FROM pipeline_locks WHERE name=? AND locked_until > CURRENT_TIMESTAMP").bind(lockName(code)).first();
  if (lock) return Response.json({ status: "busy", error: "正在同步行情，完成后将重新核对" }, { status: 202 });
  const rows = withFactors(await loadRows(db, code),await getCache(db,code));
  if (rows.length < 120) return hold(`真实行情仅有 ${rows.length} 个交易日，暂不足以训练模型`);
  const sourceRow = await db.prepare(`SELECT source FROM ${quotesFor(code)} ORDER BY trade_date DESC LIMIT 1`).first<{ source: string }>();
  if (rows.at(-1)?.date !== expected) return hold(`缺少 ${expected} 的收盘行情，暂缓生成新预测`);
  if (rows.at(-1)?.qualityStatus === "critical") return hold("同日收盘价不一致，请先复核报价");
  if (prior?.model_version === modelVersionFor(rows,code)) {
    const count = await db.prepare("SELECT COUNT(*) AS n FROM forecast_points WHERE snapshot_id=?")
      .bind(Number(prior.id)).first<{n:number}>();
    if (count?.n === 6) {
      const { tracking, history } = await reconcileScores(db, expected, code);
      return Response.json(snapshotResponse(prior, tracking, history));
    }
  }
  let report: TrainingReport;
  try {
    report = trainForecastModels(rows,code);
  } catch (error) {
    return hold(error instanceof Error ? error.message : "当前数据无法建模");
  }
  const source = sourceRow?.source ?? "UNKNOWN";
  await db.prepare(`INSERT OR IGNORE INTO forecast_snapshots
    (product, data_date, model_version, source, row_count, report_json)
    VALUES (?, ?, ?, ?, ?, ?)`).bind(code, report.latestDate, report.modelVersion, source, report.rowCount, JSON.stringify(report)).run();
  const snapshot = await db.prepare(`SELECT id, data_date, model_version, source, row_count, report_json, created_at
    FROM forecast_snapshots WHERE product=? AND data_date = ? AND model_version = ? LIMIT 1`).bind(code, report.latestDate, report.modelVersion).first<Record<string, unknown>>();
  if (!snapshot) return Response.json({ error: "预测快照保存失败" }, { status: 500 });

  // A partial save can be retried without overwriting any issued price.
  const existing = await db.prepare("SELECT COUNT(*) AS count FROM forecast_points WHERE snapshot_id=?")
    .bind(Number(snapshot.id)).first<{count:number}>();
  if (Number(existing?.count) < 6) {
    const statements = ([1, 3, 5, 10, 20, 30] as const).map((horizon) => {
      const result = report.results[horizon];
      return db.prepare(`INSERT OR IGNORE INTO forecast_points
        (snapshot_id, horizon, target_date, current_price, target_price, probability,
         low_50, high_50, low_75, high_75, low_95, high_95)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
        Number(snapshot.id), horizon, addExchangeTradingDays(report.latestDate, horizon), report.currentPrice, result.target, result.probability,
        result.intervals[50].low, result.intervals[50].high,
        result.intervals[75].low, result.intervals[75].high,
        result.intervals[95].low, result.intervals[95].high,
      );
    });
    await db.batch(statements);
  }
  const { tracking, history } = await reconcileScores(db, undefined, code);
  return Response.json(snapshotResponse(snapshot, tracking, history));
}
