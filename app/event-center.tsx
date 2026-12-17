"use client";

import { useMemo, useState } from "react";

type EventDirection = "bullish" | "bearish" | "uncertain";
type RiskLevel = "critical" | "high" | "watch" | "info";

type MarketEvent = {
  id: number;
  eventKey: string;
  title: string;
  url: string;
  sourceName: string;
  sourceDomain: string;
  language: string;
  category: string;
  direction: EventDirection;
  riskLevel: RiskLevel;
  riskScore: number;
  confidence: number;
  horizonLabel: string;
  whyItMatters: string;
  reasons: string[];
  matchedTerms: string[];
  sourceTier: string;
  publishedAt: string;
  firstSeenAt: string;
  lastSeenAt: string;
};

export type EventApiResponse = {
  events: MarketEvent[];
  summary: {
    total7d: number;
    last24h: number;
    critical24h: number;
    highPriority24h: number;
    bullish24h: number;
    bearish24h: number;
    uncertain24h: number;
    categoryCounts: Record<string, number>;
  };
  sync: null | {
    status: string;
    sourceCount: number;
    successfulSources: number;
    activeSources: number;
    itemsFetched: number;
    itemsSeen: number;
    eventsUpserted: number;
    startedAt: string;
    lastSuccessfulAt?:string|null;
    finishedAt: string | null;
    errors: Array<{ source?: string; error?: string }>;
    sources: Array<{ name: string; status: string; fetchedItemCount: number; itemCount: number; eventCount: number; durationMs: number; error?: string }>;
  };
  refreshDue: boolean;
  method: {
    updateMode: string;
    formula: string;
    window: string;
    boundary: string;
  };
};

export type EventStatusBrief = {
  highPriority24h: number;
  total24h: number;
  total7d: number;
  successfulSources: number;
  sourceCount: number;
  status: string;
  finishedAt: string | null;
  refreshDue: boolean;
  error?: string;
};

type Props = {
  data: EventApiResponse | null;
  refreshing: boolean;
  error: string;
  onRefresh: () => void;
};

const DEFAULT_SOURCE_COUNT = 11;

const categoryLabels: Record<string, string> = {
  supply: "供应",
  raw_material: "原材料",
  demand: "需求",
  inventory: "库存",
  policy: "政策",
  logistics: "物流",
  energy: "能源",
  macro: "宏观",
  market: "市场",
};

const directionLabels: Record<EventDirection, { label: string; symbol: string; description: string }> = {
  bullish: { label: "潜在利多", symbol: "↗", description: "事件更可能形成上行压力" },
  bearish: { label: "潜在利空", symbol: "↘", description: "事件更可能形成下行压力" },
  uncertain: { label: "方向待确认", symbol: "↔", description: "信息不足或正负因素并存" },
};

const riskLabels: Record<RiskLevel, { label: string; short: string; explanation: string }> = {
  critical: { label: "红色预警", short: "优先核实", explanation: "分数≥80：高可信来源或高严重度事件，应优先核实" },
  high: { label: "橙色预警", short: "重点关注", explanation: "分数65–79：可能产生明显影响，需要持续跟踪" },
  watch: { label: "蓝色观察", short: "保持观察", explanation: "分数50–64：有关联，但证据或影响强度有限" },
  info: { label: "一般信息", short: "信息记录", explanation: "分数<50：作为背景信息，不建议单独采取行动" },
};

const sourceTierLabels: Record<string, string> = {
  official: "官方或企业一手来源",
  major_media: "主流媒体",
  industry: "行业信息源",
  other: "其他公开来源",
};

function normalizeApiTimestamp(value: string) {
  const normalized = value.replace(" ", "T");
  return /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized) ? normalized : `${normalized}Z`;
}

function formatBeijingTime(value: string | null, includeYear = false) {
  if (!value) return "尚无成功记录";
  const date = new Date(normalizeApiTimestamp(value));
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    ...(includeYear ? { year: "numeric" as const } : {}),
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date).replaceAll("/", "-");
}

function relativeTime(value: string) {
  const timestamp = new Date(normalizeApiTimestamp(value)).getTime();
  if (!Number.isFinite(timestamp)) return formatBeijingTime(value);
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes}分钟前`;
  if (minutes < 1_440) return `${Math.floor(minutes / 60)}小时前`;
  return `${Math.floor(minutes / 1_440)}天前`;
}

function formatDuration(durationMs: number) {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return "";
  if (durationMs < 1_000) return `${Math.max(1, Math.round(durationMs))}毫秒`;
  return `${(durationMs / 1_000).toFixed(durationMs >= 10_000 ? 0 : 1)}秒`;
}

export function eventCoverageLimited(data: EventApiResponse | null) {
  return !data?.sync || data.refreshDue || data.sync.status !== "success"
    || data.sync.activeSources < data.sync.sourceCount || !data.sync.activeSources;
}

export default function EventCenter({ data, refreshing, error, onRefresh }: Props) {
  const loading = !data && !error;
  const [filter, setFilter] = useState("all");
  const limited = eventCoverageLimited(data) || Boolean(error);
  const filteredEvents = useMemo(() => data?.events.filter((event) => filter === "all" || event.category === filter) ?? [], [data, filter]);
  const categories = useMemo(() => Object.entries(data?.summary.categoryCounts ?? {}).sort((left, right) => right[1] - left[1]), [data]);
  const topEvent = useMemo(() => data?.events.length ? data.events.reduce((highest, event) => event.riskScore > highest.riskScore ? event : highest) : undefined, [data]);
  const allSourcesUnavailable = Boolean(data?.sync && data.sync.successfulSources === 0 && data.sync.status === "failed");
  const noEventsThisRun = Boolean(data?.sync && data.sync.successfulSources > 0 && data.sync.eventsUpserted === 0);
  const visibleError = error || (allSourcesUnavailable
    ? `最近一次新闻同步未完成：${data?.sync?.sourceCount ?? DEFAULT_SOURCE_COUNT} 个公开频道本轮均不可用`
    : "");

  return (
    <section className="event-center" aria-label="铝产业事件预警中心">
      <header className="event-hero">
        <div>
          <span className="section-kicker">ALUMINUM EVENT INTELLIGENCE</span>
          <h1>铝产业新闻与事件预警</h1>
          <p>先展示铝行业专属频道的真实公开新闻，再把供需、库存、政策等证据较明确的标题升级为事件预警。行业新闻不等于价格信号，预警也不代表价格一定会按判断方向运行。</p>
        </div>
        <div className="event-hero-actions">
          <span className={`event-live-badge ${data?.sync?.status ?? "pending"}`}><i />{data?.sync ? `${data.sync.activeSources}/${data.sync.sourceCount} 个源有近期数据` : "等待首次同步"}</span>
          <button className="event-refresh" onClick={onRefresh} disabled={refreshing}>
            {refreshing ? "正在读取…" : "刷新新闻快照"}
          </button>
        </div>
      </header>

      {limited && !visibleError && data && <div className="event-sync-note" role="status"><strong>{refreshing ? "正在读取新闻快照，保留已采集的结果" : "新闻覆盖不足，无法排除高风险事件"}</strong><span>有近期数据 {data.sync?.activeSources ?? 0} / {data.sync?.sourceCount ?? DEFAULT_SOURCE_COUNT} 个频道，以下只统计已获取的事件。{data.sync?.finishedAt ? `最近检查 ${formatBeijingTime(data.sync.finishedAt)}` : ""}</span></div>}
      {visibleError && <div className="event-error" role="alert"><strong>本次更新未完成</strong><span>{visibleError}。页面会保留上次成功结果，不会用模拟数据填充。</span></div>}
      {!visibleError && !limited && noEventsThisRun && <div className="event-sync-note" role="status"><strong>来源已连接，但本轮没有形成可展示新闻或事件</strong><span>{data?.sync?.itemsSeen
        ? `读取 ${data.sync.itemsFetched} 条原始标题，其中 ${data.sync.itemsSeen} 条在近10日范围内，但没有标题通过铝产业相关性判断。`
        : `读取 ${data?.sync?.itemsFetched ?? 0} 条原始标题，但没有近期标题进入事件判断。`}</span></div>}

      <div className="event-summary-grid" aria-label="最近24小时预警摘要">
        <article className="event-summary-card priority"><span>近24小时高优先级</span><strong>{loading || (limited && !data?.summary.highPriority24h) ? "—" : data?.summary.highPriority24h ?? 0}<small> 条</small></strong><p>{limited ? "仅统计已获取的事件" : "红色与橙色事件，需核实原始来源"}</p></article>
        <article className="event-summary-card"><span>可能的价格方向</span><div className="direction-counts"><b className="bullish">↗ {data?.summary.bullish24h ?? 0}</b><b className="bearish">↘ {data?.summary.bearish24h ?? 0}</b><b className="uncertain">↔ {data?.summary.uncertain24h ?? 0}</b></div><p>利多 / 利空 / 方向待确认，仅是事件传导判断</p></article>
        <article className="event-summary-card"><span>本轮有近期数据</span><strong>{data?.sync?.activeSources ?? 0}<small> / {data?.sync?.sourceCount ?? DEFAULT_SOURCE_COUNT}</small></strong><p>公开频道按近 7 日有效标题统计</p></article>
        <article className="event-summary-card"><span>最近成功采集</span><strong className="summary-time">{formatBeijingTime(data?.sync?.lastSuccessfulAt ?? null)}</strong><p>{data?.sync
          ? allSourcesUnavailable
            ? `本轮 ${data.sync.sourceCount} 个频道均失败；历史事件已保留`
            : `原始 ${data.sync.itemsFetched} 条 · 近期 ${data.sync.itemsSeen} 条 · 展示 ${data.sync.eventsUpserted} 条`
          : "尚未产生同步记录"}</p></article>
      </div>

      <section className="event-reader-guide panel">
        <div className="reader-guide-heading"><span className="section-kicker">HOW TO READ</span><h2>一条预警应该怎么看？</h2></div>
        <ol>
          <li><b>1</b><div><strong>先看风险颜色</strong><span>决定核实顺序，不等于涨跌幅预测</span></div></li>
          <li><b>2</b><div><strong>再看影响方向</strong><span>利多、利空，或暂时无法判断</span></div></li>
          <li><b>3</b><div><strong>确认影响窗口</strong><span>库存偏短期，政策和需求通常更慢</span></div></li>
          <li><b>4</b><div><strong>打开原始来源</strong><span>分数不能替代公告、产量和库存数字</span></div></li>
        </ol>
      </section>

      <div className="event-layout">
        <main className="event-feed panel">
          <div className="event-feed-heading">
            <div><span className="section-kicker">LIVE NEWS &amp; EVENT FEED</span><h2>真实新闻与事件流</h2><p>最近7天共 {data?.summary.total7d ?? 0} 条；按发布时间排列</p></div>
            <div className="event-filter" role="tablist" aria-label="事件类别筛选">
              <button className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>全部 <b>{data?.summary.total7d ?? 0}</b></button>
              {categories.map(([category, count]) => <button key={category} className={filter === category ? "active" : ""} onClick={() => setFilter(category)}>{categoryLabels[category] ?? category} <b>{count}</b></button>)}
            </div>
          </div>

          {loading && <div className="event-empty loading"><i />正在读取已保存的真实事件…</div>}
          {!loading && !filteredEvents.length && (
            <div className="event-empty">
              <strong>{allSourcesUnavailable
                ? "当前无法确认最近7天是否出现了新的铝产业事件"
                : noEventsThisRun ? "来源已经连接，但本轮标题没有形成可展示新闻或事件"
                  : filter === "all" ? "最近7天没有识别到符合条件的铝产业事件" : `最近7天没有“${categoryLabels[filter] ?? filter}”类事件`}</strong>
              <p>{allSourcesUnavailable
                ? "最近一次检查没有可用来源；页面只保留历史成功数据。请稍后重试，并查看右侧每个频道的失败原因。"
                : noEventsThisRun
                  ? `本轮读取了 ${data?.sync?.itemsSeen ?? 0} 条近期标题；右侧可查看每个来源的“原始 / 近期 / 展示”数量。`
                  : "“没有预警”只表示当前公开源中没有通过规则的标题，不表示市场没有风险。可点击“刷新新闻快照”再次检查。"}</p>
            </div>
          )}

          <div className="event-card-list">
            {filteredEvents.map((event) => {
              const risk = riskLabels[event.riskLevel] ?? riskLabels.info;
              const direction = directionLabels[event.direction];
              return (
                <article className={`event-card risk-${event.riskLevel}`} key={event.eventKey}>
                  <div className="event-card-meta">
                    <span className="risk-badge"><i />{risk.label} · {event.riskScore}分</span>
                    <span>{categoryLabels[event.category] ?? event.category}</span>
                    <span title={formatBeijingTime(event.publishedAt, true)}>{relativeTime(event.publishedAt)}</span>
                  </div>
                  <h3>{event.title}</h3>
                  <div className="event-source-line"><span>{event.sourceName}</span><i />{event.sourceDomain}<i />发布于 {formatBeijingTime(event.publishedAt, true)} 北京时间</div>
                  <div className="event-impact"><b>为什么值得关注</b><p>{event.whyItMatters}</p></div>
                  <div className="event-reading-grid">
                    <div className={`direction-${event.direction}`}><span>可能方向</span><strong>{direction.symbol} {direction.label}</strong><small>{direction.description}</small></div>
                    <div><span>影响窗口</span><strong>{event.horizonLabel}</strong><small>从事件发布时间起的经验窗口</small></div>
                    <div><span>标题规则分</span><strong>{event.confidence} 分</strong><small>依据标题匹配规则评分</small></div>
                    <div><span>处理建议</span><strong>{risk.short}</strong><small>{risk.explanation}</small></div>
                  </div>
                  <details className="event-evidence">
                    <summary>为什么这样判断？</summary>
                    <div>
                      <p><strong>来源等级：</strong>{sourceTierLabels[event.sourceTier] ?? event.sourceTier}</p>
                      <p><strong>判断依据：</strong>{event.reasons.join("；") || "标题提到铝产业，但缺少明确事件词"}</p>
                      <p><strong>命中词：</strong>{event.matchedTerms.length ? event.matchedTerms.join("、") : "未命中高强度事件词"}</p>
                      <p className="evidence-boundary">当前判断只分析公开标题，不假装读过付费正文。请打开来源核对涉及的工厂、产能、数量和持续时间。</p>
                    </div>
                  </details>
                  <footer><span>首次发现 {formatBeijingTime(event.firstSeenAt)}</span><a href={event.url} target="_blank" rel="noreferrer">查看原始来源 <b>↗</b></a></footer>
                </article>
              );
            })}
          </div>
        </main>

        <aside className="event-side">
          <section className="event-side-card panel">
            <span className="section-kicker">FOCUS NOW</span>
            <h2>现在先看什么</h2>
            {topEvent ? <>
              <div className={`side-risk risk-${topEvent.riskLevel}`}><i />{riskLabels[topEvent.riskLevel]?.label} · {topEvent.riskScore}分</div>
              <strong>{topEvent.title}</strong>
              <p>{topEvent.whyItMatters}</p>
              <a href={topEvent.url} target="_blank" rel="noreferrer">先核对这条来源 ↗</a>
            </> : <p>目前没有可排序的事件。建议先确认数据源是否成功，再结合库存、主力合约和政策日历检查风险。</p>}
          </section>

          <section className="event-side-card panel">
            <span className="section-kicker">SOURCE HEALTH</span>
            <h2>数据源状态</h2>
            <div className="source-health-list">
              {(data?.sync?.sources ?? []).map((source) => <div key={source.name}>
                <i className={source.status === "error" ? "error" : source.itemCount > 0 ? "ok" : "empty"} />
                <span><strong>{source.name}</strong>{source.error && <small>{source.error}</small>}</span>
                <b>{source.status === "ok"
                  ? [`原${source.fetchedItemCount}`, `近${source.itemCount}`, `展示${source.eventCount}`, formatDuration(source.durationMs)].filter(Boolean).join(" · ")
                  : ["本轮失败", formatDuration(source.durationMs)].filter(Boolean).join(" · ")}</b>
              </div>)}
              {!data?.sync && <p>等待首次同步后显示十一个公开频道的状态。</p>}
            </div>
          </section>

          <section className="event-side-card method-card panel">
            <span className="section-kicker">METHOD &amp; LIMITS</span>
            <h2>计算方法与边界</h2>
            <div><b>评分</b><p>{data?.method.formula ?? "来源可信度、事件严重度、铝产业暴露度和时效性加权"}</p></div>
            <div><b>更新</b><p>{data?.method.updateMode ?? "由 GitHub Actions 定时更新"}</p></div>
            <div><b>当前边界</b><p>突发事件只能在公开发布后捕捉；付费快讯和未公开信息不在覆盖范围。</p></div>
            <div><b>模型关系</b><p>{data?.method.boundary ?? "事件预警暂未直接进入价格模型"}，因此不会悄悄改变预测曲线。</p></div>
          </section>
        </aside>
      </div>
      <footer className="event-disclaimer">真实公开新闻 · 固定规则与透明权重 · 仅用于研究和风险排查，不构成期货交易、套期保值或投资建议。</footer>
    </section>
  );
}
