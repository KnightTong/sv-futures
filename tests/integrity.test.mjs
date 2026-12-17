import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { settle, reconcileScores, summarizeLedger } from "../app/score-ledger.ts";
import { addExchangeTradingDays, exchangeTradingDatesBetween, missingSessions } from "../app/trading-calendar.ts";
import { parseAluminumCsv, trainForecastModels, trainHorizon } from "../app/forecast-engine.ts";

const row = {id:2238, data_date:"2026-07-28", created_at:"2026-07-29 05:56:01",
  target_date:"2026-12-04", current_price:23220, target_price:22510, actual_close:20535,
  horizon:30, model_version:"v2", low_75:21840, high_75:23155};
const quotes = new Map([["2026-09-08",24460],["2026-12-04",20535]]);
const end = "2026-12-15";

test("repair the 30-session forecast by calendar, never count a later price", () => {
  const point = settle(row, quotes, end);
  assert.equal(point.targetDate, "2026-09-08");
  assert.equal(point.actualClose, 24460);
  assert.equal(summarizeLedger([point]).tracking.directionAccuracy, 0);
  assert.equal(settle(row, new Map([["2026-12-04",20535]]), end).state, "missing");
  assert.equal(settle(row, quotes, "2026-09-07").state, "pending");
  assert.equal(settle({...row,created_at:"2026-09-08 08:00:00"}, quotes, end).state,"late");
  assert.equal(settle({...row,horizon:1},quotes,end).targetDate,"2026-07-29");
});

test("deduplicate model versions for statistics and graph, preserve both in detail", () => {
  const point = settle(row, quotes, end);
  const {tracking,history} = summarizeLedger([point,{...point,id:2237}]);
  assert.equal(tracking.evaluated,1);
  assert.equal(tracking.rawEvaluated,2);
  assert.equal(tracking.byHorizon[30].records.length,2);
  assert.equal(history[0].id,2238);
});

test("106 sessions include three missing ranges even with current last close", () => {
  const dates = exchangeTradingDatesBetween("2026-07-13",end);
  const observed = dates.filter(d => !(d>="2026-07-29" && d<="2026-09-04" ||
    d>="2026-09-24" && d<="2026-10-30" || d>="2026-11-18" && d<="2026-11-27"));
  const {missing,gaps,expectedCount} = missingSessions(observed,dates[0],end);
  assert.equal(expectedCount,106);
  assert.equal(missing.length,57);
  assert.deepEqual(gaps.map(g=>g.count),[28,21,8]);
  assert.equal(addExchangeTradingDays("2026-12-31",1),"2027-01-04");
});

test("civil dates, bad rows, and contract choice are explicit", () => {
  const header="日期,合约,收盘价\n";
  assert.equal(parseAluminumCsv(header+"2026/7/8,AL0,21200")[0].date,"2026-07-08");
  assert.throws(()=>parseAluminumCsv(header+"\n20260231,AL0,20100"),/第 3 行/);
  const data=header+"20260708,AL1,20100\n20260708,AL2,20300";
  assert.throws(()=>parseAluminumCsv(data),/多个合约/);
  assert.equal(parseAluminumCsv(data,"AL1")[0].close,20100);
  assert.throws(()=>parseAluminumCsv(data.replace("AL2","AL1")),/重复/);
});

const rows = exchangeTradingDatesBetween("2025-10-01","2026-08-26").map((date,i)=>{
  const close=20000+i*7+Math.round(Math.sin(i/3)*35);
  return {date,open:close,high:close+10,low:close-10,close,settlement:close,volume:1000+i,openInterest:333,inventory:100+i};
});
test("all six rolling forecasts are unchanged if later prices and optional fields change",()=>{
  const positions=rows.map((_,i)=>i);
  for(const h of [1,3,5,10,20,30]){
    const first=[],second=[];
    trainHorizon(rows,h,positions,x=>first.push(x));
    assert.ok(first.every(p=>p.trainedThrough<=p.origin && p.target===addExchangeTradingDays(p.origin,h)));
    const day = first[3].origin;
    const changed=rows.map(r=>r.date<=day?r:{...r,close:r.close*2, inventory:undefined});
    trainHorizon(changed,h,positions,x=>second.push(x));
    assert.deepEqual(first.slice(0,4),second.slice(0,4));
  }
});
test("gaps crossing features or outcomes are skipped, including the last 20-day momentum",()=>{
  const filtered = rows.filter((_,i)=>i!==rows.length-62);
  const positions = filtered.map(r=>rows.indexOf(r));
  const log=[];
  trainHorizon(filtered,10,positions,x=>log.push(x));
  const gap=rows.at(-62).date;
  assert.ok(log.every(p=>p.target<gap||addExchangeTradingDays(p.origin,-20)>gap));
  assert.throws(()=>trainForecastModels(rows.filter((_,i)=>i!==rows.length-9)),/不连续/);
});

test("migrations, correction audit and later backfill are idempotent", async()=>{
  const db = new DatabaseSync(":memory:");
  for(const f of readdirSync("drizzle").filter(x=>x.endsWith(".sql")).sort())db.exec(readFileSync("drizzle/"+f,"utf8"));
  db.exec(`INSERT INTO forecast_snapshots (id,data_date,model_version,source,row_count,report_json,created_at)
    VALUES(374,'2026-07-28','RIDGE-V2.2','SINA',500,'{}','2026-07-29 05:56:01');
    INSERT INTO forecast_points VALUES (2238,374,30,'2026-12-04',23220,22510,13,22140,22970,21840,23155,21275,24005,20535,'2026-12-16',CURRENT_TIMESTAMP);
    INSERT INTO continuous_daily (trade_date,contract,open,high,low,close,settlement,volume,open_interest) VALUES ('2026-12-04','AL0',20535,20535,20535,20535,20535,1,1);`);
  const d1={prepare(q){
    const stmt=db.prepare(q);
    return {params:[],bind(...p){this.params=p;return this},first(){return stmt.get(...this.params)},all(){return {results:stmt.all(...this.params)}},run(){stmt.run(...this.params)}};
  },batch(stmts){db.exec("BEGIN");for (const st of stmts)st.run();db.exec("COMMIT")}};
  const empty=await reconcileScores(d1,end);
  assert.equal(empty.tracking.missing,1);
  assert.equal(db.prepare("select actual_close from forecast_points").get().actual_close,null);
  db.exec(`INSERT INTO continuous_daily (trade_date,contract,open,high,low,close,settlement,volume,open_interest) VALUES ('2026-09-08','AL0',24460,24460,24460,24460,24460,1,1)`);
  await reconcileScores(d1,end);
  const result=await reconcileScores(d1,end);
  assert.equal(result.tracking.directionAccuracy,0);
  const audits=db.prepare("select * from forecast_score_revisions").all();
  assert.equal(audits.length,1);
  assert.equal(audits[0].old_close,20535);
  assert.equal(audits[0].new_target,"2026-09-08");
  assert.equal(db.prepare("select target_price from forecast_points").get().target_price,22510);
  db.close();
});
