# 开发指南

日常开发只需修改并提交 [src](./src) 中的源码。推送到 `main` 后，GitHub Actions 会自动构建、测试并更新根目录的 [immersive-translate.user.js](./immersive-translate.user.js)。请将生成文件留给工作流提交，避免未经测试的改动直接进入油猴安装链接。

## 自动构建与发布

[查看运行记录](https://github.com/xq-meng/immersive-translate.js/actions/workflows/userscript.yml) · [查看工作流](./.github/workflows/userscript.yml)

| 触发方式 | 构建和测试 | 更新安装文件 |
| --- | --- | --- |
| 向 `main` 提交或更新拉取请求 | 自动运行 | 仅提供测试通过的构建产物供下载 |
| 推送或合并到 `main` | 自动运行 | 全部通过后，机器人仅提交有变化的安装文件 |
| 在 Actions 页面选择 Run workflow | 手动运行 | 仅选择 `main` 时可以写回 |

工作流先运行 `npm ci`、`npm run build` 和 `npm test`，同时覆盖构建一致性、单元测试和 Chromium 浏览器测试。发布任务直接使用通过测试的文件。测试失败时保留上一次的安装文件。若 `main` 在测试期间有了新提交，旧任务会跳过发布，由新任务处理。

**发布新版时**，在 [src/userscript.meta](./src/userscript.meta) 递增 `@version`，保留文件名、`@namespace` 和更新地址。工作流按源码中的版本号构建。只改代码、沿用原版本号时，安装文件仍会更新，已安装的油猴脚本可能检测不到新版。

```sh
git add -- src
git commit -m "更新翻译规则"
git push origin main
```

发布成功后，运行 `git pull --ff-only` 同步机器人的提交。若本地构建过脚本，先确认安装文件里没有需要保留的手动改动，再用 `git restore -- immersive-translate.user.js` 清理本地生成结果。需要打版本标签时，选择包含新安装文件的提交。

## 本地开发

本地验证可使用与工作流相同的 Node.js 24 和 npm。在仓库根目录运行以下命令。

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
| 声明式网站适配 | [sites/index.js](./src/content/sites/index.js)、[openreview.js](./src/content/sites/openreview.js)、[arxiv.js](./src/content/sites/arxiv.js)、[github.js](./src/content/sites/github.js)、[gitlab.js](./src/content/sites/gitlab.js)、[stitch.js](./src/content/sites/stitch.js) |
| 内嵌正文识别、文档和外层菜单的通信 | [content/frames.js](./src/content/frames.js)、[frames.js](./src/frames.js) |
| 段落提取、跳过元素、占位符和译文样式 | [structure.js](./src/content/structure.js)、[blocks.js](./src/content/blocks.js)、[render.js](./src/content/render.js) |
| 批次大小、并发、去重和补译 | [queue.js](./src/translation/queue.js) |
| 译文缓存和缓存设置 | [translation/cache.js](./src/translation/cache.js)、[settings/cache.js](./src/settings/cache.js) |
| 网络请求、流式解析和服务协议 | [request.js](./src/translation/request.js)、[stream.js](./src/translation/stream.js)、[google.js](./src/translation/google.js)、[openai.js](./src/translation/openai.js) |
| 顶部进度条和当前网站状态 | [progress.js](./src/progress.js) |
| 设置页布局、各面板及样式 | [view.js](./src/settings/view.js)、[service.js](./src/settings/service.js)、[reading.js](./src/settings/reading.js)、[automation.js](./src/settings/automation.js)、[settings.css](./src/settings/settings.css) |

### 维护网站规则

规则随脚本打包，由仓库统一维护。新增站点时，在 `src/content/sites/` 下添加一个文件，并在 `index.js` 的 `sites` 数组中注册。一个站点可以按路径配置多类页面。

```js
export const example = {
  hosts: ['papers.example.org'],
  pages: [
    {path:/^\/paper\//, include:'h1, .abstract, .paper-body', exclude:'.authors, .references'},
    {path:/^\/$/, exclude:'.venue-directory'},
  ],
};
```

| 字段 | 匹配方式 |
| --- | --- |
| `hosts` | 精确匹配主机名，支持的子域名需分别列出 |
| `meta` | 可选的页面头部选择器。主机名未匹配时，可通过产品标记识别自建实例。规则和测试样例中避免记录私有域名和仓库路径 |
| `path` | 对 `location.pathname` 匹配，第一条命中的规则生效。未命中时沿用通用正文和评论识别 |
| `include` | 可选的正文根元素选择器。指定后只读取这些区域及其下的段落。没有匹配项时等待动态加载，避免将侧栏或加载提示作为正文。可直接选中承载完整段落的 `span` |
| `exclude` | 跳过匹配元素、子树和段落内的标签。只配置排除项时，保留通用识别 |
| `field` | 根据同级字段名过滤内容。用 `value` 指定内容容器、`label` 指定同级标签、`ignore` 正则匹配标签文本。详见 OpenReview 示例 |
| `watchStyle` | 仅对通过行内样式切换可见段落的页面开启，如 arXiv 搜索摘要 |

优先选择稳定的语义类名和结构，避开构建生成的随机类名。正则表达式不要使用带状态的 `g` 或 `y` 标记。通用的表单、导航、隐藏元素和可编辑内容过滤继续生效。涉及帖子 ID 等动态关联的逻辑可参考 Reddit 的专用实现。

内嵌文档需要脚本在内外两层运行，请保留元数据中省略 `@noframes` 的做法。外层只选择一个足够大、可见且未被遮盖的 iframe，内层负责验证正文。网页消息仅用于通知加载和交换随机识别码。文档的私有 ID、命令和进度摘要通过油猴的两个固定存储键传递。正文、译文、网址和 API 配置不经这两个键传递。只有外层注册菜单，内外层的语言和域名排除规则都应生效。相关测试用例见 `framePage`。

在 `tests/browser.mjs` 中用虚构文本复现网页结构，同时断言翻译请求中应该出现和应该跳过的文字。覆盖展开、收起、站内跳转或延迟加载等相关操作。OpenReview 可参考 [ForumNote](https://github.com/openreview/openreview-web/blob/0a5580a786ac8e8d5dbaa9331f042a133636f062/components/forum/ForumNote.js)、[ForumReply](https://github.com/openreview/openreview-web/blob/0a5580a786ac8e8d5dbaa9331f042a133636f062/components/forum/ForumReply.js) 和 [NoteContent](https://github.com/openreview/openreview-web/blob/0a5580a786ac8e8d5dbaa9331f042a133636f062/components/NoteContent.js)。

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

### 维护翻译缓存

队列先查整段缓存，未命中时才分段入队。只有全部片段成功并通过占位符检查后，才会保存完整译文。内存最多保留 400 条。持久化使用油猴存储的 32 个分区，每个分区最多 96 条、序列化后最多 24,000 个 UTF-16 码元。分区只保存 SHA-256 指纹、写入时间和译文。清空操作更换缓存标识，使清空前的在途请求无法写回。

新增会影响译文的配置时，请将其纳入缓存标识，并为跨配置复用和过期处理补充测试。保持原文、密钥和译文远离网站的 localStorage、IndexedDB 和设置页消息。

新增规则时可参考 [单元测试](./tests/unit)。涉及网页结构或跨标签页同步时，在 [浏览器测试](./tests/browser.mjs) 中加入能复现问题的精简网页，并同时验证应译和应跳过的内容。

如修改了调度逻辑，可用 `npm run benchmark -- old.user.js immersive-translate.user.js` 对照两个本地版本。
