# 对读 · 网页双语翻译 (immersive-translate.js)

用一个 [Tampermonkey](https://www.tampermonkey.net/) 脚本在网页原文下方显示译文。默认翻成简体中文，首次打开网页时保持原文。无需构建或填写 API 密钥。

**[安装或更新对读](https://raw.githubusercontent.com/xq-meng/immersive-translate.js/main/duidu.user.js)** · [查看源码](./duidu.user.js)

![英文样文在开启对读后的实测截图](./preview.png)

## 安装与更新

1. 安装 Tampermonkey（篡改猴）。在较新的 Chromium 浏览器中，打开该扩展的详情页，开启「允许运行用户脚本」。具体位置见 [Tampermonkey 官方说明](https://www.tampermonkey.net/faq.php?q=Q209)。
2. 点击 [安装对读](https://raw.githubusercontent.com/xq-meng/immersive-translate.js/main/duidu.user.js)，在 Tampermonkey 弹出的页面中确认安装。如果只看到源码，可以复制全部内容，在 Tampermonkey 中添加新脚本，覆盖默认模板并保存。
3. 刷新一个普通英文网页，点击右下方的绿色按钮，选择「翻译本页」。如果浏览器询问是否允许连接翻译服务，核对域名为 `translate.googleapis.com`。

安装后，Tampermonkey 会按你的更新设置检查 GitHub 上的版本。想立即更新时，可以在管理面板中检查更新，或再次打开上面的安装链接。早期手动复制的版本如果没有更新地址，请通过安装链接重新安装一次。

维护脚本时，保留文件名、`@name` 和 `@namespace`，递增 `duidu.user.js` 中的 `@version` 后推送到 `main`。安装和更新使用同一个链接，详见 [Tampermonkey 更新说明](https://www.tampermonkey.net/documentation.php?locale=zh_CN&q=update_url)。

## 阅读

| 操作 | macOS | Windows / Linux |
| --- | --- | --- |
| 开启网页双语阅读，或清除已有译文 | Option + S | Alt + S |
| 显示或隐藏鼠标所在段落的译文 | Option + Q | Alt + Q |
| 关闭设置面板 | Esc | Esc |

- 面板里可以选择八种目标语言，以及竖线、浅底或简洁样式。样式立即生效，无需重新翻译。
- 开启「在此网站自动翻译」会立即翻译本页，并在下次访问同一来源时自动开启。该偏好按协议、主机名和端口分别保存。「恢复原文」只停止当前页面，关闭自动翻译开关可取消下次自动开启。
- 通过 Tampermonkey 菜单可以隐藏悬浮按钮、打开设置或切换翻译。按钮角标黄色表示正在翻译，红色表示部分请求失败。网络恢复或服务限流结束后，可在面板内重试。

## 数据和限制

- 开启后，脚本会把视口附近待译的文字发送给 Google 翻译，包括随滚动或页面更新出现的新段落。单段模式只处理选中的段落。请勿在私密文档、邮箱、内网页面等含有敏感信息的页面上启用。
- 请求使用免密钥的非官方接口，可能遇到网络限制、限流或接口变更。翻译结果只缓存在当前页面内存中，刷新后清空。油猴存储中只保存偏好设置。
- 脚本保留原文节点和链接，译文为纯文本。它会尝试跳过表单、代码块、导航和已标记为不可翻译的区域，行内代码用占位符处理。中文目标语言会按汉字比例跳过部分段落，混合语言、短标签及特殊排版可能漏译。
- 当前覆盖普通 HTML 网页。浏览器内置页面、PDF、图片、字幕、嵌套框架和封闭的 Shadow DOM 不在翻译范围内。

## 验证

在 macOS 的 Helium（Chromium 159）临时配置中，用 Tampermonkey 5.5.1 安装并翻译了英文样文，截图见上方。另有 [浏览器回归测试](./tests/browser.mjs)，使用模拟的油猴接口和翻译结果，可离线检查段落识别、动态内容、快捷键、重试和还原。

如需运行测试，在项目根目录执行以下命令。日常使用无需安装 Node.js 或 Playwright。

```sh
npm install --no-save --no-package-lock playwright-core@1.66.1
npx playwright-core install chromium
node --test tests/browser.mjs
```

已安装 Chromium 系浏览器时，可跳过浏览器下载，并将环境变量 `BROWSER_PATH` 设为浏览器可执行文件的完整路径。
