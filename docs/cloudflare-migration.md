# 理想之家 Cloudflare 迁移审计与方案

检查日期：2026-10-12。以下记录源于本仓库实际代码；模型名称为项目配置值，不表示已验证提供商权限或效果。生产发布须经用户确认。

## 1. 当前架构与数据

- 前端：React 19、TypeScript、Vite 8、Three.js，Hash 路由。庭院、房间、家具、人物是实际 WebGL 三维模型；GLB 导出独立存在，不能用 AI 图片替代。
- 后端：Express 5 / Node 24，`server/index.ts` 启动。Vite `/api` 代理本机后端。esbuild 打包 Node 服务。pnpm 11.25 管理依赖，Vitest / Playwright 测试。
- 数据：Dexie / IndexedDB，数据库 `ideal-life-v1`、账户独立数据库，当前结构版本 4；愿景、任务、积分账本、家具、房间、照片 Blob、草稿、AI 操作、钱包均已持久化。localStorage 保存语言、旧草稿等；sessionStorage 保存本地体验状态。
- 登录：Google OAuth Authorization Code + PKCE、HttpOnly Cookie、CSRF。账户同步曾支持服务器 JSON 原子文件、版本冲突和修改历史；`LIFE_LOCAL_ONLY=1` 模式只保存浏览器游戏记录，登录可选。无 SQL 数据库。原 Node 账户同步实现保留。
- 环境变量：`.env.local` 有服务端秘密配置，审计只读取变量是否存在，不复制值。`.env.example` 是空密钥模板，真实文件已被 Git 忽略。不得使用 VITE_ 前缀放秘密。
- Cloudflare 不兼容点：本机持久文件、`homedir()`、dotenv、本机监听入口不能直接用作云持久服务；Express 可以通过官方 Node HTTP 兼容层保留；`node:crypto`、AsyncLocalStorage 可由 nodejs_compat 支持；浏览器 Dexie/Three.js 不需迁移。
- 工作区存在大量先前未提交修改；不回滚、不覆盖。变更前 tracked diff 备份在被忽略的 `artifacts/cloudflare-migration/before.patch`，这不是用户数据备份。

## 2. AI 调用完整清单

所有浏览器调用均经同源 `/api`，浏览器不持有模型密钥。`src/ai/client.ts` 提交、轮询、确认；`src/ai/task-coordinator.ts` 协调恢复。原服务端创建 operationId 与输入指纹，生成 → 查询 → 客户端验证与保存 → ack 清除临时结果。

| 功能 / 调用入口 | 服务端、接口、原模型 | 输入 → 输出 | Prompt 与处理流程 |
| --- | --- | --- | --- |
| 愿景 `src/features/vision/VisionPanel.tsx`、`src/domain/life-journal.ts` | `server/life-ai.ts` planLife；POST `/api/life/plan`；OPENAI_GOAL_MODEL，默认 gpt-6-luna | goalsText、idealLife、1/2 年 → summary、1–8 个 goal(title/direction/importance/reason) | 仅用户资料；合并重复，不凑目标，不推断收入背景，不作诊断；重要度未说明用3。Responses JSON Schema → validateLifePlan → 用户确认保存 |
| 手记 `src/features/journal/JournalPanel.tsx`、`src/domain/life-journal.ts` | evaluateDay；POST `/api/daily/evaluate`；同上 | 已完成叙述、日期、目标、背景、已奖励行动 → 最多12项 action | 跳过计划/未完成/重复；不编造时长；基础照顾低奖励；自然简短、不施压的 reason；不输出积分。Schema → validateDailyActions → 勾选确认 → 程序计分 |
| 更正 `src/domain/journal-corrections.ts` | reevaluateAction；POST `/api/daily/re-evaluate`；同上 | 单条行动、原目标、日期 → action/null | 不改目标与日期，不扩展多条，不补成果 → 校验 → 确认差额记账 |
| 旧目标建议 `src/features/planning/GoalAnalysis.tsx` | `server/ai.ts` analyzeGoals；POST `/api/goals/analyze`；同上 | profile、1–10 goals → goalId、priority、reason、taskTitle、taskKind、reward | 每目标一个可执行小行动，排序不重复，不诊断；旧 Prompt 允许模型选10/20/40奖励。本次将奖励选择改为确定性规则；保留返回协议 |
| 房间分析 `src/domain/room-analysis.ts` | analyzeRoom；POST `/api/rooms/analyze`；OPENAI_ROOM_MODEL，默认 gpt-6-luna | 原 PNG、冻结布局、目标 → summary/lifestyleSignals | 观察真实截图和布局；只谈空间与可能生活方式，不打分不诊断 → 图文 Responses JSON → validateRoomAnalysis |
| 未来的家 `src/features/future/FuturePage.tsx`、`src/domain/future.ts` | generateFuture；POST `/api/future-homes`；OPENAI_IMAGE_MODEL，默认 gpt-image-2.5-sunburst | PNG、冻结布局、风格、未来程度 → PNG base64 | `server/future-render.ts` futureEditPrompt；原图参考编辑，冻结家具/墙门窗/相机，长边2048；`images.edit`，无自动重试 |
| 生成图独立核对，同一 future 请求第二次模型调用 | `server/ai.ts` generateFuture；OPENAI_FUTURE_MODEL，默认 gpt-6.1-sol | 原图+候选+冻结实体清单 → JSON 校验 | layoutValidationInstructions / layoutValidationSchema；逐实体检查布局，失败或不确定不入档 |
| 状态，非推理 | `server/ai-diagnostics.ts`；GET `/api/ai/status` | 读取 models.list → 可见性，缓存60秒 | 模型可见不代表有额度；不得把状态检查当作生成测试 |
| 开发用真实 AI 脚本 | `scripts/check-ai-live.ts` | 合成愿景与手记 → 报告 | 原实现显式 --run 最多两次 OpenAI 请求；本轮不运行。`scripts/generate-examples.mjs` 只是浏览器绘图，不调用 AI |

没有独立“阶段激励 Agent”或基于历史的持续建议接口；当前自然反馈是手记 reason，行动建议是目标分析 taskTitle。本轮保留这些范围，不假称已实现新 Agent。

## 3. 部署方案（先于代码改动确定）

选择 B：Workers 全栈 + Static Assets。保留 React/Vite、Express 路由、现有 API/操作协议、UI 与 IndexedDB。以 `cloudflare:node` HTTP 适配 Express，使用独立 Worker 入口，原 Node 入口仍能运行。Pages Functions 需更多路由拆分，不能解决原文件持久化问题。

使用 SQLite Durable Object 保存小型登录状态、AI 操作结果/指纹、原子限流与用量；这是新增的运行状态库，不迁移玩家游戏数据库。Free 计划可使用 SQLite Durable Objects。生产和开发 Worker 名称、DO 命名空间、Cookie origin 完全隔离。请求结束后的 AI 工作必须由 waitUntil 承接且设置低于30秒的超时，防止原 Express 后台任务在 Worker 中丢失。中断任务不自动重新调用模型。

main → ideal-life-home-production；dev → ideal-life-home-preview。GitHub Actions 分支检查+独立 GitHub environments；生产默认部署锁关闭，首次确认后才能开启。PR 只运行检查，不发布。固定 home.youkai-ou.com 只预留绑定说明，不自动更改 DNS；个人主域名不在任何 route 中。

## 4. Workers AI 迁移方案

直接使用 `env.AI.run`；不经 OpenAI 或 AI Gateway 转发。共享原 Prompt、Schema 和业务验证，替换提供商传输层。

- 文本首选 `@cf/qwen/qwen3-30b-a3b-fp8`：目录仍列为 Cloudflare-hosted，多语言、工具调用、JSON 模式，输入/输出单价较低。中文实际质量、速度及指令稳定性必须通过账户实测，不能仅据目录宣称合格。
- 房间分析候选 `@cf/meta/llama-4-scout-17b-16e-instruct`：原生视觉+文本。保留 PNG 与布局，JSON 双重校验；单次额度保守预留，不把文字布局分析冒充看过图。
- `@cf/zai-org/glm-4.7-flash` / Gemma 4 是后续对照候选；本轮不引入动态模型切换与未测试自动降级。Qwen 工具调用能力为后续 Agent 留路，当前不向模型授予计分、购买或任意网络执行权限。
- 官方已有 FLUX.2 klein 4B 的参考编辑能力；但其与现有2048像素、家具不移动、逐实体视觉审核流程的质量等价性未验证。不能据“支持编辑”认定可无损替换。保留 OpenAI 原代码、入口和已有作品；Cloudflare 默认明确提示图像迁移待验收，不发收费请求，不生成廉价占位图片。未来可在确认后接入 FLUX.2+独立核对并做对照试验。
- 真3D继续 Three.js/GLB，不改成图片；新3D生成服务不在本轮范围。

成本原则：只准备 Free 计划；不调用需付费的 frontier 模型、不配付费 fallback。官方每天账户共享 10,000 Neurons；项目限额只是额外闸门，不代表其他项目不会消耗额度。真实费用及所有项目用量必须以 Cloudflare 仪表板为准。保留预算余量、硬调用上限、失败也记预留、不自动重试。

## 5. 数据与账号边界

Cloudflare 首期与现有免费配置一致：local-only；可选 Google 登录但游戏仍保存设备，云同步文件服务继续保留在 Node 版本。D1/R2 暂不创建。若要上线原云同步：必须先导出所有账户 JSON+图片并校验，设计 D1 元数据/R2 Blob、版本冲突和逐账户迁移，用户确认后导入独立资源；不把旧服务器的临时磁盘当作备份。

更换域名后 IndexedDB 不会自动跟随：在旧 origin 下载 ZIP，保留原站与原浏览器记录，在新 origin 导入并核对钱包、目标、家具、照片；不清除旧数据库。开发站只用合成数据或明确导入的副本。回滚代码不回滚玩家记录；保留发布前 ZIP 与原 Node 入口。

## 官方依据

以下页面已实际检索（2026-10-12）；账户可用性仍须上线前核对：

- https://developers.cloudflare.com/workers/runtime-apis/nodejs/http/
- https://developers.cloudflare.com/workers-ai/models/
- https://developers.cloudflare.com/workers-ai/models/qwen3-30b-a3b-fp8/
- https://developers.cloudflare.com/workers-ai/models/llama-4-scout-17b-16e-instruct/
- https://developers.cloudflare.com/workers-ai/models/flux-2-klein-4b/
- https://developers.cloudflare.com/workers-ai/features/json-mode/
- https://developers.cloudflare.com/workers-ai/platform/pricing/
- https://developers.cloudflare.com/durable-objects/platform/pricing/
