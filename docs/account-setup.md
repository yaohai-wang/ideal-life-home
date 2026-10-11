# Google 登录与账户存储

应用已经包含 Google 登录入口、登录后自动创建账户、独立账户数据、版本冲突检测和修改历史。没有 Google OAuth 凭据时，登录页会显示未配置状态；访客预览数据仅保存在当前浏览器，不会冒充账户云同步。

## 当前本机预览的启动方式

本机已配置并验证 `http://127.0.0.1:4183`，Google 客户端也只登记了该端口的回调。保留当前 `.env.local` 和账户存储目录，从项目根目录在两个终端分别运行：

```sh
# 终端 1：开发网页
LIFE_API_PORT=4184 pnpm exec vite --host 127.0.0.1 --port 4183 --strictPort

# 终端 2：账户 API
PORT=4184 LIFE_PUBLIC_URL=http://127.0.0.1:4183 pnpm exec tsx watch server/index.ts
```

如果使用构建后的单服务版本，先停止占用 4183 的开发网页，再执行 `pnpm build` 和 `PORT=4183 pnpm start`。默认 `pnpm dev` 和未指定 `PORT` 的 `pnpm start` 使用 4173，不能直接用来重启当前已配置的 4183 实例；`LIFE_PUBLIC_URL` 只决定来源与回调，不改变监听端口。

## 新建环境的默认配置（4173）

1. 在 [Google Auth Platform](https://console.cloud.google.com/auth/clients) 创建或选择项目，设置品牌与受众；测试状态下将自己的 Google 账户加入测试用户。
2. 创建类型为 **Web application** 的 OAuth 客户端，添加以下授权重定向 URI（必须完全相同）：

   `http://127.0.0.1:4173/api/account/google/callback`

3. 在项目的 `.env.local` 中设置：

   ```dotenv
   GOOGLE_CLIENT_ID=你的客户端ID
   GOOGLE_CLIENT_SECRET=你的客户端密钥
   LIFE_PUBLIC_URL=http://127.0.0.1:4173
   ```

4. 重启开发服务，使用同一个地址 `http://127.0.0.1:4173` 访问。若改用 `localhost`、其他端口或域名，必须同时修改 `LIFE_PUBLIC_URL` 和 Google 控制台的回调地址。QA 端口示例：`http://127.0.0.1:4281/api/account/google/callback`。
5. 点击 Google 登录，授权基本身份信息。服务器根据 Google 的稳定 `sub` 标识创建或查找账户；邮箱变化不会创建另一份数据。

上述 4173 步骤用于新建默认环境；本机现有 4183 配置已完成，直接使用前一节启动命令即可。

Google 客户端密钥仅由服务器读取，不要使用 `VITE_` 前缀，不要放进浏览器代码。客户端不提供或指定账户 ID，服务器从登录会话中确定数据所属账户。

## 部署配置

- `pnpm run build` 同时生成前端 `dist/` 和服务端 `server-dist/index.mjs`，`pnpm start` 使用 Node 直接运行服务端，不再依赖生产机安装 TypeScript 执行器。服务端包位于静态目录之外。
- `LIFE_REQUIRE_GOOGLE_AUTH=1`：生产账户版必须启用；缺少 Google 客户端 ID 或密钥时拒绝启动。
- `LIFE_PUBLIC_URL`：网站的完整来源，例如 `https://life.example.com`，不带路径、查询或片段。远程部署必须使用 HTTPS。
- 未设置 `LIFE_PUBLIC_URL` 时，Render 使用平台的 `RENDER_EXTERNAL_URL`。自定义域名仍须显式配置，并在 Google 控制台登记相同回调。
- `HOST=0.0.0.0`：在容器或远程主机中允许反向代理连接；本地默认绑定 `127.0.0.1`。
- `PORT`：服务端口。`pnpm start` 同时提供构建后的网页和 API。
- `LIFE_ACCOUNT_DIR`：账户持久化目录，默认 `~/.ideal-life/accounts`。
- `LIFE_OPERATION_DIR`：AI 任务持久化目录，默认 `~/.ideal-life/operations`。

两个存储目录应放在持久卷上，并且位于静态网站目录之外。容器临时磁盘不保证重启或重新部署后保留数据。当前实现使用原子文件替换，适用于**单个 Node 服务进程**；部署多个副本之前应改用支持事务及版本检查的数据库和共享会话存储。备份这两个目录即可备份服务端账户数据和 AI 任务。

应用数据保存在运行应用的服务器，Google 仅负责身份验证，不会把记录写入 Google Drive。

## 当前部署准备（2026-10-11）

当前根应用是账户版；`render-playtest/` 是旧版邀请码应用，不能仅补 Google 环境变量来代替账户版。

账户版代码可用 `node scripts/prepare-account-release.mjs` 生成 `deployment/account-release.tar.gz` 和带逐文件 SHA-256 的清单。包只含部署源码与公开素材，排除本机环境文件、账户记录、生成元数据与测试截图。源码包用于私有仓库的独立 `account-login-20261011` 分支，避免影响旧版 `main`。

Render 原生 Node 服务部署源码包时使用：

```sh
# Build command
mkdir -p account-app && tar -xzf account-release.tar.gz -C account-app && cd account-app && corepack pnpm install --frozen-lockfile --prod=false && corepack pnpm run build

# Start command
cd account-app && node server-dist/index.mjs
```

设置 `NODE_VERSION=24`、`NODE_ENV=production`、`HOST=0.0.0.0`、`RUN_STATIC=1`、`LIFE_REQUIRE_GOOGLE_AUTH=1`；`PORT` 由平台提供。将 1 GB 持久盘挂载在 `/var/data`，设置 `LIFE_ACCOUNT_DIR=/var/data/accounts` 和 `LIFE_OPERATION_DIR=/var/data/operations`，使用一个服务实例。健康检查路径为 `/api/health`。

当前所需最小付费计算实例与 1 GB 持久盘的公开基础价格合计约 7.25 美元/月，额外用量及 AI 费用另计。用户已确认使用 `My Workspace`，并明确选择暂不付费、保留部署准备；因此未创建账户版服务或持久盘。已存在的免费 `ideal-life-friends` 服务继续运行旧版邀请码应用。价格与持久盘限制以 [Render 价格](https://render.com/pricing)及[持久盘文档](https://render.com/docs/disks)为准。

Google Cloud 两步验证已完成。经用户明确确认政策与客户端创建，已在 `My First Project`（`august-terminus-462412-e5`）创建“理想生活 · Ideal Life”的品牌资料及 `Ideal Life Local · 127.0.0.1:4183` Web 客户端。应用保持外部测试模式，当前 Google 账户已加入测试用户名单；尚未发布为公开应用。

本地客户端使用 `http://127.0.0.1:4183/api/account/google/callback`，仅请求 `openid email profile`，控制台登记的范围也是邮箱、基本资料与 OpenID。Google 负责基本身份验证，不读取 Gmail 邮件。客户端密钥仅存本机忽略版本控制的 `.env.local`，文件权限为 600；未写入代码包或聊天。未来部署时只填入 Render 服务端环境变量。生产回调须使用实际部署网站来源，加 `/api/account/google/callback`，不登记占位域名。

真实本地验证已完成：从页面 Google 登录按钮完成授权并自动创建账户；语言从中文切换英文产生版本 3，重启服务后仍保留登录和该版本；恢复中文产生版本 4，并出现在同步历史中；退出后返回登录页，重新登录同一账户仍保留中文与原记录。仅修改并恢复语言偏好，没有导入旧本地内容，也没有调用付费 AI。已有本地记录可在账户设置中主动选择“导入以前的本地记录”。这些结果证明本机服务中的账户保存正常，不代表云端已部署或跨设备同步已验证。

本地可执行 `node scripts/check-production.mjs` 验证生产包启动、Google 配置必需检查、HTTPS 回调、Secure Cookie、PKCE、匿名账户读取拒绝和服务端包不公开。检查使用临时数据和假客户端，不向 Google 或 AI 发请求。此检查通过不代表已完成真实 Google 登录。

## 接口与安全行为

- `GET /api/account/session`：返回 `{configured,user,csrfToken?}`，未登录时 `user=null`。
- `GET /api/account/google`：开始 Google 授权；回调为 `/api/account/google/callback`。失败重定向到 `/?authError=...`。
- `POST /api/account/logout`：撤销当前服务端会话并清除 Cookie。
- `GET /api/account/data`：返回 `{revision,snapshot,updatedAt}`；新账户版本为 `0`，快照为 `null`。
- `PUT /api/account/data`：提交 `{baseRevision,snapshot}`；同步成功增加版本号。快照为所有业务表的完整 JSON，图片 Blob 由前端转为 Base64。单次请求上限为 100 MiB，包含 Base64 膨胀后的大小。
- 版本不匹配时返回 HTTP `409` 和 `{code:"revision_conflict",revision,updatedAt}`。客户端应提示冲突、保留本地修改，再明确选择重新加载或同步；服务器不会静默覆盖新版本。
- `GET /api/account/history`：按时间倒序返回最近 100 个版本摘要以及 `nextBefore` 游标；通过 `?beforeRevision=<nextBefore>` 读取更早记录。服务端保留所有版本摘要，包含时间、变更表与记录数；完整快照只保留最新版本，并非可回滚的历史备份。

所有账户写操作要求当前会话的 `X-CSRF-Token`，且 `Origin` 必须与 `LIFE_PUBLIC_URL` 完全一致。配置 Google 登录后，AI 请求、AI 结果查询和确认操作也要求登录，且按账户隔离；AI 写操作使用相同 CSRF 验证。未配置 Google 时保留原本的本地 AI 功能。

登录使用授权码、一次性 `state`、10 分钟有效的状态 Cookie 和 PKCE。Google 身份信息由服务端使用授权码换取的访问令牌直接查询，要求已验证邮箱；不接受浏览器提供的身份声明。访问令牌不会持久化。会话为 30 天、随机不透明 Cookie，启用 `HttpOnly` 和 `SameSite=Lax`；HTTPS 下额外启用 `Secure`。磁盘仅保存会话令牌的哈希。退出登录撤销当前会话；账户数据继续保留。

## 验证范围

自动测试模拟 Google 的令牌及用户信息响应，覆盖状态绑定与重放拒绝、过期状态、未验证身份、会话持久化、CSRF、账户隔离、版本冲突、修改历史、退出登录以及 AI 任务隔离。本机 4183 已完成真实 Google 登录及记录持久化验证；生产部署、线上回调与跨设备同步仍待部署后验证。

实现依据：[Google OAuth 2.0 Web Server 文档](https://developers.google.com/identity/protocols/oauth2/web-server)及 [Google OpenID Connect 文档](https://developers.google.com/identity/openid-connect/openid-connect)。
