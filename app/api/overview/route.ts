import { products, quotesFor, type QuoteSummary } from "../../instruments";
import { latestExpectedTradingDate } from "../../trading-calendar";
export const dynamic = "force-dynamic";

export async function GET() {
  const { env } = await import("cloudflare:workers");
  const db = env.DB as D1Database | undefined;
  if (!db) return Response.json({error:"数据库尚未配置"},{status:503});
  const expected = latestExpectedTradingDate();
  const summaries = await db.batch(products.map(code => db.prepare(`
    WITH last_quotes AS (
      SELECT trade_date, close, quality_status FROM ${quotesFor(code)} ORDER BY trade_date DESC LIMIT 2
    ), last_issue AS (
      SELECT id, data_date, report_json FROM forecast_snapshots WHERE product=? ORDER BY data_date DESC, id DESC LIMIT 1
    )
    SELECT (SELECT trade_date FROM last_quotes ORDER BY trade_date DESC LIMIT 1) AS date,
      (SELECT close FROM last_quotes ORDER BY trade_date DESC LIMIT 1) AS close,
      (SELECT close FROM last_quotes ORDER BY trade_date DESC LIMIT 1 OFFSET 1) AS previous,
      (SELECT quality_status FROM last_quotes ORDER BY trade_date DESC LIMIT 1) AS quality,
      (SELECT data_date FROM last_issue) AS snapshot,
      (SELECT json_object(${[1,3,5,10,20,30].map(h=>`'${h}',json_object(
        'method',json_extract(report_json,'$.results."${h}".method'),
        'methodName',json_extract(report_json,'$.results."${h}".methodName'),
        'coverage',json_extract(report_json,'$.results."${h}".metrics.coverage'),
        'active',json_extract(report_json,'$.results."${h}".metrics.active'),
        'target', json_extract(report_json,'$.results."${h}".target'),
        'mae', json_extract(report_json,'$.results."${h}".metrics.mae'),
        'flat', json_extract(report_json,'$.results."${h}".metrics.flatMae'),
        'momentum', json_extract(report_json,'$.results."${h}".metrics.baselineMae'),
        'samples', json_extract(report_json,'$.results."${h}".metrics.samples'))`).join(",")})
        FROM last_issue) AS horizons,
      (SELECT COUNT(*) FROM forecast_points WHERE snapshot_id=(SELECT id FROM last_issue)) AS points
  `).bind(code)));
  const data = products.map((code,index) => {
    const [row] = (summaries[index] as { results: Array<Record<string,unknown>> }).results;
    return { code, expected, ...row, horizons: row.horizons ? JSON.parse(String(row.horizons)) : null } as QuoteSummary;
  });
  return Response.json(data, {headers:{"cache-control":"no-store"}});
}
