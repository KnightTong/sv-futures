import { type Product } from "./instruments.ts";
import type { MarketContractRow, ContinuousSeriesRow } from "./continuous-series.ts";
import { profiles, type SignalCache, type SourceEvidence, type SeriesRow, type ContextSource } from "./signals.ts";
import type { AluminumRow } from "./forecast-engine.ts";

type Quote=MarketContractRow;
type Leg=Pick<Quote,"open"|"high"|"low"|"close"|"tradeDate"|"contract"|"volume"|"openInterest"|"sourceUrl">;
type Extra={vendor?:Leg;error?:string};
export function vendorLink(code:Product) {
  const secid="113."+code.toLowerCase()+"m";
  return "https://push2his.eastmoney.com/api/qt/stock/kline/get?"+new URLSearchParams({
    secid,klt:"101",fqt:"0",lmt:"16",end:"20500101",iscca:"1",forcect:"1",
    fields1:"f1,f2,f3,f4,f5,f6,f7,f8",fields2:"f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64"
  });
}
export function readVendor(payload:unknown,code:Product,date:string):Leg|null {
  const data=(payload as {data?:{market:number;code:string;klines:string[]}})?.data;
  if (!data || Number(data.market)!==113 || String(data.code).toUpperCase()!==code+"M" || !Array.isArray(data.klines)) return null;
  const parts=data.klines.find(s=>s.startsWith(date+","))?.split(",");
  if (!parts) return null;
  const [,open,close,high,low,volume]=parts.map(Number);
  if(![open,close,high,low,volume].every(x=>Number.isFinite(x)&&x>0) || high<Math.max(open,close)||low>Math.min(open,close))return null;
  return {tradeDate:date,contract:code+"M",open,close,high,low,volume,openInterest:Number(parts[12])||0,sourceUrl:vendorLink(code)};
}
async function download(url:string) {
  const response=await fetch(url,{signal:AbortSignal.timeout(5800),headers:{accept:"application/json,text/csv,text/plain,*/*"}});
  if(!response.ok)throw new Error(`HTTP ${response.status}`);
  const body=await response.text();
  if(body.length>8_000_000)throw new Error("数据过大");
  return body;
}
const errorName=(e:unknown)=> e instanceof Error && /^HTTP \d+/.test(e.message) ? e.message : "无可用日线";
export async function thirdQuote(code:Product,date:string):Promise<Extra>{
  try {
    const vendor=readVendor(JSON.parse(await download(vendorLink(code))),code,date);
    return vendor?{vendor}:{error:"缺同日主连记录"};
  }catch(e){return {error:errorName(e)}}
}
const same=(a:number,b:number)=>Math.abs(a-b)<1e-6;
function matched(a:Leg,b:Leg){
  return a.tradeDate===b.tradeDate && a.volume>0 && a.volume===b.volume &&
    ((a.openInterest>0 && a.openInterest===b.openInterest) || (same(a.open,b.open)&&same(a.high,b.high)&&same(a.low,b.low)));
}
export function verifyQuote(code:Product,base:Quote,contracts:Quote[],other:Extra={},now=new Date().toISOString()):SourceEvidence {
  const sameDay=contracts.filter(r=>r.source==="SHFE" && r.tradeDate===base.tradeDate &&
    r.contract.startsWith(code) && r.contract.length===code.length+4);
  // Never search by close. A volume leader and a vendor continuous contract can differ.
  const eligible=sameDay.filter(r=>matched(base,r));
  const official=eligible.length===1 ? eligible[0] : undefined;
  const peer=other.vendor && other.vendor.contract===code+"M" && matched(base,other.vendor)?other.vendor:undefined;
  const disagreement=official && peer && !same(official.close,peer.close);
  const leg=disagreement && same(official.close,base.close) ? peer : official??peer;
  const details=[official?"上期所量仓或量价匹配":sameDay.length?"上期所合约待确认":"上期所未取得同日记录",
    peer?"东方财富主连匹配":other.vendor?"东方财富合约口径待确认":other.error?"备用行情源暂不可用":""].filter(Boolean);
  const gap=leg? Math.abs(base.close-leg.close)/base.close*100:null;
  const exact=leg && same(leg.close,base.close);
  const mismatch=Boolean(leg && !exact);
  if (mismatch) details.push("收盘价不同，暂缓新预测");
  if (disagreement)details.push("交易所与数据商结果有分歧");
  return {source:leg&&leg===official?"SHFE":leg?"EASTMONEY":"SINA",
    status:mismatch?"critical":official?"verified":peer?"vendor_match":sameDay.length?"unaligned":"unverified",
    date:base.tradeDate,contract:leg?.contract??null,primary:base.close,secondary:leg?.close??null,gap,
    detail:details.join(" · "),time:now,link:leg?.sourceUrl};
}
export function monitoredSeries(rows:Quote[],code:Product,day:string,other:Extra,prior?:SourceEvidence|null) {
  const groups=new Map<string,Quote[]>();
  for (const r of rows) {
    if(!groups.has(r.tradeDate))groups.set(r.tradeDate,[]);
    groups.get(r.tradeDate)!.push(r);
  }
  const continuous:ContinuousSeriesRow[]=[];
  const qualityEvents:Array<{tradeDate:string;eventType:string;severity:string;primarySource:string;secondarySource:string;primaryValue:number;secondaryValue:number;deviationPct:number;message:string}>=[];
  let evidence:SourceEvidence|null=null;
  for(const [date,quotes] of groups) {
    const base=quotes.find(q=>q.source==="SINA" && q.contract===code+"0");
    if(!base)continue;
    let check=verifyQuote(code,base,quotes,date===day?other:{});
    if(date===day && prior?.date===day && prior.primary===base.close && check.secondary==null && prior.secondary!=null)
      check=prior;
    if(date===day)evidence=check;
    if(check.status==="critical")qualityEvents.push({tradeDate:date,eventType:"source_gap",severity:"critical",primarySource:"SINA",
      secondarySource:check.source,primaryValue:base.close,secondaryValue:check.secondary!,deviationPct:check.gap!,message:check.detail});
    const leg=check.source==="SHFE"?quotes.find(r=>r.contract===check.contract):null;
    continuous.push({...base,settlement:leg?.settlement || base.close,modelClose:base.close,adjustment:0,
      selectionMethod:"VENDOR_CONTINUOUS",qualityStatus:check.status as ContinuousSeriesRow["qualityStatus"],
      secondaryClose:check.secondary??undefined,sourceGapPct:check.gap??undefined});
  }
  return {continuous,qualityEvents,rolls:[] as import("./continuous-series.ts").RollEvent[],evidence,latest:continuous.at(-1)};
}

export function factorSources(code:Product) {
  const spec=profiles[code];
  return [{key:"peer",label:spec.label,id:spec.peer,delay:1},
    {key:"other",label:spec.other,id:spec.extra,delay:spec.extra==="DFII10"?3:1},
    {key:"usdCny",label:"美元兑人民币",id:"DEXCHUS",delay:9}];
}
export function readMacro(raw:string,id:string):SeriesRow[]{
  const text=raw.replace(/<[^>]{1,900}>/g," ").replace(/&nbsp;|&#160;/g," ").replace(/&minus;|−/g,"-");
  if(id==="DEXCHUS" && /Historical Rates for the Chinese Renminbi/i.test(text)) {
    const months="JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");
    return [...text.matchAll(/\b(\d\d?)-([A-Z]{3})-(\d\d)\s+(\d+(?:\.\d+)?)\b/gi)].flatMap(([,d,m,y,v]):SeriesRow[]=>{
      const mon=months.indexOf(m.toUpperCase())+1;
      return !mon||Number(y)>80?[]:[[`20${y}-${String(mon).padStart(2,"0")}-${d.padStart(2,"0")}`,Number(v)]];
    });
  }
  if(!["DFII10","DEXCHUS"].includes(id)||!text.toUpperCase().includes(id))return [];
  const result:SeriesRow[]=[];
  for (const [,date,unit] of text.matchAll(/\b(\d{4}-\d{2}-\d{2})(?:\s*,\s*|\s+)(-?\d+(?:\.\d+)?)(?=\s|,|$)/g)){
    const v=Number(unit);
    if(id==="DFII10"?Math.abs(v)<30:v>0 && v<50)result.push([date,v]);
  }
  return result;
}
async function macroSeries(id:string,start:string,end:string){
  const urls=[
    `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}`,
    `https://fred.stlouisfed.org/data/${id}`,
    ...(id==="DEXCHUS"?["https://www.federalreserve.gov/releases/h10/hist/dat00_ch.htm"]:[`https://fred.stlouisfed.org/data/${id}.txt`]),
  ];
  let failure="无可用记录";
  for(const url of urls){
    try{
      const parsed=readMacro(await download(url),id).filter(([date])=>date>=start&&date<=end);
      if(parsed.length>20 && Date.parse(end)-Date.parse(parsed.at(-1)![0])<=16*86400000)
        return {data:parsed,via:url.includes("federalreserve.gov")?"美联储 · H.10":"FRED · "+id};
    }catch(e){failure=errorName(e)}
  }
  throw Error(failure);
}
export async function acquireFactors(code:Product,end:string,old:SignalCache|null) {
  const sources: ContextSource[]=[];
  const series:Record<string,SeriesRow[]>={};
  await Promise.all(factorSources(code).map(async spec=>{
    const {id,key,delay,label}=spec;
    const fred=/^(DFII10|DEXCHUS)$/.test(id);
    let via=fred?"FRED · "+id:"新浪 · "+id;
    let error:string|undefined;
    const rows=new Map<string,number>(old?.series[key]??[]);
    const start=new Date(Date.parse(end)-1000*86400000).toISOString().slice(0,10);
    try {
      let decoded:SeriesRow[];
      if(fred){
        const macro=await macroSeries(id,start,end);
        decoded=macro.data;
        via=macro.via;
      }else{
        const raw=await download(`https://stock2.finance.sina.com.cn/futures/api/json.php/InnerFuturesNewService.getDailyKLine?symbol=${id}`);
        decoded=JSON.parse(raw).map((r:{d:string;c:string})=>[r.d,Number(r.c)]);
      }
      let added=0;
      for(const [date,value] of decoded){
        if(/^\d{4}-\d{2}-\d{2}$/.test(date) && date>=start && date<=end && Number.isFinite(value) &&
          (id==="DFII10"?Math.abs(value)<30:value>0)) {
          if(!rows.has(date))rows.set(date,value);
          added++;
        }
      }
      if(!added)error="无可用记录";
    }catch(e){error=errorName(e)}
    const data=[...rows.entries()].filter(([day])=>day<=end).sort((a,b)=>a[0].localeCompare(b[0])).slice(-720);
    series[key]=data;
    sources.push({key,label,via,last:data.at(-1)?.[0]??null,count:data.length,delay,error});
  }));
  sources.sort((a,b)=>a.key.localeCompare(b.key));
  return {sources,series};
}
export async function getCache(db:D1Database,code:Product):Promise<SignalCache|null>{
  const result=await db.prepare("SELECT payload FROM product_signals WHERE product=?").bind(code).first<{payload:string}>();
  return result ? JSON.parse(result.payload) as SignalCache : null;
}
export async function commitCache(db:D1Database,code:Product,date:string,payload:SignalCache){
  await db.prepare(`INSERT INTO product_signals (product,data_date,payload) VALUES (?,?,?)
    ON CONFLICT(product) DO UPDATE SET data_date=excluded.data_date,payload=excluded.payload,updated_at=CURRENT_TIMESTAMP
    WHERE product_signals.data_date<=excluded.data_date`).bind(code,date,JSON.stringify(payload)).run();
}
export function withFactors(rows:AluminumRow[], cache:SignalCache|null) {
  const output=rows.map(r=>({...r}));
  if(!cache)return output;
  for (const link of cache.brief.sources) {
    if(link.key!=="peer"&&link.key!=="other"&&link.key!=="usdCny")continue;
    const series=cache.series[link.key]??[];
    let j=-1;
    for(const row of output) {
      const cutoff=Date.parse(row.date)-link.delay*86400000;
      while (j+1<series.length && Date.parse(series[j+1][0])<=cutoff)j++;
      if(j>=0 && cutoff-Date.parse(series[j][0])<=7*86400000)row[link.key]=series[j][1];
    }
  }
  if(cache.series.events?.length) {
    const events=new Map(cache.series.events);
    for(const row of output) if(row.date>=cache.series.events[0][0])row.eventScore=events.get(row.date)??0;
  }
  return output;
}

