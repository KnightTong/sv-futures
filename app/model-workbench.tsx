"use client";

import { EvidencePanel,checkName } from './validation';
import { profiles } from './signals';
import { instruments, priceFormat, type Product } from "./instruments";
import { useEffect, useRef, useState } from "react";
import { type AluminumRow, parseAluminumCsv, type TrainingReport, trainForecastModels, ContractSelectionRequired } from "./forecast-engine";

import { readMarket, refreshMarket, statusText, type MarketSyncStatus } from "./market-client";
import { isExchangeTradingDay, addExchangeTradingDays } from "./trading-calendar";
type Props = {
  code: Product;
  activeReport: TrainingReport | null;
  onApply: (report: TrainingReport, source:"CSV"|"DATABASE") => void;
  onOfficial: (result: Awaited<ReturnType<typeof refreshMarket>>) => void;
};

const number = new Intl.NumberFormat("zh-CN");

export default function ModelWorkbench({ code, activeReport, onApply, onOfficial }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<AluminumRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [training, setTraining] = useState(false);
  const [report, setReport] = useState<TrainingReport | null>(null);
  const [syncStatus, setSyncStatus] = useState<MarketSyncStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState("正在读取数据库状态…");
  const [contracts,setContracts] = useState<string[]>([]);
  const [choice,setChoice] = useState("");
  const csvRef = useRef("");
  const useDatabase = (db: MarketSyncStatus) => {
    setFileName(""); setChoice(""); setContracts([]); csvRef.current = "";
    if (inputRef.current) inputRef.current.value="";
    setError(""); setRows(db.rows); setReport(null); setSyncStatus(db);
  };
  useEffect(() => {
    let active = true;
    void readMarket(code).then(data => {
      if (!active) return;
      useDatabase(data);
      setSyncMessage(data.busy ? "同步处理中" : data.coverage.missing ? `近两年缺 ${data.coverage.missing} 个交易日` :
        data.lastRun ? statusText[data.lastRun.status] : "尚无同步记录");
    }).catch(e => {
      if (active) {setError(e.message); setSyncMessage("数据库读取失败");}
    });
    return () => {active=false;};
  },[]);
  const syncNow = async () => {
    setSyncing(true); setError(""); setSyncMessage("正在核对数据库…");
    try {
      const result = await refreshMarket(await readMarket(code),true,setSyncMessage);
      const db = result.status;
      onOfficial(result);
      if (!fileName) useDatabase(db);
      else setSyncStatus(db);
      setSyncMessage(result.bundle.held ? "已保留历史快照，暂停新预测" :
        `${statusText[db.lastRun?.status ?? ""] ?? "已读取"} · 快照 #${result.bundle.snapshot.id}`);
      if (result.bundle.notice) setError(result.bundle.notice);
    } catch (caught) {
      const state=await readMarket(code).catch(()=>null);
      if (state) setSyncStatus(state);
      setError(caught instanceof Error ? caught.message : "更新中断");
      setSyncMessage(state?.busy ? "任务仍在执行" : "更新未完成");
    } finally {
      setSyncing(false);
    }
  };
  const parseFile = (selected?:string) => {
    setError(""); setReport(null); setChoice(selected ?? "");
    try {
      setRows(parseAluminumCsv(csvRef.current,selected || undefined));
    } catch (e) {
      setRows([]);
      if (e instanceof ContractSelectionRequired) setContracts(e.contracts);
      else setError(e instanceof Error ? e.message : "文件解析失败");
    }
  };
  const readFile = async (file?: File) => {
    if (!file) return;
    setFileName(file.name); setContracts([]); setReport(null); setRows([]);
    try { csvRef.current=await file.text(); parseFile(); }
    catch { setError("文件读取失败，请重新选择"); }
    if (inputRef.current) inputRef.current.value="";
  };

  const train = () => {
    setError("");
    setTraining(true);
    window.setTimeout(() => {
      try {
        setReport(trainForecastModels(rows, code));
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "模型训练失败");
      } finally {
        setTraining(false);
      }
    }, 80);
  };

  const coverage = !fileName ? syncStatus?.signals?.sources ?? [] : [];
  const usable = coverage.filter(s=>s.last && s.count && syncStatus?.latestDate &&
    (Date.parse(syncStatus.latestDate)-Date.parse(s.last))/86400000<=s.delay+7).length;
  const validRows = rows.filter(r=>isExchangeTradingDay(r.date));
  const continuous = validRows.length >= 21 && addExchangeTradingDays(validRows.at(-21)!.date,20) === validRows.at(-1)!.date;
  const ready = validRows.length >= 120 && continuous;
  const shownReport = report ?? (!fileName && activeReport?.modelVersion.startsWith("POLICY-V3.0-") ? activeReport : null);
  const official = !fileName && syncStatus?.quality.selectionMethod === "OFFICIAL_DOMINANT";
  const dataOk = !fileName && !syncStatus?.coverage.missing && syncStatus?.lastRun?.status === "succeeded";
  const asLocal = (stamp?:string|null) => stamp ? new Date(stamp.replace(" ","T")+"Z").toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false}) : "暂无记录";

  return (
    <section className="workbench" aria-label="数据与模型训练台">
      <div className="workbench-heading">
        <div><span className="section-kicker">AUTOMATED DATA & MODEL PIPELINE</span><h1>{instruments[code].name} · 数据与模型</h1><p>自动抓取真实日线、核对同日主力合约，并完成训练与滚动验证。</p></div>
        <div className="stage-badge"><i />{fileName ? "本地 CSV 试算" : "行情库 · 试算不改动正式预测"}</div>
      </div>

      <div className="pipeline-steps" aria-label="建模流程">
        {[
          ["01", "行情同步", dataOk ? "done" : "active"],
          ["02", "质量校验", dataOk && syncStatus?.quality.status==="healthy" ? "done" : "waiting"],
          ["03", "特征计算", report ? "done" : rows.length ? "active" : "waiting"],
          ["04", "滚动回测", report ? "done" : "waiting"],
          ["05", "看板试算", report ? "active" : "waiting"],
        ].map(([index, label, state]) => (
          <div className={`pipeline-step ${state}`} key={index}><b>{index}</b><span>{label}</span><i /></div>
        ))}
      </div>

      <EvidencePanel code={code} brief={syncStatus?.signals} labels={activeReport?.results[1]?.featureLabels}/>
      <div className="workbench-grid">
        <section className="panel data-source-card">
          <div className="card-title-row"><div><span>MARKET DATA SOURCE</span><h2>GitHub Actions 行情采集</h2></div><em>{syncStatus?.source ?? "待同步"}</em></div>
          <div className="source-meta">
            <div><span>数据库记录</span><strong>{number.format(syncStatus?.rowCount ?? rows.length)} 日</strong></div>
            <div><span>最新交易日</span><strong>{syncStatus?.latestDate ?? "尚未同步"}</strong></div>
            <div><span>当前主力</span><strong>{syncStatus?.quality?.currentContract ?? "确认中"}</strong></div>
          </div>
          <div className="source-health">
            <span className={syncStatus?.pipeline?.status === "healthy" ? "pass" : "warn"}>管道 {syncStatus?.pipeline?.status === "healthy" ? "健康" : syncStatus?.pipeline?.status === "critical" ? "异常" : "观察"}</span>
            <span className={syncStatus?.quality?.status === "healthy" ? "pass" : "warn"}>{syncStatus?.quality.comparedDays30 ? `近 30 日双源可比 ${syncStatus.quality.comparedDays30} 日` : "暂无双源比对"}</span>
            <span>下个交易日 {syncStatus?.calendar?.nextTradingDate ?? "—"}</span>
          </div>

          <div className={`auto-sync-zone ${dataOk ? "has-data" : ""}`} role="status">
            <strong>{syncMessage}</strong>
            <span>{syncStatus ? `近两年应有 ${syncStatus.coverage.expectedCount} 日，缺 ${syncStatus.coverage.missing} 日 · ${syncStatus.schedule}` : "等待行情库响应"}</span>
            <button onClick={() => void syncNow()} disabled={syncing || training} data-testid="sync-official-data">
              {syncing ? "正在读取…" : syncStatus?.coverage.missing ? "刷新已发布数据" : "刷新已发布数据"}
            </button>
          </div>
          {syncStatus && <div className="run-details">
            <div>最近同步 · {asLocal(syncStatus.lastRun?.finished_at)} · {statusText[syncStatus.lastRun?.status ?? ""] ?? "未执行"}</div>
            <div>定时执行 · {asLocal(syncStatus.pipeline.scheduledAt)} {statusText[syncStatus.pipeline.scheduledStatus ?? ""] ?? ""}</div>
            {syncStatus.lastRun?.error && <div className="run-error">{syncStatus.lastRun.error.split(";")[0]}</div>}
            {syncStatus.coverage.gaps.length>0 && <details><summary>查看缺失交易日</summary>
              {syncStatus.coverage.gaps.map(g=><div key={g.start}>{g.start} 至 {g.end} · {g.count} 日</div>)}</details>}
          </div>}

          <div className="template-actions">
            <details className="fallback-import">
              <summary>{fileName ? `备用文件：${fileName}` : "备用：CSV 导入"}</summary>
              <p>按{instruments[code].name}（{code}，{instruments[code].unit}）试算。没有合约列的文件请先确认品种及单位。</p>
              <button disabled={syncing || training || !syncStatus && !error} onClick={() => inputRef.current?.click()}>选择文件</button>
              {fileName && syncStatus && <button disabled={training} onClick={()=>useDatabase(syncStatus)}>返回数据库</button>}
              <input ref={inputRef} type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" onChange={(event) => void readFile(event.target.files?.[0])} />
            </details>
            <a href="https://www.shfe.com.cn/reports/tradedata/datadownload/" target="_blank" rel="noreferrer">上期所数据下载</a>
          </div>
          {contracts.length > 0 && <label className="contract-choice">选择试算合约
            <select value={choice} onChange={e=>parseFile(e.target.value)} disabled={training}>
              <option value="">请选择合约</option>{contracts.map(c=><option value={c} key={c}>{c}</option>)}
            </select></label>}
          {error && <div className="workbench-error" role="alert">{error}</div>}
        </section>

        <section className="panel quality-card">
          <div className="card-title-row"><div><span>QUALITY GATE</span><h2>数据质量校验</h2></div><em className={ready ? "pass" : "wait"}>{ready ? "可试算" : rows.length ? "需补齐" : "待导入"}</em></div>
          <div className="quality-score"><div><strong>{validRows.length}</strong><span> 日</span></div><p>{fileName ? "文件交易日" : "库内训练窗口"}{rows.length>validRows.length ? ` · 已排除 ${rows.length-validRows.length} 个非交易日` : ""}</p></div>
          <div className="quality-list">
            <div className={rows.length ? "pass" : "wait"}><i>{rows.length ? "✓" : "·"}</i><span>日期、收盘价可识别</span><b>{rows.length ? "通过" : "等待"}</b></div>
            <div className={validRows.length>=120 ? "pass" : "wait"}><i>{validRows.length>=120 ? "✓" : "·"}</i><span>训练样本不少于 120 日</span><b>{rows.length ? `${validRows.length} 日` : "等待"}</b></div>
            <div className={rows.length ? "pass" : "wait"}><i>{rows.length ? "✓" : "·"}</i><span>日期有效，无重复行</span><b>{rows.length ? "通过" : "等待"}</b></div>
            <div className={continuous ? "pass" : "warn"}><i>{continuous ? "✓" : "!"}</i><span>最近 21 个交易日</span><b>{continuous ? "连续" : "请补齐"}</b></div>
            <div className={official ? "pass" : "warn"}><i>{official ? "✓" : "·"}</i><span>主力与换月</span><b>{fileName ? "文件试算" : official ? `交易所合约 · ${syncStatus?.quality.rollCount} 次换月` : "数据商连续价"}</b></div>
            <div className={!fileName && syncStatus?.quality.latestStatus === "verified" ? "pass" : "warn"}><i>·</i><span>交叉校验</span><b>{fileName ? "未接入" : checkName(syncStatus?.quality.latestStatus)}</b></div>
            <div className={syncStatus?.calendar ? "pass" : "wait"}><i>{syncStatus?.calendar ? "✓" : "·"}</i><span>交易所节假日历校正</span><b>{syncStatus?.calendar?.version ?? "读取中"}</b></div>
            {!fileName&&<div className={usable===3?"pass":"warn"}><i>{usable===3?"✓":"!"}</i><span>品种相关数据 · 近期有记录</span><b>{usable} / 3 项</b></div>}
          </div>
          <p className="quality-note">行情库未接入企业库存。外部数据在近 120 个窗口覆盖达到 70% 后才具备入模条件。CSV 试算建议至少提供 250 个连续交易日。</p>
        </section>

        <section className="panel feature-card">
          <div className="card-title-row"><div><span>FEATURE ENGINEERING</span><h2>特征与算法</h2></div><em>ROLLING TEST</em></div>
          <div className="feature-groups">
            <div><i>↗</i><strong>价格动量</strong><span>1 / 3 / 5 / 10 / 20 日收益率，根据连续收盘价计算</span></div>
            <div><i>≈</i><strong>趋势波动</strong><span>均线偏离、短期波动率、日内振幅</span></div>
            <div><i>◎</i><strong>量仓结构</strong><span>成交量、持仓量变化。仅使用已确认的结算数据</span></div>
            <div><i>◇</i><strong>产业宏观</strong><span>{profiles[code].label}、{profiles[code].other}、美元兑人民币</span></div>
          </div>
          <div className="algorithm-strip"><span>模型</span><strong>岭回归 · 衰减趋势 · 均值回归</strong><span>验证</span><strong>滚动双基准</strong></div>
          <button className="train-button" disabled={!ready || training || syncing} onClick={train} data-testid="train-model">
            {training ? <><i className="spinner" />正在训练 6 个周期模型…</> : "开始训练与滚动回测"}
          </button>
        </section>

        <section className="panel results-card">
          <div className="card-title-row"><div><span>BACKTEST RESULT</span><h2>多周期模型结果</h2></div>{shownReport && <em>{shownReport.modelVersion}</em>}</div>
          {!shownReport ? (
            <div className="empty-results"><i>⌁</i><strong>等待模型训练</strong><span>完成数据导入后，这里将展示方向准确率、误差和区间覆盖率。</span></div>
          ) : (
            <>
              <div className="result-table" role="table" aria-label="多周期回测结果">
                <div className="result-row header" role="row"><span>周期</span><span>本期方法</span><span>方向命中</span><span>MAE</span><span>75% 覆盖</span></div>
                {[1, 3, 5, 10, 20, 30].map((days) => {
                  const item = shownReport.results[days];
                  return <div className="result-row" role="row" key={days}><b>{days}日</b><span className={item.change >= 0 ? "up-text" : "down-text"}>{item.methodName}</span><span>{item.metrics.directionAccuracy==null?"—":item.metrics.directionAccuracy+"%"}</span><span>{item.metrics.mae}%</span><span>{item.metrics.coverage == null ? "—" : `${item.metrics.coverage}%`}</span></div>;
                })}
              </div>
              <div className="report-footer">
                <div><span>训练样本</span><strong>{number.format(shownReport.rowCount)} 日</strong></div>
                <div><span>数据截止</span><strong>{shownReport.latestDate}</strong></div>
                <div><span>收盘价（{instruments[code].unit}）</span><strong>{priceFormat(code).format(shownReport.currentPrice)}</strong></div>
                {report && <button onClick={() => onApply(report, fileName ? "CSV" : "DATABASE")} data-testid="apply-model">应用为本地试算</button>}
                {!report && activeReport && <span className="applied-label">✓ 当前看板已应用</span>}
              </div>
            </>
          )}
        </section>
      </div>

      <div className="model-boundary"><strong>自动更新说明</strong><span>计划在交易日 16:20（北京时间）检查收盘数据。后续分轮重试缺失品种。手动采集请在 GitHub Actions 运行工作流，页面刷新只读取发布记录。补抓历史行情只用于训练和核对已留存的预测，不补造历史预测。CSV 与数据库试算仅在本页生效，刷新后恢复正式版本。</span></div>
    </section>
  );
}
