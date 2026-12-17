# SV 原料期货看板 · GitHub Pages 独立版

适用于 KnightTong 的新私有仓库 sv-futures。原站和数据库继续保留。发布页为公开只读网页，浏览器收到的前端、行情和预测 JSON 对访客可见。不要在代码或发布目录中加入公司采购数据、密钥或内部文件。发布前应确认行情和新闻的展示授权。

## 当前运行模式

默认仅在私有仓库执行收盘采集、计算、存档和构建。在 Actions → Futures Pages 查看核验和下载私有的 sv-futures-dashboard 压缩包，解压后直接打开 SV-Futures.html，离线版仅展示生成时保存的快照。可从 main 手动 Run workflow 补检。缺失或未核验会令本次运行标红，私有构建保留 5 天。数据库单独保存在 market-state 分支。

## 启用同仓 Pages

需先确认套餐支持私有仓库 Pages 并允许公开展示。选择 Settings → Pages → Source → GitHub Actions。在 Settings → Secrets and variables → Actions → Variables 中将 ENABLE_PAGES 设为 true 后手动运行 Futures Pages。除非显式开通，否则只保存私有构建。请勿将数据库或内部文件随网页上传。

## 运行范围

- 工作日北京时间 16:23、16:48、17:28、19:28 计划检查，上期所休市跳过定时采集。推送到 main 或手动触发也会执行。已核验且快照完整的品种跳过重复采集。GitHub 调度可能延迟或漏跑，私有库还受 Actions 运行额度限制。
- 沪铝、沪铜、沪锌、沪镍、螺纹钢、热卷、沪金，预测 1、3、5、10、20、30 个交易日。新浪连续合约为基准，上期所合约用于核验。沿用原项目的辅助交叉校验、外部因子及新闻。外部网络异常时会显示待核验或暂停。仅基准日 16:20 至 21:00 前生成的合格预测进入正式追踪。交易日历跨年后需依据上期所公告维护。
- 每次任务用 Node.js 24 读写独立 SQLite，仅将压缩后的数据库保存到私有 market-state 分支。dist 只含前端与展示数据。请定期检查仓库体积和 Actions 额度。独立版首次采集公开历史行情，预测记录从启用时开始。不导入原站数据库，不补造历史预测。两个站点因抓取时间、历史和外部源可用性不同，结果可能不同。
- 网页按钮只重新读取已发布结果。采购输入和本地文件试算在浏览器处理。没有下单功能。请勿将本工具作为自动交易或唯一采购依据。

## 本地验证

Node.js 24 下依次运行 `npm ci --ignore-scripts`、`npm test`、`npm run update`、`npm run build` 和 `node scripts/check.mjs`。测试仅使用隔离临时目录，测试数据不会进入发布页面。用 `python3 -m http.server 8080 --directory dist` 预览。真实环境需单独检查 GitHub 托管运行器访问行情源的可用性。
