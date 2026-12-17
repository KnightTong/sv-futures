import { inputLabel, profiles } from "./signals.ts";
import { names, type PolicyStats, type Rates, type Method, type Decision, type Settlement, strategies, selectMethod, priceBands, summarizePolicy } from "./strategy.ts";
import { instruments, tickPrice, type Product } from "./instruments.ts";
import { isExchangeTradingDay, validDay, exchangeTradingDatesBetween } from "./trading-calendar.ts";

export type AluminumRow = {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  settlement: number;
  volume: number;
  openInterest: number;
  contract?: string;
  modelClose?: number;
  qualityStatus?: string;
  settled?: boolean;
  peer?: number;
  other?: number;
  eventScore?: number;
  inventory?: number;
  alumina?: number;
  usdCny?: number;
};

export type ModelFactor = {
  name: string;
  value: number;
  share: number;
  tone: "up" | "down";
  icon: string;
};

export type HorizonModelResult = {
  days: number;
  probability: number;
  low: number;
  high: number;
  target: number;
  change: number;
  confidence: string;
  factors: ModelFactor[];
  intervals: {
    50: { low: number; high: number };
    75: { low: number; high: number };
    95: { low: number; high: number };
  };
  metrics:PolicyStats;recent:PolicyStats;validation:PolicyStats;rolling:PolicyStats[];
  method:Method; methodName:string; decision:Decision; allFactors:ModelFactor[]; intercept:number;
  sampleCount:number; featureLabels:string[]; coverageOK:boolean;
  candidates:{key:Method;label:string;target:number}[];
};

export type TrainingReport = {
  modelVersion: string;
  trainedAt: string;
  latestDate: string;
  currentPrice: number;
  previousPrice: number;
  rowCount: number;
  excludedSessions: number;
  excludedRows: number;
  optionalCoverage: number;
  fields: string[];
  history: AluminumRow[];
  results: Record<number, HorizonModelResult>;
  path: Array<{
    days: number;
    target: number;
    intervals: HorizonModelResult["intervals"];
  }>;
};

const aliases: Record<keyof AluminumRow, string[]> = {
  contract: ["contract", "symbol", "合约", "合约代码", "合约月份"],
  modelClose: ["model_close"],
  qualityStatus: ["quality_status"],
  date: ["date", "tradedate", "trade_date", "日期", "交易日期", "交易日"],
  open: ["open", "openprice", "open_price", "开盘", "开盘价", "今开盘"],
  high: ["high", "highestprice", "high_price", "最高", "最高价"],
  low: ["low", "lowestprice", "low_price", "最低", "最低价"],
  close: ["close", "closeprice", "close_price", "收盘", "收盘价", "最新价"],
  settlement: ["settlement", "settle", "settlementprice", "结算", "结算价", "今结算"],
  volume: ["volume", "vol", "成交量", "成交手"],
  openInterest: ["openinterest", "open_interest", "position", "持仓量", "持仓手"],
  inventory: ["inventory", "stock", "warehouse", "仓单", "仓单库存", "库存"],
  alumina: ["alumina", "alumina_price", "氧化铝", "氧化铝价格"],
  settled: ["settled"],
  peer: ["peer","关联品种收盘"],
  other: ["other","第二因子"],
  eventScore: ["event_score","事件净强度"],
  usdCny: ["usdcny", "usd_cny", "美元人民币", "美元兑人民币", "汇率"],
};

const featureMeta = [
  { name: "1日动量", icon: "↗" },
  { name: "3日动量", icon: "↗" },
  { name: "5日动量", icon: "↗" },
  { name: "10日动量", icon: "↗" },
  { name: "20日动量", icon: "↗" },
  { name: "5日均线偏离", icon: "∿" },
  { name: "20日均线偏离", icon: "∿" },
  { name: "短期波动率", icon: "≈" },
  { name: "日内振幅", icon: "↕" },
  { name: "成交量变化", icon: "▤" },
  { name: "持仓变化", icon: "◎" },
  { name: "结算基差", icon: "≋" },
  { name: "仓单库存", icon: "◇" },
  { name: "氧化铝", icon: "⌂" },
  { name: "美元兑人民币", icon: "$" },
];

function normalizeHeader(value: string) {
  return value.trim().toLowerCase().replace(/[\s()（）/%·-]/g, "");
}

export function parseCsvLine(line: string) {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if ((char === "," || char === "\t") && !quoted) {
      cells.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

function toNumber(value: string | undefined) {
  if (!value) return Number.NaN;
  const cleaned = value.replace(/[,%\s]/g, "").replace(/^--$/, "");
  return Number(cleaned);
}

function normalizeDate(value: string | undefined) {
  if (!value) return "";
  const digits = value.trim().replace(/[./年]/g, "-").replace(/月/g, "-").replace(/日/g, "");
  const match = digits.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/) ?? digits.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!match) return "";
  const iso = [match[1], match[2].padStart(2,"0"), match[3].padStart(2,"0")].join("-");
  return validDay(iso) ? iso : "";
}

export class ContractSelectionRequired extends Error {
  contracts: string[];
  constructor(contracts: string[]) {
    super("文件中有多个合约，请先选择一个合约进行试算");
    this.contracts = contracts;
  }
}

export function parseAluminumCsv(text: string, chosenContract?: string) {
  const cleanText = text.replace(/^\uFEFF/, "");
  const lines = cleanText.split(/\r?\n/);
  if (lines.length < 2) throw new Error("文件中没有可用的数据行");
  const headers = parseCsvLine(lines[0]);
  const normalized = headers.map(normalizeHeader);
  const indexFor = (field: keyof AluminumRow) => normalized.findIndex((header) => aliases[field].some((alias) => normalizeHeader(alias) === header));
  const indexes = Object.fromEntries((Object.keys(aliases) as Array<keyof AluminumRow>).map((field) => [field, indexFor(field)])) as Record<keyof AluminumRow, number>;
  if (indexes.date < 0 || indexes.close < 0) throw new Error("至少需要“日期”和“收盘价”两列");

  const rows: AluminumRow[] = [];
  const seen = new Map<string, number>();
  const contracts = new Set<string>();
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const cells = parseCsvLine(line);
    if (cells.length !== headers.length) throw new Error(`第 ${i+1} 行列数与表头不符`);
    const contract = cells[indexes.contract]?.trim().toUpperCase();
    if (indexes.contract >= 0 && !contract) throw new Error(`第 ${i+1} 行缺少合约`);
    if (contract) contracts.add(contract);
    if (chosenContract && chosenContract !== contract) continue;
    const date = normalizeDate(cells[indexes.date]);
    const close = toNumber(cells[indexes.close]);
    if (!date || date < "2004-01-01" || date > "2099-12-31") throw new Error(`第 ${i+1} 行日期无效，请使用真实年月日`);
    if (!Number.isFinite(close) || close <= 0) throw new Error(`第 ${i+1} 行收盘价无效`);
    const key = date + "/" + (contract ?? "");
    if (seen.has(key)) throw new Error(`第 ${i+1} 行与第 ${seen.get(key)} 行日期和合约重复，请核对后重新导入`);
    seen.set(key, i+1);
    const read = (field: keyof AluminumRow, fallback: number) => {
      const value = indexes[field] >= 0 ? toNumber(cells[indexes[field]]) : Number.NaN;
      return Number.isFinite(value) ? value : fallback;
    };
    const optional = (field: "inventory" | "alumina" | "usdCny" | "peer" | "other" | "settlement" | "eventScore") => {
      const value = indexes[field] >= 0 ? toNumber(cells[indexes[field]]) : Number.NaN;
      return Number.isFinite(value) ? value : undefined;
    };
    rows.push({
      date, contract,
      open: read("open", close),
      high: read("high", close),
      low: read("low", close),
      close,
      settlement: read("settlement", close),
      volume: read("volume", 0),
      openInterest: read("openInterest", 0),
      settled: (optional("settlement")??0)>0,
      peer:optional("peer"), other:optional("other"),eventScore:optional("eventScore"),
      inventory: optional("inventory"),
      alumina: optional("alumina"),
      usdCny: optional("usdCny"),
    });
  }

  if (!chosenContract && contracts.size > 1) throw new ContractSelectionRequired([...contracts].sort());
  const sorted = rows.sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length === 0) throw new Error("未识别到有效行情，请检查日期和数值格式");
  return sorted;
}

function mean(values: number[]) {
  return values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
}

function standardDeviation(values: number[]) {
  const average = mean(values);
  return Math.sqrt(mean(values.map((value) => (value - average) ** 2)));
}

function quantile(values: number[], probability: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const position = Math.max(0, Math.min(sorted.length - 1, probability * (sorted.length - 1)));
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const weight = position - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function safeRatio(current: number | undefined, previous: number | undefined) {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || !previous) return 0;
  return (current as number) / (previous as number) - 1;
}

function modelingClose(row: AluminumRow) {
  return Number.isFinite(row.modelClose) ? row.modelClose as number : row.close;
}

function movingAverage(rows: AluminumRow[], index: number, window: number) {
  return mean(rows.slice(index - window + 1, index + 1).map(modelingClose));
}

function featuresFor(rows: AluminumRow[], index: number) {
  const close = modelingClose(rows[index]);
  const dailyReturns = rows.slice(index - 5, index + 1).map((row, offset, windowRows) => offset === 0 ? 0 : safeRatio(modelingClose(row), modelingClose(windowRows[offset - 1]))).slice(1);
  return [
    safeRatio(close, modelingClose(rows[index - 1])),
    safeRatio(close, modelingClose(rows[index - 3])),
    safeRatio(close, modelingClose(rows[index - 5])),
    safeRatio(close, modelingClose(rows[index - 10])),
    safeRatio(close, modelingClose(rows[index - 20])),
    safeRatio(close, movingAverage(rows, index, 5)),
    safeRatio(close, movingAverage(rows, index, 20)),
    standardDeviation(dailyReturns),
    rows[index].high > 0 ? (rows[index].high - rows[index].low) / rows[index].close : 0,
    safeRatio(rows[index].volume, mean(rows.slice(index - 4, index + 1).map((row) => row.volume))),
    safeRatio(rows[index].openInterest, rows[index - 5].openInterest),
    rows[index].settled ? safeRatio(rows[index].settlement,rows[index].close):0,
    safeRatio(rows[index].inventory, rows[index - 5].inventory),
    safeRatio(rows[index].alumina, rows[index - 5].alumina),
    safeRatio(rows[index].usdCny, rows[index - 5].usdCny),
  ].map((value) => Number.isFinite(value) ? value : 0);
}



function solveLinearSystem(matrix: number[][], vector: number[]) {
  const size = vector.length;
  const augmented = matrix.map((row, index) => [...row, vector[index]]);
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(augmented[row][column]) > Math.abs(augmented[pivot][column])) pivot = row;
    }
    [augmented[column], augmented[pivot]] = [augmented[pivot], augmented[column]];
    const divisor = Math.abs(augmented[column][column]) < 1e-12 ? 1e-12 : augmented[column][column];
    for (let cell = column; cell <= size; cell += 1) augmented[column][cell] /= divisor;
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = augmented[row][column];
      for (let cell = column; cell <= size; cell += 1) augmented[row][cell] -= factor * augmented[column][cell];
    }
  }
  return augmented.map((row) => row[size]);
}

// Columns are built only from the current and earlier sessions. Training labels
// join the running normal equations only on, or after, the target close.
function indicators(rows: AluminumRow[], i:number, code:Product) {
  const values=featuresFor(rows,i);
  const old=rows[i-5],now=rows[i];
  values.push(safeRatio(now.peer,old.peer),
    profiles[code].extra==="DFII10" ? (now.other!=null && old.other!=null ? (now.other-old.other)/100 : 0) : safeRatio(now.other,old.other),
    now.eventScore??0);
  return values;
}
const optionalKeys = ["inventory","alumina","usdCny","peer","other","eventScore"] as const;
function indexesAt(rows:AluminumRow[], i:number) {
  const idx=Array.from({length:11},(_,k)=>k);
  const recent=rows.slice(Math.max(0,i-119),i+1);
  if (rows[i].settled && recent.filter(r=>r.settled).length>=recent.length*.7) idx.push(11);
  for(const [k,key] of optionalKeys.entries()){
    const covered=recent.filter(r=>Number.isFinite(r[key]));
    if (key==="eventScore") {
      if(covered.length>=recent.length*.7 && covered.filter(r=>r.eventScore!==0).length>=20 && rows[i].eventScore!=null)idx.push(k+12);
    } else if (covered.length>=recent.length*.7 && rows[i][key]!=null && rows[i-5][key]!=null) idx.push(k+12);
  }
  return idx;
}
function featureNames(code:Product) {
  return [...featureMeta,...inputLabel(code).map((name,i)=>({name,icon:["◇","∿","◎"][i]}))];
}
function dataFingerprint(rows: AluminumRow[]) {
  let hash=2166136261;
  for (const row of rows) {
    const value=JSON.stringify([row.date,row.contract,row.open,row.high,row.low,row.close,row.modelClose??row.close,
      row.settled?row.settlement:null,row.volume,row.openInterest,...optionalKeys.map(k=>row[k])]);
    for (let i=0;i<value.length;i++) hash=Math.imul(hash^value.charCodeAt(i),16777619);
  }
  return (hash>>>0).toString(36).toUpperCase();
}
class OnlineRidge {
  n=0; total=0;
  sums=Array(18).fill(0) as number[];
  products=Array.from({length:18},()=>Array(18).fill(0) as number[]);
  responses=Array(18).fill(0) as number[];
  add(x:number[],y:number) {
    this.n++;this.total+=y;
    for (let a=0;a<x.length;a++) {
      this.sums[a]+=x[a];this.responses[a]+=x[a]*y;
      for(let b=0;b<x.length;b++)this.products[a][b]+=x[a]*x[b];
    }
  }
  forecast(x:number[],indexes:number[]){
    const n=this.n;
    const center=this.total/n;
    const mu=this.sums.map(s=>s/n);
    const dev=mu.map((m,i)=>Math.sqrt(Math.max(this.products[i][i]/n-m*m,1e-12)));
    const matrix=indexes.map(a=>indexes.map(b=>
      (this.products[a][b]/n-mu[a]*mu[b])/(dev[a]*dev[b])+(a===b ? 0.25 : 0)));
    const response=indexes.map(a=>(this.responses[a]/n-mu[a]*center)/dev[a]);
    const beta=solveLinearSystem(matrix,response);
    const terms=indexes.map((index,j)=>({index,raw:beta[j]*(x[index]-mu[index])/dev[index]}));
    return {center,terms,estimate:center+terms.reduce((s,t)=>s+t.raw,0)};
  }
}
export function explainTerms(terms:{index:number;raw:number}[],code:Product):ModelFactor[] {
  const names=featureNames(code);
  const total=terms.reduce((s,item)=>s+Math.abs(item.raw),0);
  if (total<1e-10) return [];
  return terms.filter(x=>Math.abs(x.raw)>1e-10).sort((a,b)=>Math.abs(b.raw)-Math.abs(a.raw)).map(item=>({
    name:names[item.index].name,icon:names[item.index].icon,value:item.raw*100,share:Math.abs(item.raw)/total*100,
    tone:item.raw>0?"up":"down",
  }));
}
export function trainHorizon(rows: AluminumRow[], horizon:number, positions:number[],
  observe?:(point:{origin:string;target:string;trainedThrough:string;prediction:number})=>void,code:Product="AL"):HorizonModelResult {
  const model=new OnlineRidge();
  const known:Settlement[]=[];
  const pending=new Map<number,Settlement>();
  const snapshots=rows.map((_,i)=>i>=20?indicators(rows,i,code):[]);
  const last=rows.length-1;
  let through=0;
  for(let i=20;i<=last;i++) {
    const past=i-horizon;
    if (past>=20 && positions[i]-positions[past-20]===20+horizon) {
      // The reference and the ledger use the quoted, unadjusted close.
      const actual=safeRatio(rows[i].close,rows[past].close);
      model.add(snapshots[past],actual);
      through=i;
      const previous=pending.get(i);
      if(previous) {
        previous.actual=actual;known.push(previous);
        observe?.({origin:rows[past].date,target:rows[i].date,trainedThrough:rows[previous.index].date,prediction:previous.rates[previous.method]});
      }
    }
    pending.delete(i);
    if (model.n<12 || positions[i]-positions[i-20]!==20) continue;
    const x=snapshots[i];
    const ix=indexesAt(rows,i);
    const ridge=model.forecast(x,ix);
    const close=rows[i].close;
    const scale=Math.max(instruments[code].tick/close,Math.sqrt(mean(rows.slice(i-19,i+1).map((r,j)=>safeRatio(r.close,rows[i-20+j].close)**2)))*Math.sqrt(horizon));
    const pool=known.slice(-120);
    const decision=selectMethod(pool);
    const rate=(r:number)=>Math.max(instruments[code].tick,tickPrice(close*(1+r),code))/close-1;
    const trend=(.65*x[2]+.35*x[4])*Math.sqrt(horizon/20)*.5;
    const revert=-x[6]*Math.min(1,horizon/20)*.5;
    const rates:Rates={ridge:rate(ridge.estimate),trend:rate(trend),revert:rate(revert),flat:0,momentum:rate(x[2])};
    const chosen=rates[decision.method];
    const intervals=priceBands(pool,close,chosen,scale,code);
    if(i!==last) {
      pending.set(i+horizon,{index:through,due:i+horizon,close,date:rows[i].date,actual:0,rates,method:decision.method,scale,
        band: pool.length>=20 ? [intervals[75].low,intervals[75].high] : undefined});
      continue;
    }
    if(model.n<45 || known.length<20) throw new Error(`${horizon} 日有效样本不足，需补充连续交易日`);
    const test=known.slice(-240);
    const metrics=summarizePolicy(test,code);
    const recent=summarizePolicy(test.slice(-60),code);
    const validation=summarizePolicy(pool,code);
    const target=tickPrice(close*(1+chosen),code);
    const group=decision.method;
    const terms=group==="ridge"?ridge.terms:group==="trend"?
      [{index:2,raw:.65*x[2]*Math.sqrt(horizon/20)*.5},{index:4,raw:.35*x[4]*Math.sqrt(horizon/20)*.5}]
      :group==="revert"?[{index:6,raw:revert}]:[];
    const evidence=explainTerms(terms,code);
    const scenarios=pool.map(p=>chosen+(p.actual-p.rates[p.method])*scale/p.scale);
    const probability=Math.round(100*scenarios.filter(r=>r>0).length/scenarios.length);
    const coverageOK=metrics.coverage!=null && metrics.coverage>=65 && metrics.coverageSamples>=60 && (recent.coverage??0)>=65;
    return {
      days:horizon, target, low:intervals[75].low,high:intervals[75].high,intervals,
      change:Number(((target/close-1)*100).toFixed(2)),probability,
      confidence:!coverageOK?"区间待验证":group==="flat"?"现价参考":"滚动验证中",
      method:group,methodName:names[group],decision,metrics,recent,validation,
      candidates:strategies.map(key=>({key,label:names[key],target:tickPrice(close*(1+rates[key]),code)})),
      factors:evidence.slice(0,3),allFactors:evidence,intercept:group==="ridge"?ridge.center*100:0,
      sampleCount:pool.length,featureLabels:ix.map(index=>featureNames(code)[index].name),
      coverageOK,rolling: Array.from({length:Math.ceil(test.length/60)},(_,j)=>summarizePolicy(test.slice(j*60,j*60+60),code)),
    };
  }
  throw new Error(`${horizon} 日连续行情不足，暂无法验证`);
}


export function modelVersionFor(rows: AluminumRow[], code: Product = "AL") {
  return `POLICY-V3.0-${code}-${rows.at(-1)!.date.replaceAll("-", "")}-${rows.length}-${dataFingerprint(rows)}`;
}

export function trainForecastModels(input: AluminumRow[], code: Product = "AL"): TrainingReport {
  const mismatch = input.find(row => row.contract && !new RegExp("^" + code + "(?:[0-9]{1,4}|主连|连续)?(?:[.]SHF[E]?)?$","i").test(row.contract));
  if (mismatch) throw new Error(`合约 ${mismatch.contract} 与当前品种 ${instruments[code].name}（${code}）不符，请切换品种或选择匹配合约`);
  const rows = input.filter(r => isExchangeTradingDay(r.date)).map(row => {
    if (code === "AL" || row.alumina == null) return row;
    return {...row, alumina: undefined};
  });
  if (rows.length < 120) throw new Error("至少需要 120 个交易日数据，建议导入 250 日以上");
  const dates = exchangeTradingDatesBetween(rows[0].date, rows.at(-1)!.date);
  const positionByDay = new Map(dates.map((d,i) => [d,i]));
  const positions = rows.map(r => positionByDay.get(r.date) ?? -1);
  if (positions.some((n,i) => n < 0 || (i > 0 && n <= positions[i-1]))) throw new Error("交易日期需严格递增且不能重复");
  if (positions.at(-1)! - positions.at(-21)! !== 20) throw new Error("最近 21 个交易日行情不连续，已暂停新预测，请先补齐缺口");
  const horizons = [1, 3, 5, 10, 20, 30];
  const results = Object.fromEntries(horizons.map((horizon) => [horizon, trainHorizon(rows, horizon, positions, undefined, code)])) as Record<number, HorizonModelResult>;
  const optionalFields=optionalKeys.filter(k=>k!=="alumina" || code==="AL");
  const covered=optionalFields.filter(k=>indexesAt(rows,rows.length-1).includes(optionalKeys.indexOf(k)+12));
  const latest = rows[rows.length - 1];
  const previous = rows[rows.length - 2] ?? latest;
  return {
    modelVersion: modelVersionFor(rows, code),
    trainedAt: new Date().toISOString(),
    latestDate: latest.date,
    currentPrice: latest.close,
    previousPrice: previous.close,
    rowCount: rows.length,
    excludedSessions: dates.length - rows.length,
    excludedRows: input.length - rows.length,
    optionalCoverage: Math.round(covered.length / optionalFields.length * 100),
    fields: results[1].featureLabels,
    history: rows.slice(-420),
    results,
    path: horizons.map((days) => ({ days, target: results[days].target, intervals: results[days].intervals })),
  };
}
