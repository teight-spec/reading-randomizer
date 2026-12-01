# 随阅 macOS 发布验收

目标：从开发目录可运行，推进到能验证分发格式、能保留读者数据的 macOS 产品。可本地构建、可启动、公证和公开发行是三道不同的门。

## 为什么先做这三件事

1. **构建真实应用，而不是桌面快捷方式。** 原来的桌面启动器依赖源码路径和 Node；CI 只跑源码测试，打 `.app` 不等于能启动。一次使用链接式 `node_modules` 的基线打包成功退出，但 `app.asar` 漏掉了 `parse5` 等必需模块；普通目录由锁文件干净安装后没有该缺失。发行验收必须使用普通 `npm ci` 安装和实际打包二进制。
2. **换位置或重开，仍是同一个阅读空间。** 用户资料不能绑定到应用包的位置。重复打开不能启动第二个资料写入进程；正常关窗或退出前要提交字号、版心和纸色。坏掉的知识库不应被当成空白库，也不应只有一条开发者日志。
3. **失败也有下一步。** 联网发现失败时可直接回知识库，仍能搜索、阅读和收录本地内容。设置必须可通过键盘进入、退出及返回原控件。公开更新依赖签名与发布渠道；本轮不联网检查更新，不把本地签名包称为发行包。

## 硬门槛

| 升级路径 | 内部验收方法 |
| --- | --- |
| 真实应用和首次打开 | 用锁文件安装，不依赖桌面启动器。检查包标识、资源和代码签名，通过独立临时工作目录启动打包二进制，不给进程 Node 或 npm。空白资料正常进入随阅，允许离线使用。 |
| 正常退出、换路径、重新打开 | 合成资料收录后并发启动同一资料目录，再正常退出。将包移到新的安装位置后重启，检查文章和不同种类的偏好仍在。 |
| 键盘和错误恢复 | Tab 不进入设置背后的页面，Esc 关闭并恢复焦点；本地收录无需登录。模拟来源不可用，能返回本地知识库；遇到不可打开的 SQLite 不重置文件。 |
| 分发和更新 | 构建、测试和公开发布分开。开发者 ID 签名并公证前不对外提供安装下载，不关闭或绕过 Gatekeeper。发布更新前单独验签、断网及升级测试。 |

参考：[Apple Developer ID](https://developer.apple.com/developer-id/)、[Apple 公证文档](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)、[Electron 单实例 API](https://www.electronjs.org/docs/latest/api/app/#apprequestsingleinstancelockadditionaldata)、[Electron 更新 API](https://www.electronjs.org/docs/latest/api/auto-updater)。
