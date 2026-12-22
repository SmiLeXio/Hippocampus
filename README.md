# Hippocampus · 海马体

个人私密信息库 —— 把所有关于你的信息收进一只加密的"海马体"：基本信息、身体与健康、资产钱包、社会关系、证件保险……用一个 3D 小人记住你的身高体重，用一只皮革钱包装下你的资产，用一张关系图谱把散落的信息连起来，还可以直接跟 AI 说一句话把信息录进来。

技术栈：**Go 1.27 + MyGo 1.0**（桌面 / 手机外壳） + **React 19 + TypeScript + Vite**（界面） + **Three.js / d3-force**（3D 人物、关系图谱）。

## 已实现的功能

- **加密保险库**（`internal/vault`）
  - 主密码 → argon2id → KEK → 包裹 DEK（数据密钥）与 HSK（高敏感密钥）
  - 字段级 AES-256-GCM 加密；`highly_sensitive` 字段用独立密钥，查看 / 写入前必须再次输入主密码（有 120 秒有效期）
  - 敏感字段在接口层永远只返回马赛克占位符 `••••••`，真实值由 `Data.Reveal` 单独解密并按需自动隐藏（25 秒）
  - 120 位恢复码可在忘记主密码时重置（重置后旧恢复码失效）
  - 空闲自动锁定（默认 5 分钟）、切到后台立即锁定、剪贴板 N 秒后清空、15 小时修改历史可回滚
  - 加密备份 `.hbackup` 导出 / 导入；明文 JSON 导出需二次验证 + 密码
  - 附件（证件扫描件等）单独加密存放，单文件上限 20 MB
- **字段字典**：原 `personal-data-dictionary.json` 的 13 个类别 140 个字段（`internal/dict/`），并扩展了 密码保险箱 / 到期提醒 / 证件附件 三个类别，共 185 个字段；支持自定义字段与自定义类别
- **15 个模块页面**：总览、13 个类别 + 两个特殊展示页
  - 身体与健康：**2D 分层角色 +「2 渲染 3」**（`src/modules/Character2D.tsx`）——用分层透明立绘（`src/assets/character/`）做 CSS 3D 透视倾斜、头发/眼镜/外套多层视差、跟随指针的高光、底座光环与漂浮微粒；5 套服装可换（开衫日常 / 卫衣休闲 / 正装 / 冬装 / 夏日，`OUTFITS` + `localStorage["hippo.outfit"]`）；身高 / 体重 / 体脂驱动比例，BMI 刻度尺、体脂条
  - 资产：皮革拟物钱包，现金 = 钞票叠、存款 = 金属卡、股票 = 行情卡、房产 = 钥匙卡……金额默认遮罩，点"显示金额"揭示
  - 关系图谱：d3-force 力导向图，人物 / 设备 / 保单 / 账号 / 宠物 / 地点与 15 个类别互联，可拖拽、缩放、筛选、搜索
  - 密码保险箱：凭证卡片，密码默认遮罩、可复制、可查看；到期提醒时间线；证件附件上传 / 下载 / 删除
- **AI 录入**（`internal/ai` + 右侧抽屉）
  - 支持 DeepSeek、OpenAI Chat Completions、OpenAI Responses、Anthropic、Gemini、任意 OpenAI 兼容端点
  - 发送前把 sensitive / highly_sensitive 字段替换为占位符 `«F:id»`，模型看不到真实值
  - 模型返回结构化更新 → 界面展示 diff 卡片 → 用户勾选确认后才写入（记为 AI 写入，可回滚）
  - 对话记录本地加密保存
- **网页版**：同一套前端 + 一个 Go HTTP 服务（JSON-RPC `/api/call`），可部署到自己的服务器
- **外观**：无边框窗口 + 自绘顶栏（顶栏/品牌区可拖动窗口，右侧窗口按钮调用 MyGo 的窗口控制）；深色背景 `#1a1a1e`，浅色主题侧边栏/顶栏 `#f6f6f6`、内容区 `#ffffff`

## 目录结构

```
main.go                 应用入口：绑定服务、开窗口；-web 参数进入网页服务模式
services.go             绑定给前端的服务：Vault / Data / AI / AppInfo（含 AI 提示词与脱敏）
web.go                  网页版模式：静态文件 + /api/call JSON-RPC
internal/dict/          字段字典（含 personal-data-dictionary.json）
internal/secure/        argon2id、AES-256-GCM、恢复码
internal/vault/         加密保险库、历史、备份、附件（含单测）
internal/ai/            多提供商 LLM 适配器 + JSON 提取
cmd/seed/               开发用：给空保险库灌演示数据
src/                    前端（React + TS）
  store.tsx             全局状态：解锁状态、字段、揭示、重新验证、自动锁定
  lib/                  api（错误映射 / 下载 / 剪贴板）、格式化、条目模板、图标、主题
  components/           MaskedValue、FieldEditor、ReauthModal、AIDrawer、SearchOverlay、ui
  layout/               Shell（侧边栏 + 顶栏 + 路由）
  pages/                SetupScreen、LockScreen、Dashboard、CategoryPage、HealthPage、WalletPage、GraphPage、SettingsPage、HistoryPage
  modules/              Character2D（2.5D 分层角色）、Figure3D + character/（上一版 3D 程序化角色，保留备用）、graphData（建图）、useCountUp
  assets/character/     2.5D 角色运行时素材（分层 webp，941×1672）
  components/WindowControls.tsx  无边框窗口的自定义最小化 / 最大化 / 关闭按钮
```

## 开发

```sh
export PATH="/e/tools/go/bin:/e/go/bin:$PATH" GOPATH=/e/go GOMODCACHE=/e/go/pkg/mod
bun install
bun run dev            # 桌面开发版（热更新）
bun run typecheck      # 前端类型检查
go test ./...          # 后端单测
mygo generate          # 改了 Go 绑定后重新生成 src/mygo.ts
```

数据目录（Windows）：`%AppData%\Hippocampus\`（`vault.dat` + `attachments/`）。网页版模式默认 `~/.hippocampus`，可用 `-data` 指定。

### 构建

```sh
bun run build                    # 桌面版 → build/windows-amd64/Hippocampus.exe + 安装包
bun run build:webapp             # 网页版前端（mygo-runtime 被替换为 HTTP RPC 垫片）→ dist/
go build -o Hippocampus.exe .    # 配合 dist/ 部署网页版
Hippocampus.exe -web 127.0.0.1:8787 -dist ./dist -data /var/lib/hippocampus
```

跨平台：`bun run build -- -platform darwin/universal,windows/amd64,linux/amd64`（iOS 需要在 macOS 上构建，v1 暂未上 iOS）。

### 开发者工具

```sh
go run ./cmd/seed -pw '<主密码>'                     # 灌演示数据
go run ./cmd/seed -pw '<主密码>' -autolock 60        # 仅把自动锁定临时改为 60 分钟
```

## 安全说明

- 所有加密都在本机完成；没有任何服务器依赖（AI 是用户自己填的 API Key 直连）。
- 主密码不落盘；忘记主密码只能用恢复码重置。恢复码只在创建 / 改密 / 重置时显示一次。
- 敏感字段的明文只在用户点"眼睛"后通过单独的 RPC 解密到界面内存，25 秒后自动消失；界面里的马赛克是"随机占位字符 + 模糊遮罩"，即使截图逆向也拿不到原文。
