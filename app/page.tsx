import {readPublished} from "./static-data";
"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import { ReviewPanel,checkName } from "./validation";
import { PurchaseReview } from "./purchase-review";
import { useMarketBoard, Comparison, MarketRibbon, Procurement, type Board } from "./commodity-tools";
import { priceFormat, instruments, type Product } from "./instruments";
import EventCenter, { eventCoverageLimited, type EventApiResponse, type EventStatusBrief } from "./event-center";
import { compareHistoricalForecasts, type HistoricalForecastPoint } from "./forecast-history";
import ModelWorkbench from "./model-workbench";
import { type AluminumRow, type TrainingReport } from "./forecast-engine";
import { readMarket, refreshMarket, statusText, type ForecastBundle, type MarketSyncStatus } from "./market-client";
import { addExchangeTradingDays, provisionalDate,latestExpectedTradingDate } from "./trading-calendar";

type Horizon = "1日" | "3日" | "5日" | "10日" | "20日" | "30日";

type Forecast = TrainingReport["results"][number];

const horizons: Horizon[] = ["1日", "3日", "5日", "10日", "20日", "30日"];

const counts = new Intl.NumberFormat("zh-CN");

type TelevisionEvent = EventApiResponse["events"][number];
const TV_HORIZON_INTERVAL_MS = 12_000;
const TV_EVENT_INTERVAL_MS = 7_000;
const TV_REFRESH_INTERVAL_MS = 15 * 60_000;
const televisionRiskLabel: Record<TelevisionEvent["riskLevel"], string> = {
  critical: "红色预警",
  high: "重点事件",
  watch: "持续观察",
  info: "行业快讯",
};
const televisionDirectionSymbol: Record<TelevisionEvent["direction"], string> = {
  bullish: "↗",
  bearish: "↘",
  uncertain: "↔",
};

function shanghaiToday() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function shanghaiClock() {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(new Date()).replaceAll("/", "-");
}

function sourceLabel(source: string, code: Product) {
  if (source === "SINA") return `新浪财经 ${code}0 公开连续主力`;
  if (source === "SHFE") return "上海期货交易所合约日行情";
  if (source === "CSV") return "CSV 文件试算";
  if (source === "DATABASE") return "数据库试算";
  return source || "公开行情源";
}

function healthLabel(status?: "healthy" | "warning" | "critical") {
  if (status === "healthy") return "健康";
  if (status === "critical") return "异常";
  return "观察中";
}

function metricText(value: number | null | undefined, suffix = "%") {
  return value == null ? "—" : `${value}${suffix}`;
}

function formatBeijingTimestamp(value: string) {
  const normalized = value.replace(" ", "T");
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized);
  const date = new Date(hasZone ? normalized : `${normalized}Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date).replaceAll("/", "-");
}

type ChartPoint = {
  index: number;
  date: string;
  kind: "history" | "forecast";
  value: number;
  row?: AluminumRow;
  low50?: number;
  high50?: number;
  low75?: number;
  high75?: number;
  low95?: number;
  high95?: number;
  basis?: "独立周期" | "跨周期插值示意";
};

function ForecastChart({ code, forecast, modelPath, historyRows, historicalForecasts, latestDate, markerLabel }: { code: Product; forecast: Forecast; modelPath: TrainingReport["path"]; historyRows: AluminumRow[]; historicalForecasts: HistoricalForecastPoint[]; latestDate: string; markerLabel: string }) {
  const spec = instruments[code];
  const money = priceFormat(code);
  const [compact,setCompact] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 720px)");
    const sync = () => setCompact(query.matches);
    sync();
    query.addEventListener("change",sync);
    return () => query.removeEventListener("change",sync);
  },[]);
  const width = compact ? 420 : 1000;
  const height = compact ? 342 : 500;
  const pad = { left: code === "AU" || code === "NI" || code === "CU" ? 87 : 72, right: 34, top: 42, bottom: 58 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const currentPrice = historyRows.at(-1)?.close ?? 0;
  const anchorIndex = historyRows.length - 1;
  const historyPoints: ChartPoint[] = historyRows.map((row, index) => ({ index, date: row.date, kind: "history", value: row.close, row }));
  const historicalComparisons = compareHistoricalForecasts(historicalForecasts, forecast.days, historyRows);
  const currentIntervals = { 50: { low: currentPrice, high: currentPrice }, 75: { low: currentPrice, high: currentPrice }, 95: { low: currentPrice, high: currentPrice } };
  const knots = [{ days: 0, target: currentPrice, intervals: currentIntervals }, ...modelPath.filter((point) => point.days <= forecast.days)];
  const interpolate = (left: number, right: number, ratio: number) => left + (right - left) * ratio;
  const futurePoints: ChartPoint[] = Array.from({ length: forecast.days }, (_, offset) => {
    const days = offset + 1;
    const before = [...knots].reverse().find((point) => point.days <= days) ?? knots[0];
    const after = knots.find((point) => point.days >= days) ?? knots.at(-1) ?? before;
    const ratio = after.days === before.days ? 0 : (days - before.days) / (after.days - before.days);
    const intervalValue = (level: 50 | 75 | 95, edge: "low" | "high") => interpolate(before.intervals[level][edge], after.intervals[level][edge], ratio);
    return {
      index: historyRows.length + offset,
      date: addExchangeTradingDays(latestDate, days),
      kind: "forecast",
      value: interpolate(before.target, after.target, ratio),
      low50: intervalValue(50, "low"), high50: intervalValue(50, "high"),
      low75: intervalValue(75, "low"), high75: intervalValue(75, "high"),
      low95: intervalValue(95, "low"), high95: intervalValue(95, "high"),
      basis: knots.some((point) => point.days === days) ? "独立周期" : "跨周期插值示意",
    };
  });
  const points = [...historyPoints, ...futurePoints];
  const total = points.length;
  const defaultVisible = Math.min(total, Math.max(24, 30 + forecast.days));
  const defaultStart = Math.max(0, total - defaultVisible);
  const [view, setView] = useState({ start: defaultStart, end: Math.max(1, total - 1) });
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startX: number; start: number; end: number; moved: boolean } | null>(null);

  const viewStart = Math.max(0, Math.min(view.start, Math.max(0, total - 2)));
  const viewEnd = Math.max(viewStart + 1, Math.min(view.end, total - 1));
  const visibleCount = viewEnd - viewStart + 1;
  const visiblePoints = points.slice(viewStart, viewEnd + 1);
  const visibleForecast = [
    ...(anchorIndex >= viewStart && anchorIndex <= viewEnd ? [{ ...historyPoints[anchorIndex], low50: currentPrice, high50: currentPrice, low75: currentPrice, high75: currentPrice, low95: currentPrice, high95: currentPrice }] : []),
    ...futurePoints.filter((point) => point.index >= viewStart && point.index <= viewEnd),
  ];
  const visibleHistoricalComparisons = historicalComparisons.filter((point) => point.index >= viewStart && point.index <= viewEnd);
  const dataMin = Math.min(
    ...visiblePoints.map((point) => point.kind === "forecast" ? point.low95 ?? point.value : point.value),
    ...visibleHistoricalComparisons.map((point) => point.targetPrice),
  );
  const dataMax = Math.max(
    ...visiblePoints.map((point) => point.kind === "forecast" ? point.high95 ?? point.value : point.value),
    ...visibleHistoricalComparisons.map((point) => point.targetPrice),
  );
  const roughStep = Math.max(spec.tick, (dataMax - dataMin) / (compact ? 5 : 7));
  const scale = 10 ** Math.floor(Math.log10(roughStep));
  const tickStep = Math.max(spec.tick, ([1,2,2.5,5,10].find(v=>v*scale >= roughStep) ?? 10) * scale);
  const min = Math.floor((dataMin - tickStep * 0.45) / tickStep) * tickStep;
  const max = Math.ceil((dataMax + tickStep * 0.45) / tickStep) * tickStep;
  const y = (value: number) => pad.top + ((max - value) / (max - min)) * plotH;
  const x = (index: number) => pad.left + ((index - viewStart) / Math.max(1, viewEnd - viewStart)) * plotW;
  const pathFor = (series: ChartPoint[]) => series.map((point, index) => `${index === 0 ? "M" : "L"}${x(point.index).toFixed(1)},${y(point.value).toFixed(1)}`).join(" ");
  const historyPath = visiblePoints.filter(p => p.kind === "history").map((p,i,series) =>
    `${!i || (Date.parse(p.date)-Date.parse(series[i-1].date)>86400000 && addExchangeTradingDays(series[i-1].date,1)!==p.date)?"M":"L"}${x(p.index).toFixed(1)},${y(p.value).toFixed(1)}`
  ).join(" ");
  const forecastPath = pathFor(visibleForecast);
  const historicalForecastPath = visibleHistoricalComparisons.map((point, index, all) => `${!index || point.index !== all[index-1].index+1 || addExchangeTradingDays(all[index-1].targetDate,1) !== point.targetDate ? "M" : "L"}${x(point.index).toFixed(1)},${y(point.targetPrice).toFixed(1)}`).join(" ");
  const polygonFor = (lowKey: "low50" | "low75" | "low95", highKey: "high50" | "high75" | "high95") => {
    const upper = visibleForecast.map((point) => `${x(point.index).toFixed(1)},${y(point[highKey] ?? point.value).toFixed(1)}`);
    const lower = [...visibleForecast].reverse().map((point) => `${x(point.index).toFixed(1)},${y(point[lowKey] ?? point.value).toFixed(1)}`);
    return [...upper, ...lower].join(" ");
  };
  const yTicks = Array.from({ length: Math.round((max - min) / tickStep) + 1 }, (_, index) => min + index * tickStep);
  const ticks = [...new Set(Array.from({ length: compact ? 4 : 7 }, (_, index) => Math.round(viewStart + (index / (compact ? 3 : 6)) * (viewEnd - viewStart))))];
  const splitVisible = anchorIndex >= viewStart && anchorIndex <= viewEnd;
  // Snap the nearest tick to the actual historical close. Never print the
  // next session underneath the anchor when the two are close together.
  const labelIndexes = splitVisible
    ? [...ticks.filter(i => Math.abs(x(i)-x(anchorIndex)) > (compact ? 65 : 70)), anchorIndex].sort((a,b)=>a-b)
    : ticks;
  const splitX = x(anchorIndex);
  const hasHistory = visiblePoints.some((point) => point.kind === "history");
  const hasForecast = visiblePoints.some((point) => point.kind === "forecast");
  const hoverPoint = hoverIndex === null ? null : points[hoverIndex];
  const hoverComparison = hoverIndex === null ? null : historicalComparisons.find((point) => point.index === hoverIndex) ?? null;
  const hoverX = hoverPoint ? x(hoverPoint.index) : 0;
  const hoverY = hoverPoint ? y(hoverPoint.value) : 0;
  const hoverComparisonY = hoverComparison ? y(hoverComparison.targetPrice) : 0;
  const isDefaultView = viewStart === defaultStart && viewEnd === total - 1;

  const clampStart = (start: number, count: number) => Math.max(0, Math.min(start, total - count));
  const setWindow = (start: number, count: number) => {
    const boundedCount = Math.max(15, Math.min(count, total));
    const boundedStart = clampStart(start, boundedCount);
    setView({ start: boundedStart, end: boundedStart + boundedCount - 1 });
    setHoverIndex(null);
  };
  const panBy = (amount: number) => setWindow(viewStart + amount, visibleCount);
  const zoomBy = (amount: number, ratio = 0.5) => {
    const nextCount = Math.max(15, Math.min(total, visibleCount + amount));
    const focus = viewStart + ratio * Math.max(1, visibleCount - 1);
    setWindow(Math.round(focus - ratio * (nextCount - 1)), nextCount);
  };
  const pointerX = (event: ReactPointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return ((event.clientX - rect.left) / rect.width) * width;
  };
  const updateHover = (svgX: number) => {
    if (svgX < pad.left || svgX > width - pad.right) return setHoverIndex(null);
    const ratio = (svgX - pad.left) / plotW;
    setHoverIndex(Math.max(viewStart, Math.min(viewEnd, Math.round(viewStart + ratio * (viewEnd - viewStart)))));
  };
  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    const svgX = pointerX(event);
    if (svgX < pad.left || svgX > width - pad.right) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { startX: svgX, start: viewStart, end: viewEnd, moved: false };
    setDragging(true);
  };
  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const svgX = pointerX(event);
    const drag = dragRef.current;
    if (!drag) return updateHover(svgX);
    const shift = Math.round(((drag.startX - svgX) / plotW) * (drag.end - drag.start + 1));
    if (Math.abs(svgX - drag.startX) > 3) drag.moved = true;
    setWindow(drag.start + shift, drag.end - drag.start + 1);
  };
  const handlePointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!drag?.moved) updateHover(pointerX(event));
  };
  const handleWheel = (event: ReactWheelEvent<SVGSVGElement>) => {
    event.preventDefault();
    const svgX = ((event.clientX - event.currentTarget.getBoundingClientRect().left) / event.currentTarget.getBoundingClientRect().width) * width;
    const ratio = Math.max(0, Math.min(1, (svgX - pad.left) / plotW));
    const step = Math.max(2, Math.round(visibleCount * 0.16));
    zoomBy(event.deltaY > 0 ? step : -step, ratio);
  };
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      panBy(event.key === "ArrowLeft" ? -3 : 3);
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomBy(-Math.max(2, Math.round(visibleCount * 0.16)));
    } else if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      zoomBy(Math.max(2, Math.round(visibleCount * 0.16)));
    }
  };

  return (
    <div className="chart-wrap" aria-label={`未来${forecast.days}日${spec.name}交互预测图`}>
      <div className={`chart-surface ${dragging ? "dragging" : ""}`} tabIndex={0} onKeyDown={handleKeyDown} aria-label="可拖动时间轴，滚轮缩放，悬停查看明细">
      <svg className="forecast-chart" preserveAspectRatio="none" viewBox={`0 0 ${width} ${height}`} role="img"
        onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp}
        onPointerCancel={() => { dragRef.current = null; setDragging(false); setHoverIndex(null); }} onPointerLeave={() => { if (!dragRef.current) setHoverIndex(null); }} onWheel={handleWheel}>
        <defs>
          <linearGradient id="forecastGlow" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#f2a65a" />
            <stop offset="1" stopColor="#ff8f32" />
          </linearGradient>
          <filter id="softGlow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
          <clipPath id="plotClip"><rect x={pad.left} y={pad.top} width={plotW} height={plotH} /></clipPath>
        </defs>

        {yTicks.map((tick) => (
          <g key={tick}>
            <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} className="grid-line" />
            <text x={pad.left - 15} y={y(tick) + 5} textAnchor="end" className="axis-label">{money.format(tick)}</text>
          </g>
        ))}
        {labelIndexes.map((index) => {
          const point = points[index];
          const labelX = x(index);
          return (
            <g key={`${point.date}-${index}`}>
              <line x1={labelX} x2={labelX} y1={pad.top} y2={height - pad.bottom} className="grid-line vertical" />
              <text x={labelX} y={height - 24} textAnchor="middle" className={index === anchorIndex ? "axis-label today" : "axis-label"}>{point.date.slice(5)}</text>
            </g>
          );
        })}

        <text x={pad.left} y="20" className="axis-unit">{spec.unit}</text>
        {hasHistory && <text x={pad.left + 96} y="22" textAnchor="middle" className="section-label">{visibleHistoricalComparisons.length ? "实际 vs 当时预测" : "历史走势"}</text>}
        {hasForecast && <text x={width - pad.right - 70} y="22" textAnchor="middle" className="section-label active">预测区间</text>}
        {splitVisible && <><line x1={splitX} x2={splitX} y1={25} y2={height - pad.bottom} className="split-line" /><text x={splitX} y={height - 7} textAnchor="middle" className="today-caption">（{markerLabel}）</text></>}

        <g clipPath="url(#plotClip)">
          {visibleForecast.length > 1 && <>
            <polygon points={polygonFor("low95", "high95")} fill="#d8863b" fillOpacity="0.09" stroke="#d8863b" strokeOpacity="0.2" />
            <polygon points={polygonFor("low75", "high75")} fill="#d8863b" fillOpacity="0.12" stroke="#d8863b" strokeOpacity="0.24" />
            <polygon points={polygonFor("low50", "high50")} fill="#d8863b" fillOpacity="0.18" stroke="#d8863b" strokeOpacity="0.3" />
          </>}
          {historyPath && <path d={historyPath} className="history-line" />}
          {historicalForecastPath && <path d={historicalForecastPath} className="historical-forecast-line" />}
          {visibleHistoricalComparisons.map((point) => <circle key={`${point.horizon}-${point.targetDate}`} cx={x(point.index)} cy={y(point.targetPrice)} r="2.4" className="historical-forecast-dot" />)}
          {forecastPath && <path d={forecastPath} className="forecast-line" filter="url(#softGlow)" />}
          {forecastPath && <>
            <circle r="11" className="forecast-runner-halo"><animateMotion dur="5.8s" repeatCount="indefinite" path={forecastPath} /></circle>
            <circle r="3.6" className="forecast-runner-dot"><animateMotion dur="5.8s" repeatCount="indefinite" path={forecastPath} /></circle>
          </>}
          {splitVisible && <circle cx={splitX} cy={y(currentPrice)} r="5" className="anchor-dot" />}
          {hoverPoint && <>
            <line x1={hoverX} x2={hoverX} y1={pad.top} y2={height - pad.bottom} className="hover-crosshair" />
            <line x1={pad.left} x2={width - pad.right} y1={hoverY} y2={hoverY} className="hover-crosshair horizontal" />
            <circle cx={hoverX} cy={hoverY} r="5" className={`hover-dot ${hoverPoint.kind}`} />
            {hoverComparison && <circle cx={hoverX} cy={hoverComparisonY} r="5" className="hover-dot historical-forecast" />}
          </>}
        </g>
      </svg>

      {hoverPoint && (
        <div className={`chart-tooltip ${hoverX > width * 0.72 ? "align-right" : ""}`} style={{ left: `${hoverX / width * 100}%`, top: `${Math.max(12, hoverY / height * 100)}%` }}>
          <div className="tooltip-heading"><strong>{hoverPoint.date}</strong><span>{hoverPoint.kind === "history" ? "真实行情" : hoverPoint.basis ?? "模型预测"}</span></div>
          {hoverPoint.kind === "history" && hoverPoint.row ? (
            <div className="tooltip-grid">
              <span>收盘<strong>{money.format(hoverPoint.row.close)}</strong></span><span>开盘<strong>{money.format(hoverPoint.row.open)}</strong></span>
              <span>最高<strong>{money.format(hoverPoint.row.high)}</strong></span><span>最低<strong>{money.format(hoverPoint.row.low)}</strong></span>
              <span>成交量<strong>{counts.format(hoverPoint.row.volume)}</strong></span><span>持仓量<strong>{counts.format(hoverPoint.row.openInterest)}</strong></span>
              {hoverPoint.row.contract && <span>合约<strong>{hoverPoint.row.contract}</strong></span>}
              {hoverPoint.row.qualityStatus && <span>质量<strong>{hoverPoint.row.qualityStatus}</strong></span>}
            </div>
          ) : (
            <div className="tooltip-forecast">
              <span>参考价<strong>{money.format(hoverPoint.value)}</strong></span>
              <span>目标 50% 区间<strong>{money.format(hoverPoint.low50 ?? hoverPoint.value)} – {money.format(hoverPoint.high50 ?? hoverPoint.value)}</strong></span>
              <span>目标 75% 区间<strong>{money.format(hoverPoint.low75 ?? hoverPoint.value)} – {money.format(hoverPoint.high75 ?? hoverPoint.value)}</strong></span>
              <span>目标 95% 区间<strong>{money.format(hoverPoint.low95 ?? hoverPoint.value)} – {money.format(hoverPoint.high95 ?? hoverPoint.value)}</strong></span>
            </div>
          )}
          {hoverPoint.kind === "history" && hoverComparison && (
            <div className="tooltip-comparison">
              <div><span>当时{forecast.days}日预测<small>基准 {hoverComparison.forecastDate} · {hoverComparison.modelVersion.split("-")[1]}</small></span><strong>{money.format(hoverComparison.targetPrice)}</strong></div>
              <span>预测比实际<strong className={hoverComparison.difference >= 0 ? "higher" : "lower"}>{hoverComparison.difference >= 0 ? "+" : ""}{money.format(hoverComparison.difference)}</strong></span>
              <span>绝对误差<strong>{hoverComparison.absoluteErrorPct.toFixed(2)}%</strong></span>
              <span>75% 区间<strong className={hoverComparison.covered75 ? "covered" : "missed"}>{hoverComparison.covered75 ? "覆盖实际" : "未覆盖"}</strong></span>
            </div>
          )}
        </div>
      )}
      </div>

      <div className="chart-toolbar">
        <span><i>↔</i> 拖动回看历史 <b>·</b> 滚轮缩放 <b>·</b> 悬停查看明细</span>
        <small>{historicalComparisons.length ? `窗口内 ${visibleHistoricalComparisons.length} / ${historicalComparisons.length} 期实盘对比` : "该窗口暂无可对比的实盘记录"}</small>
        <button type="button" aria-label="缩小图表" onClick={() => zoomBy(Math.ceil(visibleCount*.3))} disabled={visibleCount>=total}>−</button>
        <button type="button" aria-label="放大图表" onClick={() => zoomBy(-Math.ceil(visibleCount*.25))} disabled={visibleCount<=15}>+</button>
        <button type="button" data-testid="chart-reset" disabled={isDefaultView} onClick={() => setWindow(defaultStart, defaultVisible)}>回到最新</button>
      </div>

      <div className="chart-legend" aria-label="图例">
        <span><i className="legend-line actual" />实际收盘价</span>
        <span><i className="legend-line historical" />当时{forecast.days}日预测</span>
        <span><i className="legend-box b95" />目标 95%</span>
        <span><i className="legend-box b75" />目标 75%</span>
        <span><i className="legend-box b50" />目标 50%</span>
        <span><i className="legend-line current" />参考价连线</span>
      </div>
    </div>
  );
}

function PriceNumber({ value, decimals = 0, signed = false }: { value: number; decimals?: number; signed?: boolean }) {
  const formatted = value.toLocaleString("zh-CN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return <span className="rolling-number">{signed && value > 0 ? "+" : ""}{formatted}</span>;
}

function TrendIcon() {
  return (
    <span className="trend-icon" aria-hidden="true">
      <svg viewBox="0 0 44 44"><path d="M8 29l10-11 7 7 11-13M29 12h7v7" /></svg>
    </span>
  );
}

function eventBrief(payload: {
  summary: { highPriority24h: number; last24h: number; total7d: number };
  sync: null | { successfulSources: number; activeSources?: number; sourceCount: number; status: string; finishedAt: string | null };
  refreshDue: boolean;
}): EventStatusBrief {
  return {
    highPriority24h: payload.summary.highPriority24h,
    total24h: payload.summary.last24h,
    total7d: payload.summary.total7d,
    successfulSources: payload.sync?.activeSources ?? payload.sync?.successfulSources ?? 0,
    sourceCount: payload.sync?.sourceCount ?? 11,
    status: payload.sync?.status ?? "pending",
    finishedAt: payload.sync?.finishedAt ?? null,
    refreshDue: payload.refreshDue,
  };
}

type View = "dashboard" | "model" | "events" | "compare";
type Scenario = {quantity:string;premium:string};
export default function Home() {
  const board = useMarketBoard();
  const [horizon,setHorizon]=useState<Horizon>("30日");
  const [view,showView] = useState<View>("dashboard");
  useEffect(()=>{
    const syncView = () => {
      const params = new URL(location.href).searchParams;
      showView(params.get("view")==="compare" && params.get("tv")!=="1" ? "compare" : "dashboard");
    };
    syncView();
    window.addEventListener("popstate",syncView);
    return ()=>window.removeEventListener("popstate",syncView);
  },[]);
  const setView = (view: View)=>{
    const url = new URL(location.href);
    if (view==="compare") url.searchParams.set("view","compare");
    else url.searchParams.delete("view");
    if (url.href !== location.href) history.replaceState({}, "", url);
    showView(view);
  };
  const [scenarios,setScenarios] = useState<Partial<Record<Product,Scenario>>>({});
  const code=board.selected;
  if (!code) return <main className="terminal-shell"><div className="topbar"><div className="brand"><span>SV AI</span><i />原料期货</div></div></main>;
  return <Terminal key={code} code={code} board={board} horizon={horizon} setHorizon={setHorizon}
    view={view==="events" && code!=="AL" ? "dashboard" : view} setView={setView}
    inputs={scenarios[code] ?? {quantity:code==="AU"?"100":"1",premium:""}}
    onChange={inputs=>setScenarios(prev=>({...prev,[code]:inputs}))}/>;
}
function Terminal({code,board,horizon,setHorizon,view,setView,inputs,onChange}: {
  code: Product; board: Board; horizon: Horizon;
  setHorizon: React.Dispatch<React.SetStateAction<Horizon>>;
  view: View; setView: (view: View)=>void;
  inputs: Scenario; onChange:(value:Scenario)=>void;
}) {
  const spec = instruments[code];
  const money = priceFormat(code);
  const news = code === "AL";
  const choose = (symbol: Product) => {
    if (view !== "model") setView("dashboard");
    board.choose(symbol);
  };
  const [basisOpen, setBasisOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  useEffect(()=>{document.title=`${spec.name} ${code} · SV AI 原料期货`;},[code,spec.name]);
  useEffect(() => {
    setStatusOpen(false);
    window.scrollTo(0,0);
  }, [view]);
  const [tvMode, setTvMode] = useState(false);
  const [tvAutoRotate, setTvAutoRotate] = useState(true);
  const [tvCycleRemaining, setTvCycleRemaining] = useState(Math.round(TV_HORIZON_INTERVAL_MS / 1000));
  const [tvRefreshRemaining, setTvRefreshRemaining] = useState(Math.round(TV_REFRESH_INTERVAL_MS / 1000));
  const [tvSpotlightIndex, setTvSpotlightIndex] = useState(0);
  const [eventData, setEventData] = useState<EventApiResponse | null>(null);
  const [eventError, setEventError] = useState("");
  const [checkingEvents, setCheckingEvents] = useState(false);
  const eventRunning = useRef(false);
  const [bundle, setBundle] = useState<ForecastBundle | null>(null);
  const [trial, setTrial] = useState<{report:TrainingReport;source:string} | null>(null);
  const forceRefresh=useRef(false);
  const [refreshId, setRefreshId] = useState(0);
  const [progress, setProgress] = useState("");
  const tvEvents = eventData?.events.slice(0,12) ?? [];
  const eventStatus = eventData ? eventBrief(eventData) : null;
  const limitedEvents = news && (eventCoverageLimited(eventData) || Boolean(eventError));
  const eventLabel = eventStatus?.highPriority24h ? `${eventStatus.highPriority24h} 条需核实`
    : checkingEvents ? "更新中" : eventError ? "检查失败" : !eventStatus ? "读取中"
    : limitedEvents ? `来源不足 ${eventStatus.successfulSources}/${eventStatus.sourceCount}` : "近24小时未见高优先级";
  const trainingReport = trial?.report ?? bundle?.report ?? null;
  const forecastSnapshot = trial ? null : bundle?.snapshot;
  const forecastTracking = bundle?.tracking;
  const isFile = trial?.source === "CSV";
  const forecastHistory = isFile ? [] : bundle?.history ?? [];
  const marketSource = trial?.source ?? bundle?.snapshot.source ?? "";
  const [marketState, setMarketState] = useState<"loading" | "syncing" | "ready" | "error">("loading");
  const [marketError, setMarketError] = useState("");
  const [beijingClock, setBeijingClock] = useState("");
  const [marketStatus, setMarketStatus] = useState<MarketSyncStatus | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const expectedDate = latestExpectedTradingDate();
  const marketSchedule = marketStatus?.schedule ?? "交易日 16:20 后分轮采集";
  const forecast = trainingReport?.results[parseInt(horizon)] ?? null;
  const beijingToday = shanghaiToday();
  const currentPrice = trainingReport?.currentPrice ?? 0;
  const previousPrice = trainingReport?.previousPrice ?? 0;
  const marketChange = (currentPrice / previousPrice - 1) * 100;
  const latestDate = trainingReport?.latestDate ?? "";
  const markerLabel = latestDate === beijingToday ? "最新交易日" : "数据截止";
  const metrics = forecast?.metrics;
  const selectedTracking = forecastTracking?.byHorizon?.[String(forecast?.days ?? 0)];
  const currentLedger=forecastTracking?.currentByHorizon?.[String(forecast?.days??0)];
  const supplemental=currentLedger?.records.some(r=>r.state==="late"&&r.modelVersion===forecastSnapshot?.modelVersion);
  const checkedLabel=checkName(marketStatus?.quality.latestStatus);
  const selectedForecastHistoryCount = forecastHistory.filter((point) => point.horizon === (forecast?.days ?? 0)).length;
  const due = latestDate && forecast ? addExchangeTradingDays(latestDate,forecast.days) : "";
  const provisional = provisionalDate(due);
  const legacy = Boolean(trainingReport && !trainingReport.modelVersion.startsWith("POLICY-V3.0-"));
  const held = !trial && (bundle?.held || marketStatus?.quality.latestStatus==="critical" || legacy || latestDate !== expectedDate || marketState === "error");
  const singleSource = !["verified","vendor_match"].includes(marketStatus?.quality.latestStatus??"");
  const missing = marketStatus?.coverage.missing ?? 0;
  const riskReasons = [
    trial && "本次为本地试算",
    held && "新预测暂停，当前为历史快照",
    !isFile && missing > 0 && `行情缺 ${missing} 日`,
    !isFile && singleSource && "最新收盘价未经双源核验",
    !isFile && marketStatus?.pipeline.status !== "healthy" && "同步状态待核实",
    !isFile && selectedTracking?.missing && `${selectedTracking.missing} 期缺少到期行情`,
    metrics && metrics.mae >= metrics.flatMae && "回测未优于沿用现价",
    forecast?.method==="flat" && "未通过筛选，沿用现价",
    forecast && !forecast.coverageOK && "区间覆盖待验证",
    (currentLedger?.all.evaluated ?? 0) < 30 && "本版到期样本不足 30 期",
    provisional && "跨年交易日暂定",
    limitedEvents && "新闻覆盖不足",
  ].filter(Boolean).join("、");
  const rotation = tvMode && tvAutoRotate && !basisOpen && !statusOpen;
  const tvHorizonIndex = Math.max(0, horizons.indexOf(horizon));
  const tvRefreshClock = `${String(Math.floor(tvRefreshRemaining / 60)).padStart(2, "0")}:${String(tvRefreshRemaining % 60).padStart(2, "0")}`;
  const tvTickerEvents = tvEvents.length ? tvEvents.slice(0, 10) : [{
    eventKey: "event-radar-status",
    title: !news ? `${spec.name} ${code} · ${latestDate || "等待收盘数据"} · ${held ? "待核对" : singleSource ? "行情待交叉核验" : "已交叉核验"}` : `事件预警 · ${eventLabel}${limitedEvents ? "，暂时无法判断全部风险" : ""}`,
    sourceName: news ? "事件雷达" : "收盘行情",
    riskLevel: "info" as const,
    direction: "uncertain" as const,
    publishedAt: new Date().toISOString(),
  }];
  const tvSpotlightEvent = tvTickerEvents[tvSpotlightIndex % tvTickerEvents.length];

  useEffect(() => {
    const tick = () => setBeijingClock(shanghaiClock());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("tv") !== "1") return;
    setTvMode(true);
    setView("dashboard");
    try {
      const saved = sessionStorage.getItem("al-tv-period") as Horizon | null;
      if (saved && horizons.includes(saved)) setHorizon(saved);
      setTvAutoRotate(sessionStorage.getItem("al-tv-rotate") !== "off");
    } catch { /* Private browsing still supports in-place refresh. */ }
  }, []);

  useEffect(() => {
    if (!tvMode) return;
    try {
      sessionStorage.setItem("al-tv-rotate", tvAutoRotate ? "on" : "off");
      sessionStorage.setItem("al-tv-period", horizon);
    } catch { /* Preferences are optional. */ }
  }, [tvMode, tvAutoRotate, horizon]);

  useEffect(() => {
    if (!rotation) return;
    const timer = window.setInterval(() => {
      setHorizon((current) => horizons[(horizons.indexOf(current) + 1) % horizons.length]);
    }, TV_HORIZON_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [rotation, horizon]);

  useEffect(() => {
    if (!rotation) return;
    const cycleEndsAt = Date.now() + TV_HORIZON_INTERVAL_MS;
    const tick = () => setTvCycleRemaining(Math.max(0, Math.ceil((cycleEndsAt - Date.now()) / 1000)));
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [rotation, horizon]);

  useEffect(() => {
    if (!rotation || tvEvents.length < 2) return;
    const timer = window.setInterval(() => {
      setTvSpotlightIndex((current) => (current + 1) % Math.min(10, tvEvents.length));
    }, TV_EVENT_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [rotation, tvEvents.length]);

  useEffect(() => {
    if (view !== "dashboard" || trial) return;
    let refreshAt = Date.now() + TV_REFRESH_INTERVAL_MS;
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((refreshAt - Date.now()) / 1000));
      setTvRefreshRemaining(seconds);
      if (seconds === 0) {
        refreshAt = Date.now() + TV_REFRESH_INTERVAL_MS;
        setRefreshId(n => n+1);
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [view,trial]);

  useEffect(() => {
    if (!tvMode) {
      void wakeLockRef.current?.release().catch(() => undefined);
      wakeLockRef.current = null;
      return;
    }
    const requestWakeLock = async () => {
      const wakeLock = (navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock;
      if (!wakeLock || document.visibilityState !== "visible" || wakeLockRef.current) return;
      try {
        wakeLockRef.current = await wakeLock.request("screen");
      } catch {
        // Some television browsers do not expose the Screen Wake Lock API.
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") void requestWakeLock();
      else wakeLockRef.current = null;
    };
    void requestWakeLock();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      void wakeLockRef.current?.release().catch(() => undefined);
      wakeLockRef.current = null;
    };
  }, [tvMode]);

  const toggleTvMode = async () => {
    const enabled = !tvMode;
    setTvMode(enabled);
    if (enabled) setTvAutoRotate(true);
    setStatusOpen(false);
    if (enabled) {
      setView("dashboard");
      const url = new URL(window.location.href);
      url.searchParams.set("tv", "1");
      window.history.replaceState({}, "", url);
      try {
        await document.documentElement.requestFullscreen();
      } catch {
        // The large-screen layout still works when the browser blocks fullscreen.
      }
    } else {
      const url = new URL(window.location.href);
      url.searchParams.delete("tv");
      window.history.replaceState({}, "", url);
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
    }
  };

  const updateEvents = useCallback(async (manual = false) => {
    if (!news || eventRunning.current) return;
    eventRunning.current = true;
    setCheckingEvents(true);
    setEventError("");
    try {
      const response=await readPublished("./data/events.json",{cache:"no-store"});
      if(!response.ok)throw Error("新闻快照尚不可用");
      const data=await response.json() as EventApiResponse;
      if(!data.summary||!data.events)throw Error("没有可用的新闻记录");
      const stamp=data.sync?.lastSuccessfulAt;
      data.refreshDue=!stamp || Date.now()-Date.parse(stamp.replace(" ","T")+"Z")>24*3600000;
      setEventData(data);
    } catch (e) {
      setEventError(e instanceof Error ? e.message : "事件检查失败");
    } finally {
      setCheckingEvents(false);
      eventRunning.current = false;
    }
  }, [news]);

  useEffect(() => {
    if (!news) return;
    void updateEvents();
    const timer = window.setInterval(() => void updateEvents(), 15 * 60_000);
    return () => window.clearInterval(timer);
  }, [news, updateEvents]);

  const applyOfficial = useCallback((result: Awaited<ReturnType<typeof refreshMarket>>) => {
    if (result.status.code !== code) return;
    setMarketStatus(result.status);
    setBundle(result.bundle);
    setMarketError(result.notice);
    setMarketState("ready");
    void board.reload();
  }, [code,board.reload]);
  useEffect(() => {
    let active = true;
    const run = async () => {
      try {
        const status = await readMarket(code);
        if (!active) return;
        setMarketStatus(status);
        const manual=forceRefresh.current;
        forceRefresh.current=false;
        const result = await refreshMarket(status, manual, message => {
          if (active) { setProgress(message); setMarketState("syncing"); }
        });
        if (active) applyOfficial(result);
      } catch (caught) {
        if (!active) return;
        setMarketError(caught instanceof Error ? caught.message : "行情加载失败");
        setMarketState("error");
      }
    };
    void run();
    return () => { active = false; };
  }, [refreshId, applyOfficial, code, board.revision]);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setBasisOpen(false);
        setStatusOpen(false);
      } else if (tvMode && !basisOpen && event.code === "Space" && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        setTvAutoRotate((current) => !current);
      } else if (tvMode && !basisOpen && !(event.target instanceof HTMLElement && event.target.closest(".chart-surface")) && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        event.preventDefault();
        const direction = event.key === "ArrowRight" ? 1 : -1;
        setHorizon((current) => {
          const index = horizons.indexOf(current);
          return horizons[(index + direction + horizons.length) % horizons.length];
        });
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [tvMode,basisOpen]);

  return (
    <main className={`terminal-shell ${tvMode ? `tv-mode ${rotation ? "" : "tv-paused"}` : ""}`}>
      <header className="topbar">
        <div className="brand"><span>SV AI</span><i />原料期货</div>
        <nav className="product-nav" aria-label="应用导航">
          <button className={view === "dashboard" ? "active" : ""} onClick={() => setView("dashboard")}>预测看板</button>
          <button className={view === "compare" ? "active" : ""} onClick={() => {setView("compare"); void board.reload();}}>品种对比</button>
          <button className={view === "model" ? "active" : ""} onClick={() => setView("model")} data-testid="open-workbench">数据与模型</button>
          {news && <button className={view === "events" ? "active" : ""} onClick={() => setView("events")} data-testid="open-event-center">铝业预警{eventStatus && eventStatus.highPriority24h > 0 && <b className="nav-alert-badge">{eventStatus.highPriority24h > 99 ? "99+" : eventStatus.highPriority24h}</b>}</button>}
        </nav>
        {tvMode && (
          <div className={`tv-headline risk-${tvSpotlightEvent.riskLevel}`} key={tvSpotlightEvent.eventKey} aria-live="polite">
            <div className="tv-headline-label"><i /><span>{news ? televisionRiskLabel[tvSpotlightEvent.riskLevel] : "行情核验"}</span><small>{news ? "EVENT RADAR" : code}</small></div>
            <strong><em>{televisionDirectionSymbol[tvSpotlightEvent.direction]}</em>{tvSpotlightEvent.title}</strong>
            <span className="tv-headline-source">{tvSpotlightEvent.sourceName}</span>
            <b className="tv-headline-progress" aria-hidden="true" />
          </div>
        )}
        <div className="status-group">
          <span className={`live-status ${held || missing || singleSource ? "limited" : marketState}`}><i /><span>北京时间 {beijingClock || "同步中"}</span></span>
          {tvMode && <span className="tv-cycle-status" aria-live="polite"><b>{tvHorizonIndex + 1}</b> / {horizons.length}<small>{rotation ? `下一周期 ${tvCycleRemaining}s` : basisOpen || statusOpen ? "查看详情中" : "轮播已暂停"}</small></span>}
          {tvMode && (
            <button className="tv-pause-button" type="button" aria-pressed={!tvAutoRotate} onClick={() => setTvAutoRotate((current) => !current)}>
              <span aria-hidden="true">{tvAutoRotate ? "Ⅱ" : "▶"}</span>{tvAutoRotate ? "暂停" : "继续"}
            </button>
          )}
          <button className={`tv-mode-button ${tvMode ? "active" : ""}`} type="button" aria-pressed={tvMode} onClick={() => void toggleTvMode()}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="12" rx="1.5"/><path d="M8 21h8M12 17v4"/></svg>
            {tvMode ? "退出大屏" : "大屏模式"}
          </button>
          <button className="icon-button" aria-label="数据状态" aria-expanded={statusOpen} onClick={() => setStatusOpen((value) => !value)}>
            <svg viewBox="0 0 24 24"><path d="M12 8.7A3.3 3.3 0 1 0 12 15.3 3.3 3.3 0 0 0 12 8.7Z"/><path d="M19.4 15a1.6 1.6 0 0 0 .32 1.77l.06.06-1.94 1.94-.06-.06a1.6 1.6 0 0 0-1.77-.32 1.6 1.6 0 0 0-.97 1.46V20h-2.75v-.15a1.6 1.6 0 0 0-1.02-1.46 1.6 1.6 0 0 0-1.77.32l-.06.06-1.94-1.94.06-.06A1.6 1.6 0 0 0 7.93 15a1.6 1.6 0 0 0-1.46-.97H6.3v-2.75h.17a1.6 1.6 0 0 0 1.46-1.02 1.6 1.6 0 0 0-.32-1.77l-.06-.06L9.49 6.5l.06.06a1.6 1.6 0 0 0 1.77.32h.05a1.6 1.6 0 0 0 .97-1.46V5.3h2.75v.12a1.6 1.6 0 0 0 .97 1.46 1.6 1.6 0 0 0 1.77-.32l.06-.06 1.94 1.94-.06.06a1.6 1.6 0 0 0-.32 1.77v.05a1.6 1.6 0 0 0 1.46.97h.15v2.75h-.15A1.6 1.6 0 0 0 19.4 15Z"/></svg>
          </button>
          {statusOpen && (
            <div className="status-popover" role="status">
              <strong>数据链路状态</strong>
              <span><i className={trainingReport && !held ? "ok" : "warn"} />收盘行情 <b>{trainingReport ? trainingReport.latestDate : marketState === "error" ? "不可用" : "同步中"}</b></span>
              <span><i className={marketStatus?.pipeline.status === "healthy" ? "ok" : "warn"} />同步管道 <b>{healthLabel(marketStatus?.pipeline.status)}</b></span>
              <span><i className={marketStatus?.quality.status === "healthy" ? "ok" : "warn"} />双源校验 <b>{marketStatus ? `近30日 ${marketStatus.quality.comparedDays30} 日` : "读取中"}</b></span>
              <span><i className={!singleSource ? "ok" : "warn"} />合约来源 <b>{marketStatus?.quality.currentContract ?? "确认中"}</b></span>
              <span><i className={forecastSnapshot ? "ok" : "warn"} />预测留痕 <b>{trial ? "本地试算，不保存" : forecastSnapshot ? `${forecastTracking?.snapshotCount ?? 1} 份快照` : "尚未加载"}</b></span>
              <span><i className={marketStatus?.pipeline.scheduledStatus === "succeeded" ? "ok" : "warn"} />更新计划 <b>{marketSchedule}</b></span>
              <span><i className={marketStatus?.pipeline.scheduledStatus === "succeeded" ? "ok" : "warn"} />最近后台执行 <b>{marketStatus?.pipeline.scheduledAt ? formatBeijingTimestamp(marketStatus.pipeline.scheduledAt) : "未见执行记录"}</b></span>
              <span><i className={!missing && marketStatus ? "ok" : "warn"} />近两年缺口 <b>{marketStatus ? `${missing} 个交易日` : "核对中"}</b></span>
              <span><i className={marketStatus?.lastRun?.status === "succeeded" ? "ok" : "warn"} />最近同步 <b>{marketStatus?.lastRun ? statusText[marketStatus.lastRun.status] : "未执行"}</b></span>
              <span><i className="ok" />交易日历 <b>{marketStatus?.calendar.version ?? "加载中"}</b></span>
              <span><i className={singleSource?"warn":"ok"} />最新核验 <b>{isFile?"试算文件":checkedLabel}</b></span>
              {news && <><span><i className={limitedEvents || eventStatus?.highPriority24h ? "warn" : "ok"} />事件预警 <b>{eventLabel}</b></span>
              <small>近期有效频道 {eventStatus?.successfulSources ?? 0}/{eventStatus?.sourceCount ?? 11} · {eventStatus?.finishedAt ? formatBeijingTimestamp(eventStatus.finishedAt) : "待检查"}</small></>}
              <small>{trainingReport ? `${marketError ? `${marketError} · ` : ""}来源：${sourceLabel(marketSource,code)} · ${trainingReport.modelVersion} · 应更新至 ${expectedDate}${marketStatus?.pipeline.lastSuccessAt ? ` · 最近成功 ${formatBeijingTimestamp(marketStatus.pipeline.lastSuccessAt)}` : ""}` : marketError || "正在自动抓取真实行情并训练模型"}</small>
            </div>
          )}
        </div>
      </header>

      {!tvMode && <MarketRibbon board={board} choose={choose} />}
      {view === "compare" ? <Comparison board={board} days={parseInt(horizon)} change={days=>setHorizon(`${days}日` as Horizon)} choose={choose} /> : view === "dashboard" ? (forecast && trainingReport ? <>
      {(trial || held || marketError || missing > 0 || marketState==="syncing") && <div className="market-notice" role="status">
        <span><strong>{trial ? sourceLabel(trial.source,code) : held ? "历史快照 · 新预测暂停" : marketState==="syncing" ? "正在更新" : "数据提示"}</strong>
        {trial ? "仅在当前页面生效，不保存到实盘记录。" : marketState==="syncing" ? progress : marketError || (missing ? `缺少 ${missing} 个交易日，跨缺口样本已排除。` : "数据待复核")}
        {!trial && marketStatus?.lastRun?.status==="partial" && !missing && " 可用报价已保留。"}</span>
        {trial ? <button onClick={() => {setTrial(null); if (!bundle) setRefreshId(n=>n+1);}}>返回正式看板</button>
          : <button disabled={marketState==="syncing"} onClick={() => {setView("model"); if(tvMode) void toggleTvMode();}}>查看数据</button>}
      </div>}
      <section className="dashboard" aria-label={spec.name+"预测看板"}>
        <div className="market-card panel">
          <TrendIcon />
          <div className="market-copy">
            <span className="eyebrow">{isFile ? "文件行情" : `${spec.name} ${trainingReport.history.at(-1)?.contract ?? ""}`} · {latestDate} 收盘</span>
            <div className="price-row"><strong><PriceNumber value={currentPrice} decimals={spec.decimals} /></strong><span>{spec.unit}</span><em className={marketChange >= 0 ? "" : "negative"}><PriceNumber value={marketChange} decimals={2} signed />%</em></div>
          </div>
        </div>

        <div className="horizon-card panel" role="tablist" aria-label="预测周期">
          {horizons.map((item) => (
            <button key={item} data-testid={`horizon-${item}`} role="tab" aria-selected={horizon === item} className={horizon === item ? "active" : ""} onClick={() => setHorizon(item)}>
              {item}
            </button>
          ))}
        </div>

        <section className="chart-card panel">
          <div className="panel-heading">
            <div><span className="section-kicker">{held ? "历史快照" : trial ? sourceLabel(trial.source,code) : forecast.method==="flat"?"收盘参考":"收盘预测"} · {forecast.days} 个交易日</span><h1>{provisional ? "暂定到期" : "到期日"} {due}</h1></div>
            <div className="target-metric"><span>参考价</span><strong><PriceNumber value={forecast.target} decimals={spec.decimals} /></strong><em className={forecast.change >= 0 ? "" : "negative"}><PriceNumber value={forecast.change} decimals={2} signed />%</em></div>
          </div>
          <div className="credibility-strip" aria-label="预测可信度状态">
            <span className={trial || held || supplemental ? "warn" : "ok"}>{trial ? "仅试算" : held ? "暂停更新" : supplemental ? "补算不计成绩":"按时留痕"}</span>
            <span className={!isFile && !singleSource ? "ok" : "warn"}>{isFile ? "文件数据" : checkedLabel}</span>
            {!isFile && <span className={marketStatus?.pipeline.status==="healthy" ? "ok" : "warn"}>{missing ? `行情缺 ${missing} 日` : marketStatus?.lastRun?.status==="partial" ? "同步部分完成" : `更新${healthLabel(marketStatus?.pipeline.status)}`}</span>}
            {!trial && <span className={currentLedger?.missing || (currentLedger?.all.evaluated ?? 0)<30 ? "warn" : "ok"}>V3 · {forecast.days} 日已评分 {currentLedger?.all.evaluated ?? 0} 期</span>}
            {!legacy && metrics?.flatMae != null && <span className={metrics.mae < Math.min(metrics.flatMae,metrics.baselineMae) ? "ok" : "warn"}>{metrics.mae >= metrics.flatMae ? "回测未优于现价" : metrics.mae >= metrics.baselineMae ? "回测未优于动量" : "回测优于两项基准"}</span>}
            {news && <span className={eventStatus?.highPriority24h || limitedEvents ? "warn" : "ok"}>预警 {eventLabel}</span>}
          </div>
          <ForecastChart code={code} key={`${horizon}-${latestDate}-${trainingReport.history.length}-${selectedForecastHistoryCount}`} forecast={forecast} modelPath={trainingReport.path} historyRows={trainingReport.history} historicalForecasts={forecastHistory} latestDate={latestDate} markerLabel={markerLabel} />
        </section>

        <aside className="insight-card panel">
          <div className="insight-block decision-method">
            <span>{held?"存档方法":trial?"本地试算":"本期采用"} · {forecast.days} 日</span>
            <strong className={held||forecast.method==="flat"?"quote-warn":"quote-good"}>{held?"暂停更新":forecast.method==="flat"?"现价参考":forecast.methodName}</strong>
            <small>{held?"以下保留最近一期快照":forecast.decision?.reason}</small>
          </div>
          <div className="insight-block">
            <span>价格区间 · 目标覆盖 75%</span>
            <strong className="range"><PriceNumber value={forecast.low} decimals={spec.decimals} />–<PriceNumber value={forecast.high} decimals={spec.decimals} /></strong>
            {!legacy && <small className="observed-rate">实际回测覆盖 <b className={forecast.coverageOK?"":"quote-warn"}>{metricText(forecast.metrics.coverage)}</b>　{forecast.metrics.covered}/{forecast.metrics.coverageSamples} 次<br/>近 {forecast.recent.coverageSamples} 个窗口覆盖 {metricText(forecast.recent.coverage)}{(forecast.recent.coverage??0)<65?" · 偏低":""}</small>}
          </div>
          <div className="insight-block">
            <span>采购参考</span>
            <strong className="confidence">{held?"暂停评估":forecast.method==="flat"?"仅测算波动":!forecast.coverageOK?"区间待验证":"需人工复核"}</strong>
            <small className="review-note">{forecast.method==="flat"?"现价只作基准，未来价格仍有波动":"结合现货报价与未锁价用量复核"}</small>
          </div>
          <div className="insight-block factors">
            <span>{legacy?"历史快照":forecast.method==="flat"?"候选模型 · 筛选期误差":"因子贡献 · 百分点"}</span>
            {!legacy && (forecast.method==="flat"? <>
              <div className="candidate-compact">{forecast.validation.methods.slice(0,3).map(item=><div key={item.key}><b>{item.name}</b><em>{item.mae.toFixed(2)}%</em></div>)}</div>
              <small>近 {forecast.validation.samples} 个已到期窗口 · 沿用现价 {forecast.validation.flatMae.toFixed(2)}%</small>
            </> : <>
              <div className="factor-list">
                {!forecast.factors.length && <div className="factor-empty">本期无可分解贡献</div>}
                {forecast.factors.map((factor) => (
                  <div className="factor" key={factor.name} title={`${factor.name}贡献 ${factor.value.toFixed(3)} 个百分点，绝对值占比 ${factor.share.toFixed(1)}%`}>
                    <i className={factor.tone}>{factor.tone==="up"?"↗":"↘"}</i>
                    <div><div className="factor-label"><b>{factor.name}</b><em className={factor.tone}>{factor.value > 0 ? "+" : ""}{factor.value.toFixed(3)}</em></div><div className="factor-track"><span className={factor.tone} style={{width:factor.share+"%"}} /></div></div>
                  </div>))}
              </div>
              <small>条长为各项贡献绝对值占比</small>
            </>)}
          </div>
          <button className="primary-button" data-testid="open-basis" onClick={() => setBasisOpen(true)}>查看预测依据</button>
        </aside>
      </section>

      {!tvMode && !legacy && <Procurement code={code} forecast={forecast} price={currentPrice} held={Boolean(held)} trial={Boolean(trial)} inputs={inputs} onChange={onChange}/>}
      {!tvMode && !legacy && <ReviewPanel code={code} f={forecast}/>}
      {!tvMode && <PurchaseReview code={code}/>}
      <footer className="data-note"><span>{sourceLabel(marketSource,code)}</span> {trainingReport.modelVersion} · {trainingReport.rowCount} 个交易日 · 数据截止 {trainingReport.latestDate}{isFile ? "" : marketStatus?.quality.selectionMethod === "OFFICIAL_DOMINANT" ? " · 交易所合约" : " · 数据商连续合约"}{forecastSnapshot ? ` · 快照 ${formatBeijingTimestamp(forecastSnapshot.createdAt)} 北京时间` : " · 本地试算，不写入实盘记录"} · 不构成期货交易或套期保值建议。</footer>
      </> : (
        <section className={`dashboard-state panel ${marketState}`} aria-live="polite">
          <div className="sync-orbit"><i /><span>{marketState === "error" ? "!" : "↻"}</span></div>
          <span className="section-kicker">LIVE MARKET PIPELINE</span>
          <h1>{marketState === "error" ? spec.name+"行情暂不可用" : marketState === "syncing" ? progress : "正在读取"+spec.name+"行情"}</h1>
          <p>{marketState === "error" ? marketError : "核对交易日与收盘记录后，将显示模型预测与滚动回测。"}</p>
          {marketState === "error" && <button className="primary-button" onClick={() => {forceRefresh.current=true;setRefreshId(n=>n+1);}}>重新读取</button>}
        </section>
      )) : view === "model" ? (
        <ModelWorkbench code={code} key={board.revision}
          activeReport={bundle?.report ?? null}
          onOfficial={applyOfficial}
          onApply={(report,source) => { setTrial({report,source}); setView("dashboard"); }}
        />
      ) : (
        <EventCenter data={eventData} refreshing={checkingEvents} error={eventError} onRefresh={() => void updateEvents(true)} />
      )}

      {tvMode && (
        <section className={`tv-ticker ${rotation ? "" : "paused"}`} aria-label={news ? "铝产业新闻滚动播报" : spec.name+"收盘行情"}>
          <div className="tv-ticker-label"><i /><span>{news?"产业快讯":"收盘行情"}</span><small>{news?"LIVE":code}</small></div>
          <div className="tv-ticker-viewport">
            <div className="tv-ticker-track">
              {[0, 1].map((group) => (
                <div className="tv-ticker-group" key={group} aria-hidden={group === 1}>
                  {tvTickerEvents.map((event) => (
                    <span className={`tv-ticker-item risk-${event.riskLevel}`} key={`${group}-${event.eventKey}`}>
                      <b>{news?televisionRiskLabel[event.riskLevel]:spec.name}</b>
                      <em>{televisionDirectionSymbol[event.direction]}</em>
                      <strong>{event.title}</strong>
                      <small>{event.sourceName}</small>
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>
          <div className="tv-refresh-clock"><span>自动刷新</span><strong>{tvRefreshClock}</strong></div>
        </section>
      )}

      {basisOpen && forecast && trainingReport && metrics && (
        <div className="drawer-layer" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) setBasisOpen(false); }}>
          <aside className="basis-drawer" role="dialog" aria-modal="true" aria-labelledby="basis-title">
            <header className="drawer-header">
              <div><span className="section-kicker">FORECAST EVIDENCE</span><h2 id="basis-title">{horizon}预测依据</h2></div>
              <button className="drawer-close" aria-label="关闭预测依据" onClick={() => setBasisOpen(false)}>×</button>
            </header>

            <div className="signal-summary">
              <div><span>参考价方向</span><strong className={forecast.change >= 0 ? "up-text" : "down-text"}>{forecast.change === 0 ? "持平" : forecast.change > 0 ? "上移" : "下移"}</strong></div>
              <div><span>采用方法</span><strong>{forecast.methodName??"旧版"}</strong></div>
              <div><span>参考价</span><strong>{money.format(forecast.target)}</strong></div>
            </div>

            <section className="evidence-section">
              <div className="evidence-heading"><h3>核心结论</h3><span>按规则选择</span></div>
              <p>{held ? "以下为已存档的历史判断，当前暂停生成新结论。" : forecast.decision.reason+"。"}{forecast.method==="flat"?"不作涨跌判断，沿用基准日收盘价。":""}{forecast.days} 个交易日参考价 {money.format(forecast.target)} {spec.unit}，目标覆盖 75% 的区间为 {money.format(forecast.low)} 至 {money.format(forecast.high)} {spec.unit}。{!legacy&&`历史实际覆盖 ${metricText(metrics.coverage)}。`}</p>
              <div className="decision-note"><i>!</i><div><strong>{riskReasons ? "需要人工复核" : "采购复核"}</strong>
                <p>{riskReasons ? `${riskReasons}。请核对当日现货报价、实际用量和库存，勿据此自动锁价。` : "请结合现货升贴水、已锁定数量和采购计划核对本期预测。"}</p>
              </div></div>
              {provisional && <p>跨年日期依据国务院节假日安排暂算，以上期所最终休市日历为准。</p>}
            </section>

            {!legacy && <section className="evidence-section">
              <div className="evidence-heading"><h3>因子贡献</h3><span>单位为收益率百分点</span></div>
              {forecast.method==="flat" ? <p>本期沿用现价，无方向贡献。可在看板下方核对各候选模型的误差。</p> : <>
                <p>截距 {forecast.intercept.toFixed(3)}，加上以下各项后按照最小价格变动单位取整。正负表示对估算值的影响方向，与因果关系无关。</p>
                <div className="evidence-list">{forecast.allFactors.map((factor,index)=><article key={factor.name}>
                  <b>{String(index+1).padStart(2,"0")}</b>
                  <div><strong>{factor.name}</strong><p>绝对贡献占比 {factor.share.toFixed(1)}%</p></div>
                  <em className={factor.tone}>{factor.value>0?"+":""}{factor.value.toFixed(3)}</em>
                </article>)}</div>
              </>}
            </section>}
            {legacy ? <div className="tracking-empty">旧版本回测已停用。待行情补齐后，系统将按已到期样本重新训练。</div> : <section className="evidence-section">
              <div className="evidence-heading"><h3>模型与回测</h3><span>滚动窗口验证</span></div>
              <div className="model-grid">
                <div><span>方向准确率</span><strong>{metricText(metrics.directionAccuracy)}</strong><small>{metrics.directionSamples} 次有方向判断</small></div>
                <div><span>75%区间覆盖率</span><strong>{metricText(metrics.coverage)}</strong><small>{metrics.coverageSamples ?? 0} 个可校准窗口</small></div>
                <div><span>平均绝对误差</span><strong>{metrics.mae}%</strong><small>时间序列验证</small></div>
                <div><span>较动量基准提升</span><strong className={metrics.skillScore >= 0 ? "up-text" : "down-text"}>{metrics.skillScore >= 0 ? "+" : ""}{metrics.skillScore}%</strong><small>基准 MAE {metrics.baselineMae}%</small></div>
              </div>
              <p>区间使用起算日已到期的历史误差按波动调整。75% 是覆盖目标，实际值见上表。沿用现价的窗口只计误差和区间，不计方向。</p>
              <p>同一批回测窗口中，沿用现价的平均绝对误差为 {metrics.flatMae}%，五日动量为 {metrics.baselineMae}%。实盘结果按实际到期日单独统计。</p>
              <div className="model-stack"><span>滚动策略 V3.0</span><span>仅用已到期样本</span><span>排除跨缺口窗口</span><span>{trial ? "本地试算" : supplemental?"补算快照":"正式快照"}</span></div>
            </section>}

            <section className="evidence-section">
              <div className="evidence-heading"><h3>{isFile ? "文件试算数据" : "数据与连续合约"}</h3><span>{marketStatus?.calendar.version ?? "交易日历加载中"}</span></div>
              {isFile ? <p>文件仅在浏览器本地解析。本次试算未接入数据库的交叉验证，也不参与实盘评分。</p> : marketStatus ? (
                <>
                  <div className="model-grid lineage-grid">
                    <div><span>当前主力合约</span><strong>{marketStatus.quality.currentContract ?? code+"0"}</strong><small>{marketStatus.quality.selectionMethod === "OFFICIAL_DOMINANT" ? "上期所量仓主力" : "数据商连续主力"}</small></div>
                    <div><span>近30日官方覆盖</span><strong>{marketStatus.quality.officialDays30} 日</strong><small>双源可比 {marketStatus.quality.comparedDays30} 日</small></div>
                    <div><span>双源平均偏差</span><strong>{metricText(marketStatus.quality.averageGapPct)}</strong><small>最大 {metricText(marketStatus.quality.maximumGapPct)}</small></div>
                    <div><span>下个交易日</span><strong>{marketStatus.calendar.nextTradingDate}</strong><small>节假日与周末已排除</small></div>
                  </div>
                  <div className="lineage-note">
                    <span className={marketStatus.quality.status === "healthy" ? "ok" : "warn"}>数据质量：{healthLabel(marketStatus.quality.status)}</span>
                    <span>{checkedLabel} · {marketStatus.signals?.verification?.detail??"来源待核对"}</span>
                    <span>使用公开连续序列，换月可能引入跳变。</span>
                    {marketStatus.quality.latestRoll && <span>最近换月：{marketStatus.quality.latestRoll.tradeDate} {marketStatus.quality.latestRoll.fromContract} → {marketStatus.quality.latestRoll.toContract}</span>}
                    {marketStatus.calendar.upcomingClosures[0] && <span>近期休市：{marketStatus.calendar.upcomingClosures[0].date} {marketStatus.calendar.upcomingClosures[0].name}</span>}
                  </div>
                </>
              ) : <div className="tracking-empty">正在读取连续合约、双源校验与交易日历状态。</div>}
            </section>

            <section className="evidence-section">
              <div className="evidence-heading"><h3>V3 事前发布成绩</h3><span>{forecast.days} 日 · 北京时间</span></div>
              <p>仅统计基准日 16:20 至 21:00 前生成的快照。补算只留档，同日同周期仅取最后一份合格快照。已评分 {currentLedger?.all.evaluated??0} 期，待到期 {currentLedger?.pending??0} 期，缺价 {currentLedger?.missing??0} 期。{supplemental?"当前为补算，已排除。":""}</p>
              {!!currentLedger?.all.evaluated && <p>本版平均绝对误差 {metricText(currentLedger.all.mae)}，区间覆盖 {metricText(currentLedger.all.coverage75)}，方向命中 {metricText(currentLedger.all.directionAccuracy)}。</p>}
            </section>
            <section className="evidence-section">
              <div className="evidence-heading"><h3>全部版本 · 到期结果</h3><span>{forecastTracking ? `全部周期 ${forecastTracking.evaluated} 期 · ${forecastTracking.snapshotCount} 份快照` : "等待快照"}</span></div>
              {forecastTracking?.evaluated ? (
                <>
                  {selectedTracking?.all.evaluated ? (
                    <>
                      <div className="model-grid tracking-grid">
                        <div><span>{forecast.days}日已评分</span><strong>{selectedTracking.all.evaluated}</strong><small>待补价 {selectedTracking.missing} · 未到期 {selectedTracking.pending}</small></div>
                        <div><span>近30期方向准确率</span><strong>{metricText(selectedTracking.last30.directionAccuracy)}</strong><small>全量 {metricText(selectedTracking.all.directionAccuracy)}</small></div>
                        <div><span>近30期平均误差</span><strong>{metricText(selectedTracking.last30.mae)}</strong><small>相对起始价格</small></div>
                        <div><span>近30期75%区间覆盖</span><strong>{metricText(selectedTracking.last30.coverage75)}</strong><small>更新至 {selectedTracking.all.latestEvaluatedDate}</small></div>
                      </div>
                      <div className="tracking-windows" aria-label={`${forecast.days}日预测滚动窗口`}>
                        {(["all", "last90", "last30"] as const).map((window) => {
                          const item = selectedTracking[window];
                          const label = window === "all" ? "全量" : window === "last90" ? "近90期" : "近30期";
                          return <div key={window}><b>{label}</b><span>{item.evaluated} 期</span><span>方向 {metricText(item.directionAccuracy)}</span><span>MAE {metricText(item.mae)}</span><span>覆盖 {metricText(item.coverage75)}</span></div>;
                        })}
                      </div>
                    </>
                  ) : <div className="tracking-empty">{forecast.days} 日暂无已评分记录，待补行情 {selectedTracking?.missing ?? 0} 期，未到期 {selectedTracking?.pending ?? 0} 期。</div>}

                  <div className="live-track-table" role="table" aria-label="各预测周期实盘跟踪">
                    <div className="live-track-row header" role="row"><span>周期</span><span>已评分</span><span>近30期方向</span><span>近30期MAE</span><span>近30期覆盖</span></div>
                    {[1, 3, 5, 10, 20, 30].map((days) => {
                      const item = forecastTracking.byHorizon?.[String(days)];
                      return <div className={`live-track-row ${days === forecast.days ? "active" : ""}`} role="row" key={days}>
                        <b>{days}日</b><span>{item?.all.evaluated ?? 0}</span><span>{metricText(item?.last30.directionAccuracy)}</span><span>{metricText(item?.last30.mae)}</span><span>{metricText(item?.last30.coverage75)}</span>
                      </div>;
                    })}
                  </div>
                  <p className="tracking-caption">只按目标交易日收盘价计分。同一周期、同一目标日保留收盘前最后发布的版本。近 30 期取最近 30 个已评分结果。{(selectedTracking?.all.evaluated ?? 0) < 30 && "本周期少于 30 期，样本有限。"}{trial && "以上记录来自正式看板，不包含本地试算。"}</p>
                </>
              ) : (
                <div className="tracking-empty">预测快照已开始留痕。首个 1 日预测到期后，这里会自动显示真实方向、误差和区间覆盖率。</div>
              )}
              {selectedTracking && <details className="ledger">
                <summary>核对 {forecast.days} 日预测明细 · 待补价 {selectedTracking.missing} 期</summary>
                <div className="ledger-scroll"><table>
                <thead><tr><th>基准日 / 版本</th><th>目标日</th><th>预测价</th><th>收盘价</th><th>方向</th></tr></thead>
                <tbody>{selectedTracking.records.map(r => <tr key={r.id}>
                  <td>{r.forecastDate}<small>{r.modelVersion.split("-")[1]} · 编号 {r.id}</small><small>发布 {formatBeijingTimestamp(r.createdAt)}</small></td>
                  <td>{r.targetDate}{provisionalDate(r.targetDate) && <small>暂定</small>}</td>
                  <td>{money.format(r.targetPrice)}</td>
                  <td>{r.actualClose == null ? "—" : money.format(r.actualClose)}</td>
                  <td>{r.state==="late" ? "补算剔除" : !r.selected ? "旧版本" : r.state==="missing" ? "待补价" : r.actualClose==null ? "未到期" :
                    r.modelVersion.startsWith("POLICY-V3.") && r.currentPrice===r.targetPrice ? "无方向" : Math.sign(r.targetPrice-r.currentPrice) === Math.sign(r.actualClose-r.currentPrice) ? "命中" : "未命中"}</td>
                </tr>)}</tbody>
                </table></div>
              </details>}
            </section>

            <div className="drawer-disclaimer"><strong>风险边界</strong> 本页结果用于经营与采购辅助判断，不自动触发下单或套保操作。正式决策须结合公司授权制度与风险限额。</div>
          </aside>
        </div>
      )}
    </main>
  );
}
