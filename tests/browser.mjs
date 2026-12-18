// Run with Node and playwright-core. No page text is sent to a network service.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test, before, after } from 'node:test';

const code = await readFile(new URL('../duidu.user.js', import.meta.url), 'utf8');
let browser;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH });
});
after(async () => browser?.close());

async function setup(t, html, settings = {}) {
  const page = await browser.newPage({ viewport: { width: 1024, height: 760 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(5500);
  await page.route('https://reader.test/**', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><body>' + html + '</body>',
  }));
  await page.goto('https://reader.test/article');
  await page.evaluate(settings => {
    window.calls = [];
    window.menus = {};
    window.settings = settings;
    window.GM_registerMenuCommand = (name, fn) => menus[name] = fn;
    window.GM_getValue = (key, fallback) => settings[key] ?? fallback;
    window.GM_setValue = (key, value) => settings[key] = value;
    window.GM_xmlhttpRequest = options => {
      const body = options.headers['Content-Type'] === 'application/json' ? JSON.parse(options.data) : null;
      const text = body ? body.messages[1].content : new URLSearchParams(options.data).get('q');
      const lang = new URL(options.url).searchParams.get('tl');
      const { url, method, headers, anonymous, redirect } = options;
      const info = { text, lang, aborted: false, body, url, method, headers, anonymous, redirect };
      calls.push(info);
      const status = window.statusCode || 200;
      const responseText = window.reply ?? JSON.stringify(body
        ? { choices: [{ message: { content: body.model + ' ' + text } }] }
        : [[[lang + ' ' + text, text]]]);
      setTimeout(() => options.onload({ responseText, status }), window.delay || 10);
      return { abort() { info.aborted = true; options.onabort(); } };
    };
    // Allow the test runner to inspect the otherwise closed settings panel.
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function () { return attach.call(this, { mode: 'open' }); };
  }, settings);
  await page.addScriptTag({ content: code });
  return page;
}

const output = '[data-duidu-text]';
const toggle = page => page.keyboard.press('Alt+s');
const count = (page, n) => page.waitForFunction(([sel, n]) => document.querySelectorAll(sel).length === n, [output, n]);
const sent = page => page.evaluate(() => calls.map(c => c.text));

test('manual start, exclusions, deduplication, safe rendering and exact restore', async t => {
  const page = await setup(t, `
    <article>
      <h1>Deep reading</h1>
      <p>Read <a href="#note">this note</a> and run <code>secret()</code>.</p>
      <p>Deep reading</p>
      <p>Already <i style="display:none">hidden</i> present.</p>
      <p>这是中文段落。</p><p>&lt;b&gt;plain text&lt;/b&gt;</p>
      <pre>private code</pre><nav><p>navigation</p></nav>
      <div contenteditable><p>personal draft</p></div>
      <form><p>form text</p><input value="secret"></form>
      <div translate="no">explicit opt-out</div><div aria-hidden="true">hidden</div>
      <p hidden>hidden</p><p style="display:none">hidden</p>
    </article>`);
  const initial = await page.locator('body').innerHTML();
  await page.waitForTimeout(220);
  assert.deepEqual(await sent(page), []);
  await toggle(page);
  await count(page, 5);
  assert.deepEqual((await sent(page)).sort(), ['Deep reading', 'Read this note and run ⟦1⟧.', 'Already present.', '<b>plain text</b>'].sort());
  assert.match(await page.locator('p').first().innerText(), /secret\(\)\.\n.*secret\(\)\./);
  assert.equal(await page.locator(output + ' b').count(), 0);
  await page.locator('a').click();
  assert.match(page.url(), /#note$/);
  await toggle(page);
  assert.equal(await page.locator('body').innerHTML(), initial);
  await toggle(page);
  await count(page, 5);
  assert.equal((await sent(page)).length, 4);
});

test('nested content, dynamically inserted or rewritten paragraphs, lazy scrolling', async t => {
  const page = await setup(t, `
    <main>
      <div>Outer text<p>Inner text</p>After text</div>
      <section style="margin-top:3000px"><p id="far">Not yet visible</p></section>
    </main><p>Unrelated note outside the document</p>`);
  await toggle(page);
  await count(page, 3);
  assert.ok(!(await sent(page)).includes('Not yet visible'));
  await page.evaluate(() => {
    document.querySelector('p').firstChild.data = 'Revised text';
    document.querySelector('div').insertAdjacentHTML('afterend','<p>New arrival</p>');
  });
  await page.waitForFunction(() => document.querySelector('p [data-duidu-text]')?.textContent.includes('Revised'));
  await count(page, 4);
  await page.locator('#far').scrollIntoViewIfNeeded();
  await count(page, 5);
  await page.waitForTimeout(400);
  assert.equal((await sent(page)).length, 6);
});

test('hover toggles a single paragraph and keyboard respects text entry', async t => {
  const page = await setup(t, '<p>First paragraph</p><p>Second paragraph</p><textarea></textarea>');
  await page.locator('p').last().hover();
  await page.keyboard.press('Alt+q');
  await count(page, 1);
  assert.deepEqual(await sent(page), ['Second paragraph']);
  await page.keyboard.press('Alt+q');
  await count(page, 0);
  await page.locator('textarea').focus();
  await toggle(page);
  await page.waitForTimeout(300);
  assert.equal((await sent(page)).length, 1);
});

test('late results cannot reappear after restore or overwrite new source text', async t => {
  const page = await setup(t, '<p>Original paragraph</p>');
  await page.evaluate(() => window.delay = 360);
  await toggle(page);
  await page.waitForFunction(() => calls.length === 1);
  await toggle(page);
  await page.waitForTimeout(450);
  assert.ok(await page.evaluate(() => calls[0].aborted));
  assert.equal(await page.locator(output).count(), 0);
  await toggle(page);
  await page.waitForFunction(() => calls.length === 2);
  await page.locator('p').evaluate(p => p.textContent = 'Updated content');
  await count(page, 1);
  assert.equal(await page.locator(output).innerText(), 'zh-CN Updated content');
});

test('rate limit, manual retry, style and target changes, site opt-in', async t => {
  const page = await setup(t, '<p>Test paragraph</p>');
  await page.evaluate(() => window.statusCode = 429);
  await page.locator('.trigger').click();
  await page.locator('.action').click();
  await page.locator('.failure').waitFor();
  assert.match(await page.locator('.failure').textContent(), /请求过多/);
  await page.evaluate(() => window.statusCode = 200);
  await page.locator('.failure').click();
  await count(page, 1);
  await page.locator('[data-style=tint]').click();
  assert.equal(await page.locator(output).evaluate(el => el.style.borderRadius), '0.35em');
  await page.locator('select').selectOption('ja');
  await page.locator(output + '[lang="ja"]').waitFor();
  await page.locator('.switch').check();
  assert.deepEqual(await page.evaluate(() => settings), { target:'ja', style:'tint', 'auto:https://reader.test':true });
});

test('long paragraphs are split within limits and joined in order', async t => {
  const text = 'The quick brown fox. '.repeat(200).trim();
  const page = await setup(t, '<p>' + text + '</p>', { 'auto:https://reader.test': true });
  await count(page, 1);
  const parts = await sent(page);
  assert.ok(parts.length >= 3 && parts.every(p => p.length <= 1800));
  assert.equal(parts.join(' '), text);
});

test('repo layout skips file links and toolbar labels while keeping README prose', async t => {
  const page = await setup(t, `
    <header><div><a href="#top">Sign in</a></div></header>
    <div style="display:flex">Branches <a>Tags</a></div>
    <h2 class="sr-only">Repository navigation</h2>
    <table><tr><td><div><a href="#readme">README.md</a></div></td></tr></table>
    <aside><h3>Contributing</h3><div>Stars</div></aside>
    <article><h1>Getting started</h1><ul><li>Translation</li></ul><p>Read the full guide.</p></article>`);
  await toggle(page);
  await count(page, 3);
  await page.waitForTimeout(400);
  assert.deepEqual((await sent(page)).sort(), ['Getting started','Read the full guide.','Translation']);
});

const button = (page, name) => page.getByRole('button', { name, exact: true });
const api = { base: 'https://translate.test/v1/', model: 'test-model', key: 'dummy-key' };

async function enterApi(page, config = api) {
  await page.getByLabel('Base URL').fill(config.base);
  await page.getByLabel('模型名称').fill(config.model);
  if (config.key) {
    page.once('dialog', async dialog => {
      assert.equal(dialog.type(), 'prompt');
      assert.equal(dialog.defaultValue(), '');
      assert.ok(dialog.message().includes(new URL(config.base).host));
      await dialog.accept(config.key);
    });
    await button(page, '填入').click();
  }
}

test('configure, probe with sample only, save, translate and switch with separate caches', async t => {
  const page = await setup(t, '<p>Run <code>example()</code> here.</p>');
  await page.locator('.trigger').click();
  await button(page, 'OpenAI 兼容').click();
  await enterApi(page);
  await button(page, '测试连接').click();
  await page.getByText(/连接成功/).waitFor();
  assert.deepEqual(await sent(page), ['Hello, world!']);
  assert.deepEqual(await page.evaluate(() => settings), {});
  await button(page, '保存并启用').click();
  await page.locator('.action').click();
  await count(page, 1);
  assert.equal(await page.locator(output).innerText(), 'test-model Run example() here.');
  const call = await page.evaluate(() => calls[1]);
  assert.equal(call.url, 'https://translate.test/v1/chat/completions');
  assert.equal(call.method, 'POST');
  assert.equal(call.redirect, 'error');
  assert.equal(call.anonymous, true);
  assert.equal(call.headers.Authorization, 'Bearer dummy-key');
  assert.equal(call.body.model, 'test-model');
  assert.equal(call.body.stream, false);
  assert.equal(call.body.messages[0].role, 'system');
  assert.match(call.body.messages[0].content, /zh-CN/);
  assert.deepEqual(call.body.messages[1], { role: 'user', content: 'Run ⟦1⟧ here.' });
  assert.ok(!JSON.stringify(call.body).includes(api.key));
  assert.ok(!(await page.locator('.ui').innerHTML()).includes(api.key));
  assert.deepEqual(await page.evaluate(() => settings), { provider:'openai', api });
  await button(page, 'Google 翻译').click();
  await count(page, 1);
  assert.equal(await page.locator(output).innerText(), 'zh-CN Run example() here.');
  assert.equal(await page.evaluate(() => calls[2].headers.Authorization), undefined);
  await button(page, 'OpenAI 兼容').click();
  await page.locator(output).filter({hasText:'test-model'}).waitFor();
  assert.equal((await sent(page)).length, 3);
  await page.locator('select').selectOption('ja');
  await page.locator(output + '[lang="ja"]').waitFor();
  assert.match(await page.evaluate(() => calls[3].body.messages[0].content), /日本語/);
  await button(page, 'API 设置').click();
  await page.getByLabel('模型名称').fill('new-model');
  await button(page, '保存并启用').click();
  await page.locator(output).filter({hasText:'new-model'}).waitFor();
});

test('invalid or changed endpoints cannot receive the stored key, explicit clearing enables local APIs', async t => {
  const page = await setup(t, '<p>Manual example</p>', { provider:'google', api });
  await page.locator('.trigger').click();
  await button(page, 'API 设置').click();
  for (const base of ['http://remote.test/v1', 'ftp://localhost/', 'https://foo:bar@example.com/v1', 'https://test.invalid/v1?token=secret', 'https://other.test/v1']) {
    await page.getByLabel('Base URL').fill(base);
    await button(page, '测试连接').click();
    await page.locator('.feedback.error').waitFor();
    await button(page, '保存并启用').click();
    await page.locator('.feedback.error').waitFor();
  }
  assert.deepEqual(await sent(page), []);
  assert.equal(await page.evaluate(() => settings.provider), 'google');
  await page.getByLabel('Base URL').fill('http://127.0.0.1:1234/v1/chat/completions/');
  await button(page, '清除').click();
  await button(page, '保存并启用').click();
  await toggle(page);
  await count(page, 1);
  const first = await page.evaluate(() => calls[0]);
  assert.equal(first.url, 'http://127.0.0.1:1234/v1/chat/completions');
  assert.equal(first.headers.Authorization, undefined);
  assert.equal(await page.evaluate(() => settings.api.key), '');
});

test('provider change aborts stale replies and preserves single-paragraph mode', async t => {
  const page = await setup(t, '<p>First paragraph</p><p>Second paragraph</p>', {provider:'openai', api});
  await page.evaluate(() => window.delay = 480);
  await page.locator('p').first().hover();
  await page.keyboard.press('Alt+q');
  await page.waitForFunction(() => calls.length === 1);
  await page.evaluate(() => window.delay = 5);
  await page.locator('.trigger').click();
  await button(page, 'Google 翻译').click();
  await count(page, 1);
  await page.waitForTimeout(510);
  assert.ok(await page.evaluate(() => calls[0].aborted));
  assert.deepEqual(await sent(page), ['First paragraph','First paragraph']);
  assert.equal(await page.locator(output).innerText(), 'zh-CN First paragraph');
});

test('API errors never fall back to Google or expose response bodies, retry works', async t => {
  const page = await setup(t, '<p>Example text</p>', {provider:'openai', api});
  await page.locator('.trigger').click();
  await page.evaluate(() => { window.statusCode = 401; window.reply = '{"error":{"message":"private details"}}'; });
  await toggle(page);
  await page.locator('.failure').waitFor();
  assert.match(await page.locator('.failure').innerText(), /API Key/);
  assert.doesNotMatch(await page.locator('.ui').innerText(), /private details/);
  await page.evaluate(() => window.statusCode = 200);
  await page.locator('.failure').click();
  await page.locator('.failure').filter({hasText:'Chat Completions'}).waitFor();
  await page.evaluate(() => window.reply = null);
  await page.locator('.failure').click();
  await count(page, 1);
  assert.ok(await page.evaluate(() => calls.every(c => c.url.startsWith('https://translate.test/'))));
});

test('site opt-in for Google does not silently enable paid translation', async t => {
  const page = await setup(t, '<p>Sample text</p>', {provider:'openai', api, 'auto:https://reader.test':true});
  await page.waitForTimeout(350);
  assert.deepEqual(await sent(page), []);
  await page.locator('.trigger').click();
  assert.equal(await page.locator('.switch').isChecked(), false);
  await page.locator('.switch').check();
  await count(page, 1);
  await page.locator('.switch').uncheck();
  await button(page, 'Google 翻译').click();
  assert.equal(await page.locator('.switch').isChecked(), true);
  await button(page, 'OpenAI 兼容').click();
  assert.equal(await page.locator('.switch').isChecked(), false);
});

test('a stale tab cannot restore a removed key when switching providers', async t => {
  const page = await setup(t, '<p>Example text</p>', {provider:'openai', api});
  await page.evaluate(() => settings.api = { base:'https://new.test', model:'new-model', key:'' });
  await page.locator('.trigger').click();
  await button(page, 'Google 翻译').click();
  await button(page, 'OpenAI 兼容').click();
  await toggle(page);
  await count(page, 1);
  assert.equal(await page.evaluate(() => settings.api.key), '');
  const call = await page.evaluate(() => calls[0]);
  assert.equal(call.url, 'https://new.test/v1/chat/completions');
  assert.equal(call.headers.Authorization, undefined);
  assert.equal(call.body.model, 'new-model');
});

test('only the article and title reach the service, including on automatic API translation', async t => {
  const site = 'auto-api:https://translate.test/v1/chat/completions:https://reader.test';
  const page = await setup(t, `
    <header><h1>Site title</h1><p>News of the day</p></header>
    <main>
      <h1>Article title</h1><p>Other news from this week</p>
      <aside><article><p>A promoted story in a sidebar</p></article></aside>
      <article>
        <header><p class="byline">Written by an author</p></header>
        <p>First paragraph<span class="share-buttons">Post to social media</span></p>
        <h2>Details</h2><ul><li>Useful list item</li></ul>
        <div id="table-of-contents"><p>List of sections</p></div>
        <div class="articleAd"><p>Ad inside the article</p></div>
        <aside><p>Sidebar text</p></aside>
        <div data-testid="comment-thread"><p>A very long comment about the article</p></div>
        <div class="related-posts"><article><p>More stories</p></article></div>
        <section aria-labelledby="see_also"><p>Other links</p></section>
      </article>
      <div role="complementary"><p>More articles</p></div>
    </main>
    <footer><p>Footer text</p></footer>`, {provider:'openai', api, [site]:true});
  await count(page, 4);
  await page.waitForTimeout(500);
  assert.deepEqual((await sent(page)).sort(), ['Article title','Details','First paragraph','Useful list item']);
});

test('without landmarks the densest prose wins and unrelated columns stay untouched', async t => {
  const page = await setup(t, `
    <div><p>One short note</p></div>
    <div><h1>The story</h1>
      <p>A detailed paragraph that introduces the main topic to readers.</p>
      <p>Another paragraph continues with background and observations.</p>
    </div>
    <div><p><a href="#">A link with a very long description that is repeated in the menu</a></p></div>
    <section class="comments"><p>${'An especially verbose comment. '.repeat(32)}</p></section>`);
  await toggle(page);
  await count(page, 3);
  assert.deepEqual((await sent(page)).sort(), [
    'The story','A detailed paragraph that introduces the main topic to readers.',
    'Another paragraph continues with background and observations.',
  ].sort());
});

test('no prose means no requests until the main content arrives, including SPA replacements', async t => {
  const page = await setup(t, '<nav><p>Menu text</p></nav><div>Sign in today</div><aside><p>Sidebar</p></aside>');
  await toggle(page);
  await page.waitForTimeout(400);
  assert.deepEqual(await sent(page), []);
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend',
    '<main><p>First article</p><p class="comments">Ignore this comment</p></main>'));
  await count(page, 1);
  await page.locator('main').evaluate(el => el.outerHTML =
    '<div role="main"><div class="post-content"><p>Second article</p></div><p>Unrelated</p></div>');
  await page.locator(output).filter({hasText:'Second article'}).waitFor();
  await page.evaluate(() => document.querySelector('.post-content').insertAdjacentHTML('beforeend',
    '<p>More prose</p><div class="recommended"><p>Advertisement</p></div>'));
  await count(page, 2);
  await page.waitForTimeout(350);
  assert.deepEqual(await sent(page), ['First article','Second article','More prose']);
});

test('manual shortcut can explicitly include a sidebar, with normal restore and switching', async t => {
  const page = await setup(t, '<article><p>Read this</p></article><aside><p>Optional sidebar</p></aside>');
  await toggle(page);
  await count(page, 1);
  assert.deepEqual(await sent(page), ['Read this']);
  await page.locator('aside p').hover();
  await page.keyboard.press('Alt+q');
  await count(page, 2);
  await page.locator('.trigger').click();
  await page.locator('select').selectOption('ja');
  await page.locator('aside [lang=ja]').waitFor();
  await count(page, 2);
  await page.locator('aside p').hover();
  await page.keyboard.press('Alt+q');
  await count(page, 1);
  assert.equal(await page.locator('article ' + output).count(), 1);
  await toggle(page);
  await count(page, 0);
});

test('a new article replaces the wider main area, and metadata changes invalidate translations', async t => {
  const page = await setup(t, '<main><p>Summary in main</p></main>');
  await toggle(page);
  await count(page, 1);
  await page.locator('main').evaluate(el => el.insertAdjacentHTML('beforeend','<article><p>Article body</p></article>'));
  await page.locator('article ' + output).waitFor();
  await count(page, 1);
  await page.locator('article p').evaluate(p => p.className = 'related');
  await count(page, 0);
  await page.locator('article p').evaluate(p => p.className = 'story');
  await count(page, 1);
  assert.deepEqual(await sent(page), ['Summary in main','Article body']);
});

test('queued text that moves out of the article is never sent', async t => {
  const page = await setup(t, `
    <div class="layout with-sidebar"><main><article>
      <p>First item</p><p>Moved item</p><p>Last item</p>
    </article></main><aside></aside></div>`);
  await page.evaluate(() => {
    const request = window.GM_xmlhttpRequest;
    window.GM_xmlhttpRequest = options => {
      const handle = request(options);
      if (calls.length === 1) setTimeout(() => document.querySelector('aside').append(
        document.querySelector('article p:nth-child(2)')), 100);
      return handle;
    };
  });
  await toggle(page);
  await count(page, 2);
  await page.waitForTimeout(650);
  assert.deepEqual(await sent(page), ['First item','Last item']);
  assert.equal(await page.locator('aside ' + output).count(), 0);
});

test('an explicit feed keeps sibling posts, without nested comments or surrounding cards', async t => {
  const page = await setup(t, `<main><p>Side story</p>
    <div role="feed"><article><p>First post</p><div class="comment"><p>Skip me</p></div></article>
    <article><p>Second post</p></article></div></main>`);
  await toggle(page);
  await count(page, 2);
  assert.deepEqual(await sent(page), ['First post','Second post']);
});
