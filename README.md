# SV 原料期货看板

[在线看板](https://knighttong.github.io/sv-futures/) · [品种对比](https://knighttong.github.io/sv-futures/?view=compare) · [收盘核验记录](https://github.com/KnightTong/sv-futures/actions/workflows/pages.yml)

## 架构与数据

- GitHub Actions 启动 Node.js 批处理任务，从 market-state 分支恢复 SQLite，采集行情、核验数据、计算预测并保存快照。任务结束后没有常驻 API 服务。
- GitHub Pages 只提供网页和展示用 JSON。行情、预测及历史记录均来自本仓库的独立任务，无需原站在线。访问者不能通过网页改写数据库。
- 本仓库公开，源码、历史记录、Actions 日志和 market-state 分支的数据库可被下载。不要提交密钥、内部文件或真实采购记录。
- 在 Actions → Futures Pages 下载 sv-futures-dashboard，解压后直接打开 SV-Futures.html。离线文件保留 5 天，只包含生成时的数据。

## 运行与维护

在 Settings → Pages 将来源设置为 GitHub Actions。公开仓库默认自动发布。将仓库变量 ENABLE_PAGES 设为 false 可暂停新部署，同时保留离线构建。若需补检，从 main 手动运行 Futures Pages。请查看 collect 摘要中的行情日期、周期数、缺口与核验状态。若数据未通过核验，工作流会标记失败，请检查对应品种。

## 运行范围

- 工作日北京时间 16:23、16:48、17:28、19:28 计划检查，上期所休市跳过定时采集。推送到 main 或手动触发也会执行。已核验且快照完整的品种跳过重复采集。GitHub 调度可能延迟或漏跑，公开仓库连续 60 天没有活动时须检查是否需要重新启用定时任务。
- 沪铝、沪铜、沪锌、沪镍、螺纹钢、热卷、沪金，预测 1、3、5、10、20、30 个交易日。新浪连续合约为基准，上期所合约用于核验。沿用原项目的辅助交叉校验、外部因子及新闻。外部网络异常时会显示待核验或暂停。仅基准日 16:20 至 21:00 前生成的合格预测进入正式追踪。交易日历跨年后需依据上期所公告维护。
- 每次任务用 Node.js 24 读写独立 SQLite，仅将压缩后的数据库保存到公开的 market-state 分支。dist 只含前端与展示数据。请定期检查仓库体积和 Actions 额度。独立版首次采集公开历史行情，预测记录从启用时开始。不导入原站数据库，不补造历史预测。两个站点因抓取时间、历史和外部源可用性不同，结果可能不同。
- 网页按钮只重新读取已发布结果。采购输入和本地文件试算在浏览器处理。没有下单功能。请勿将本工具作为自动交易或唯一采购依据。

## 本地验证

Node.js 24 下依次运行 `npm ci --ignore-scripts`、`npm test`、`npm run update`、`npm run build` 和 `node scripts/check.mjs`。测试仅使用隔离临时目录，测试数据不会进入发布页面。用 `python3 -m http.server 8080 --directory dist` 预览。真实环境需单独检查 GitHub 托管运行器访问行情源的可用性。
