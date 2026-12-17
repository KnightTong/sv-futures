"use client";
import {useState} from "react";
import {instruments,type Product} from "./instruments";
import {purchaseFields,reviewPurchases} from "./procurement-math";
const amount=new Intl.NumberFormat("zh-CN",{style:"currency",currency:"CNY"});
const quantity=new Intl.NumberFormat("zh-CN",{maximumFractionDigits:6});
export function PurchaseReview({code}:{code:Product}) {
  const [input,setInput]=useState("");
  const [error,setError]=useState("");
  const [report,setReport]=useState<ReturnType<typeof reviewPurchases>|null>(null);
  const spec=instruments[code];
  const qty=(n:number)=>quantity.format(n)+" "+spec.quantity;
  function reset(text=""){setReport(null);setError("");setInput(text);}
  function run(text:string){
    setReport(null);setError("");
    try {setReport(reviewPurchases(text,code));}
    catch(e){setError(e instanceof Error?e.message:"无法解析文件，请核对日期、品种和单位");}
  }
  const link="data:text/csv;charset=utf-8,"+encodeURIComponent("\ufeff"+purchaseFields.join(",")+"\r\n");
  return <details className="audit-panel panel purchase-review" onToggle={e=>{if(!e.currentTarget.open)reset();}}>
    <summary><span>采购效果复盘 <small>{spec.name} · 库存与订单</small></span><b>仅本机计算　<span className="matrix-toggle"/></b></summary>
    <div className="audit-content">
      <p>从 E10 或采购表导出后按模板整理。每批一行，品种填 {code}，数量用{spec.quantity}，到厂单价用{spec.unit}，附加成本填整批金额（元）。基准价请用决策当时已确定的可比报价。库存和已锁量分批分配，避免重复抵扣。</p>
      <div className="purchase-actions">
        <a href={link} download={code+"-采购复盘模板.csv"}>下载 CSV 模板</a>
        <label className="file-choice">导入 CSV<input type="file" accept=".csv,.tsv,text/csv" onChange={async e=>{
          const f=e.currentTarget.files?.[0];e.currentTarget.value="";
          if(!f)return;
          reset();
          if(f.size>1_000_000){setError("文件请控制在 1 MB 以内");return;}
          try {const text=await f.text();setInput(text);run(text);}catch{setError("读取失败，请另存为 UTF-8 CSV");}
        }}/></label>
        <span>未连接 ERP，数据不会上传。关闭面板即清空。</span>
      </div>
      <textarea spellCheck={false} autoComplete="off" aria-label="粘贴采购记录" placeholder={purchaseFields.join(",")+"\n可粘贴含表头的 Excel 数据或导入 CSV。"} value={input} onChange={e=>reset(e.target.value)} />
      <div className="purchase-actions"><button className="run-purchase" type="button" onClick={()=>run(input)}>计算采购差额</button>
        <button type="button" onClick={()=>reset()}>清空</button>
        {error&&<span role="alert" className="quote-warn">{error}</span>}</div>
      {report&&<div aria-live="polite" className="audit-foot">
        <div className="purchase-kpis">{[["纳入复盘",qty(report.qty)],["基准金额",amount.format(report.reference)],["实际含费金额",amount.format(report.spend)],
          [report.variance<-.005?"高于基准":report.variance>.005?"低于基准":"与基准持平",amount.format(Math.abs(report.variance))]].map(([k,v])=><div key={k}>{k}<strong>{v}</strong></div>)}</div>
        <p>{report.rows.length} 批 · 未锁价用量 {qty(report.open)} · 尚未覆盖 {qty(report.uncovered)} · 超出需求未纳入 {qty(report.excluded)} · 分摊费用 {amount.format(report.allocated)}</p>
        <div className="audit-scroll"><table>
          <thead><tr><th>批次</th><th>基准日</th><th>采购日</th><th>未锁价</th><th>纳入复盘</th><th>基准金额</th><th>实际含费</th><th>基准减实际</th></tr></thead>
          <tbody>{report.rows.map(r=><tr key={r.id}><th>{r.id}</th><td>{r.basis}</td><td>{r.date}</td><td>{qty(r.open)}</td><td>{qty(r.qty)}</td><td>{amount.format(r.reference)}</td><td>{amount.format(r.spend)}</td><td>{amount.format(r.variance)}</td></tr>)}</tbody>
        </table></div>
      </div>}
      <p>未锁价量取需求扣除可用库存和已锁量后的正值。比较数量取未锁价量与实际采购量中较小值，附加成本按数量分摊。两种单价须统一规格、税费和运费口径。差额只衡量与采购基准的差距，无法单独归因于模型。</p>
    </div>
  </details>;
}
