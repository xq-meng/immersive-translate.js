# 开发指南

修改 [src](./src) 中的源码，运行 `npm run build` 生成根目录的 [immersive-translate.user.js](./immersive-translate.user.js)。油猴从 GitHub 直接安装这个文件。手动对它所做的修改会在下次构建时被覆盖。

## 本地开发

建议使用 Node.js 22 或更高版本和 npm。在仓库根目录运行以下命令。

```sh
npm ci
npm run test:unit
npm run build
npx playwright-core install chromium
npm test
```

已有可用的 Chromium 系浏览器时，可以跳过下载，设置环境变量 `BROWSER_PATH` 指向浏览器可执行文件。单元测试无需浏览器。浏览器测试使用本地页面和模拟翻译接口，无需 API Key。

| 命令 | 适用场景 |
| --- | --- |
| `npm run test:unit` | 直接测试源码中的规则、调度和解析逻辑 |
| `npm run build` | 源码或元数据修改后，重新生成单文件脚本 |
| `npm run check` | 在内存中重新构建，检查语法及安装文件是否与源码一致，保留磁盘上的文件 |
| `npm run test:browser` | 在浏览器中运行已生成的脚本，验证网页和设置页交互 |
| `npm test` | 依次执行一致性检查、单元测试和浏览器测试 |
| `npm run benchmark` | 用 100 段模拟样文检查请求次数、耗时和段落对应关系 |

## 从哪里开始改

[main.js](./src/main.js) 接收菜单、快捷键和设置变更。每次开启翻译都会创建一个 [Reading](./src/reading.js) 实例，负责跟踪正文和邻近视口的段落。每个实例拥有一个翻译队列和一个取消信号。恢复原文时，脚本断开网页监听、取消待处理请求并移除译文。

| 想改的部分 | 主要文件 |
| --- | --- |
| 自动翻译条件、语言和域名归一化、最短词数 | [rules.js](./src/rules.js) |
| 默认值、存储和旧设置迁移 | [preferences.js](./src/preferences.js)、[options.js](./src/options.js) |
| 主体区域、通用评论和站点特殊规则 | [regions.js](./src/content/regions.js)、[discussions.js](./src/content/discussions.js)、[reddit.js](./src/content/reddit.js) |
| 段落提取、跳过元素、占位符和译文样式 | [structure.js](./src/content/structure.js)、[blocks.js](./src/content/blocks.js)、[render.js](./src/content/render.js) |
| 批次大小、并发、去重、补译和缓存 | [queue.js](./src/translation/queue.js) |
| 网络请求、流式解析和服务协议 | [request.js](./src/translation/request.js)、[stream.js](./src/translation/stream.js)、[google.js](./src/translation/google.js)、[openai.js](./src/translation/openai.js) |
| 顶部进度条和当前网站状态 | [progress.js](./src/progress.js) |
| 设置页布局、各面板及样式 | [view.js](./src/settings/view.js)、[service.js](./src/settings/service.js)、[reading.js](./src/settings/reading.js)、[automation.js](./src/settings/automation.js)、[settings.css](./src/settings/settings.css) |

### 添加设置

1. 在 `preferences.js` 声明默认值、校验和存储逻辑。枚举选项放在 `options.js`。
2. 在 [bridge.js](./src/settings/bridge.js) 的 `sync()` 中发送展示所需的字段。在对应面板用 `send()` 通知修改，用 `update()` 同步其他设置页的修改。
3. 在 `main.js` 的 `actions.changed()` 中应用变更。例如字体变更只需重绘，词数变更需要重新筛选。

[构建脚本](./scripts/build.mjs) 单独打包设置页，再把它和 CSS 嵌入油猴脚本。设置页运行在独立标签页，通过 `BroadcastChannel` 通信。油猴权限和存储访问留在原网页脚本中，已保存的密钥只向界面提供 `hasKey` 状态。

### 添加翻译服务

参考 [Google 实现](./src/translation/google.js)。每种服务提供以下字段和方法。

| 接口 | 约定 |
| --- | --- |
| `id` | 用于区分缓存，包含影响译文的服务、端点或模型信息，避免包含密钥 |
| `limit`、`overhead` | 单批字符预算和每段额外开销。当前长段按 1,800 个字符切分，接入更小预算时也要调整切分上限 |
| `single(text)` | 返回该段是否需要单独发送 |
| `translate(texts, {lang, signal, mark, accept})` | 异步提交一批原文。传递取消信号，发出请求时调用 `mark('sent')`，收到流式正文时调用 `mark('receiving')` |
| `accept(id, text)` | 每得到一段完整译文就调用。编号从 **1** 开始，对应输入顺序，允许乱序返回 |

队列负责校验占位符、缓存译文、合并遗漏段落并补译一次。适配器应在本批处理完毕后结束 Promise，避免自行重复补译。完成适配后，在 `main.js` 选择服务，并同步更新服务面板、桥接层的服务校验、存储和本站自动翻译设置。

新增规则时可参考 [单元测试](./tests/unit)。涉及网页结构或跨标签页同步时，在 [浏览器测试](./tests/browser.mjs) 中加入能复现问题的精简网页，并同时验证应译和应跳过的内容。

## 发布

1. 递增 [src/userscript.meta](./src/userscript.meta) 的 `@version`，保留脚本文件名、`@namespace` 和更新地址。
2. 运行 `npm run build` 和 `npm test`。如修改了调度逻辑，可用 `npm run benchmark -- old.user.js immersive-translate.user.js` 对照两个本地版本。
3. 一并提交源码、测试和生成的 `immersive-translate.user.js`，推送到 `main` 并添加对应的版本标签。检查 [安装链接](https://raw.githubusercontent.com/xq-meng/immersive-translate.js/main/immersive-translate.user.js) 中的版本号。
