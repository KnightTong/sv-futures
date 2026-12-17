import {readPublished} from "./static-data";
import {latestExpectedTradingDate} from "./trading-calendar";
import { type Product } from "./instruments";
import type { AluminumRow, TrainingReport } from "./forecast-engine";
import type { reconcileScores } from "./score-ledger";

export type MarketSyncStatus = {
  signals?:import('./signals').SignalBrief|null;
  code:Product; source:string; rowCount:number; latestDate:string | null; expectedDate:string;
  syncDue:boolean; validationDue:boolean; backfillDue:boolean; retryDue:boolean;
  busy:boolean; schedule:string; rows:AluminumRow[];
  coverage: { missing:number; expectedCount:number; start:string; end:string;
    gaps:Array<{start:string;end:string;count:number}> };
  lastRun?: {status:string; error?:string; trigger:string; finished_at?:string};
  calendar: { version:string; nextTradingDate:string; upcomingClosures:Array<{date:string;name:string}> };
  pipeline:{
    status:"healthy"|"warning"|"critical"; staleTradingDays:number;
    lastSuccessAt:string|null; lastAttemptAt:string|null; nextRunAt:string;
    scheduledAt:string|null; scheduledStatus:string|null;
  };
  quality:{
    status:"healthy"|"warning"|"critical"; currentContract:string|null;
    selectionMethod:string|null; latestStatus:string|null; officialDays30:number;
    comparedDays30:number; verifiedDays30:number; averageGapPct:number|null;
    maximumGapPct:number|null; rollCount:number;
    latestRoll:null|{tradeDate:string;fromContract:string;toContract:string;gap:number};
    latestIssue:null|{tradeDate:string;severity:string;deviationPct:number;message:string};
  };
};
export type ForecastBundle = Awaited<ReturnType<typeof reconcileScores>> & {
  report:TrainingReport; snapshot:{id:number;source:string;createdAt:string;modelVersion:string;dataDate:string};
  notice?:string; held?:boolean;
};
export async function readMarket(code: Product = "AL") {
  const response = await readPublished("./data/"+code+".json", {cache:"no-store"});
  if(!response.ok)throw Error("尚未生成该品种数据，请检查 GitHub Actions。");
  const {status:result,bundle}=await response.json();
  if (!result)throw Error("等待首次成功同步");
  result.expectedDate=latestExpectedTradingDate();
  result.pagesBundle=bundle;
  if (!response.ok) throw new Error(result.error || "无法读取行情");
  if (result.code !== code) throw new Error("行情品种与请求不符，请刷新重试");
  return result;
}

export const statusText: Record<string,string> = {
  succeeded:"同步完成", partial:"部分完成", failed:"同步失败", busy:"同步中",
};
export async function refreshMarket(status: MarketSyncStatus, manual: boolean, onProgress: (value:string) => void) {
  const bundle=(status as MarketSyncStatus & {pagesBundle:ForecastBundle}).pagesBundle;
  if(!bundle?.snapshot||!bundle.report)throw Error("尚无有效快照，请检查 GitHub Actions 采集记录");
  if(bundle.snapshot.dataDate!==latestExpectedTradingDate() || status.latestDate!==latestExpectedTradingDate() || status.quality.latestStatus==="critical"){
    bundle.held=true;
    bundle.notice="缺少已核验的当期快照，历史价格仅供复核。";
  }
  if(manual)onProgress("正在读取已发布的数据");
  return {status,bundle,notice:bundle.notice||""};
}
