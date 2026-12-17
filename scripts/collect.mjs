import {DatabaseSync} from 'node:sqlite';
import {registerHooks} from 'node:module';
import {mkdirSync,readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {products} from '../app/instruments.ts';
import {latestExpectedTradingDate,addExchangeTradingDays} from '../app/trading-calendar.ts';

mkdirSync("state",{recursive:true});
mkdirSync("public/data",{recursive:true});
const day=latestExpectedTradingDate();
const db=new DatabaseSync('state/market.sqlite');
db.exec("CREATE TABLE IF NOT EXISTS pages_versions (name TEXT PRIMARY KEY)");
for(const file of readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort()){
  if(db.prepare("SELECT 1 FROM pages_versions WHERE name=?").get(file))continue;
  db.exec('BEGIN');
  try{
    db.exec(readFileSync('drizzle/'+file,'utf8'));
    db.prepare('INSERT INTO pages_versions VALUES (?)').run(file);
    db.exec("COMMIT");
  }catch(e){db.exec("ROLLBACK");throw e}
}
globalThis.pagesDatabase={
  prepare(sql){
    const st=db.prepare(sql);
    return {args:[],bind(...args){this.args=args;return this},run(){return st.run(...this.args)},
      first(){return st.get(...this.args)??null},all(){return {results:st.all(...this.args)}}};
  },
  batch(stmts){
    db.exec("BEGIN");
    try{const rows=stmts.map(s=>s.all());db.exec("COMMIT");return rows}
    catch(e){db.exec("ROLLBACK");throw e}
  }
};
registerHooks({resolve(name,ctx,next){
  if(name==="cloudflare:workers")return {shortCircuit:true,url:"data:text/javascript,export const env={DB:globalThis.pagesDatabase}"};
  if(name.startsWith("../")&&!name.endsWith(".ts")&&ctx.parentURL.includes("/app/api/"))return next(name+".ts",ctx);
  return next(name,ctx);
}});
const market=await import('../app/api/market/sync/route.ts');
const forecast=await import('../app/api/forecast/route.ts');
const overview=await import('../app/api/overview/route.ts');
const events=await import('../app/api/events/route.ts');
const req=(code,method="GET")=>new Request("https://scheduled.internal/?symbol="+code,{method,body:method==="POST"?"{}":undefined});
const save=(name,data)=>writeFileSync("public/data/"+name+".json",JSON.stringify(data));
const prior=await (await overview.GET()).json();
const result=[];
for(const code of products){
  let status=await (await market.GET(req(code))).json();
  const old=prior.find(r=>r.code===code);
  const ready=old.snapshot===day && old.date===day && old.points===6 && old.quality==="verified" && !status.coverage.missing;
  if(!ready){
    try {
      const response=await market.POST(req(code,"POST"));
      if(!response.ok)console.warn(code,"quote feed",response.status);
    }catch(e){console.warn(code,e.message)}
    status=await (await market.GET(req(code))).json();
  }
  let bundle;
  if(!ready && status.latestDate===day && status.quality.latestStatus!=="critical"){
    try{
      const response=await forecast.POST(req(code,"POST"));
      if(response.ok)bundle=await response.json();
    }catch(e){console.warn(code,e.message)}
  }
  if(!bundle?.report)bundle=await (await forecast.GET(req(code))).json();
  const points=db.prepare("SELECT horizon,target_date,current_price FROM forecast_points WHERE snapshot_id=? ORDER BY horizon").all(bundle.snapshot?.id??-1);
  const valid=points.length===6 && points.every((p,i)=>p.horizon===[1,3,5,10,20,30][i]&&p.target_date===addExchangeTradingDays(day,p.horizon)&&p.current_price===status.rows.at(-1)?.close);
  const complete=valid && status.latestDate===day && bundle.snapshot?.dataDate===day && !bundle.held && status.quality.latestStatus!=="critical";
  if(!complete){bundle.held=true;bundle.notice="缺少当期行情或完整快照，已暂停更新。"}
  status.schedule="交易日 16:20 后分轮检查（北京时间）";
  save(code,{status,bundle});
  const info={code,snapshotId:bundle.snapshot?.id??null,reused:ready,latest:status.latestDate,points:complete?points.length:0,missing:status.coverage.missing,quality:status.quality.latestStatus,complete};
  result.push(info);
  console.log(JSON.stringify(info));
}
const summary=await (await overview.GET()).json();
for(const r of summary)if(!result.find(x=>x.code===r.code).complete)r.points=0;
save("overview",summary);
try{await events.POST(req("AL","POST"))}catch(e){console.warn("News",e.message)}
const news=await (await events.GET()).json();
news.method.updateMode="随后台任务更新，网页仅展示最近发布记录。";
save("events",news);
const audit={date:day,generatedAt:new Date().toISOString(),results:result,news:news.sync?.activeSources??0};
save('status',audit);
if(process.env.GITHUB_STEP_SUMMARY)writeFileSync(process.env.GITHUB_STEP_SUMMARY,[
  "## "+day+" 收盘核验","|品种|最新日|有效周期|缺口|核验|","|---|---|---|---|---|",
  ...result.map(r=>`|${r.code}|${r.latest??"—"}|${r.points}/6|${r.missing}|${r.quality??"—"}|`),
  "新闻近期有效频道 "+audit.news
].join("\n")+"\n",{flag:"a"});
if(db.prepare("PRAGMA integrity_check").get().integrity_check!=="ok")throw Error("SQLite integrity");
db.close();

