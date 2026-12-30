# 新城仓库运行与交接手册

[接手状态](../NOW.md) · [需求](REQUIREMENTS.md) · [会话](CONVERSATIONS.md) · [排查](../FINDINGS.md)

## 1. 先找对代码和数据

| 工作 | 入口 |
|---|---|
| 主导航、视图数据加载 | [warehouse.tsx](../app/warehouse.tsx)、[warehouse-views.ts](../lib/warehouse-views.ts) |
| 订单导入、业务写入和库存流水 | [主路由](../app/api/warehouse/route.ts)、[历史查询](../app/api/warehouse/history/route.ts)、[order-actions.ts](../lib/order-actions.ts) |
| 核对、冲突和补码 | [订单核对](../app/order-review.tsx)、[冲突分类](../lib/order-conflict-review.ts)、[缺码确认](../lib/missing-order-sku.ts) |
| 实物、关联、出入库 | [库存台账](../app/inventory-ledger.tsx)、[混搭](../lib/mixed-inventory.ts)、[入库](../lib/inventory-entry-actions.ts)、[手动出库](../lib/manual-outbound.ts)、[换款](../lib/replacement-review.ts) |
| 版面条件、打印、补货 | [仓库数字贴条件](../lib/warehouse-digit-conditions.ts)、[打印估算](../lib/named-print-rules.ts)、[预警](../lib/stock-alerts.ts)、[采购](../lib/purchase-actions.ts) |
| 经营分析 | [分析入口](../app/business-analysis.tsx)、[团队与供货](../app/shop-report.tsx)、[运费与盈亏](../app/freight-reconciliation.tsx) |
| 运行时及数据库 | [数据库入口](../server/runtime.ts)、[SQLite 适配](../server/d1-sqlite.mjs)、[迁移](../drizzle/)、[服务定义](../server/warehouse-manager.service) |

先执行 `git status -sb`、`git worktree list`、`git log -1 --format="%H %s"` 和 `git ls-remote origin refs/heads/main refs/heads/develop`。如果 HEAD 发生变化，先重查差异。GitHub 代码、服务实际运行的版本与数据库业务状态分别验收。

## 2. 本地验证

使用 Node.js 22.13 或更高版本，安装开发依赖。自托管运行时通过 `WAREHOUSE_DATABASE` 指定 SQLite 文件。测试工具直接加载 TypeScript，在内存中建立隔离数据库。测试前检查脚本是否依赖浏览器或其他环境，不把本地服务指向生产数据。

在干净检出目录首次执行 `npm ci --include=dev`。已有依赖的开发目录可直接运行下列 PowerShell 测试。不要将测试工具文件计作独立用例。

```powershell
$failures = @()
$files = Get-ChildItem -LiteralPath tests -File -Filter '*.cjs' |
  Where-Object Name -ne 'isolated-harness.cjs'
foreach ($file in $files) {
  & node $file.FullName
  if ($LASTEXITCODE -ne 0) { $failures += $file.Name }
}
if ($failures.Count) { throw ($failures -join ', ') }
Write-Output "$($files.Count) scripts passed"
```

采购弹窗脚本使用 esbuild、Playwright 和 Chrome。换机器时将 `PLAYWRIGHT_MODULE` 指向可加载的 Playwright 模块，`CHROME_PATH` 指向浏览器可执行文件。此测试模拟请求，不用真实账号。代码变更另执行 `npm run build`。项目未定义统一的 npm test 脚本。

### 按风险挑选回归

以下文件名相对于 [tests/](../tests/)，直接执行 `node tests/文件名.cjs`。每项测试只覆盖其断言；财务汇总、权限和真实部署仍按发布范围验收。

| 改动 | 优先脚本（省略 .cjs） | 必测边界 |
|---|---|---|
| ERP 导入与核对 | unpaid-order-import、import_conflicts、order-conflict-review、order-sku-mismatch、missing-order-sku | 重复导入、旧状态倒退、同单正常行继续、补码幂等 |
| 盘点与扣库 | historical-counted-orders、historical-stock-shortages、recipe-stock-count-reuse、digit-stock-shortage | 空值和零、负库存、盘点前后、部分版面已确认 |
| 出入库 | inventory-entry、manual-outbound、replacement-shipment | 套装退货、手动出库后重导、换款原扣和补扣 |
| 同步与多实物 | stock-style-sync、mixed-inventory、product-sync-costs、association-legacy-spec | 旋转尺寸、不同款式、重复同步、异价保护 |
| 数字贴与打印 | transparent-digit-color、transparent-digit-range、digit-auto-print-import、print_rule_lifecycle、empty-print-recheck | 非黑色、买卖备注冲突、移除成员、重复核算 |
| 成本与报表 | manual-stock-cost、manual-cost-completion、print-cost-review、freight_profiles、shop-summary、shop-report-filters | 总额与分摊、费用缺项、快递列、跨月、团队归属 |
| 工作台与性能 | dashboard-ranking、stock-alert-scope、uncounted-inventory、module-load-scope、warehouse-transport、warehouse_views、purchase-dialog | 首页数量与筛选、分模块字段、弹窗切换、首次加载 |

## 3. 业务数据变更

先确定用户要查看、改规则、改单笔，还是追溯历史。确认店铺、商品范围、时间依据和预期净变化。先复现与试算，保留原始证据。优先使用应用已有的业务动作和校验，检查请求回执与重复提交行为。

旧单批量修正应保留可恢复的受影响记录。对比原单、实发成员、实物与成本，发现并发变化就重新读取。执行后按相同范围复查，报告跳过项、差额与业务影响。库存用各实物单位逐项验证；财务用分为单位核对任务总额、SKU 分摊与结算。只做文档交接不需要任何业务写入。

不要把生产数据库、备份、导入表、图片、客户资料、连接配置或未脱敏聊天加入 Git。仓库内的 `data/digit-colors.ts` 是代码。按具体文件暂存，检查 `git diff --cached --stat` 和 `git diff --cached --check` 后提交。推送后核对目标分支提交和文件。推送、部署和数据变更分别说明。

## 4. 仅在有上线任务时使用的发布流程

用户要求上线时，先验证并提交本次发布范围内的本地更新，推送到 GitHub。确认远端目标分支的完整提交 SHA 与本次发布提交一致后，才能连接服务器，执行服务器上已有的项目发布脚本。推送失败或版本不一致时先解决问题，禁止直接上传本地文件或手动切换版本绕过脚本。发布后核对实际运行版本、服务状态和本次功能。

两个项目同时上线时，先逐个仓库完成 GitHub 版本核对，再连接服务器。分别记录提交 SHA、脚本执行结果和线上验收结果。以下构建和切换步骤用于核对服务器发布脚本的执行情况。

1. 记录当前与目标完整 SHA、服务工作目录、Node/npm 版本和数据库迁移差异。目标来自已经验证并推送的提交。先看 `drizzle/` 有序 SQL 和已生效结构，升级前做可恢复备份。不要对已有库直接重放全部 SQL 或历史修复脚本。
2. 在独立 staging 目录按锁文件构建，检查 `.next/standalone/server.js`，补齐 standalone 下的 `public/` 和 `.next/static/`。隔离试启动。配置和运行数据放在 release 目录外。
3. 依据生效的服务配置确定应用目录。发布与保留任务使用同一把发布锁。按已有机制切换 current 符号链接并重启，验收前保留原版本。
4. 确认服务 active、进程工作目录与目标一致。按生效配置分别核验 [Node 监听](../server/warehouse-manager.service) 和 [Caddy 入口](../server/warehouse.caddy) 的 `/login`。模板中前者为本机 18003，后者为 8003，2026-12-19 从服务器本机检查两端均为 HTTP 200。另行核对登录、受影响页面和关键业务。
5. 验收失败时先核对数据库兼容性，再切回原版本并重启。旧包已清理时按原完整 SHA 重建。不要用旧数据库直接覆盖发布后的新订单。
6. 验收成功后记录时间与结果。旧发布约定在释放锁后通过保留服务处理旧构建。先核对现行服务和留存要求。历史一次要求只留两套业务备份，不等于每次部署都要删除数据库备份。

<a id="history"></a>
## 5. 版本与来源

| 时间 | 可定位证据 | 接手时如何使用 |
|---|---|---|
| 10 月 | 历史《仓库使用说明》、库存策略、采购说明、系统检查、数字贴备注、预警、性能、成本回填与打印规则验收记录 | 已按业务主题归入[需求](REQUIREMENTS.md)和[排查](../FINDINGS.md)。旧入口及测试清零指令已过时。 |
| 11 月 4 日 | [源码来源](../SOURCE_BASELINE.md)、`fda55a3`、`be898b4` | Git 以干净线上提取版起步。更早的会话仍有价值，旧工作目录和原始历史不随 Git 交付。 |
| 11 月 12–13 日 | `271a7b7`、`6897ede`、`959962e`、`849ba55` | 忽略规则、透明贴范围、整套退货与入库导航 |
| 11 月 16–20 日 | `8f5b42f`、`ec94d34`、`10807b3`、`bc20491`、`89490b2`、`c283b46` | 人工成本、性能、包装匹配、成本同步、未付款和手动出库 |
| 11 月 25 日–12 月 2 日 | `ca68951`、`3551166`、`3d1e586`、`d310118`、`0803a76` | 换款、混搭展开、关闭单、成本入口、缺码和透明色 |
| 12 月 4–5 日 | `09fac17`、`2a5cbbb`、`7ff6575`、`e35a320`、`20c18d7` | 负库存、实盘保护、错款、待办和缺运单 |
| 12 月 15 日 | [业务案例](../FINDINGS.md#cases)，W428–429 | 数据修正独立于代码版本。恢复旧代码不会自动撤销成本变化。 |

旧版使用说明和发布规范位于原工作区的 `warehouse-manager/`，早期验收材料在其 `reports/`。当前 Git 仓库原有三份 Markdown，另两份见 [README](../README.md) 和[数字贴归属](../DIGIT_RULE_OWNERSHIP.md)。本轮新增 NOW、FINDINGS 和配套文档，独立接手无需取得原会话访问权限。
