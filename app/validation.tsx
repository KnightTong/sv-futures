import type {HorizonModelResult} from "./forecast-engine";
import {instruments, priceFormat, type Product} from "./instruments";
import {profiles,type SignalBrief} from "./signals";
import {names} from "./strategy";

export const pctText=(v:number|null|undefined)=>v==null ? "—" : v+"%";
export function checkName(status?:string|null) {
  return status==="verified"?"上期所核对一致":status==="vendor_match"?"双数据商一致":
    status==="critical"?"收盘价冲突":status==="unaligned"?"合约待确认":"单源未核验";
}
export function ReviewPanel({f,code}:{f:HorizonModelResult;code:Product}) {
  const m=f.metrics;
  const v=f.validation;
  return <details className="audit-panel panel">
    <summary><span>查看策略选择与分段回测 <small>{instruments[code].name} · {f.days} 日</small></span><b>{f.method==="flat"?"已退回现价":f.methodName}　<span className="matrix-toggle"/></b></summary>
    <div className="audit-content">
      <p><strong>{f.decision.reason}。</strong>每次只用当时已到期的最近 120 个窗口，按收益率平均绝对误差从三种候选模型中选出最低者。该模型须在前后各 60 个窗口都胜过两项基准，且整体误差较更好的基准至少减少 3% 和 0.02 个百分点。未达标时沿用现价，保留价格波动区间。</p>
      <div className="audit-grid">
        <div><h3>本期筛选 <small>{v.samples} 个窗口</small></h3>
          <div className="audit-scroll"><table>
            <thead><tr><th>方法</th><th>本期参考价</th><th>筛选期误差</th><th>回测期误差</th></tr></thead>
            <tbody>{v.methods.map((item,i)=><tr key={item.key} className={item.key===f.method?"chosen":""}>
              <th>{item.name} {item.key===f.method && <small>采用</small>}</th>
              <td>{priceFormat(code).format(f.candidates[i].target)}</td>
              <td>{item.mae.toFixed(2)}%</td><td>{m.methods[i].mae.toFixed(2)}%</td>
            </tr>)}</tbody>
          </table></div>
          <p>候选中误差最低的是{names[f.decision.leader]}。计算使用原始精度，价格按{instruments[code].unit}显示。岭回归使用的输入包括{f.featureLabels.join("、")}。</p>
        </div>
        <div><h3>逐期执行结果 <small>{m.samples} 个滚动窗口</small></h3>
          <div className="audit-scroll"><table>
            <thead><tr><th>起算日期</th><th>策略误差</th><th>沿用现价</th><th>五日动量</th><th>实际覆盖</th></tr></thead>
            <tbody>{f.rolling.map((r,i)=><tr key={i}><th>{r.from}<small> 至 {r.to}</small></th>
              <td>{r.mae.toFixed(2)}%</td><td>{r.flatMae.toFixed(2)}%</td><td>{r.baselineMae.toFixed(2)}%</td><td>{pctText(r.coverage)}</td></tr>)}
              <tr className="chosen"><th>全部窗口</th><td>{m.mae.toFixed(2)}%</td><td>{m.flatMae.toFixed(2)}%</td><td>{m.baselineMae.toFixed(2)}%</td><td>{pctText(m.coverage)}</td></tr>
            </tbody>
          </table></div>
          <p>策略采用候选模型 {m.active} 次，沿用现价 {m.samples-m.active} 次。{m.directionSamples ? `有方向的 ${m.directionSamples} 次中命中 ${m.directionHits} 次（${pctText(m.directionAccuracy)}）。` : "没有方向判断。"}相邻窗口可能重叠，按每期当时可用的结果选模型。</p>
        </div>
      </div>
      <p className="audit-foot">区间按最近 {f.sampleCount} 个已到期窗口的策略误差和近期波动估算。目标覆盖 75%，回测落入区间 {m.covered}/{m.coverageSamples}，平均宽度为起始价的 {pctText(m.averageWidth)}。{!f.coverageOK?"有效窗口少于 60 个，或全期、近期任一覆盖率低于 65%，请谨慎使用。":""}历史日线及外部指标使用当前可取的历史序列，可能包含修订。历史回测和事前发布成绩分开统计。</p>
    </div>
  </details>;
}
export function EvidencePanel({code,brief,labels}:{code:Product;brief?:SignalBrief|null;labels?:string[]}) {
  const v=brief?.verification;
  const news=brief?.news;
  const format=priceFormat(code);
  return <section className="audit-panel panel provenance">
    <div className="audit-content">
      <div className="audit-grid">
        <div>
          <h3>收盘价核对 <small>{v?.date||"等待同步"}</small></h3>
          <div className="evidence-price"><strong className={v?.status==="verified"?"quote-good":"quote-warn"}>{v?checkName(v.status):"待核验"}</strong>
            {v&&<span>新浪 {code}0　{format.format(v.primary)}　{v.contract&&v.secondary!=null&&<>{v.source==="SHFE"?"上期所":"东方财富"} {v.contract}　{format.format(v.secondary)}</>}</span>}
          </div>
          <p>{v?.detail??"同步后显示各数据源的匹配结果。"} {v?.link&&<a href={v.link} target="_blank" rel="noreferrer">查看核验源 ↗</a>}</p>
          <p>连续序列采用新浪主力收盘价。先用成交量与持仓量或开高低价识别同日合约，再比收盘价。交易所匹配优先，行情商的一致性单独标注。价格冲突时暂停出新结果。换月可能引入跳变。</p>
        </div>
        <div>
          <h3>品种相关数据 <small>{instruments[code].name} · {code}</small></h3>
          <div className="audit-scroll"><table>
            <thead><tr><th>指标</th><th>来源</th><th>最新日期</th><th>滞后</th><th>可用记录</th></tr></thead>
            <tbody>{brief?.sources.map(s=><tr key={s.key}><th>{s.label}</th><td>{s.via}</td><td>{s.last||"—"}</td><td>{s.delay} 日</td>
              <td>{s.count}{s.error&&<small className="quote-warn"> {s.error}</small>}</td></tr>)}</tbody>
          </table></div>
          <p>按自然日滞后使用。近期覆盖不足或数据过期时排除。{labels?.length?`本期岭回归输入为${labels.join("、")}。`:"已抓取的数据还需通过入模检查。"}另需人工跟踪{profiles[code].watch}。</p>
        </div>
      </div>
      <div className="audit-foot"><h3>新闻事件观察 <small>有效日期 {news?.days??0} 天 · {labels?.includes("事件净强度")?"进入岭回归候选":"积累样本中"}</small></h3>
        <p>公开标题按品种归类并去重，用规则记为 +1、0 或 −1，取当日均值。首次观测后的下一交易日生效，至少积累 20 个非零日期且覆盖达标才进入候选。{news?.last&&`最近生效 ${news.last}，净值 ${news.recent.toFixed(2)}。`}{news?.nextDate&&`待生效 ${news.nextDate}，净值 ${news.nextScore?.toFixed(2)}。`}</p>
        {news?.sample ? <p>最近采集　<a href={news.link} target="_blank" rel="noreferrer">{news.sample}</a>　{news.source} · {new Date(news.observed!).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai"})}</p> : <p>尚未采集到可归类的{instruments[code].name}标题。新闻源偏重铝产业，未采集到事件也可能是来源覆盖不足。</p>}
      </div>
    </div>
  </section>;
}
