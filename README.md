# 随阅（Reading Randomizer）

一款 macOS 优先的本地桌面阅读器：从自选网站中轮换文章，提取干净正文，支持划词翻译，并把真正读完的文章沉淀到可搜索的知识库。

## 主要能力

- 从 Chrome 书签或手动添加的网站建立阅读来源库。
- 通过 RSS、站点地图、网页发现和受控浏览器回退寻找文章。
- 在带内容清洗的阅读模式中阅读，字号和版心设置会本地保存。
- 完成有效阅读后，将文章原文、阅读进度和元数据保存到本地 SQLite 知识库。
- 可选使用 Groq 生成中文主旨、要点、分类和标签。
- 可选启用远程划词翻译；默认关闭，启用前会显示数据去向说明。
- 提供站点健康、缓存使用、运行错误和提取质量诊断。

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

Intel Mac 用文件名中的 `x64`。`dist:mac` 用系统工具构建 DMG 和 ZIP，包里有标准的「应用程序」拖放入口。`ci.yml` 在提交和拉取请求中构建实际应用并从临时资料目录启动；`build-macos.yml` 仅手动验证安装格式，不上传安装文件。公开发行前仍要完成 Developer ID 签名、Apple 公证、干净 Mac 安装及升级验证。本版本不会联网检查更新，也不提供自动安装更新。见[发布验收说明](docs/MAC_RELEASE_READINESS.md)。

## 数据与隐私

阅读记录、文章缓存、来源配置、翻译缓存、运行诊断和知识库都保存在 Electron 的 `userData` 目录，不会提交到 Git。Groq 密钥使用 macOS 安全存储加密后再落盘；也可以只通过 `GROQ_API_KEY` 环境变量提供。

只有在用户主动配置或启用相应功能时，文章内容或选中文本才会发送给第三方服务。完整说明见 [docs/PRIVACY.md](docs/PRIVACY.md)。

## 架构边界

```text
Renderer（本地 CSP 页面）
  -> sandboxed preload / readerApi
  -> 带来源校验和参数校验的 IPC
  -> ArticlePrefetcher / ArticlePipeline
  -> RequestGovernor / BrowserExtractionController
  -> HTML sanitizer
  -> JSON stores / SQLite knowledge database
```

网络请求、隐藏浏览器生命周期、文章内容渲染和本地持久化都有单独边界。维护与发布细节见 [docs/RELEASE_HARDENING_HANDOFF.md](docs/RELEASE_HARDENING_HANDOFF.md)。

## Chrome 书签

应用只会在用户点击导入时读取 Chrome 的 `Bookmarks` JSON；不会修改或持续监控书签。导入后，来源列表作为应用自己的本地数据维护。

### 已读文章的离线重读

知识库支持按标题、来源、标签和正文查找。结果中的「正文」提示展示匹配附近的文字；打开「阅读本地全文」直接跳至匹配处。在正文里可按 ⌘F（或 Ctrl+F）查字，用 Enter/Shift+Enter 或箭头切换。第一次 Esc 回到查找前的位置，再按 Esc 回知识库并保留列表筛选。没有存下正文的记录仍可前往原网站。无需配置 AI 密钥。

本地回归与桌面验收见 [离线重读设计与验证](docs/LOCAL_REREADING.md)。

重读时关闭窗口，知识库里的「接着读」会回到上次读到的文字位置；缩放窗口后的换行不影响位置。临时查找和从头读不会抹掉上次的进度。只有选择「从此处读」或正常阅读滚动，才会更新续读位置。见[可恢复的离线重读](docs/REREADING_CONTINUATION.md)。

### 不设置来源，先读一篇

首启可以离线试读，也可以把自己的正文粘贴进来。预览不会写入知识库；只有点击「收进知识库」才创建可搜索、可离线重读的副本。可选的出处链接只作为引用信息，不会验证或抓取。手动收录不算已完成阅读，也不进入 AI 分析；可在该文章详情移除本地副本。Chrome 书签仅在点「导入 Chrome 书签」后读取。

这轮的[产品方向、放大假设和验收门槛](docs/PRODUCT_DIRECTION.md)不是市场预测，也未开启收费。

### 正文备份

知识库右上角的「正文备份」把本地全文、标题、出处和重读位置保存成一个 JSON 文件。新安装可以点「恢复备份…」；先看预览，再决定是否添加。恢复不会覆盖相同的已有文章，不查链、不上传，也不会开启 AI 分析。文件本身未加密，不含应用密钥、设置、阅读历史或稍后读清单。范围和验证见[把保存的文章带走](docs/PORTABLE_LIBRARY.md)。

### 稍后读：留一个链接，再回来接着读

在「稍后读」粘贴链接，或按 ⌘⇧L。保存时不读取网页，第一次点开才取原文。能留下本地正文的条目会显示「可离线」，下次可回到上次的位置。想长期保留这一版，可以在正文中点「收进知识库」。之后正文备份也会带上它。打不开时仍保留条目，可以重试或自己用浏览器打开。与「今日一篇」独立，不自动计入完读或进入 AI 分析。见[自己的阅读清单](docs/INTENTIONAL_READING_QUEUE.md)。

### 阅读时查一句，查完回原处

试读、今日一篇、稍后读与知识库的正文使用同一套查找，断网也能查本机已有的文章。查找不是完读。主阅读顶栏的「版式」可统一设置纸色、字号、版心。见[正文查找、原处返回与阅读排版](docs/DOCUMENT_LOOKUP.md)。
