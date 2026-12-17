import {parseCsvLine} from "./forecast-engine.ts";
import {instruments,type Product} from "./instruments.ts";
import {validDay} from "./trading-calendar.ts";

export const purchaseFields=["批次号","基准日","采购日","品种","单位","需求量","可用库存","已锁量","实际采购量","基准到厂单价","实际到厂单价","附加成本"];
export function reviewPurchases(text:string,code:Product,today=new Date(Date.now()+28800000).toISOString().slice(0,10)){
  if(text.length>1_000_000)throw new Error("单次请导入 1 MB 以内的表格");
  const lines=text.replace(/^\uFEFF/,"").trim().split(/\r?\n/).filter(r=>r.trim());
  if(lines.length<2)throw new Error("请带表头导入至少一条采购记录");
  if(lines.length>2001)throw new Error("单次最多复盘 2,000 行");
  const head=parseCsvLine(lines[0]);
  if(head.length!==purchaseFields.length||purchaseFields.some(k=>!head.includes(k)))throw new Error("请按模板填写全部 12 列，使用 UTF-8 CSV 或从表格复制");
  const ids=new Set<string>();
  const spec=instruments[code];
  const rows=lines.slice(1).map((line,i)=>{
    const error=(str:string)=>new Error(`第 ${i+2} 行 · ${str}`);
    const parts=parseCsvLine(line);
    if(parts.length!==head.length || line.split('"').length%2===0)throw error("请核对列数和引号");
    const [id,basis,date,product,unit,...values]=purchaseFields.map(k=>parts[head.indexOf(k)]);
    if(!id||id.length>64||/^[=+@-]/.test(id))throw error("请填写有效批次号");
    if(ids.has(id))throw error("批次重复，每批只能核算一次");
    if(!validDay(date)||!validDay(basis)||basis>date||date>today)throw error("日期请用 YYYY-MM-DD，基准日不得晚于采购日，采购日不得晚于今天");
    if(product.toUpperCase()!==code && product!==spec.name)throw error("当前看板只接受 "+code+" 或 "+spec.name);
    if(unit!==spec.quantity)throw error("当前品种的数量单位应为"+spec.quantity);
    ids.add(id);
    const [need,stock,locked,actual,planned,paid,cost]=values.map((x,j)=>{
      if(!/^\d+(\.\d+)?$/.test(x)||!Number.isFinite(+x)||+x>1e10)throw error(purchaseFields[j+5]+" 应为非负数，不含千分位");
      return Number(x);
    });
    if(need<=0||actual<=0||paid<=0||planned<=0)throw error("需求量、实际采购量及两项单价须大于 0");
    const open=Math.max(0,need-stock-locked);
    const qty=Math.min(open,actual);
    const allocated=cost*qty/actual;
    const reference=planned*qty;
    const spend=paid*qty+allocated;
    if(Math.max(reference,spend)>1e12)throw error("金额过大，请核对计量单位");
    return {id,date,basis,open,qty,excluded:actual-qty,reference,spend,variance:reference-spend,allocated,uncovered:open-qty};
  });
  const total=(key:keyof Omit<typeof rows[number],"id"|"date"|"basis">)=>rows.reduce((n,row)=>n+row[key],0);
  return {rows,reference:total("reference"),spend:total("spend"),open:total("open"),qty:total("qty"),variance:total("variance"),
    excluded:total("excluded"),allocated:total("allocated"),uncovered:total("uncovered")};
}
