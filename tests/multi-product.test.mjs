import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { registerHooks } from "node:module";
import { readFileSync,readdirSync } from "node:fs";
import { compareError, instruments, products, tickPrice, parseProduct, quotesFor, priceFormat } from "../app/instruments.ts";
import { trainForecastModels } from "../app/forecast-engine.ts";
import { exchangeTradingDatesBetween, latestExpectedTradingDate } from "../app/trading-calendar.ts";
import { reconcileScores } from "../app/score-ledger.ts";

function testDB() {
  const db=new DatabaseSync(":memory:");
  for(const f of readdirSync("drizzle").filter(f=>f.endsWith(".sql")).sort())db.exec(readFileSync("drizzle/"+f,"utf8"));
  const d1={
    prepare(sql){
      const st=db.prepare(sql);
      return {args:[],bind(...args){this.args=args;return this},run(){return st.run(...this.args)},
        first(){return st.get(...this.args) ?? null},all(){return {results:st.all(...this.args)}}};
    },
    batch(stmts){db.exec("BEGIN");try {const data=stmts.map(st=>st.all());db.exec("COMMIT");return data}
      catch(e){db.exec("ROLLBACK");throw e}}
  };
  return {db,d1};
}

test("the allowlist rejects unknown markets and matches exchange ticks",()=>{
  assert.equal(parseProduct(null),"AL");
  assert.equal(parseProduct("au"),"AU");
  assert.equal(parseProduct(""),null);
  assert.equal(parseProduct("CL"),null);
  assert.equal(parseProduct("constructor"),null);
  assert.throws(()=>quotesFor("TEST"));
  assert.deepEqual(products.map(code=>instruments[code].tick),[5,10,5,10,1,1,.02]);
  assert.equal(tickPrice(959.57,"AU"),959.58);
  assert.equal(priceFormat("AU").format(880.2),"880.20");
  assert.equal(tickPrice(97716,"CU"),97720);
  assert.equal(tickPrice(4512.4,"HC"),4512);
  assert.throws(()=>trainForecastModels([{contract:"AL0"}],"AU"),/不符/);
});

test("a gold and aluminum evaluation sharing a date settle separately",async()=>{
  const {db,d1}=testDB();
  db.exec(`INSERT INTO continuous_daily (trade_date,contract,open,high,low,close,settlement,volume,open_interest)
    VALUES ('2026-09-08','AL0',21200,21200,21200,21200,21200,11,1);
    INSERT INTO futures_daily (product,trade_date,contract,open,high,low,close,settlement,volume,open_interest)
    VALUES ('AU','2026-09-08','AU0',810.02,810.02,810.02,810.02,810.02,2,1);`);
  for (const [id,code] of [[1,"AL"],[2,"AU"]]){
    db.prepare(`INSERT INTO forecast_snapshots (id,product,data_date,model_version,source,row_count,report_json,created_at)
      VALUES(?,?,'2026-09-07',?,'SINA',125,'{}','2026-09-07 10:00:00')`).run(id,code,"v-"+code);
    db.prepare(`INSERT INTO forecast_points VALUES (?,?,1,'2026-09-08',810,811,50,800,820,790,830,780,840,NULL,NULL,CURRENT_TIMESTAMP)`).run(id,id);
  }
  const gold=await reconcileScores(d1,"2026-09-10","AU");
  assert.equal(gold.tracking.snapshotCount,1);
  assert.equal(gold.history.length,1);
  assert.equal(gold.history[0].actualClose,810.02);
  assert.equal(db.prepare("SELECT actual_close FROM forecast_points WHERE id=1").get().actual_close,null);
  const al=await reconcileScores(d1,"2026-09-10");
  assert.equal(al.history[0].actualClose,21200);
  assert.equal((await reconcileScores(d1,"2026-09-10","CU")).tracking.evaluated,0);
  db.close();
});

test("route integration: independent ingestion, comparison, six horizons per market, repeated sync",async(t)=>{
  const {db,d1}=testDB();
  globalThis.testWorkerDatabase=d1;
  const hooks=registerHooks({resolve(specifier,ctx,next) {
    if (specifier==="cloudflare:workers")return {shortCircuit:true,url:"data:text/javascript,export const env={DB:globalThis.testWorkerDatabase}"};
    if (specifier.startsWith("../") && !specifier.endsWith(".ts") && ctx.parentURL.includes("/app/api/")) return next(specifier+".ts",ctx);
    return next(specifier,ctx);
  }});
  t.after(()=>{hooks.deregister();delete globalThis.testWorkerDatabase;db.close()});
  const market=await import("../app/api/market/sync/route.ts");
  const forecast=await import("../app/api/forecast/route.ts");
  const overview=await import("../app/api/overview/route.ts");
  const expected=latestExpectedTradingDate();
  const start=new Date(Date.parse(expected)-730*86400000).toISOString().slice(0,10);
  const dates=exchangeTradingDatesBetween(start,expected);
  const data={};
  for (const [n,code] of products.entries()) {
    data[code]=dates.map((d,i)=>{
      const c=tickPrice((code==="AU"?880:19000+n*1000)*(1+0.013*Math.sin(i/13)+i/15000),code);
      return {d,c,o:c,h:c,l:c,v:1000+i,p:1800+i};
    });
  }
  t.mock.method(globalThis,"fetch",async (url)=>{
    const u = new URL(url);
    if (u.hostname.includes("shfe"))return new Response("",{status:530});
    const code = u.searchParams.get("symbol").slice(0,-1);
    return Response.json(data[code]);
  });
  const req=code=>new Request("https://example.test/?symbol="+code,{method:"POST",body:"{}"});
  assert.equal((await market.POST(req("ABC"))).status,400);
  assert.equal((await forecast.POST(req("ABC"))).status,400);
  for(const code of products) {
    const resp=await market.POST(req(code));
    const run=await resp.json();
    assert.equal(run.status,"partial",JSON.stringify(run));
    assert.equal(run.missing,0);
    assert.equal((await (await market.POST(req(code))).json()).cached,true);
    const status=await (await market.GET(req(code))).json();
    assert.equal(status.code,code);
    assert.equal(status.quality.currentContract,code+"0");
    assert.equal(status.rowCount,dates.length);
    assert.equal(status.quality.latestStatus,"unverified");
    const f=await (await forecast.POST(req(code))).json();
    assert.equal(f.snapshot?.dataDate,expected,JSON.stringify(f.error));
    assert.equal(f.report.currentPrice,data[code].at(-1).c);
    assert.equal(f.report.results[30].metrics.samples,240);
    assert.equal(f.tracking.snapshotCount,1);
    assert.equal(f.tracking.evaluated,0);
    for (const r of Object.values(f.report.results)) {
      assert.equal(tickPrice(r.target,code),r.target);
      assert.equal(tickPrice(r.low,code),r.low);
      assert.equal(tickPrice(r.high,code),r.high);
      const avg=data[code].slice(-240).reduce((sum,day,i)=>sum+Math.abs(day.c/data[code].at(i-240-r.days).c-1),0)/240*100;
      assert.equal(r.metrics.flatMae,Number(avg.toFixed(2)));
    }
    assert.equal((await (await forecast.POST(req(code))).json()).snapshot.id,f.snapshot.id);
  }
  const result=await (await overview.GET()).json();
  assert.equal(result.length,7);
  for (const row of result) {
    assert.equal(row.close,data[row.code].at(-1).c);
    assert.equal(row.points,6);
    assert.equal(row.snapshot,expected);
    assert.equal(row.horizons[30].samples,240);
    assert.ok(row.horizons[30].flat>0);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM forecast_points").get().n,42);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sync_runs").get().n,7);
});

test("horizon overview compares the lower-error benchmark and does not mark missing rows as wins",()=>{
  const fit={mae:2.26,flat:2.42,momentum:2.31,samples:60};
  assert.equal(compareError(fit),-0.05);
  assert.equal(compareError({...fit,mae:2.31}),0);
  assert.equal(compareError({...fit,mae:2.32}),0.01);
  assert.equal(compareError({...fit,samples:15}),null);
  assert.equal(compareError({...fit,flat:null}),null);
  assert.equal(compareError(null),null);
});

import {recordNews,newsSummary} from "../app/news-signals.ts";
test("new headline is unique by product and title, effective only after the first observation",async()=>{
  const {d1,db}=testDB();
  const item={title:"铜矿供应收紧",sourceName:"test",publishedAt:new Date(Date.now()-120000).toISOString(),url:"https://example.org/news"};
  await recordNews(d1,[item,{...item,url:"https://example.org/2"}],[]);
  await recordNews(d1,[item],[]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM news_observations").get().n,1);
  const result = await newsSummary(d1,"CU","2020-01-01");
  assert.equal(result.info.nextScore,1);
  assert.equal(result.info.days,0);
  assert.deepEqual(result.series,[]);
});
