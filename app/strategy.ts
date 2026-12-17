import { tickPrice, instruments, type Product } from "./instruments.ts";

export const names = { flat:"沿用现价", momentum:"五日动量", ridge:"岭回归", trend:"衰减趋势", revert:"均值回归" } as const;
export type Method = keyof typeof names;
export const candidates = ["ridge","trend","revert"] as const;
export const strategies = [...candidates,"flat","momentum"] as const;
export type Rates = Record<Method,number>;
export type Decision = { method:Method; reason:string; leader:Method; past:number; improvement:number|null };
export type Settlement = {
  index:number; date:string; due:number; close:number; actual:number; rates:Rates;
  scale:number; method:Method; band?:[number,number];
};
export function average(x:number[]) {return x.length ? x.reduce((sum,v)=>sum+v,0)/x.length : 0;}
const rounded=(n:number,d=2)=>Number(n.toFixed(d));
const error=(s:Settlement,k:Method)=>Math.abs(s.actual-s.rates[k]);
export function losses(set:Settlement[]) {
  return Object.fromEntries(strategies.map(key=>[key,average(set.map(s=>error(s,key)))])) as Rates;
}

// Selection is frozen at the origin, before seeing that origin's outcome.
// No hindsight "winner" is applied retroactively to the validation period.
export function selectMethod(known:Settlement[]):Decision {
  const recent=known.slice(-120);
  const loss=losses(recent);
  const leader=[...candidates].sort((a,b)=>loss[a]-loss[b])[0];
  const decision={leader,past:recent.length};
  if(recent.length<120) return {...decision,method:"flat",reason:"未满 120 个已到期窗口",improvement:null};
  const base=Math.min(loss.flat,loss.momentum);
  const improvement=base>0 ? rounded((1-loss[leader]/base)*100,1) : null;
  const segments=[losses(recent.slice(0,60)), losses(recent.slice(60))];
  const passes=segments.every(s=>s[leader] < Math.min(s.flat,s.momentum)-1e-10);
  const good=passes && base-loss[leader] >= Math.max(0.0002,0.03*base);
  return {...decision,improvement,method:good ? leader:"flat",reason:good ? "两段均胜出，累计误差改善达标"
    : !passes ? "候选模型未连续两段优于两项基准" : "相对改善不足 3% 或绝对改善不足 0.02 个百分点"};
}

export function priceBands(known:Settlement[], current:number, center:number, scale:number, code:Product) {
  // Horizon-specific, volatility-adjusted absolute errors of the actual policy.
  const pool=known.slice(-120).map(s=>Math.abs(s.actual-s.rates[s.method])/s.scale).sort((a,b)=>a-b);
  const interval=(level:number)=>{
    const index=Math.max(0,Math.min(pool.length-1,Math.ceil((pool.length+1)*level)-1));
    const width=scale*(pool[index]??0);
    return {low: Math.max(instruments[code].tick,tickPrice(current*(1+center-width),code)),
      high:tickPrice(current*(1+center+width),code)};
  };
  return {50:interval(.50),75:interval(.75),95:interval(.95)};
}
export function summarizePolicy(set:Settlement[],code:Product) {
  const actuals=set.map(s=>s.actual);
  const errors=set.map(s=>s.actual-s.rates[s.method]);
  const mae=average(errors.map(Math.abs))*100;
  const modelled=set.filter(s=>s.method!=="flat");
  const directions=modelled.filter(s=>Math.abs(s.rates[s.method])>1e-10);
  const hit=directions.filter(s=>Math.sign(s.actual)===Math.sign(s.rates[s.method])).length;
  const bands=set.filter(s=>s.band!=null);
  const covered=bands.filter(s=>{
    const price=tickPrice(s.close*(1+s.actual),code);
    return price>=s.band![0] && price<=s.band![1];
  }).length;
  const loss=losses(set);
  const widths=bands.map(s=>(s.band![1]-s.band![0])/s.close*100);
  return {
    samples:set.length, mae:rounded(mae), rmse:rounded(Math.sqrt(average(errors.map(v=>v*v)))*100),
    flatMae:rounded(loss.flat*100),baselineMae:rounded(loss.momentum*100),
    directionSamples:directions.length, directionHits:hit,
    directionAccuracy:directions.length ? rounded(hit/directions.length*100,1) : null,
    baselineDirectionAccuracy:rounded(average(actuals.map((a,j)=>Number(Math.sign(a)===Math.sign(set[j].rates.momentum))))*100,1),
    skillScore:loss.momentum>1e-10 ? rounded((1-mae/(loss.momentum*100))*100,1):0,
    coverage:bands.length ? rounded(covered/bands.length*100,1) : null,coverageSamples:bands.length,covered,
    averageWidth:widths.length ? rounded(average(widths)):null, active:modelled.length,
    methods:strategies.map(key=>({key,name:names[key],mae:rounded(loss[key]*100)})),
    from:set.at(0)?.date ?? "",to:set.at(-1)?.date ?? "",
  };
}
export type PolicyStats=ReturnType<typeof summarizePolicy>;

