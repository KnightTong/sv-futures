import {readPublished} from "./static-data";
import {latestExpectedTradingDate} from "./trading-calendar";
"use client";
import { useEffect, useState, useRef, useCallback } from "react";
import { compareError, terms, instruments, products, priceFormat, parseProduct, type Product, type QuoteSummary } from "./instruments";
import { checkName } from "./validation";
import { readMarket, refreshMarket } from "./market-client";
import type { HorizonModelResult } from "./forecast-engine";

const pct = (n?: number | null) => n == null ? "—" : n.toFixed(2) + "%";
const complete = (q?: QuoteSummary) => Boolean(q && q.date === q.expected && q.snapshot === q.expected && q.quality !== "critical" && q.points === 6 && q.horizons?.[1]?.method);
export function useMarketBoard() {
  const [selected, setSelected] = useState<Product | null>(null);
  const [quotes, setQuotes] = useState<QuoteSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [progress,setProgress] = useState("");
  const [error,setError] = useState("");
  const [revision, setRevision] = useState(0);
  const serial = useRef(0);
  const reload = useCallback(async () => {
    const id = ++serial.current;
    try {
      let response = await readPublished("./data/overview.json",{cache:"no-store"});
      if (!response.ok && id===serial.current) {
        await new Promise(resolve=>window.setTimeout(resolve,600));
        if (id!==serial.current) return;
        response=await readPublished("./data/overview.json",{cache:"no-store"});
      }
      if (!response.ok) throw new Error();
      const rows: QuoteSummary[] = await response.json();
      if (id === serial.current) { setQuotes(rows.map(q=>({...q,expected:latestExpectedTradingDate()}))); setError(""); }
    } catch {
      if (id === serial.current) setError("品种总览暂时不可用，请稍后重试。");
    }
  },[]);
  useEffect(() => {
    const readLocation = () => {
      const code = parseProduct(new URL(location.href).searchParams.get("symbol"));
      if (!code) setProgress("链接中的品种未接入，已显示默认品种沪铝。");
      setSelected(code ?? "AL");
    };
    readLocation();
    void reload();
    window.addEventListener("popstate",readLocation);
    const timer=window.setInterval(reload, 15*60_000);
    return () => {window.removeEventListener("popstate",readLocation);window.clearInterval(timer);};
  }, [reload]);
  function choose(code: Product) {
    if (code === selected) return;
    const url = new URL(location.href);
    url.searchParams.set("symbol", code);
    history.pushState({}, "", url);
    setSelected(code);
  }
  async function updateAll() {
    if (loading) return;
    setLoading(true);
    let finished = 0;
    const failed: string[] = [];
    const partial: string[] = [];
    try {
      setProgress("读取已发布的行情与快照 · 0 / 7");
      const next = [...products];
      const process = async () => {
        while (next.length) {
          const code = next.shift()!;
          try {
            const {status, bundle} = await refreshMarket(await readMarket(code),true,() => {});
            if (bundle.held || bundle.snapshot.dataDate !== status.expectedDate || status.latestDate !== status.expectedDate) failed.push(instruments[code].name);
            else if (status.quality.latestStatus !== "verified" || status.lastRun?.status !== "succeeded" || status.coverage.missing) partial.push(instruments[code].name);
          } catch { failed.push(instruments[code].name); }
          setProgress(`已检查 ${++finished} / 7 · ${instruments[code].name}`);
          void reload();
        }
      };
      await Promise.all([process(),process()]);
      await reload();
      setRevision(n=>n+1);
      setProgress([`已读取全部发布记录`, failed.length && `${failed.join("、")} 暂无新预测`,
        partial.length && `${partial.length} 个品种的行情仍需复核`].filter(Boolean).join(" · "));
    } finally { setLoading(false); }
  }
  return {selected, choose, quotes, reload, error, progress, loading, updateAll, revision};
}
export type Board = ReturnType<typeof useMarketBoard>;

function dailyChange(row?: QuoteSummary) {
  if (!row?.close || !row.previous) return null;
  const n = (row.close / row.previous - 1) * 100;
  return <em className={n > 0 ? "quote-up" : n < 0 ? "quote-down" : ""}>{n > 0 ? "+" : ""}{pct(n)}</em>;
}
export function MarketRibbon({board,choose}: {board: Board; choose: (code: Product) => void}) {
  const filled = board.quotes.filter(complete).length;
  return <section className="commodity-wrap" aria-label="期货品种">
    <div className="commodity-ribbon">
      {products.map(code => {
        const q = board.quotes.find(v => v.code === code);
        const spec = instruments[code];
        const stale = q?.date && q.date !== q.expected;
        return <button key={code} aria-label={spec.name+" "+code} aria-pressed={board.selected===code} data-testid={"select-"+code}
          title={`${spec.name} · ${spec.unit} · ${q?.date ?? "等待行情"} · 涨跌幅按前一收盘价计算`} onClick={()=>choose(code)}>
          <span><b>{spec.name}</b><small>{code}</small></span>
          <span><strong>{q?.close ? priceFormat(code).format(q.close) : q ? "待同步" : "—"}</strong>
            {stale ? <em className="quote-warn">{q.date?.slice(5)}</em> : dailyChange(q)}</span>
        </button>;
      })}
      <button className="refresh-board" onClick={()=>void board.updateAll()} disabled={board.loading}>
        <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7"/></svg>{board.loading ? "更新中" : "刷新看板"}</span>
        <small>{board.quotes.length ? `更新 ${filled}/7` : "检查行情"}</small>
      </button>
    </div>
    {(board.error || board.progress) && <div className="board-result" role="status">{board.error || board.progress}
      {board.error && <button onClick={()=>void board.reload()}>重新加载</button>}</div>}
  </section>;
}
function HorizonSummary({board,open}:{board:Board;open:(code:Product,d:number)=>void}) {
  const rows=products.map(code=>{
    const q=board.quotes.find(r=>r.code===code);
    const cells=terms.map(d=>({d,gap:complete(q)?compareError(q?.horizons?.[d]):null}));
    return {code,cells};
  });
  const scores=rows.flatMap(r=>r.cells).filter(c=>c.gap!=null);
  const wins=scores.filter(c=>c.gap!<0).length;
  const missing=products.length*terms.length-scores.length;
  const enabled=board.quotes.filter(complete).flatMap(q=>terms.flatMap(d=>{
    const method=q.horizons?.[d];
    return method?.method && method.method!=="flat" ? [{code:q.code,d,method:method.methodName}]:[];
  }));
  const count=enabled.length;
  return <details className="horizon-summary">
    <summary><span>全部周期回测　<strong>{scores.length ? `${wins} / ${scores.length}` : "—"}</strong> 组策略误差低于两项基准 · 本期 {count} 组启用候选模型{missing ? ` · ${missing} 组待验证` : ""}</span><span className="matrix-toggle"/></summary>
    {count>0&&<div className="enabled-terms">本期采用
      {enabled.map(({code,d,method})=><button key={code+d} onClick={()=>open(code,d)}>{instruments[code].name} {d} 日 · {method} ↗</button>)}
    </div>}
    <div className="quote-table"><table>
      <thead><tr><th>品种</th>{terms.map(d=><th key={d}>{d} 日</th>)}<th>优于两项</th></tr></thead>
      <tbody>{rows.map(({code,cells})=><tr key={code}>
        <th>{instruments[code].name}</th>
        {cells.map(({d,gap})=><td key={d}>
          {gap==null?"—":<button className={gap<0?"better":gap>0?"weaker":"tied"} onClick={()=>open(code,d)}
            aria-label={`${instruments[code].name}${d}日，误差相差${gap}个百分点，查看看板`}>
            {gap===0?"持平":(gap<0?"低 ":"高 ")+Math.abs(gap).toFixed(2)}</button>}
        </td>)}
        <td>{cells.filter(c=>c.gap!=null && c.gap<0).length} / {cells.filter(c=>c.gap!=null).length}</td>
      </tr>)}</tbody>
    </table></div>
    <p>每格显示策略误差比两种基准中较低者高或低多少个百分点。点击数值可查看对应预测。仅统计当期有完整预测且回测窗口不少于 30 个的组合。计数按表中显示精度计算，不代表实盘命中率。</p>
  </details>;
}

export function Comparison({board, days, choose, change}: {board: Board; days: number; choose: (code: Product) => void; change: (days: number) => void}) {
  return <section className="compare-page panel">
    <p>GitHub Pages 只展示已发布结果。后台按交易日采集，刷新看板仅重新读取数据。日期滞后时暂停测算。</p>
    <div className="compare-head"><div><h1>品种对比</h1><p>截至 {board.quotes[0]?.expected ?? "—"} · 选择品种查看预测依据与用量测算</p></div>
      <div className="compare-horizons">{[1,3,5,10,20,30].map(d=><button key={d} aria-pressed={d===days} onClick={()=>change(d)}>{d}日</button>)}</div>
    </div>
    <HorizonSummary board={board} open={(code,d)=>{change(d);choose(code);}}/>
    <div className="quote-table" tabIndex={0}>
      <table><thead><tr><th>品种</th><th>行情日期</th><th>收盘价</th><th>日涨跌</th><th>{days} 日参考价</th><th>本期方法</th><th>策略误差</th><th>沿用现价</th><th>五日动量</th><th>回测对比</th><th>实际覆盖</th><th>行情核验</th></tr></thead>
      <tbody>{products.map(code=>{
        const q=board.quotes.find(r=>r.code===code);
        const fit=complete(q) ? q?.horizons?.[days] : null;
        const ready=fit && fit.flat!=null && fit.mae!=null && fit.momentum!=null;
        const wins=(compareError(fit) ?? 0) < 0;
        return <tr key={code}>
          <th><button onClick={()=>choose(code)}>{instruments[code].name} <small>{code}</small></button></th>
          <td>{q?.date ?? "—"}</td><td>{q?.close ? priceFormat(code).format(q.close) : "—"} <small>{instruments[code].unit}</small></td>
          <td>{dailyChange(q) ?? "—"}</td><td>{fit?.target ? priceFormat(code).format(fit.target) : "—"}</td>
          <td className={fit?.method==="flat"?"quote-warn":"quote-good"}>{fit?.methodName??"—"}</td>
          <td>{pct(fit?.mae)}</td><td>{pct(fit?.flat)}</td><td>{pct(fit?.momentum)}</td>
          <td className={wins ? "quote-good" : "quote-warn"}>{!ready ? "待更新" : fit.samples < 30 ? "窗口较少" : wins ? "优于两项" : fit.mae! >= Math.max(fit.flat!,fit.momentum!) ? "均未胜出" : fit.mae! >= fit.flat! ? "未胜现价" : "未胜动量"}</td>
          <td className={(fit?.coverage??0)<65?"quote-warn":""}>{pct(fit?.coverage)}</td>
          <td>{!q?.date ? "待同步" : q.date !== q.expected ? "滞后" : checkName(q.quality)}</td>
        </tr>;
      })}</tbody></table>
    </div>
    <p>本期方法按最近 120 个到期窗口筛选。策略误差包含历史上退回现价的窗口，实际覆盖为目标 75% 区间的历史覆盖率。三列误差均按相同的最近至多 240 个窗口计算，表示收益率预测与实际收益率的平均绝对差，越低越好。沿用现价假设价格不变，五日动量假设未来涨跌幅等于过去五日涨跌幅。日涨跌以相邻两次收盘价计算。</p>
    <p>同一品种的回测窗口可能重叠。不同品种的波动幅度与计价单位各异，请分别比较各品种与自身基准的差距。</p>
  </section>;
}

const yuan = new Intl.NumberFormat("zh-CN",{maximumFractionDigits:2});
export function Procurement({code,forecast:f,price,trial,held,inputs,onChange}:{
  code:Product;forecast:HorizonModelResult;price:number;trial:boolean;held:boolean;
  inputs:{quantity:string;premium:string};onChange:(inputs:{quantity:string;premium:string})=>void;
}) {
  const {name,unit,quantity:measure}=instruments[code];
  const {mae,flatMae,baselineMae,samples,coverage}=f.metrics;
  const benchmarks = [["滚动策略",mae],["沿用现价",flatMae],["五日动量",baselineMae]] as const;
  const best = Math.min(flatMae, baselineMae);
  const max = Math.max(mae,flatMae,baselineMae,0.01);
  const {quantity,premium}=inputs;
  const amount=Number(quantity);
  const extra=Number(premium);
  const valid=quantity.trim()!=="" && amount>0 && amount<=1e9 && Number.isFinite(extra) && extra + f.low > 0 && extra + price > 0 && Math.abs(extra)<1e8;
  const estimate=(value:number)=>valid ? "¥"+yuan.format((value+extra)*amount) : "—";
  const diff=amount * (f.target-price);
  return <section className="decision-tools">
    <article className="panel validate-panel">
      <h2>{f.days} 日预测与基准对比 <small>滚动回测 · {samples} 窗口</small></h2>
      <p>收益率平均绝对误差，越低越好</p>
      {benchmarks.map(([label,n])=><div key={label} className="error-bar">
        <span>{label}</span><div><i style={{width:(n/max*100)+"%"}} /></div><strong>{pct(n)}</strong>
      </div>)}
      <p className="conclusion"><b className={mae<best && samples>=30 ? "quote-good" : "quote-warn"}>
        {samples<30 ? "回测窗口不足 30 个" : mae<best ? "策略误差低于两项基准" : mae>=flatMae ? "策略未优于沿用现价" : "策略未优于五日动量"}</b>
        {" · "}75% 区间历史覆盖率 {coverage == null ? "待校准" : coverage+"%"}</p>
    </article>
    <article className="panel cost-panel">
      <h2>{name}采购金额测算 <small>{trial ? "本地试算" : `${f.days} 个交易日`}</small></h2>
      {held ? <p>正式预测暂停更新，暂不使用历史快照测算采购金额。</p> : <>
        <div className="cost-inputs">
          <label>未锁价用量（{measure}）<input inputMode="decimal" type="number" min="0" step="any" placeholder="输入数量" value={quantity} onChange={e=>onChange({...inputs,quantity:e.target.value})}/></label>
          <label>升贴水与加工费（{unit}）<input inputMode="decimal" type="number" step="any" placeholder="0" value={premium} onChange={e=>onChange({...inputs,premium:e.target.value})}/></label>
        </div>
        <div className="cost-results" aria-live="polite">
          <span>按收盘价<strong>{estimate(price)}</strong></span><span>按参考价<strong>{estimate(f.target)}</strong></span>
          <span>相对收盘价<strong className={diff>0?"quote-up":diff<0?"quote-down":""}>{valid ? (diff>0?"+":"")+yuan.format(diff)+" 元" : "—"}</strong></span>
        </div>
        <p className="conclusion">{valid ? <>按目标覆盖 75% 的区间测算 <b>{estimate(f.low)} 至 {estimate(f.high)}</b></> : "请填写正数用量，并检查调整后的单价是否有效。"}</p>
        <p>{f.method==="flat"?"本期沿用现价，差额为零仍有波动风险。":""}升贴水与加工费保持相同。初始数量为示例，可在下方导入实际订单复盘。</p>
      </>}
    </article>
  </section>;
}
