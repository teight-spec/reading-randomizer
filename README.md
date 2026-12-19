# 随阅（Reading Randomizer）

[![License: MIT](https://img.shields.io/badge/License-MIT-2f6f4f?style=flat-square)](LICENSE)
[![CI](https://github.com/teight-spec/reading-randomizer/actions/workflows/ci.yml/badge.svg)](https://github.com/teight-spec/reading-randomizer/actions/workflows/ci.yml)

**macOS 优先的本地桌面阅读器**：从自选网站轮换文章，提取干净正文，支持离线朗读、摘录卡片、每日回顾，并把读完或手动留下的文章沉淀为可离线重读的本地知识库。

- **状态**：源码可用，已做本地打包验证；暂无面向公众分发的 Developer ID 签名 / 公证安装包。
- **许可证**：[MIT](LICENSE) 覆盖原创代码；第三方依赖保留各自许可。
- **隐私**：默认在本机处理；可选远程翻译 / Groq 摘要默认关闭，启用前明示数据去向。

## 界面截图

| 阅读界面 | 资料库 |
| --- | --- |
| ![随阅阅读界面：左侧导航与来源列表，顶部显示期号与阅读进度，右上角是「下一篇」主按钮](design-demos/implemented-ui.png) | ![随阅资料库：按分类管理来源，支持搜索与文章入口](design-demos/implemented-library-ui.png) |

*仓库 `design-demos/` 中留存的界面截图（macOS）；图中文章与来源只用于展示界面，不随仓库分发。设计方向与迭代过程见 [design-demos/UI_DIRECTION_NOTES.md](design-demos/UI_DIRECTION_NOTES.md)。*

![随阅本地阅读管线示意](docs/assets/architecture.svg)

*示意图：展示主要边界与数据流，不是界面截图。*

## 30 秒入口

- **直接体验**：`npm ci && npm run dev`（macOS + Node.js 24 LTS；启动后无需配置来源就能离线试读或粘贴正文）
- **验证改动**：`npm run verify`
- **看它怎么守住隐私边界**：[docs/PRIVACY.md](docs/PRIVACY.md) · [docs/REQUEST_GOVERNANCE_AND_SITE_STRATEGY.md](docs/REQUEST_GOVERNANCE_AND_SITE_STRATEGY.md)
- **看离线重读设计**：[docs/LOCAL_REREADING.md](docs/LOCAL_REREADING.md) · [docs/REREADING_CONTINUATION.md](docs/REREADING_CONTINUATION.md)

---

## 主要能力

- **零配置首启与来源轮换**：首启即可离线试读或粘贴正文；也可从 Chrome 书签或手动添加的网站建立来源库，通过 RSS、站点地图、网页发现和受控浏览器回退寻找文章。
- **沉浸阅读与排版控制**：提供带内容清洗的阅读模式，支持素纸 / 暖羊皮 / 暮色 / 墨夜四种纸色主题、字号与版心持久化、专注模式（快捷键 `F`）以及跨视图文内查找（`⌘F`）与原处返回。
- **本地语音朗读**：纯本机离线语音伴读，支持逐段高亮、上一段 / 下一段跳转和语速调节，不会把正文发送至远程语音服务。
- **划线批注与摘录卡片**：可在正文中划线留注，或将金句与阅读统计渲染为宣纸 / 深夜 / 杂志 / 晨雾四种风格的 PNG 卡片，支持保存图片、复制图片或复制 Markdown 引文。
- **每日回顾与阅读统计**：完全基于本地数据驱动间隔重复复习（记住 / 再提醒），提供连续阅读天数、近 30 天热力图、常读来源分布与阅读人格统计。
- **稍后读、离线重读与正文备份**：支持独立稍后读清单（`⌘⇧L` 留链接，点开后留存离线副本）、本地 SQLite 知识库全文搜索与续读位置恢复，以及单文件 JSON 正文备份与恢复。
- **可选远程能力（默认关闭）**：可选启用远程划词翻译（启用前明示数据去向）或配置 Groq API 密钥生成中文主旨、要点、分类和标签，并提供站点健康、缓存使用与运行诊断报告。

## 核心阅读体验

### 不设置来源，先读一篇

首启可以离线试读，也可以把自己的正文粘贴进来。预览不会写入知识库；只有点击「收进知识库」才创建可搜索、可离线重读的副本。可选的出处链接只作为引用信息，不会验证或抓取。手动收录不算已完成阅读，也不进入 AI 分析；可在该文章详情移除本地副本。

### 稍后读：留一个链接，再回来接着读

在「稍后读」粘贴链接，或按 `⌘⇧L`。保存时不读取网页，第一次点开才取原文。能留下本地正文的条目会显示「可离线」，下次可回到上次的位置。想长期保留这一版，可以在正文中点「收进知识库」，之后正文备份也会带上它。打不开时仍保留条目，可以重试或在浏览器打开。与「今日一篇」独立，不自动计入完读或进入 AI 分析。

### 已读文章的离线重读

知识库支持按标题、来源、标签和正文查找。结果中的「正文」提示展示匹配附近的文字；打开「阅读本地全文」直接跳至匹配处。重读时关闭窗口，知识库里的「接着读」会回到上次读到的文字位置，缩放窗口后的换行不影响位置；临时查找和从头读不会抹掉上次的进度，只有选择「从此处读」或正常阅读滚动才会更新续读位置。没有存下正文的记录仍可前往原网站，无需配置 AI 密钥。

### 阅读时查一句，查完回原处

试读、今日一篇、稍后读与知识库的正文使用同一套查找，断网也能查本机已有的文章。按 `⌘F`（或 `Ctrl+F`）查字，用 `Enter` / `Shift+Enter` 或箭头切换；第一次 `Esc` 回到查找前的位置，再按 `Esc` 回到知识库并保留列表筛选。查找不是完读。主阅读顶栏的「版式」可统一设置纸色、字号与版心。

### 正文备份

知识库右上角的「正文备份」把本地全文、标题、出处和重读位置保存成一个 JSON 文件。新安装可以点「恢复备份…」，先看预览再决定是否添加。恢复不会覆盖相同的已有文章，不查链、不上传，也不会开启 AI 分析。文件本身未加密，不含划线、批注、应用密钥、设置、阅读历史或稍后读清单。这不是整库迁移。

## 从源码开发

建议使用 macOS 和 Node.js 24 LTS（与 CI 一致）。

```bash
npm ci
npm run dev
```

验证改动：

```bash
npm run verify
npm audit
```

查看本机运行健康报告：

```bash
npm run health:runtime
```

## macOS 安装与发布状态

**目前没有可向公众分发的签名、公证安装包。** 下列命令给维护者验证，生成本地签名的 macOS `.app`，不是公开下载。打开验证过的 `.app` 本身不需要 Node 或 npm；Node 只用于构建和运行测试。不要关闭 Gatekeeper。

```bash
npm ci
npm run pack:mac
npm run test:packaged-macos
```

安装格式验收（按本机 CPU 架构构建）：

```bash
npm run dist:mac
npm run test:packaged-macos -- dist/reading-randomizer-0.1.0-arm64.dmg
```

Intel Mac 用文件名中的 `x64`。`dist:mac` 用系统工具构建 DMG 和 ZIP，包里有标准的「应用程序」拖放入口。`ci.yml` 在提交和拉取请求中构建实际应用并从临时资料目录启动；`build-macos.yml` 仅手动验证安装格式，不上传安装文件。公开发行前仍要完成 Developer ID 签名、Apple 公证、干净 Mac 安装及升级验证。本版本不会联网检查更新，也不提供自动安装更新。

## 数据、隐私与 Chrome 书签

- **本地数据**：阅读记录、文章缓存、来源配置、翻译缓存、复习状态、运行诊断和知识库都保存在 Electron 的 `userData` 目录，不会提交到 Git。
- **凭据加密**：Groq 密钥使用 macOS 安全存储加密后再落盘，也可以只通过 `GROQ_API_KEY` 环境变量提供。
- **Chrome 书签**：应用只会在用户主动点击「导入 Chrome 书签」时读取 Chrome 的 `Bookmarks` JSON，不会修改或持续监控书签；导入后作为应用自己的本地数据维护。
- **外部传输**：只有在用户主动配置或启用相应功能时，文章内容或选中文本才会发送给第三方服务。

## 架构边界

```text
Renderer（本地严格 CSP 页面）
  -> sandboxed preload / readerApi
  -> 带来源校验和参数校验的 IPC
  -> ArticlePrefetcher / ArticlePipeline / ReadingLoopService / ReadingInsightsService
  -> RequestGovernor / BrowserExtractionController
  -> HTML sanitizer
  -> JSON stores / SQLite knowledge database
```

网络请求、隐藏浏览器生命周期、文章内容渲染和本地持久化都有独立边界。

## 文档索引

| 主题 | 文档 |
| --- | --- |
| 隐私与外部数据边界 | [docs/PRIVACY.md](docs/PRIVACY.md) |
| macOS 发布准备与验收 | [docs/MAC_RELEASE_READINESS.md](docs/MAC_RELEASE_READINESS.md) |
| 发布加固与维护交接 | [docs/RELEASE_HARDENING_HANDOFF.md](docs/RELEASE_HARDENING_HANDOFF.md) |
| 离线重读设计与验证 | [docs/LOCAL_REREADING.md](docs/LOCAL_REREADING.md) |
| 可恢复的离线重读（续读位置） | [docs/REREADING_CONTINUATION.md](docs/REREADING_CONTINUATION.md) |
| 正文备份与便携知识库 | [docs/PORTABLE_LIBRARY.md](docs/PORTABLE_LIBRARY.md) |
| 稍后读与有意识阅读清单 | [docs/INTENTIONAL_READING_QUEUE.md](docs/INTENTIONAL_READING_QUEUE.md) |
| 正文查找、原处返回与阅读排版 | [docs/DOCUMENT_LOOKUP.md](docs/DOCUMENT_LOOKUP.md) |
| 产品方向与验收门槛 | [docs/PRODUCT_DIRECTION.md](docs/PRODUCT_DIRECTION.md) |
| 前端设计约定 | [docs/FRONTEND.md](docs/FRONTEND.md) |
| 请求治理与站点策略 | [docs/REQUEST_GOVERNANCE_AND_SITE_STRATEGY.md](docs/REQUEST_GOVERNANCE_AND_SITE_STRATEGY.md) |
| 技术方案总览 | [docs/TECHNICAL_PLAN.md](docs/TECHNICAL_PLAN.md) |

## 许可证

原创代码与文档以 [MIT](LICENSE) 发布（© 2026 teight-spec）；第三方依赖（Electron、Readability、Cheerio、jsdom 等）保留各自许可。
