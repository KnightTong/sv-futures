import { quotesFor, type Product } from "./instruments.ts";
import { addExchangeTradingDays, latestExpectedTradingDate } from "./trading-calendar.ts";
import { summarizeTracking, trackingByHorizon } from "./tracking-metrics.ts";

export type SavedPoint = {
  id: number; horizon: number; data_date: string; target_date: string;
  current_price: number; target_price: number; actual_close: number | null;
  low_75: number; high_75: number; evaluated_at: string | null;
  model_version: string; created_at: string;
};

// The forecast time belongs to the snapshot. Missing quotes can never change
// its horizon. A premature/late forecast does not count as an out-of-sample hit.
export function settle(row: SavedPoint, closes: Map<string, number>, cutoff: string) {
  const targetDate = addExchangeTradingDays(row.data_date, row.horizon);
  const due = targetDate <= cutoff;
  const quote = closes.get(targetDate);
  const stamp = row.created_at.replace(" ", "T");
  const issued = Date.parse(/Z$|[+-]\d\d:\d\d$/.test(stamp) ? stamp : stamp + "Z");
  const supplemental = row.model_version?.startsWith("POLICY-V3.") && (issued < Date.parse(row.data_date+"T16:20:00+08:00") ||
    issued >= Date.parse(row.data_date+"T21:00:00+08:00"));
  const late = supplemental || !Number.isFinite(issued) || issued >= Date.parse(targetDate + "T15:00:00+08:00");
  const actualClose = due && !late && quote != null && Number.isFinite(quote) && quote > 0 ? quote : null;
  return {
    id: row.id, horizon: row.horizon, forecastDate: row.data_date, targetDate, actualClose,
    modelVersion: row.model_version, createdAt: row.created_at, currentPrice: row.current_price,
    targetPrice: row.target_price, low75: row.low_75, high75: row.high_75,
    state: late ? "late" : !due ? "pending" : actualClose == null ? "missing" : "scored",
  };
}

export function summarizeLedger(ledger: ReturnType<typeof settle>[]) {
  // One issued version per horizon and date. Keep the latest eligible issue
  // and expose the original versions in the detail list.
  const latest = new Map<string, typeof ledger[number]>();
  for (const point of ledger) {
    if (point.state === "late") continue;
    const key = String(point.horizon) + "/" + point.targetDate;
    if (point.id > (latest.get(key)?.id ?? -1)) latest.set(key, point);
  }
  const unique = [...latest.values()].sort((a,b) => a.targetDate.localeCompare(b.targetDate));
  const history = unique.flatMap(p => p.actualClose == null ? [] : [{ ...p, actualClose: p.actualClose }]);
  const byHorizon = trackingByHorizon(history);
  const selected = new Set(unique.map(p => p.id));
  const tracking = {
    ...summarizeTracking(history),
    rawEvaluated: ledger.filter(p => p.state === "scored").length,
    missing: unique.filter(p => p.state === "missing").length,
    byHorizon: Object.fromEntries(Object.entries(byHorizon).map(([key, value]) => {
      const group = unique.filter(p => p.horizon === Number(key));
      const details = ledger.filter(p => p.horizon === Number(key)).sort((a,b) => b.id - a.id).slice(0, 90);
      return [key, { ...value, missing: group.filter(p => p.state === "missing").length,
        pending: group.filter(p => p.state === "pending").length,
        records: details.map(p => ({ ...p, selected: selected.has(p.id) })) }];
    })),
  };
  return { tracking, history: history.slice(-2520) };
}

export async function reconcileScores(db: D1Database, cutoff = latestExpectedTradingDate(), code: Product = 'AL') {
  const [points, prices, snapshots] = await Promise.all([
    db.prepare(`SELECT p.id, p.horizon, p.target_date, p.actual_close, p.evaluated_at, p.current_price,
      p.target_price, p.low_75, p.high_75, s.data_date, s.created_at, s.model_version
      FROM forecast_points p JOIN forecast_snapshots s ON p.snapshot_id=s.id WHERE s.product=? ORDER BY p.id`).bind(code).all<SavedPoint>(),
    db.prepare(`SELECT trade_date, close FROM ${quotesFor(code)} WHERE trade_date <= ?`).bind(cutoff).all<{trade_date:string;close:number}>(),
    db.prepare("SELECT COUNT(*) AS count FROM forecast_snapshots WHERE product=?").bind(code).first<{count:number}>(),
  ]);
  const pricesByDate = new Map(prices.results.map(row => [row.trade_date, row.close]));
  const batches: D1PreparedStatement[][] = [[]];
  const ledger = points.results.map(row => {
    const result = settle(row, pricesByDate, cutoff);
    const { targetDate, actualClose } = result;
    if (row.target_date !== targetDate || row.actual_close !== actualClose) {
      if (batches.at(-1)!.length > 58) batches.push([]);
      const updates = batches.at(-1)!;
      // Conditional INSERT + UPDATE in the same D1 transaction makes parallel
      // page loads idempotent. Do not journal ordinary first-time settlement.
      if (row.target_date !== targetDate || row.actual_close != null) {
        updates.push(db.prepare(`INSERT INTO forecast_score_revisions
          (point_id, old_target, old_close, old_evaluated_at, new_target, new_close, reason)
          SELECT id, target_date, actual_close, evaluated_at, ?, ?, ? FROM forecast_points
          WHERE id=? AND target_date=? AND actual_close IS ?`).bind(targetDate, actualClose,
          row.target_date !== targetDate ? "calendar" : result.state === "late" ? "late" : "quote",
          row.id, row.target_date, row.actual_close));
      }
      updates.push(db.prepare(`UPDATE forecast_points SET target_date=?, actual_close=?,
        evaluated_at=CASE WHEN ? IS NULL THEN NULL ELSE CURRENT_TIMESTAMP END
        WHERE id=? AND target_date=? AND actual_close IS ?`)
        .bind(targetDate, actualClose, actualClose, row.id, row.target_date, row.actual_close));
    }
    return result;
  });
  // Keep each revision with its update, even at a batch boundary.
  for (const batch of batches) if (batch.length) await db.batch(batch);
  const { tracking, history } = summarizeLedger(ledger);
  return { tracking: { ...tracking, currentByHorizon:summarizeLedger(ledger.filter(p=>p.modelVersion.startsWith("POLICY-V3."))).tracking.byHorizon, snapshotCount: Number(snapshots?.count ?? 0) }, history };
}

