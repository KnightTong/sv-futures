import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {selectMethod,priceBands,summarizePolicy} from "../app/strategy.ts";
import {explainTerms,trainHorizon,parseAluminumCsv} from "../app/forecast-engine.ts";
import {verifyQuote,readVendor,withFactors,monitoredSeries} from "../app/evidence.ts";
import {newsValue,summarizeNews} from "../app/news-signals.ts";
import {settle,summarizeLedger} from "../app/score-ledger.ts";
import {purchaseFields,reviewPurchases} from "../app/procurement-math.ts";

const obs=(value={})=>({date:"2026-12-14",close:20000,method:"flat",actual:.02,scale:.01,
  rates:{ridge:.018,trend:.01,revert:-.022,flat:0,momentum:-.005},...value});
const records=Array.from({length:120},()=>obs());
test("two blocks and both baselines are required, including margin",()=>{
  assert.equal(selectMethod(records.slice(1)).method,"flat");
  assert.equal(selectMethod(records).method,"ridge");
  const fragile=records.map((r,i)=>i<60?obs({actual:.001}):obs());
  assert.equal(selectMethod(fragile).method,"flat");
  assert.equal(selectMethod(records.map(r=>obs({rates:{...r.rates,momentum:.02}}))).method,"flat");
  assert.equal(selectMethod(records.map(r=>obs({rates:{...r.rates,ridge:.0001,trend:0}}))).method,"flat");
});
test("calendar prefix predictions do not see future prices, factors or outcomes",()=>{
  const csv=readFileSync("tests/fixtures/aluminum-180.csv","utf8");
  const rows=parseAluminumCsv(csv).map((r,i)=>({...r,peer:5+i,other:12+i}));
  const positions=rows.map((_,k)=>k);
  const original=[],revision=[];
  const limit=rows.length-11;
  trainHorizon(rows,3,positions,p=>original.push(p));
  trainHorizon(rows.map((r,i)=>i>=limit?{...r,close:r.close*1.3,peer:r.peer*9}:r),3,positions,p=>revision.push(p));
  assert.ok(original.length>110);
  assert.deepEqual(original.filter(p=>p.origin<rows[limit].date),revision.filter(p=>p.origin<rows[limit].date));
  assert.ok(original.every(p=>p.trainedThrough<=p.origin && p.origin<p.target));
});
test("factor contributions retain signs and scale exactly, no assigned leading fraction",()=>{
  const f=explainTerms([{index:1,raw:-.03},{index:4,raw:.01}],"AL");
  assert.deepEqual(f.map(x=>[x.value,x.share]),[[-3,75],[1,25]]);
  assert.deepEqual(explainTerms([{index:1,raw:0}],"CU"),[]);
});
test("fallback windows are kept in MAE and coverage but not direction counts",()=>{
  const r=records.map((s,i)=>({...s,band:i<90?[19600,20400]:[19900,20100]}));
  const m=summarizePolicy(r,"AL");
  assert.equal(m.coverage,75);assert.equal(m.directionAccuracy,null);
  assert.equal(m.mae,m.flatMae);
  assert.deepEqual(priceBands(records,20000,0,.01,"AL")[75],{low:19600,high:20400});
});
const base={tradeDate:"2026-12-16",contract:"ZN0",source:"SINA",volume:35,openInterest:15,open:20000,low:19900,high:20200,close:20050};
const official={...base,contract:"ZN2702",source:"SHFE"};
test("contract identification ignores price closeness and volume rank, flags conflicts and ambiguity",()=>{
  const big={...official,contract:"ZN2701",volume:100};
  assert.equal(verifyQuote("ZN",base,[big]).status,"unaligned");
  assert.equal(verifyQuote("ZN",base,[official,big]).contract,"ZN2702");
  assert.equal(verifyQuote("ZN",base,[official,{...official,contract:"ZN2703"}]).status,"unaligned");
  const mismatch=monitoredSeries([base,big,{...official,close:20055}],"ZN",base.tradeDate,{});
  assert.equal(mismatch.evidence.status,"critical");
  assert.equal(mismatch.qualityEvents.length,1);
  assert.equal(mismatch.continuous[0].close,20050);
  assert.equal(verifyQuote("ZN",base,[]).status,"unverified");
});
test("alternate vendor requires right product and matching session",()=>{
  const last={data:{market:113,code:"znm",klines:["2026-12-16,20000,20050,20200,19900,35"]}};
  assert.equal(readVendor(last,"AU",base.tradeDate),null);
  assert.equal(readVendor(last,"ZN","2026-12-15"),null);
  const vendor=readVendor(last,"ZN",base.tradeDate);
  assert.equal(verifyQuote("ZN",base,[],{vendor}).status,"vendor_match");
});
test("context data is lagged and expires, actual first observation sets news effective date",()=>{
  const signal=summarizeNews([{observed:"2026-12-11T01:00:00Z",headline:"沪镍供应收紧",score:1}],"2026-12-11");
  assert.equal(signal.info.nextDate,"2026-12-14");
  assert.equal(signal.series.length,0);
  assert.equal(newsValue("减产和复产的消息同时传来"),0);
  const factors=withFactors(["2026-12-11","2026-12-14","2026-12-25"].map(date=>({date})),{
    brief:{sources:[{key:"peer",delay:1},{key:"usdCny",delay:9}]},
    series:{peer:[["2026-12-11",2]],usdCny:[["2026-12-10",7]],events:[["2026-12-14",1]]}});
  assert.deepEqual(factors.map(r=>r.peer),[undefined,2,undefined]);
  assert.deepEqual(factors.map(r=>r.eventScore),[undefined,1,0]);
  assert.equal(factors[1].usdCny,undefined);
});
test("supplements are never scored and cannot displace the on-time V3 result",()=>{
  const row={horizon:1,data_date:"2026-12-14",current_price:100,target_price:100,low_75:90,high_75:110,model_version:"POLICY-V3.0-AL"};
  const ledger=["08:19:59","08:20:00","12:59:59","13:00:00"].map((at,id)=>settle({...row,created_at:"2026-12-14 "+at,id},new Map([["2026-12-15",101]]),"2026-12-16"));
  assert.deepEqual(ledger.map(o=>o.state),["late","scored","scored","late"]);
  const result=summarizeLedger(ledger);
  assert.equal(result.history.length,1);assert.equal(result.history[0].id,2);
  assert.equal(result.tracking.directionAccuracy,null);
});
test("local purchasing review respects allocated stock, locked and excess quantities, costs, dates, units and duplicates",()=>{
  const row="B01,2026-12-01,2026-12-10,AL,吨,100,25,15,80,20000,19900,800";
  const calc=(entries)=>reviewPurchases(purchaseFields.join(",")+"\n"+entries,"AL","2026-12-17");
  const p=calc(row);
  assert.equal(p.qty,60);assert.equal(p.excluded,20);assert.equal(p.allocated,600);assert.equal(p.variance,5400);
  assert.throws(()=>calc(row+"\n"+row),/重复/);
  assert.throws(()=>calc(row.replace("吨","克")),/单位/);
  assert.throws(()=>calc(row.replace("12-01","12-11")),/基准日/);
  assert.throws(()=>calc(row.replace("25,15",",15")),/库存/);
  assert.throws(()=>calc(row.replace("AL","AU")),/当前看板/);
});

import {readMacro,acquireFactors} from "../app/evidence.ts";
test("macro history checks series IDs, keeps negative rates and discards missing entries",()=>{
  assert.deepEqual(readMacro("observation_date,DFII10\n2026-07-01,-0.05\n2026-07-02,.\n","DFII10"),[["2026-07-01",-.05]]);
  assert.deepEqual(readMacro("observation_date,DFII10\n2026-07-01,-0.05","DEXCHUS"),[]);
  assert.deepEqual(readMacro("<h2>DFII10</h2><tr><td>2026-06-01</td><td>1.66</td></tr>","DFII10"),[["2026-06-01",1.66]]);
  assert.deepEqual(readMacro("<h2>Historical Rates for the Chinese Renminbi</h2><tr><td>3-JAN-26</td><td>7.1139</td></tr>","DEXCHUS"),[["2026-01-03",7.1139]]);
});
test("provider outage falls back to official table and never shifts an existing published value",async t=>{
  t.mock.method(globalThis,"fetch",async url=>{
    if(!url.endsWith("/data/DEXCHUS"))return new Response("",{status:520});
    return new Response("DEXCHUS\n"+Array.from({length:25},(_,i)=>"2026-11-"+String(i+1).padStart(2,"0")+" 7.100").join("\n"));
  });
  const data=await acquireFactors("AL","2026-11-25",{series:{usdCny:[["2026-11-19",7.01]]}});
  assert.equal(data.series.usdCny.length,25);
  assert.equal(data.series.usdCny[18][1],7.01);
  assert.equal(data.series.peer.length,0);
});
