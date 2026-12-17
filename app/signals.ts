import type {Product} from "./instruments.ts";
export const profiles = {
  AL:{peer:"AO0",label:"氧化铝",extra:"CU0",other:"沪铜",watch:"电力成本、铝锭库存、减复产"},
  CU:{peer:"AL0",label:"沪铝",extra:"ZN0",other:"沪锌",watch:"铜精矿加工费、冶炼开工、铜库存"},
  ZN:{peer:"CU0",label:"沪铜",extra:"HC0",other:"热卷",watch:"锌精矿、镀锌需求、冶炼开工"},
  NI:{peer:"SS0",label:"不锈钢",extra:"CU0",other:"沪铜",watch:"镍矿配额、不锈钢排产、电池需求"},
  RB:{peer:"I0",label:"铁矿石",extra:"J0",other:"焦炭",watch:"高炉开工、建筑需求、钢材库存"},
  HC:{peer:"I0",label:"铁矿石",extra:"RB0",other:"螺纹钢",watch:"制造业订单、板材出口、钢材库存"},
  AU:{peer:"AG0",label:"沪银",extra:"DFII10",other:"美国十年实际利率",watch:"央行购金、黄金 ETF 流量、风险事件"},
} as const;
export type SeriesRow = [date:string,value:number];
export type ContextSource = {
  key:string; label:string; via:string; last:string|null; count:number; delay:number; error?:string;
};
export type SourceEvidence = {
  source:string; status:string; date:string; contract:string|null; primary:number;
  secondary:number|null; gap:number|null; detail:string; time:string; link?:string;
};
export type SignalBrief = {
  sources: ContextSource[]; verification: SourceEvidence | null;
  news?: {days:number; recent:number; last:string|null; sample:string;observed?:string;link?:string;source?:string; nextDate?:string; nextScore?:number; count?:number};
};
export type SignalCache = {brief:SignalBrief; series:Record<string,SeriesRow[]>};
export function inputLabel(code:Product) {
  const p=profiles[code];
  return [p.label+"动量",p.extra==="DFII10"?"美国实际利率变化":p.other+"动量","事件净强度"];
}

