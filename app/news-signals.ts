import type {RawNewsItem,ClassifiedMarketEvent} from "./event-engine.ts";
import {products,type Product} from "./instruments.ts";
import {addExchangeTradingDays} from "./trading-calendar.ts";
import type {SignalBrief,SeriesRow} from "./signals.ts";
const matchers:Record<Product,RegExp>={
  AL:/电解铝|铝土矿|氧化铝|铝锭|铝价|沪铝|铝厂|铝业|铝材|alumini?um|alumina|bauxite/i,
  CU:/沪铜|铜矿|铜价|电解铜|铜冶炼|铜库存|精炼铜|copper/i,
  ZN:/沪锌|锌矿|锌价|锌锭|锌冶炼|锌库存|\bzinc\b/i,
  NI:/沪镍|镍矿|镍价|镍铁|硫酸镍|镍库存|nickel/i,
  RB:/螺纹钢|建筑钢材|建材钢|rebar/i,
  HC:/热卷|热轧卷|热轧板|hot[- ]rolled/i,
  AU:/沪金|金价|黄金|央行购金|\bgold\b/i
};
export function newsValue(title:string){
  const plus=/减产|停产|罢工|供应收紧|去库|库存下降|需求回升|增持|增购|产量下降|production cuts?|shutdown|strike\b|stocks fall/i.test(title);
  const minus=/复产|投产|扩产|供应过剩|累库|库存上升|需求下降|需求疲软|减持|产量增加|restart|surplus|weak demand/i.test(title);
  return Number(plus)-Number(minus);
}
export async function recordNews(db:D1Database,items:RawNewsItem[],classified:ClassifiedMarketEvent[]){
  const now=new Date();
  const al=new Map(classified.map(e=>[e.title,e.direction]));
  const seen=new Set<string>();
  const entries=[];
  for(const item of items) {
    const published=Date.parse(item.publishedAt);
    if(!Number.isFinite(published)||published>+now||+now-published>7*86400000||!/^https?:\/\//i.test(item.url))continue;
    const title=item.title.trim().slice(0,250);
    const digest=title.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu,"");
    if(digest.length<5 || seen.has(digest))continue;
    seen.add(digest);
    const relevant=products.filter(code=>matchers[code].test(title));
    for(const code of relevant) {
      const d=code==="AL"?al.get(title):undefined;
      const score=relevant.length>1?0:d?(d==="bullish"?1:d==="bearish"?-1:0):newsValue(title);
      entries.push({code,digest,title,link:item.url.slice(0,1200),published:item.publishedAt,now:now.toISOString(),score,source:item.sourceName.slice(0,100)});
    }
    if(entries.length>=200)break;
  }
  for(let i=0;i<entries.length;i+=25) await db.prepare(`INSERT OR IGNORE INTO news_observations
      (product,digest,headline,link,published,observed,score,source)
      SELECT value->>'code',value->>'digest',value->>'title',value->>'link',value->>'published',value->>'now',value->>'score',value->>'source' FROM json_each(?)`)
    .bind(JSON.stringify(entries.slice(i,i+25))).run();
}
type Observation={observed:string;headline:string;score:number;link:string;source:string};
export function summarizeNews(rows:Observation[],end:string){
  const days=new Map<string,number[]>();
  for(const row of rows) {
    const day=new Date(Date.parse(row.observed)+8*3600000).toISOString().slice(0,10);
    const effective=addExchangeTradingDays(day,1);
    if(!days.has(effective))days.set(effective,[]);
    days.get(effective)!.push(row.score);
  }
  const series:SeriesRow[]=[...days.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([d,v])=>[d,v.reduce((a,b)=>a+b,0)/v.length]);
  const eligible=series.filter(([d])=>d<=end);
  const pending=series.find(([d])=>d>end);
  const latest=rows[0];
  const info:NonNullable<SignalBrief["news"]>={days:eligible.filter(([,score])=>score!==0).length,
    recent:eligible.at(-1)?.[1]??0,last:eligible.at(-1)?.[0]??null,sample:latest?.headline??"",observed:latest?.observed,
    link:latest?.link,source:latest?.source,nextDate:pending?.[0],nextScore:pending?.[1],count:rows.length};
  return {series:eligible,info};
}
export async function newsSummary(db:D1Database,code:Product,end:string) {
  const observations=await db.prepare("SELECT observed,headline,score,source,link FROM news_observations WHERE product=? ORDER BY observed DESC,digest LIMIT 5000")
    .bind(code).all<Observation>();
  return summarizeNews(observations.results,end);
}
