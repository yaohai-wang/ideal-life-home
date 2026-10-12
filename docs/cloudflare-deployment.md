# 理想之家部署与日常维护

已发布的正式地址是 **https://home.youkai-ou.com**；个人网站 **https://youkai-ou.com** 完全独立。用户已更正原域名，`yaohaiwang.com` 不参与本次部署。2026-10-12 已按用户明确确认完成首次正式发布。

## 已准备的交付物

- `wrangler.jsonc`：原 Vite 静态资源 + Express/Workers 后端、AI Binding、SQLite Durable Object；自定义域名由控制台管理，Wrangler 不修改 DNS route。
- `cloudflare/index.ts`：服务器适配、同源检查、独立访客会话、原 API 协议、可选 Google 登录；不读取 OpenAI Key。
- `cloudflare/ai.ts`：原生 Workers AI，固定 Qwen 文本 / Llama Scout 视觉，复用原 Prompt 与业务校验。
- `cloudflare/state.ts`：操作幂等、临时结果、登录状态、每日限额、用量汇总。不是玩家游戏存档数据库。
- `.github/workflows/cloudflare.yml`：main/dev 隔离部署、PR 检查、首次发布锁。
- `docs/cloudflare-migration.md`：现状审计、完整 AI 调用清单、模型与存储决策。

本机实际已有 Google 登录配置，未设置 LIFE_LOCAL_ONLY，因此可能有服务器账户文件。Cloudflare 首期按免费浏览器存档方案部署，不自动导入这些账户文件。原 Node 登录/同步服务和用户数据均保留。若必须首发即支持跨设备同步，应先完成并验收单独的数据迁移，不能直接上线后假称已同步。

## 本地验证与开发

Node 24，pnpm 11.25.0：

```bash
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm test --maxWorkers=2
pnpm run build:cloudflare
pnpm run check:cloudflare
pnpm run test:cloudflare
# 可选：需已安装 Playwright Chromium
node scripts/check-cloudflare-local.mjs --browser
pnpm run dev:cloudflare
```

最后一条使用 `http://127.0.0.1:8787`，本地配置 `LIFE_AI_ENABLED=0`，不进行推理。Wrangler 的 AI binding 即使本地运行也可能连接远程服务，所以脚本关闭 AI，并显式禁止加载原 Node `.env.local`。如确需本地 Google secret，使用 Git 忽略的 `.dev.vars`；不要覆盖原 `.env.local`。不要随便用 `wrangler dev --env production` 作本地测试。

`test:cloudflare` 使用单独的测试 Worker 入口和临时 SQLite 数据，模拟模型返回，验证实际 workerd、Express、RPC、waitUntil、Cookie、限流与恢复；无 AI 远程 binding，不证明真实模型质量。原 `pnpm run dev`、`build`、`start` 保留。

## 账户初始化进度（2026-10-12）

- 已创建私有仓库：https://github.com/yaohai-wang/ideal-life-home ，main/dev 已推送，工作区切换到 dev 以供后续开发。旧的 friends-playtest 与个人网站仓库未修改。
- 已核对现有账户 Workers 子域名 `yaohai-personal-world.workers.dev`，preview origin 已补齐为 `https://ideal-life-home-preview.yaohai-personal-world.workers.dev`。
- 控制台显示 Workers **Free / Current plan**，没有升级。GitHub **Free**；Actions 账户预算 **$0 / Stop usage Yes**，保持原设置。
- 已设置仓库变量 Account ID、免费计划确认；自动部署开关仍为 false；用户本轮明确批准后，正式发布开关已为 true。
- GitHub Free 私有仓库不支持环境级 Secrets，因此使用仓库级的 `CLOUDFLARE_PREVIEW_API_TOKEN` 与 `CLOUDFLARE_PRODUCTION_API_TOKEN`。工作流按精确分支选择，main 还要求正式批准开关；没有生产凭据时不借用开发凭据。

- 已用现有本机 Wrangler 登录分别发布 preview 与 production Worker；正式版源代码为 `46b19f5`，版本 `fb735693-0854-495f-be53-3f2accda905f`，已绑定 `home.youkai-ou.com`。没有创建新部署凭据。
- 发布前核对 home 无旧记录；发布后只新增 home Worker 记录，apex/www 仍指向 `yaohai-portfolio.pages.dev`。个人主页 HTTPS 200，发布前后 HTML SHA-256 相同；其他三个 Worker 和 preview 的修改时间均未变。
- 正式与预览的 Durable Object namespace 已核对不同，预算与临时结果隔离。正式真实中文目标分析成功，约2.9秒，JSON校验通过。详见验收记录。
- GitHub 云端检查已通过：[运行记录](https://github.com/yaohai-wang/ideal-life-home/actions/runs/38187024918)。当前自动部署仍关闭，等待专用部署 Token 的单独授权；未把本机 OAuth Token 上传至 GitHub。
- 专用 Token 表单已准备，名称 `ideal-life-preview-github-actions`，权限仅当前账户 Workers Scripts: Edit，截止 2027-01-10。该权限是账户级，无法精确限制单个 Worker；无 DNS 权限。尚未点击创建，尚未保存 Secret。

## 初始化参考与剩余操作（1–4已完成，5–6自动部署仍待配置）

1. **GitHub**：创建一个空仓库，建议先设为 private，不自动添加 README。保存仓库 HTTPS/SSH 地址。首次推送前审阅工作区（含本轮前已有修改），只提交项目所需文件；确认 `.env.local`、`.dev.vars*`、账户文件、操作缓存、截图测试产物均未入库。不要直接无差别 `git add .`。
2. **分支**：把审阅后的版本提交至 `main`；从这份提交创建并推送 `dev`。已有 main 不重建，不使用 force push。今后开发提交到 dev；验收后 PR 合并 main。首次初始化已将完整项目快照（含之前已有且通过验证的修改）提交并推送，当前开发分支为 dev。
3. **Cloudflare**：注册/登录，在 Workers & Pages 选择 Workers Free，创建账户级 `你的名字.workers.dev` 子域名。确认账户没有本任务未授权的 Workers Paid 升级或付费模型/Gateway。记录公开的 Workers 子域名和 Account ID。无需购买 Workers 计划、D1、R2 或域名。
4. **补齐配置**：把 `wrangler.jsonc` 中 preview 的 `REPLACE_WITH_WORKERS_SUBDOMAIN` 替换为实际子域名；保留 `LIFE_ENV=preview`。正式 `LIFE_PUBLIC_URL` 保持 `https://home.youkai-ou.com`。同源安全与 OAuth 回调均依赖这个 origin。
5. **部署凭据**：创建仅限目标账户的 Cloudflare API Token，为 Workers 脚本/部署与所用绑定提供所需权限。不要给其他账户或全区 DNS 编辑权限。本方案无 DNS route 自动化，若控制台模板带 DNS 权限应审查并收窄。把 Token 填入 GitHub Secrets，不能写到代码、聊天、命令参数或公开日志。
6. **GitHub 免费私有仓库配置**：Account ID 放在仓库 Variable `CLOUDFLARE_ACCOUNT_ID`，核对 Free 后设置 `CLOUDFLARE_FREE_PLAN_CONFIRMED=true`。开发 Token 放入仓库 Secret `CLOUDFLARE_PREVIEW_API_TOKEN`；正式 Token 只在确认上线时配置为 `CLOUDFLARE_PRODUCTION_API_TOKEN`。仓库 Variable `CLOUDFLARE_DEPLOY_ENABLED` 在开发配置完成后设为 true；`CLOUDFLARE_PRODUCTION_APPROVED` 始终保持 false，直到你明确批准。工作流和部署脚本均检查 dev/main，main 还检查批准开关。此方案不依赖付费的 environment secrets / required reviewers；仓库写入权限应仅授予可信维护者。
7. **可选 Google 登录**：在 Google Console 添加生产回调 `https://home.youkai-ou.com/api/account/google/callback` 与开发回调 `https://ideal-life-home-preview.<你的子域名>.workers.dev/api/account/google/callback`。生产/开发分别在 Worker Secrets 配置 GOOGLE_CLIENT_ID 和 GOOGLE_CLIENT_SECRET。不要复制原本机 public URL。登录仅隔离浏览器记录，首期不提供云存档；不配置时可直接体验。
8. **旧记录备份**：在每个旧站点 origin/原账号下载 ZIP，保留源文件与原服务；换到新域名后手动导入并核对目标、积分、布局、照片。浏览器同源隔离意味着新域名不会自动读到旧站 IndexedDB。任何迁移失败都回到原站/备份，不能清空原库。

## 发布流程参考（首次正式发布已获批准并完成）

1. preview 与 production 已通过本机 Wrangler 发布。自动部署 Token 确认并保存后，再开启仓库部署开关，推送 dev 验证 GitHub 自动更新 `ideal-life-home-preview`。生产仍使用 main 和独立凭据。对照本地验收矩阵做真实中文、JSON、速度、房间理解测试；只用合成资料，失败不自动重试。
2. 查看 Cloudflare Workers AI 仪表板和 Workers/DO 用量，核对免费计划与模型实际可用性。如果质量或免费资源不足，停止并反馈，不升级或启用付费 fallback。
3. 在确认首期浏览器存档及图像暂未启用的范围后，明确批准正式发布，再为 production 设置 `CLOUDFLARE_PRODUCTION_APPROVED=true`，合并至 main。
4. 在 **ideal-life-home-production** 的 Settings → Domains & Routes → Custom Domain 绑定 **home.youkai-ou.com**。先检查该精确子域是否已有站点/记录；若有冲突，停止处理冲突，不覆盖。要求 `youkai-ou.com` zone 在有权限的 Cloudflare 账户中。如果尚未使用 Cloudflare DNS，迁移域名 NS 涉及个人站点，应先导出并核对全部现有记录，另行确认；本任务不会自动改 NS 或 apex 记录。
5. 等待 Cloudflare 完成 DNS 和 HTTPS 证书，访问正式域名验收。只绑定 home，不设置 `*.youkai-ou.com/*` 或 `youkai-ou.com/*`。以后发布同名 Worker，网址保持不变。

也可在对应本地分支运行 `pnpm run deploy:preview` / `deploy:production`，脚本同样检查分支、免费计划确认与生产批准变量；不要绕过脚本直接发布。首次域名绑定前 production 的 workers.dev 备用域名不作为正式操作入口，因为写请求只允许配置中的 home origin。

## 费用、安全与故障处置

- 官方免费额度是账户共享每日 10,000 Neurons，UTC 00:00（日本时间09:00）重置。必须保持 Workers Free，额度耗尽时停止服务，而非产生超额付费；其他项目也可能消耗同一额度。
- 代码额外使用“预算预留单位”：生产6000/日、开发2000/日；文本一次预留500、房间一次1500，不因失败返还。仅文本约12次/4次，属于保守试运行限额。**这些是人为预算单位，不是测量到的实际 Neurons，也不是账户级账单保证。** 模型定价变更或扩大输入时须重核，唯一费用依据为账户仪表板。
- 单 IP 每分钟2次/每日6次新任务；每天变更 IP 哈希且不记录原始 IP；相同操作 ID 持久去重，相同输入换 ID 在60秒内阻断。用户仍能查询已有结果。此方案控制成本，但分布式恶意流量仍能耗尽免费额度；公开推广前可评估 Cloudflare Turnstile / Access，届时新增交互需单独验收。
- HTTP JSON 最多2 MiB；模型文本连同系统 Prompt/Schema 最多24,000 UTF-8字节；房间 PNG Data URL 最多2,000,000字符、单边最多4096且总像素最多4,194,304。超过限制明确报错，不截断用户目标。文本输出最多2048 tokens、视觉1024。
- 23秒推理等待上限，结果 Schema/业务验证，不自动换模型/重试。Binding 的远端计算未必随本地超时取消，因此预留额度仍保留；waitUntil 处理完成状态，超过60秒的遗留 running 视为 unknown，不能自动重播。
- 游戏数据不传给存储库；AI 输入按功能提供给 Cloudflare 推理。临时结果1小时内可恢复，ack立即去掉结果；后台每小时清理过期结果与会话。小型 ID/指纹墓碑保留防止旧请求再计费。用量表保存30天，仅模型、次数、token数（提供商有返回时）、失败数、耗时，不保存 Prompt/原文。
- Cloudflare 仪表板检查每日 Neurons、错误率、延迟、Worker请求/CPU和 DO存储；本地表缺少token时记录 missing_usage，不能伪造零消耗。未配置付费 Analytics 或独立监控服务。需要定时通知时另行设定。
- 紧急停止：关闭部署开关以阻止下一次发布；停推理则把对应环境 `LIFE_AI_ENABLED` 改为0并发布。房间、手动编辑、积分账本和备份仍可用。
- 回滚：对同名 Worker 回滚到已验证部署，保留现有 DO namespace 与 migration v1；不删除库、不用 destructive migration。首次 Durable Object 创建的部署未必可直接回滚到没有该 class 的版本；这种情况部署保留 class 的 AI关闭版本。不要用代码回滚覆盖浏览器存档。

## 能力限制

房间截图分析已接线，但真实中文/视觉质量未验证；“未来的家”原 OpenAI 编辑+布局核对完整保留，Cloudflare 返回明确未启用提示，没有自动收费调用。已有照片/作品查看、下载、备份保留。FLUX.2 Klein 的参考编辑能力是候选，需质量评估后再启用，不以普通文生图替代，也不冒充3D。

后续增加 Agent 时扩展服务接口、Schema 与允许的工具清单；积分、商城和记录写入始终由确定性事务与用户确认负责。暂不开放任意工具执行。

官方文档：
- [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
- [GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)
- [环境隔离](https://developers.cloudflare.com/workers/wrangler/environments/)
- [Workers AI 定价](https://developers.cloudflare.com/workers-ai/platform/pricing/)
- [Workers 资源限制](https://developers.cloudflare.com/workers/platform/limits/)

- [GitHub Environments 的套餐限制](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
