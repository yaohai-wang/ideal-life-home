# Cloudflare 迁移验收记录

日期：2026-10-12。结论：**GitHub main/dev 已推送，独立开发与正式 Worker 均部署成功；正式域名已绑定，HTTPS 和真实中文 AI 已通过。GitHub 自动部署仍未接通。**

## 正式发布验收（用户确认后）

- 正式地址：https://home.youkai-ou.com 。Worker `ideal-life-home-production`，代码 `46b19f5`，版本 `fb735693-0854-495f-be53-3f2accda905f`。本轮重新构建成功后从 main 发布，保留原 UI 和数据方案。
- 发布前再核对 Workers Free / Current plan，未升级套餐或启用收费服务。已设置正式批准变量，自动部署变量仍为 false，未创建或上传专用 Token。
- Cloudflare 控制台确认 home 为 Production 自定义域名。Cloudflare 和 Google 公共 DNS 均已返回有效地址。使用该地址连接正式 hostname，完整 TLS 校验成功、HTML HTTP 200；没有跳过证书验证。
- 本机 DNS 仍缓存部署前的 NXDOMAIN（检查时剩余约21分钟），所以正式自定义域名的本机浏览器访问尚未通过；这是局部解析传播状态，不能宣称所有网络均已可访问。未修改用户系统 DNS 或 hosts。
- 正式 Worker 的 workers.dev 入口已在浏览器验证首页、完整入场动画、3D房间及8模块入口、中文切换、初始300积分；这是正式 Worker 的页面检查，不替代尚待DNS缓存更新的自定义域名浏览器验收。
- 正式 `/api/health` 和匿名会话均为200。合成作息/散步/阅读目标：202提交、轮询完成、返回中文 summary 和3个 goals，重要度/理由字段有效，服务端结构与业务校验通过，约2941ms，ack200。实际使用 `env.AI` Qwen，预留500预算单位。仅一个样例，不代表所有 AI 功能质量已验收。
- 生产 DO namespace `fa17f20f4c094609979c2f19e360fbf6`，预览 `8bc9467d4d9e43cb96bfe95f83d2cd1b`，实际绑定独立。浏览器存档按 origin 隔离，无数据迁移或清空。
- DNS 发布前2条、发布后3条，仅新增 home Worker 记录；apex/www 仍为 `yaohai-portfolio.pages.dev`。个人站 HTTPS 200，前后 HTML SHA-256 完全一致。三个既有个人站相关 Worker 与 preview 的 modified_on 均未变。
- 本次正式发布通过本机 Wrangler 完成；GitHub 自动部署需要专用凭据授权和 push 触发验收，不能将手动发布当作自动部署验收。

## 开发预览验收

- 私有仓库：https://github.com/yaohai-wang/ideal-life-home 。首次快照 `bdc6b97`，保留原 Git 历史及已有功能。
- 开发预览：https://ideal-life-home-preview.yaohai-personal-world.workers.dev 。Worker 版本 `1ae3e1ea-6601-4c98-ab77-8a6785dbd7bc`；真实静态资源上传、AI Binding 与 SQLite Durable Object 创建成功。
- Cloudflare 控制台确认 Workers Free / Current plan；GitHub Free，Actions $0 预算并开启 Stop usage。没有升级或新增付费服务。
- [GitHub Actions 云端检查](https://github.com/yaohai-wang/ideal-life-home/actions/runs/38187024918)通过：安装、400项单元测试、构建、dry-run、原生 Worker 测试、15项浏览器测试。该次运行由 workflow_dispatch 手动触发，deploy 步骤按开关跳过；Git 推送已成功，但尚未观察到 push 触发记录，自动触发和自动部署仍需继续核对，不能视为已经接通。
- 健康检查与浏览器会话 API 均为200。线上入场动画、3D房间、8模块入口、中文切换、390×844手机布置工作台通过；手机页面宽390，无横向溢出。浏览器控制台未做完整日志审计。
- 真实 `env.AI` Qwen 调用：合成“散步与阅读”目标返回中文 summary 和2个结构化 goals，服务端 Schema/业务校验通过，端到端约1.6秒。这只证明一个真实样例可用，不能代表长期质量和稳定性。
- 视觉测试**未验证**：测试工具给出的是JPEG字节，测试请求错误标记为PNG，因此在服务端图片签名检查时失败，未进入 Llama 推理。不是产品拍照功能或模型故障的证据。没有自动重试。
- 预览的保守预算采用“失败也保留预留量”：本次文字500 + 无效截图1500 已用完当日2000单位，因此没有继续调用真实AI；这不是实际 Neurons 消耗。下次重置为日本时间2026-10-13 09:00。未更改预算或清空计数来绕过限制。
- 预览验收时生产尚未创建；随后已完成正式发布和实际 namespace 隔离检查，见上文。
- 当前缺少专用 GitHub 部署 Secret，Token 创建摘要已准备并等待用户授权；自动发布开关保持false。


## 本地验证结果

| 项目 | 结果与证据 | 边界 |
| --- | --- | --- |
| TypeScript | 主项目及 Cloudflare 类型检查通过 | 包含 Worker 适配与测试代码 |
| 单元测试 | **57 个文件、400 项测试通过** | 模型使用 mock；涵盖存储、目标、积分、重复记账、房间、备份、账户、AI恢复，以及新增 Workers AI / SQLite 限流测试 |
| 业务契约测试 | `node --test tests/p0-contract.test.mjs`，3项通过 | 需求、设计参数与令牌契约 |
| 前端 + 原 Node 构建 | `pnpm run build` 通过；Vite + esbuild | Vite 仍提示原大型前端包；没有为了消除提示重构 UI |
| Cloudflare 构建 | `pnpm run build:cloudflare` 通过 | 原 UI/3D/静态资源保留 |
| Worker 打包 | `wrangler deploy --dry-run --env preview` 通过；gzip 约 **550 KiB**，绑定 AI、ASSETS、LIFE_STATE | dry-run 不等于线上发布，不消耗模型推理 |
| 原 Node 生产模式 | `pnpm run test:production` 通过 | 静态UI、OAuth保护、本地模式、云存档禁止、无账户/AI文件、服务端构建隔离；未访问 Google/AI |
| 原生 Workers 后端 | `node scripts/check-cloudflare-local.mjs --browser` 通过 | 真实本机 workerd + Express + SQLite DO；模型绑定由测试入口模拟，不含远程 AI binding |
| 原生 Worker 异步协议 | 202 → waitUntil完成 → 轮询 → ack；重试沿用原结果，通过 | 跨请求 DO stub 已修复为每请求获取；不持有别的请求的 I/O 句柄 |
| 安全与故障 | Cookie隔离、跨域403、参数400、同ID冲突409、重复内容429、IP限流、无效JSON失败、图像未启用503、未知API404，通过 | 真实分布式流量及平台CPU额度未实测 |
| 首页/庭院/动画/3D房间 | Playwright 与原生Worker构建页面打开、入场/跳过、8个入口、无pageerror，通过 | Chromium；其他浏览器未另测 |
| 家具与装饰 | 购买 → 立即摆放、手机布置工作台、拍照返回未来页面，通过；相关单元测试通过 | 本轮未逐件人工检查全部家具 |
| 愿景保存/JSON | 整理建议与手动修改均确认后保存、刷新恢复、8目标分页、断网草稿保留，通过 | 本地返回为合成 fixture；另有上文一个真实Qwen中文样例，长期质量未验证 |
| 积分与手记 | 确认后计分、历史更正/删除、差额、同日去重、300初始点、160每日上限等测试通过 | 游戏仍为浏览器本地记录；未迁移到服务器权威账本 |
| 桌面与手机 | 1440、1280、390、320宽度；模块边界与操作可见性，通过 | 原生Worker另有1440桌面/390手机截图 |
| 账户与备份 | 本地直接体验、偏好持久化、ZIP导出恢复、Google身份本地记录隔离，通过 | Google身份与回调测试为模拟；真实云端OAuth未验证 |
| 开发/生产隔离 | 不同Worker名称、独立DO绑定命名空间、不同origin、main/dev分支守卫、首次发布锁已配置 | preview/production实际namespace不同；没有跨设备游戏云存档 |
| 敏感信息 | 生成的前端、Node后端、Worker产物扫描未发现本机真实API Key/Client Secret；Git只跟踪`.env.example`环境模板 | 已扫描当前候选472文件和全部原Git历史，未检出本机真实密钥或常见令牌模式；已推送私有仓库 |
| 最大静态文件 | 家具GLB为18,528,716字节；打包检查接受 | 云端静态资源上传成功 |

## 浏览器测试过程与最终范围

选中六组共30项：`account-local-ui`、`ai-service-ui`、`iteration-entry`、`iteration-journal`、`iteration-ui`、`iteration-vision`。

首轮21项通过，其余遇到导航超时或读入本机Google配置造成的AI登录前置。已为 `dev:qa` 显式清空 GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET、指定测试origin和模式，并把启动等待改为120秒。对剩余9项单独复核，**9项全部通过**。所以本轮覆盖的30项都有通过记录；不是声称一次完整运行30/30通过。没有通过修改产品UI或降低断言来消除失败。

最初单元基线有一项家具GLB测试5000ms超时；降低并发后完整400项通过。迁移开发期间发现过旧Node操作指纹不兼容和Worker跨请求RPC句柄问题，已分别保留旧指纹算法、改为请求内获取句柄，并用恢复/原生runtime测试验证。

## 明确未验证 / 未启用

- 实际 Neurons 与CPU详细用量、持续压力和容量；Free计划已确认，单次Qwen访问与延迟已验证。
- Qwen长期中文建议质量、指令遵循和JSON稳定性；真实日记/更正/旧目标分析接口尚未逐一调用；Llama Scout真实截图理解质量。
- GitHub自动部署链路（手动触发检查已通过，部署凭据待授权，push自动触发待核对）。
- 所有地区DNS传播、自定义域名在本机浏览器的完整交互；公共DNS、正式hostname的TLS/HTTP/API和个人站独立性已核对。
- Google真实生产/预览回调；已有服务器账户文件跨设备同步迁移。
- FLUX.2参考图编辑与原OpenAI质量等价性、2048输出和家具布局保真。Cloudflare此功能默认不启用；OpenAI原实现、旧作品、原照片均保留。
- 新Agent工具执行、分享平台、AI生成3D模型：不属于本轮已实现功能。

## 证据文件

本机证据位于被Git忽略的 `artifacts/cloudflare-migration/`，不随网站发布：

- `unit-tests.log`：400项通过。
- `browser-initial.log` / `browser-recheck.log`：21项初轮通过及9项修复环境后复核通过。
- `native-worker.log`：原生Worker、模拟AI、实际构建页面验证。
- `build.log` / `dry-run.log` / `node-production.log`：构建、打包与Node生产测试。
- `runtime-desktop.png` / `runtime-mobile.png`：实际本地Worker提供的构建页面截图，已视觉检查。
- `before.patch`：修改前已有tracked差异的保留副本；不是账户/玩家数据备份。

- `preview-deploy.log` / `github-check.log`：真实预览部署和GitHub检查日志。
- `live-plan.json` / `live-room.json`：合成资料的真实调用结果与无效截图失败结果。
- `preview-desktop.png`（工具实际输出JPEG）/ `preview-mobile.jpg`：线上房间与手机布置界面。
- `deploy-token-summary.png`（工具实际输出JPEG）：待授权 Token 摘要，无Token值。

正式发布已完成；后续按 [部署步骤](cloudflare-deployment.md) 单独配置并验收 GitHub 自动部署，不需要重新创建正式域名。未启用付费服务。

正式发布证据：`production-build.log`、`production-deploy.log`、`production-domain-bound.jpg`、`production-room.jpg`、`production-edge-https.headers`、`production-ai-smoke.json`、`production-isolation.json`、`dns-before-production.txt` / `dns-after-production.txt`、`workers-before-production.json` / `workers-after-production.json`、`personal-site-before.html` / `personal-site-after.html`。
