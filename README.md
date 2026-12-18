# 对读 · 网页双语翻译 (immersive-translate.js)

用一个 [Tampermonkey](https://www.tampermonkey.net/) 脚本在网页正文下方逐段显示译文。默认使用免密钥的 Google 翻译，目标语言是简体中文。也可以接入自己的 OpenAI 兼容服务，在面板里随时切换。

**[安装或更新对读](https://raw.githubusercontent.com/xq-meng/immersive-translate.js/main/duidu.user.js)** · [查看源码](./duidu.user.js)

![英文样文在开启对读后的实测截图](./preview.png)

## 安装与更新

1. 安装 Tampermonkey（篡改猴）。在较新的 Chromium 浏览器中，打开该扩展的详情页，开启「允许运行用户脚本」。具体位置见 [Tampermonkey 官方说明](https://www.tampermonkey.net/faq.php?q=Q209)。
2. 点击 [安装对读](https://raw.githubusercontent.com/xq-meng/immersive-translate.js/main/duidu.user.js)，在 Tampermonkey 弹出的页面中确认安装。如果只看到源码，可以复制全部内容，在 Tampermonkey 中添加新脚本，覆盖默认模板并保存。
3. 刷新一个普通英文网页，点击右下方的绿色按钮，选择「翻译正文」。使用 Google 翻译时，目标域名是 `translate.googleapis.com`。

从 v0.1.0 升级时，油猴可能提示新增网络权限。为了连接你填写的任意服务地址，脚本声明了 [`@connect *`](https://www.tampermonkey.net/documentation.php?locale=zh_CN&q=connect)。首次连接自定义接口时，核对弹窗中的目标 URL，选择「临时允许」或针对该域名的「总是允许」即可。无需允许全部域名。

安装后，Tampermonkey 会按你的更新设置检查 GitHub 上的版本。想立即更新时，可以在管理面板中检查更新，或再次打开上面的安装链接。早期手动复制的版本如果没有更新地址，请通过安装链接重新安装一次。

维护脚本时，保留文件名、`@name` 和 `@namespace`，递增 `duidu.user.js` 中的 `@version` 后推送到 `main`。安装和更新使用同一个链接，详见 [Tampermonkey 更新说明](https://www.tampermonkey.net/documentation.php?locale=zh_CN&q=update_url)。

## 配置 OpenAI 兼容服务

<details>
<summary>查看设置面板和本机测试示例</summary>

![使用临时本机服务测试 API 设置](./api-settings.png)

</details>

1. 在可信网页上打开对读面板，首次使用时点击「OpenAI 兼容」，之后可通过「设置」修改配置。脚本支持非流式 [Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) 接口。
2. 填写 **Base URL** 和服务商提供的**模型名称**。点 **API Key** 旁的「填入」，在浏览器弹窗中核对地址并粘贴密钥。弹窗输入时可见，保存后面板只显示设置状态。免认证服务可以留空。
3. 点击「测试连接」。测试只发送固定示例句 `Hello, world!`，可能产生少量费用。收到模型回复后，点击「保存并启用」。
4. 此后可直接点击面板顶部的「Google 翻译」或「OpenAI 兼容」。如果正在阅读译文，切换服务会取消旧请求并用新服务重新翻译当前内容。请求失败时不会自动转发给另一家服务。

| Base URL 示例 | 实际请求地址 |
| --- | --- |
| `https://api.openai.com/v1` | `https://api.openai.com/v1/chat/completions` |
| `https://example.com/proxy/v1/` | `https://example.com/proxy/v1/chat/completions` |
| `http://127.0.0.1:11434/v1` | `http://127.0.0.1:11434/v1/chat/completions` |

只填写域名（含协议）时，脚本默认使用 `/v1/chat/completions`。也可粘贴完整的接口地址。远程服务须使用 HTTPS，本机的 `localhost`、`127.0.0.1` 和 `[::1]` 可用 HTTP。地址中不能包含凭据、查询参数或片段。

**密钥与费用**　脚本将密钥保存在油猴脚本存储中，未额外加密。推荐使用自有代理，把上游密钥保留在服务器端，详见 [OpenAI 密钥安全建议](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety)。如果直接配置密钥，请使用权限受限的专用密钥。脚本仅向已确认的接口发送 Bearer 密钥，更换接口后需要重新填入或清除密钥。点击「清除」后须保存才会生效，已打开的其他标签页需刷新。长文会按段落请求，长段还会分块，请留意服务商的用量和计费。

## 阅读

从 v0.3.0 起，点击「翻译正文」、使用快捷键或开启网站自动翻译时，脚本会先识别正文，再把附近的段落发送给所选服务。两种翻译服务使用相同的筛选规则。

- 优先识别文章、文档和主内容区，保留标题、正文、列表和图注。在 GitHub 仓库首页优先阅读 README。
- 尽量排除导航、侧栏、广告、目录、署名、分享控件、推荐、评论和页脚。页面切换文章或加载更多内容时，会重新检查翻译范围。
- 没有明确正文标记时，脚本会根据段落数量和文字长度推断主要区域。找不到合适区域时会显示「未识别到正文」，不会退回到整页翻译。特殊排版可能误选或漏选，可将鼠标移到需要的段落，按下单段快捷键。

| 操作 | macOS | Windows / Linux |
| --- | --- | --- |
| 翻译正文，或清除已有译文 | Option + S | Alt + S |
| 显示或隐藏鼠标所在段落的译文 | Option + Q | Alt + Q |
| 关闭设置面板 | Esc | Esc |

- 面板里可以选择八种目标语言，以及竖线、浅底或简洁样式。样式立即生效，无需重新翻译。
- 开启「本站自动使用当前服务」会立即翻译当前页面的正文。下次访问同一来源时，只有当前选中的服务已在该站点开启自动翻译，脚本才会自动工作。Google 与各个 API 地址分别记忆这个开关。「恢复原文」只停止当前页面。
- 通过 Tampermonkey 菜单可以隐藏悬浮按钮、打开设置或切换翻译。按钮角标黄色表示正在翻译，红色表示部分请求失败。网络恢复或服务限流结束后，可在面板内重试。

## 数据和限制

- 开启后，脚本会把视口附近待译的文字发送给所选服务，包括随滚动或页面更新出现的新段落。单段模式只处理选中的段落。请勿在私密文档、邮箱、内网页面等含有敏感信息的页面上启用。
- Google 翻译使用免密钥的非官方接口，可能遇到网络限制、限流或接口变更。译文缓存按服务地址、模型和语言区分，仅保存在当前页面内存中，刷新后清空。
- 脚本保留原文节点和链接，译文为纯文本。它会尝试跳过表单、代码块、导航和已标记为不可翻译的区域，行内代码用占位符处理。中文目标语言会按汉字比例跳过部分段落，混合语言、短标签及特殊排版可能漏译。
- 当前覆盖普通 HTML 网页。浏览器内置页面、PDF、图片、字幕、嵌套框架和封闭的 Shadow DOM 不在翻译范围内。

## 验证

v0.3.0 使用 GitHub 仓库首页、维基百科词条和 MDN 文档的静态样本验证了正文识别。[浏览器回归测试](./tests/browser.mjs) 使用模拟的油猴接口和翻译结果，覆盖正文范围、动态内容、快捷键、服务切换、凭据处理、重试和还原。v0.2.0 还在 Helium（Chromium 159）的独立配置中，用 Tampermonkey 5.5.1 验证了 Google 真实翻译和本地模拟的 Chat Completions 接口。

如需运行测试，在项目根目录执行以下命令。日常使用无需安装 Node.js 或 Playwright。

```sh
npm install --no-save --no-package-lock playwright-core@1.66.1
npx playwright-core install chromium
node --test tests/browser.mjs
```

已安装 Chromium 系浏览器时，可跳过浏览器下载，并将环境变量 `BROWSER_PATH` 设为浏览器可执行文件的完整路径。
