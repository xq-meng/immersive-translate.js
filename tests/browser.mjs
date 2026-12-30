// Run with Node and playwright-core. No page text is sent to a network service.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test, before, after } from 'node:test';

const code = await readFile(new URL('../immersive-translate.user.js', import.meta.url), 'utf8');
let browser;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH });
});
after(async () => browser?.close());

// Most existing scenarios start with a manual action. Test the real defaults
// through loadPage, keeping those manual fixtures explicitly opted out.
const setup = (t, html, settings, url) => loadPage(t, html, {defaultTranslate:false, ...settings}, url, 'en');
async function testPage(t) {
  const page = await browser.newPage({ viewport: { width: 1024, height: 760 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.stack || error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(5500);
  return page;
}

async function loadPage(t, html, settings = {}, url = 'https://reader.test/article', lang = '', head = '') {
  const page = await testPage(t);
  await page.route('**/*', route => route.fulfill({
    contentType: 'text/html; charset=utf-8', body: '<!doctype html>' + head + '<body>' + html + '</body>',
  }));
  await page.goto(url);
  if (lang) await page.evaluate(lang => document.documentElement.lang = lang, lang);
  await mockUserscript(page, settings);
  await page.addScriptTag({ content: code });
  return page;
}

async function mockUserscript(page, settings) {
  await page.evaluate(settings => {
    window.calls = [];
    window.menus = new Map();
    window.settings = settings;
    window.GM_registerMenuCommand = (name, fn, {id = menus.size} = {}) => {
      menus.set(id, {name, fn});
      return id;
    };
    window.GM_getValue = (key, fallback) => settings[key] ?? fallback;
    window.GM_setValue = (key, value) => settings[key] = value;
    window.GM_xmlhttpRequest = options => {
      const body = options.headers['Content-Type'] === 'application/json' ? JSON.parse(options.data) : null;
      const text = body ? body.messages[1].content : new URLSearchParams(options.data).get('q');
      const lang = new URL(options.url).searchParams.get('tl');
      const batch = body?.response_format?.type === 'json_schema';
      const items = batch ? Object.values(JSON.parse(text)) : body ? [text] : text.split(/\n⟦P\d+⟧\n/);
      const { url, method, headers, anonymous, redirect } = options;
      const info = { text, items, lang, aborted: false, body, url, method, headers, anonymous, redirect };
      calls.push(info);
      const status = window.statusCode || 200;
      const content = batch ? JSON.stringify(Object.fromEntries(items.map((t,i) =>
        ['p'+(i+1),body.model+' '+t]))) : body?.model+' '+text;
      const responseText = window.reply ?? JSON.stringify(body
        ? { choices: [{ message: { content } }] }
        : [[[items.map((t,i) => (i ? '\n⟦P'+i+'⟧\n' : '')+lang+' '+t).join(''), text]]]);
      setTimeout(() => options.onload({ responseText, status }), window.delay || 10);
      return { abort() { info.aborted = true; options.onabort(); } };
    };
    // Emulate the extension's tab handle separately from the site's popup API.
    const newTab = window.open.bind(window);
    window.GM_openInTab = (url, options) => {
      if (!options.active) throw new Error('Expected an active tab');
      const tab = newTab(url, '_blank');
      tab.opener = null;
      const handle = {close: () => tab.close(), get closed() {return tab.closed;}};
      const timer = setInterval(() => {
        if (!tab.closed) return;
        clearInterval(timer);
        handle.onclose?.();
      }, 40);
      return handle;
    };
  }, settings);
}

const output = '[data-duidu-text]';
const progress = '[data-duidu-ui="progress"][role="progressbar"]';
const toggle = page => page.keyboard.press('Alt+s');
const count = (page, n) => page.waitForFunction(([sel, n]) => document.querySelectorAll(sel).length === n, [output, n]);
const sent = page => page.evaluate(() => calls.flatMap(c => c.items));
const menuLabels = page => page.evaluate(() => [...menus.values()].map(item => item.name));
const menuToggle = page => page.evaluate(() => menus.get(0).fn());
const menuSettings = page => page.evaluate(() => menus.get(1).fn());
async function openSettings(page) {
  const opened = page.context().waitForEvent('page', {timeout:5000});
  await menuSettings(page);
  const prefs = await opened;
  prefs.setDefaultTimeout(4500);
  await prefs.getByRole('heading', {name:'翻译设置'}).waitFor();
  await prefs.locator('.origin').filter({hasText:new URL(page.url()).host}).waitFor();
  return prefs;
}

test('two commands, no floating controls, and a new local tab for every settings request', async t => {
  const page = await setup(t, '<article><p>Test article</p></article>', {button:true, style:'tint', target:'fr'});
  assert.match(code, /@name\s+沉浸式翻译\n/);
  assert.match(code, /@name:en\s+Immersive Translate\n/);
  assert.deepEqual(await menuLabels(page), ['翻译正文','打开设置']);
  const prefs = await openSettings(page);
  assert.equal(await prefs.title(), '设置 · 沉浸式翻译');
  assert.match(prefs.url(), /^blob:/);
  assert.equal(await prefs.evaluate(() => window.opener === null), true);
  assert.equal(await prefs.getByLabel('目标语言').inputValue(), 'fr');
  assert.equal(await prefs.locator('[data-style=tint]').getAttribute('aria-pressed'), 'true');
  assert.equal(await prefs.locator('.origin').innerText(), 'reader.test');
  const second = await openSettings(page);
  assert.notEqual(second.url(), prefs.url());
  assert.equal(page.context().pages().length, 3);
  await second.getByLabel('目标语言').selectOption('ja');
  await prefs.waitForFunction(() => document.querySelector('[aria-label="目标语言"]').value === 'ja');
  await second.close();
  assert.equal(prefs.isClosed(), false);
  assert.equal(await page.locator('[data-duidu-ui],button,dialog').count(), 0);
  assert.deepEqual(await sent(page), []);
  await menuToggle(page);
  await count(page,1);
  assert.deepEqual(await menuLabels(page), ['恢复原文','打开设置']);
  await menuToggle(page);
  await count(page,0);
  assert.deepEqual(await menuLabels(page), ['翻译正文','打开设置']);
  await Promise.all([prefs.waitForEvent('close'), prefs.getByRole('button',{name:'返回网页'}).click()]);
  const reopened = await openSettings(page);
  // The tab closes on keydown, before Playwright could send keyup.
  await Promise.all([reopened.waitForEvent('close'), reopened.keyboard.down('Escape')]);
  assert.equal(page.context().pages().length,1);
});

test('menu follows automatic translation, cancellation and keyboard toggles without duplicate commands', async t => {
  const page = await setup(t, '<p>Auto translate me</p>', {'auto:https://reader.test':true});
  await count(page,1);
  assert.deepEqual(await menuLabels(page), ['恢复原文','打开设置']);
  await toggle(page);
  assert.deepEqual(await menuLabels(page), ['翻译正文','打开设置']);
  await page.evaluate(() => {
    document.querySelector('p').textContent = 'Slow response';
    window.delay = 1200;
  });
  await toggle(page);
  await page.waitForFunction(() => calls.length === 2);
  assert.deepEqual(await menuLabels(page), ['恢复原文','打开设置']);
  await menuToggle(page);
  assert.ok(await page.evaluate(() => calls[1].aborted));
  assert.deepEqual(await menuLabels(page), ['翻译正文','打开设置']);
});

test('single-paragraph mode resets the menu when the last selected paragraph is removed', async t => {
  const page = await setup(t, '<article><p>Single paragraph</p></article>');
  await page.locator('p').hover();
  await page.keyboard.press('Alt+q');
  await count(page,1);
  assert.deepEqual(await menuLabels(page), ['恢复原文','打开设置']);
  await page.locator('p').evaluate(p => p.remove());
  await page.waitForFunction(() => menus.get(0).name === '翻译正文');
  assert.deepEqual(await menuLabels(page), ['翻译正文','打开设置']);
});

test('settings preview fits a small screen and changes languages without translating the sample', async t => {
  const page = await setup(t, '<article><p>Article</p></article>', {provider:'google'});
  const prefs = await openSettings(page);
  await prefs.setViewportSize({width:350,height:720});
  await prefs.emulateMedia({colorScheme:'dark'});
  await prefs.getByLabel('目标语言').selectOption('ja');
  await prefs.getByLabel('译文字体').selectOption({label:'Times New Roman'});
  await prefs.locator('[data-style=tint]').click();
  await prefs.getByRole('button', {name:'OpenAI 兼容'}).click();
  assert.equal(await prefs.locator('.sample span').getAttribute('lang'), 'ja');
  assert.match(await prefs.locator('.sample span').evaluate(el => el.style.fontFamily), /Times New Roman/);
  assert.equal(await prefs.getByLabel('本站翻译方式').isDisabled(), true);
  assert.ok(await prefs.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(await sent(page), []);
});

for (const provider of ['google','openai']) {
  test(provider + ' skips single-word venues and headings but keeps short two-word phrases', async t => {
    const page = await loadPage(t, `<main><section id="all-venues"><h1>All Venues</h1>
      <ul class="conferences list-inline">
        <li><h2><a href="/first">ICML</a></h2></li>
        <li><h2><a href="/second">NeurIPS</a></h2></li>
        <li><h2><a href="/third">AACL-IJCNLP</a></h2></li>
        <li><h2><a href="/fourth">Abstract</a></h2></li>
        <li><h2><a href="/fifth">SIGGRAPH</a></h2></li>
      </ul><h2>Introduction</h2><p>ICML 2026</p><p>Thanks! <code>some_long_code()</code></p>
      <p>U.S.A.</p><p>Don't!</p><p>I agree.</p><p>We're <em>ready</em>.</p>
      <p>Here is a longer explanation.</p></section></main>`,
      {provider,api}, 'https://openreview.net/', 'en');
    await count(page,4);
    assert.deepEqual(await sent(page), ['All Venues','I agree.',"We're ready.",'Here is a longer explanation.']);
    assert.equal((await requests(page)).length,1);
    assert.equal(await page.locator(progress).getAttribute('aria-valuemax'), '4');
    await page.locator('a').first().hover();
    await page.keyboard.press('Alt+q');
    await count(page,5);
    assert.equal((await sent(page)).at(-1),'ICML');
    await page.locator('a').first().hover();
    await page.keyboard.press('Alt+q');
    await count(page,4);
  });
}

test('the word count syncs, persists, refilters without resending and accepts zero', async t => {
  const page = await setup(t, '<article><p>AI</p><p>I agree.</p><p>A longer introduction</p></article>',ai);
  await toggle(page);
  await count(page,2);
  const prefs = await openSettings(page);
  const second = await openSettings(page);
  const length = prefs.getByLabel('最短段落长度');
  assert.equal(await length.inputValue(),'2');
  assert.equal(await prefs.locator('.minimum').filter({has:length}).innerText(),'个单词');
  await length.fill('3');
  await length.press('Enter');
  await count(page,1);
  await second.waitForFunction(() => document.querySelector('[aria-label="最短段落长度"]').value === '3');
  const saved = await page.evaluate(()=>settings);
  assert.equal(saved.minParagraphWords,3);
  assert.deepEqual(await sent(page),['I agree.','A longer introduction']);
  const newer = await setup(t, '<article><p>Two words</p><p>Three other words</p></article>',saved);
  await toggle(newer);
  await count(newer,1);
  assert.deepEqual(await sent(newer),['Three other words']);
  for (const value of ['-1','1.5','']) {
    await length.fill(value);
    await length.press('Enter');
    assert.equal(await length.inputValue(),'3');
  }
  await length.fill('0');
  await length.press('Tab');
  await count(page,3);
  assert.deepEqual(await sent(page),['I agree.','A longer introduction','AI']);
  assert.equal(await page.evaluate(()=>settings.minParagraphWords),0);
});

test('character thresholds never become word counts and an explicit opt-out survives an upgrade', async t => {
  for (const [settings, minimum] of [
    [{minParagraphLength:8},2], [{minParagraphLength:15},2], [{minParagraphLength:0},0],
    [{minParagraphLength:0,minParagraphWords:3},3], [{minParagraphWords:1},1],
  ]) {
    const page = await setup(t, '<article><p>Introduction</p><p>We agree.</p><p>We all agree.</p></article>',settings);
    await toggle(page);
    const expected = ['Introduction','We agree.','We all agree.'].slice(Math.max(0,minimum - 1));
    await count(page,expected.length);
    assert.deepEqual(await sent(page),expected);
    const prefs = await openSettings(page);
    assert.equal(await prefs.getByLabel('最短段落长度').inputValue(),String(minimum));
  }
});

test('the word filter handles sentences without spaces and ignores numeric and placeholder tokens', async t => {
  const page = await loadPage(t, '<article><p>これは日本語の文章です。</p><p>猫</p><p>東京</p>' +
    '<p>2026 ... ICML <code>foo_bar</code></p><p>Café déjà</p></article>',ai,undefined,'ja');
  await count(page,2);
  assert.deepEqual(await sent(page),['これは日本語の文章です。','Café déjà']);
});

test('a one-word minimum allows one-letter words while still skipping bare numbers', async t => {
  const page = await setup(t,'<article><p>I</p><p>2026</p><p>!</p></article>',{minParagraphWords:1});
  await toggle(page);
  await count(page,1);
  assert.deepEqual(await sent(page),['I']);
});

test('short comments and edited paragraphs follow the limit, manual translation still works', async t => {
  const page = await setup(t, `<main><article><p>Short</p></article></main>
    <section id="comments"><div role="comment"><p>Thanks!</p></div></section>`, ai);
  await toggle(page);
  await page.waitForTimeout(300);
  assert.deepEqual(await sent(page),[]);
  assert.equal(await page.locator(progress).count(),0);
  await page.locator('#comments p').evaluate(el=>el.textContent='Thanks for sharing!');
  await count(page,1);
  await page.locator('#comments p').evaluate(el=>el.textContent='Thanks!');
  await count(page,0);
  await page.locator('article p').hover();
  await page.keyboard.press('Alt+q');
  await count(page,1);
  assert.deepEqual(await sent(page),['Thanks for sharing!','Short']);
});

test('raising the minimum during a batch keeps in-flight long text and discards the short response', async t => {
  const page = await setup(t,'<article><p>Our abstract</p><p>A longer explanation</p></article>',ai);
  const prefs = await openSettings(page);
  await page.evaluate(() => {
    const request = window.GM_xmlhttpRequest;
    window.GM_xmlhttpRequest = options => {
      const finish = options.onload;
      options.onload = response => { window.release = () => finish(response); };
      return request(options);
    };
  });
  await menuToggle(page);
  await page.waitForFunction(() => !!window.release);
  const length = prefs.getByLabel('最短段落长度');
  await length.fill('3');
  await length.press('Enter');
  await page.waitForFunction(() => settings.minParagraphWords === 3);
  await page.evaluate(() => release());
  await count(page,1);
  assert.equal(await page.locator(output).innerText(),'test-model A longer explanation');
  assert.equal((await requests(page)).length,1);
  assert.equal(await page.evaluate(() => calls[0].aborted),false);
});

test('font changes update only translations, sync previews and persist without retranslation', async t => {
  const page = await setup(t, `<style>article{font-family:monospace}span{font-family:Arial!important}</style>
    <article><h1>Article headline</h1><p>Opening paragraph</p></article>`, ai);
  await toggle(page);
  await count(page,2);
  const prefs = await openSettings(page);
  const other = await openSettings(page);
  const font = prefs.getByLabel('译文字体');
  const family = el => getComputedStyle(el).fontFamily;
  assert.equal(await font.inputValue(), 'inherit');
  assert.equal(await page.locator(output).first().evaluate(family), 'monospace');
  assert.deepEqual((await font.locator('option').allTextContents()).slice(0,5), ['跟随网页','宋体','楷体','仿宋','黑体']);
  const first = await page.locator(output).first().elementHandle();
  await font.selectOption({label:'楷体'});
  await other.waitForFunction(() => document.querySelector('[aria-label="译文字体"]').value === 'kai');
  const preview = await prefs.locator('.sample span').evaluate(family);
  assert.match(preview, /Kaiti SC/);
  assert.match(preview, /KaiTi/);
  assert.equal(await other.locator('.sample span').evaluate(family), preview);
  assert.doesNotMatch(await prefs.locator('.sample p').evaluate(family), /Kaiti SC/);
  assert.equal(await page.locator('p').evaluate(family), 'monospace');
  assert.equal(await first.evaluate(family), preview);
  await other.locator('[data-style=tint]').click();
  await page.waitForFunction(() => document.querySelector('[data-duidu-text]').style.borderRadius);
  assert.equal(await first.evaluate(el=>el.isConnected), true);
  assert.equal(await page.locator(output).last().evaluate(family), preview);
  assert.equal((await requests(page)).length, 1);

  await page.locator('article').evaluate(el=>el.insertAdjacentHTML('beforeend','<p>Later paragraph</p>'));
  await count(page,3);
  assert.equal(await page.locator(output).last().evaluate(family), preview);
  await other.getByLabel('译文字体').selectOption({label:'宋体'});
  await page.waitForFunction(() => settings.font === 'song');
  const settings = await page.evaluate(() => window.settings);
  const fresh = await setup(t, '<p>New article</p>', settings);
  await toggle(fresh);
  await count(fresh,1);
  assert.match(await fresh.locator(output).evaluate(family), /Songti SC.*SimSun/);
  await font.selectOption({label:'跟随网页'});
  await page.waitForFunction(() => settings.font === 'inherit');
  assert.equal(await first.evaluate(family), 'monospace');
  assert.equal((await requests(page)).length, 2);
});

test('manual translation uses the current font even when the selection changes mid-request', async t => {
  const page = await setup(t, '<p>Translate just this line</p>', {font:'unknown'});
  const prefs = await openSettings(page);
  const font = prefs.getByLabel('译文字体');
  assert.equal(await font.inputValue(), 'inherit');
  await page.evaluate(() => window.delay = 500);
  await page.locator('p').hover();
  await page.keyboard.press('Alt+q');
  await page.waitForFunction(() => calls.length === 1);
  await font.selectOption({label:'仿宋'});
  await page.waitForFunction(() => settings.font === 'fang');
  await count(page,1);
  assert.match(await page.locator(output).evaluate(el => el.style.fontFamily), /FangSong.*STFangsong/);
  assert.equal((await requests(page)).length, 1);
  assert.equal(await page.evaluate(() => calls[0].aborted), false);
});

test('closing the settings tab cancels a probe and never saves a draft', async t => {
  const page = await setup(t, '<p>Article</p>');
  await page.evaluate(() => window.delay = 2000);
  const prefs = await openSettings(page);
  await button(prefs, 'OpenAI 兼容').click();
  await enterApi(prefs);
  await button(prefs, '测试连接').click();
  await page.waitForFunction(() => calls.length === 1);
  await prefs.close();
  await page.waitForFunction(() => calls[0].aborted);
  assert.deepEqual(await page.evaluate(() => settings), {defaultTranslate:false});
  const next = await openSettings(page);
  assert.equal(await button(next,'Google 翻译').getAttribute('aria-pressed'), 'true');
});

test('a blocked window.open still uses a dedicated tab and never replaces the article', async t => {
  const page = await setup(t, '<article><p>Original text</p></article>');
  await page.evaluate(() => {window.open = () => {throw Error('Popup blocked');};});
  const before = await page.content();
  const prefs = await openSettings(page);
  assert.equal(await page.content(), before);
  await prefs.getByLabel('目标语言').selectOption('de');
  await page.waitForFunction(() => settings.target === 'de');
  await prefs.close();
  assert.deepEqual(await sent(page), []);
  await menuToggle(page);
  await page.locator(output+'[lang=de]').waitFor();
  assert.deepEqual(await sent(page), ['Original text']);
});

test('progress covers only the current work, restarts on scroll and clears on restore', async t => {
  const page = await setup(t, '<article><p>First text</p><p style="margin-top:3900px">Later text</p></article>');
  const bar = page.locator(progress);
  assert.equal(await bar.count(), 0);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(() => window.delay = 450);
  await toggle(page);
  await bar.waitFor();
  await page.waitForFunction(() => calls.length === 1);
  assert.match(await bar.getAttribute('aria-valuetext'), /已发送请求，等待响应/);
  assert.equal(await bar.getAttribute('aria-valuemax'), '1');
  assert.equal(await bar.getAttribute('aria-valuenow'), '0');
  await count(page,1);
  await bar.waitFor({state:'detached'});
  await page.locator('p').last().scrollIntoViewIfNeeded();
  await page.waitForFunction(() => calls.length === 2);
  await bar.waitFor();
  assert.equal(await bar.getAttribute('aria-valuemax'), '1');
  assert.equal(await bar.getAttribute('aria-valuenow'), '0');
  await toggle(page);
  assert.equal(await bar.count(), 0);
  await page.waitForTimeout(500);
  assert.equal(await bar.count(), 0);
  assert.deepEqual(await sent(page), ['First text','Later text']);
});

test('failed work clears its bar, and a manual retry reports progress again', async t => {
  const page = await setup(t, '<p>Try this again</p>');
  const prefs = await openSettings(page);
  const bar = page.locator(progress);
  await page.evaluate(() => window.statusCode = 429);
  await toggle(page);
  await prefs.locator('.failure').waitFor();
  assert.match(await bar.getAttribute('aria-valuetext'), /失败 1 段/);
  await bar.waitFor({state:'detached'});
  await page.evaluate(() => {window.statusCode = 200;window.delay = 360;});
  await prefs.locator('.failure').click();
  await bar.waitFor();
  await count(page,1);
  await bar.waitFor({state:'detached'});
});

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
  assert.deepEqual(await menuLabels(page), ['翻译正文','打开设置']);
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
  const prefs = await openSettings(page);
  await menuToggle(page);
  await prefs.locator('.failure').waitFor();
  assert.match(await prefs.locator('.failure').textContent(), /请求过多/);
  await page.evaluate(() => window.statusCode = 200);
  await prefs.locator('.failure').click();
  await count(page, 1);
  await prefs.locator('[data-style=tint]').click();
  assert.equal(await page.locator(output).evaluate(el => el.style.borderRadius), '0.35em');
  await prefs.getByLabel('目标语言').selectOption('ja');
  await page.locator(output + '[lang="ja"]').waitFor();
  await prefs.getByLabel('本站翻译方式').selectOption('on');
  assert.deepEqual(await page.evaluate(() => settings), { defaultTranslate:false, target:'ja', style:'tint', 'auto:https://reader.test':true });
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
    <article><h1>Getting started</h1><ul><li>Translation</li><li>Translation settings</li></ul>
      <p>Read the full guide.</p></article>`);
  await toggle(page);
  await count(page, 3);
  await page.waitForTimeout(400);
  assert.deepEqual((await sent(page)).sort(), ['Getting started','Read the full guide.','Translation settings']);
});

const button = (page, name) => page.getByRole('button', { name, exact: true });
const api = { base: 'https://translate.test/v1/', model: 'test-model', key: 'dummy-key' };

test('fresh defaults translate foreign articles, persist exceptions and sync the settings tabs', async t => {
  const page = await loadPage(t, '<article><p>Automatic translation</p></article>', {}, undefined, 'en-US');
  await count(page,1);
  assert.deepEqual(await menuLabels(page), ['恢复原文','打开设置']);
  const prefs = await openSettings(page);
  const other = await openSettings(page);
  assert.equal(await prefs.getByLabel('默认翻译').isChecked(), true);
  assert.equal(await prefs.getByLabel('本站翻译方式').inputValue(), 'default');
  assert.deepEqual(await prefs.locator('.chips button').allTextContents(), ['简体中文','繁体中文']);
  const add = prefs.getByLabel('添加不翻译的语言');
  await add.selectOption({label:'英语'});
  await count(page,0);
  await button(other,'移除英语').waitFor();
  assert.equal(await add.locator('option[value="en"]').count(), 0);
  const saved = await page.evaluate(()=>settings);
  assert.deepEqual(saved.excludedLanguages, ['zh-CN','zh-TW','en']);
  const uk = await loadPage(t,'<article><p>Different page</p></article>',saved,'https://other.test','en_GB');
  await uk.waitForTimeout(300);
  assert.deepEqual(await sent(uk), []);
  await button(other,'移除英语').click();
  await count(page,1);
  assert.equal((await sent(page)).length,1);
  await prefs.getByLabel('默认翻译').uncheck();
  await count(page,0);
  await other.getByLabel('默认翻译').and(other.locator(':not(:checked)')).waitFor();
  assert.equal(await page.evaluate(()=>settings.defaultTranslate), false);
  await other.getByLabel('默认翻译').check();
  await count(page,1);
});

test('domain exclusions save only the hostname, sync across settings and take precedence over site and service choices', async t => {
  const page = await loadPage(t, '<article><p>Example article</p></article>',
    {api, 'auto:https://docs.example.test':true}, 'https://docs.example.test/first', 'en');
  await count(page,1);
  const prefs = await openSettings(page);
  const other = await openSettings(page);
  const input = prefs.getByLabel('不翻译的网站');
  await input.fill('  HTTPS://Example.Test.:8443/private/path?query=123#text  ');
  await input.press('Enter');
  await count(page,0);
  await button(other,'移除example.test').waitFor();
  assert.equal(await input.inputValue(),'');
  assert.deepEqual(await page.evaluate(() => settings.excludedDomains), ['example.test']);
  assert.equal(await prefs.getByLabel('本站翻译方式').inputValue(),'on');
  await prefs.getByText('已排除 example.test，本页仅手动翻译。').waitFor();
  assert.equal(await button(prefs,'添加本站').isVisible(),false);
  await button(prefs,'OpenAI 兼容').click();
  await prefs.getByLabel('本站翻译方式').selectOption('on');
  await page.locator('article p').evaluate(el => el.textContent = 'Revised text');
  await page.waitForTimeout(350);
  assert.deepEqual(await sent(page), ['Example article']);
  await button(other,'移除example.test').click();
  await count(page,1);
  assert.equal((await requests(page)).at(-1).body.model,'test-model');
  assert.deepEqual(await page.evaluate(() => settings.excludedDomains), []);
  await input.fill('unfinished.test');
  await button(prefs,'添加本站').click();
  await count(page,0);
  await button(other,'移除docs.example.test').waitFor();
  assert.equal(await input.inputValue(),'unfinished.test');
  assert.deepEqual(await page.evaluate(() => settings.excludedDomains), ['docs.example.test']);
  await menuToggle(page);
  await count(page,1);
  await menuToggle(page);
  await count(page,0);
});

test('a saved domain matches itself and child hosts across ports, with no partial or parent matches', async t => {
  const settings = {excludedDomains:['docs.example.test']};
  const read = host => loadPage(t,'<p>Example paragraph</p>',settings,'http://' + host + '/page','en');
  for (const host of ['docs.example.test','v2.api.docs.example.test:8000','docs.example.test.']) {
    const page = await read(host);
    await page.waitForTimeout(250);
    assert.deepEqual(await menuLabels(page), ['翻译正文','打开设置']);
    assert.deepEqual(await sent(page), []);
    await menuToggle(page);
    await count(page,1);
    assert.deepEqual(await sent(page), ['Example paragraph']);
  }
  for (const host of ['example.test','mail.example.test','mydocs.example.test','docs.example.test.other.test']) {
    await count(await read(host),1);
  }
});

test('invalid and duplicate hosts are not saved, long and international domains fit a narrow settings page', async t => {
  const page = await setup(t,'<p>Example paragraph</p>');
  const prefs = await openSettings(page);
  await prefs.setViewportSize({width:350,height:720});
  const input = prefs.getByLabel('不翻译的网站');
  const add = async value => {
    await input.fill(value);
    await button(prefs,'添加').click();
  };
  for (const value of ['not a domain','*.example.test','user@example.test','file:///private','example..test','-bad.test','https://']) {
    await add(value);
    await prefs.getByText('请输入有效域名，例如 example.com').waitFor();
  }
  assert.equal(await page.evaluate(() => settings.excludedDomains),undefined);
  const long = 'a'.repeat(63) + '.test';
  await add(long);
  await button(prefs,'移除' + long).waitFor();
  assert.ok(await prefs.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await add('https://' + long.toUpperCase() + ':80/path');
  await prefs.getByText('该域名已在列表中').waitFor();
  assert.deepEqual(await page.evaluate(() => settings.excludedDomains), [long]);
  await add('例子.测试');
  const host = new URL('https://例子.测试/').hostname;
  await button(prefs,'移除' + host).waitFor();
  assert.deepEqual(await page.evaluate(() => settings.excludedDomains), [long,host]);
  assert.deepEqual(await sent(page), []);
});

test('adding the current domain aborts automatic requests and keeps unrelated edits from other pages', async t => {
  const page = await loadPage(t,'<article><p>In flight</p></article>',ai,undefined,'zh');
  const prefs = await openSettings(page);
  await page.evaluate(() => {
    settings.excludedDomains = ['other.test'];
    window.delay = 750;
    document.documentElement.lang = 'en';
  });
  await page.waitForFunction(() => calls.length === 1);
  await button(prefs,'添加本站').click();
  await page.waitForFunction(() => calls[0].aborted);
  await button(prefs,'移除other.test').waitFor();
  assert.deepEqual(await page.evaluate(() => settings.excludedDomains), ['other.test','reader.test']);
  await page.waitForTimeout(800);
  assert.deepEqual(await menuLabels(page), ['翻译正文','打开设置']);
  assert.equal(await page.locator(output).count(), 0);
  await page.evaluate(() => document.documentElement.lang = 'zh-TW');
  await button(prefs,'移除reader.test').click();
  await button(prefs,'添加本站').waitFor();
  assert.deepEqual(await page.evaluate(() => settings.excludedDomains), ['other.test']);
  assert.equal((await sent(page)).length,1);
});

test('excluding the current language cancels the pending request and discards late responses', async t => {
  const page = await loadPage(t, '<article><p>Pending translation</p></article>', ai, undefined, 'zh');
  const prefs = await openSettings(page);
  await page.evaluate(() => {
    window.delay = 750;
    document.documentElement.lang = 'en-US';
  });
  await page.waitForFunction(() => calls.length === 1);
  await prefs.getByLabel('添加不翻译的语言').selectOption('en');
  await page.waitForFunction(() => calls[0].aborted);
  await page.waitForTimeout(800);
  assert.deepEqual(await menuLabels(page), ['翻译正文','打开设置']);
  assert.equal(await page.locator(output).count(), 0);
  assert.equal((await sent(page)).length, 1);
});

test('editing an unrelated exclusion preserves a manual stop', async t => {
  const page = await loadPage(t, '<article><p>Original text</p></article>', {}, undefined, 'en');
  await count(page,1);
  await menuToggle(page);
  await count(page,0);
  const prefs = await openSettings(page);
  await prefs.getByLabel('添加不翻译的语言').selectOption('ja');
  await button(prefs,'移除日语').click();
  await page.waitForFunction(() => settings.excludedLanguages?.length === 2);
  await page.locator('article').evaluate(el => el.insertAdjacentHTML('beforeend','<p>New paragraph</p>'));
  await page.waitForTimeout(350);
  assert.deepEqual(await menuLabels(page), ['翻译正文','打开设置']);
  assert.deepEqual(await sent(page), ['Original text']);
});

test('Chinese script, region and locale variants skip the entire page before any request', async t => {
  const page = await loadPage(t,'<article><p>Even this English quote is skipped</p></article>', ai, undefined,'zh-CN');
  for (const lang of ['zh-CN','zh-Hans-SG','zh_TW','ZH-hant','zh-HK','zh-MO','zh','zh-SG']) {
    await page.evaluate(lang=>document.documentElement.lang=lang,lang);
    await page.waitForTimeout(90);
    assert.deepEqual(await menuLabels(page), ['翻译正文','打开设置']);
  }
  assert.deepEqual(await sent(page),[]);
  await menuToggle(page);
  await count(page,1);
  assert.deepEqual(await sent(page),['Even this English quote is skipped']);
  await menuToggle(page);
  await page.evaluate(()=>document.documentElement.lang='en-US');
  await page.locator('article').evaluate(el=>el.insertAdjacentHTML('beforeend','<p>New text after restore</p>'));
  await page.waitForTimeout(350);
  assert.equal(await page.locator(output).count(),0);
  assert.equal((await sent(page)).length,1);
});

test('untagged pages never auto-translate, even with a site opt-in and foreign content', async t => {
  const page = await loadPage(t, `<meta property="og:locale" content="en_US">
    <article lang="en"><p>This is an article in English</p></article>`,
    {...ai, excludedLanguages:[], 'auto:https://reader.test':true});
  const prefs = await openSettings(page);
  await prefs.getByText('网页未标注有效语言，本页仅手动翻译。').waitFor();
  await page.locator('article').evaluate(el => el.insertAdjacentHTML('beforeend','<p>Another paragraph</p>'));
  for (const lang of ['', '  ', 'und', 'mul', 'zxx', 'invalid tag']) {
    await page.evaluate(lang => document.documentElement.lang = lang, lang);
    await page.waitForTimeout(80);
    assert.deepEqual(await menuLabels(page), ['翻译正文','打开设置']);
  }
  assert.deepEqual(await sent(page), []);
  await menuToggle(page);
  await count(page,2);
  assert.deepEqual(await sent(page), ['This is an article in English','Another paragraph']);
});

test('adding and removing the page language starts and stops automatic translation', async t => {
  const page = await loadPage(t,'<article><p>First paragraph</p></article>');
  await page.waitForTimeout(300);
  assert.deepEqual(await sent(page), []);
  await page.evaluate(() => document.documentElement.lang = 'en');
  await count(page,1);
  await page.evaluate(() => {
    document.documentElement.removeAttribute('lang');
    document.querySelector('article').innerHTML = '<p>Second paragraph</p>';
  });
  await page.waitForTimeout(400);
  assert.deepEqual(await menuLabels(page), ['翻译正文','打开设置']);
  assert.equal(await page.locator(output).count(), 0);
  assert.deepEqual(await sent(page), ['First paragraph']);
  await page.evaluate(() => document.documentElement.lang = 'en-GB');
  await count(page,1);
  assert.deepEqual(await sent(page), ['First paragraph','Second paragraph']);
});

test('removing just Traditional Chinese allows conversion while Simplified Chinese remains excluded', async t => {
  const page = await loadPage(t,'<main><p>這是繁體中文的網頁。</p></main>', {}, undefined, 'zh-Hant-HK');
  const prefs = await openSettings(page);
  assert.deepEqual(await sent(page),[]);
  await button(prefs,'移除繁体中文').click();
  await count(page,1);
  assert.deepEqual(await sent(page),['這是繁體中文的網頁。']);
  await page.evaluate(()=>document.documentElement.lang='zh-Hans-CN');
  await count(page,0);
  await button(prefs,'移除简体中文').click();
  await page.waitForFunction(()=>settings.excludedLanguages?.length===0);
  const fresh = await loadPage(t,'<p>An English note</p>',await page.evaluate(()=>settings),undefined,'zh-CN');
  await count(fresh,1);
});

test('site exceptions override the switch and all automatic modes respect excluded languages', async t => {
  const page = await loadPage(t,'<p>A new story</p>', {'auto:https://reader.test':false, api}, undefined,'en');
  const prefs = await openSettings(page);
  const mode = prefs.getByLabel('本站翻译方式');
  assert.equal(await mode.inputValue(),'off');
  assert.deepEqual(await sent(page),[]);
  await mode.selectOption('default');
  await count(page,1);
  assert.equal(await page.evaluate(()=>settings['auto:https://reader.test']), null);
  await prefs.getByLabel('默认翻译').uncheck();
  await count(page,0);
  await mode.selectOption('on');
  await count(page,1);
  await button(prefs,'OpenAI 兼容').click();
  await count(page,0);
  assert.equal((await sent(page)).length,1);
  await mode.selectOption('on');
  await count(page,1);
  assert.equal((await requests(page)).at(-1).body.model,'test-model');
  await prefs.getByLabel('添加不翻译的语言').selectOption('en');
  await count(page,0);
  await menuToggle(page);
  await count(page,1);
  await prefs.getByLabel('默认翻译').check();
  await page.waitForFunction(()=>settings.defaultTranslate);
  assert.equal(await page.locator(output).count(),1);
});

test('source language exceptions normalize Japanese, Korean and French locale tags', async t => {
  const page = await loadPage(t,'<article><p>これは日本語の文章です。</p></article>',{excludedLanguages:['ja','ko','fr']},undefined,'ja-JP');
  await page.waitForTimeout(250);
  assert.deepEqual(await sent(page),[]);
  await page.evaluate(()=>{
    document.documentElement.lang='ko_KR';
    document.querySelector('article p').textContent='한국어 문장입니다.';
  });
  await page.waitForTimeout(350);
  assert.deepEqual(await sent(page),[]);
  await page.evaluate(()=>{
    document.documentElement.lang='fr-CA';
    document.querySelector('article p').textContent='Bonjour tout le monde';
  });
  await page.waitForTimeout(350);
  assert.deepEqual(await sent(page),[]);
  await page.evaluate(()=>document.documentElement.lang='es-ES');
  await count(page,1);
});

test('sibling settings tabs keep unsaved drafts without restoring stale credentials', async t => {
  const page = await setup(t, '<p>Sample text</p>', {provider:'openai',api});
  const a = await openSettings(page);
  const b = await openSettings(page);
  assert.ok(!(await a.content()).includes(api.key));
  await a.getByLabel('模型名称').fill('draft-model');
  await button(b, '清除').click();
  await button(b, '保存并启用').click();
  await a.locator('.feedback.error').waitFor();
  assert.equal(await a.getByLabel('模型名称').inputValue(), 'draft-model');
  await button(a, '保存并启用').click();
  await a.getByText(/配置已在其他页面更新/).waitFor();
  assert.deepEqual(await page.evaluate(() => settings.api), {...api,key:''});
  assert.deepEqual(await sent(page), []);
});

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
  const page = await setup(t, '<p>Run <code>example()</code> locally.</p>');
  const prefs = await openSettings(page);
  await button(prefs, 'OpenAI 兼容').click();
  await enterApi(prefs);
  await button(prefs, '测试连接').click();
  await prefs.getByText(/连接成功/).waitFor();
  assert.deepEqual(await sent(page), ['Hello, world!']);
  assert.equal(await page.evaluate(() => 'response_format' in calls[0].body), false);
  assert.deepEqual(await page.evaluate(() => settings), {defaultTranslate:false});
  await button(prefs, '保存并启用').click();
  await menuToggle(page);
  await count(page, 1);
  assert.equal(await page.locator(output).innerText(), 'test-model Run example() locally.');
  const call = await page.evaluate(() => calls[1]);
  assert.equal(call.url, 'https://translate.test/v1/chat/completions');
  assert.equal(call.method, 'POST');
  assert.equal(call.redirect, 'error');
  assert.equal(call.anonymous, true);
  assert.equal(call.headers.Authorization, 'Bearer dummy-key');
  assert.equal(call.body.model, 'test-model');
  assert.equal(call.body.stream, false);
  assert.equal('thinking' in call.body, false);
  assert.equal('response_format' in call.body, false);
  assert.equal(call.body.messages[0].role, 'system');
  assert.match(call.body.messages[0].content, /zh-CN/);
  assert.deepEqual(call.body.messages[1], { role: 'user', content: 'Run ⟦1⟧ locally.' });
  assert.ok(!JSON.stringify(call.body).includes(api.key));
  assert.ok(!(await prefs.locator('.ui').innerHTML()).includes(api.key));
  assert.deepEqual(await page.evaluate(() => settings), { defaultTranslate:false, provider:'openai', api });
  await button(prefs, 'Google 翻译').click();
  await count(page, 1);
  assert.equal(await page.locator(output).innerText(), 'zh-CN Run example() locally.');
  assert.equal(await page.evaluate(() => calls[2].headers.Authorization), undefined);
  await button(prefs, 'OpenAI 兼容').click();
  await page.locator(output).filter({hasText:'test-model'}).waitFor();
  assert.equal((await sent(page)).length, 3);
  await prefs.getByLabel('目标语言').selectOption('ja');
  await page.locator(output + '[lang="ja"]').waitFor();
  assert.match(await page.evaluate(() => calls[3].body.messages[0].content), /日本語/);
  await prefs.getByLabel('模型名称').fill('new-model');
  await button(prefs, '保存并启用').click();
  await page.locator(output).filter({hasText:'new-model'}).waitFor();
});

test('invalid or changed endpoints cannot receive the stored key, explicit clearing enables local APIs', async t => {
  const page = await setup(t, '<p>Manual example</p>', { provider:'google', api });
  const prefs = await openSettings(page);
  await button(prefs, 'API 设置').click();
  for (const base of ['http://remote.test/v1', 'ftp://localhost/', 'https://foo:bar@example.com/v1', 'https://test.invalid/v1?token=secret', 'https://other.test/v1']) {
    await prefs.getByLabel('Base URL').fill(base);
    await button(prefs, '测试连接').click();
    await prefs.locator('.feedback.error').waitFor();
    await button(prefs, '保存并启用').click();
    await prefs.locator('.feedback.error').waitFor();
  }
  assert.deepEqual(await sent(page), []);
  assert.equal(await page.evaluate(() => settings.provider), 'google');
  await prefs.getByLabel('Base URL').fill('http://127.0.0.1:1234/v1/chat/completions/');
  await button(prefs, '清除').click();
  await button(prefs, '保存并启用').click();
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
  const prefs = await openSettings(page);
  await button(prefs, 'Google 翻译').click();
  await count(page, 1);
  await page.waitForTimeout(510);
  assert.ok(await page.evaluate(() => calls[0].aborted));
  assert.deepEqual(await sent(page), ['First paragraph','First paragraph']);
  assert.equal(await page.locator(output).innerText(), 'zh-CN First paragraph');
});

test('API errors never fall back to Google or expose response bodies, retry works', async t => {
  const page = await setup(t, '<p>Example text</p>', {provider:'openai', api});
  const prefs = await openSettings(page);
  await page.evaluate(() => { window.statusCode = 401; window.reply = '{"error":{"message":"private details"}}'; });
  await toggle(page);
  await prefs.locator('.failure').waitFor();
  assert.match(await prefs.locator('.failure').innerText(), /API Key/);
  assert.doesNotMatch(await prefs.locator('.ui').innerText(), /private details/);
  await page.evaluate(() => window.statusCode = 200);
  await prefs.locator('.failure').click();
  await prefs.locator('.failure').filter({hasText:'模型服务返回错误'}).waitFor();
  await page.evaluate(() => window.reply = null);
  await prefs.locator('.failure').click();
  await count(page, 1);
  assert.ok(await page.evaluate(() => calls.every(c => c.url.startsWith('https://translate.test/'))));
});

test('site opt-in for Google does not silently enable paid translation', async t => {
  const page = await setup(t, '<p>Sample text</p>', {provider:'openai', api, 'auto:https://reader.test':true});
  await page.waitForTimeout(350);
  assert.deepEqual(await sent(page), []);
  const prefs = await openSettings(page);
  const mode = prefs.getByLabel('本站翻译方式');
  assert.equal(await mode.inputValue(), 'default');
  await mode.selectOption('on');
  await count(page, 1);
  await mode.selectOption('off');
  await button(prefs, 'Google 翻译').click();
  await prefs.waitForFunction(() => document.querySelector('.siteMode').value === 'on');
  await button(prefs, 'OpenAI 兼容').click();
  await prefs.waitForFunction(() => document.querySelector('.siteMode').value === 'off');
});

test('a stale tab cannot restore a removed key when switching providers', async t => {
  const page = await setup(t, '<p>Example text</p>', {provider:'openai', api});
  await page.evaluate(() => settings.api = { base:'https://new.test', model:'new-model', key:'' });
  const prefs = await openSettings(page);
  await button(prefs, 'Google 翻译').click();
  await button(prefs, 'OpenAI 兼容').click();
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
    <footer><p>Footer text</p></footer>`, {provider:'openai', api, [site]:true, minParagraphWords:0});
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

test('layout classes above main do not hide the article or enable sidebars inside it', async t => {
  const page = await setup(t, `
    <div class="grid-container flex-nav-expanded"><div class="main-container fixed-sidebar">
      <main><article><p>Article text</p><div class="sidebar"><p>Sidebar text</p></div></article></main>
      <aside><article><p>Sidebar article</p></article></aside>
    </div></div>
    <div class="comments"><main><article><p>A much longer reply with its own main landmark</p></article></main></div>`);
  await toggle(page);
  await count(page, 1);
  assert.deepEqual(await sent(page), ['Article text']);
});

test('generic comment fields, semantic markup and nested replies work outside the article', async t => {
  const page = await setup(t, `<main><article><p>Original article</p></article></main>
    <section id="comments">
      <h2>Comments</h2><p>Log in to join the discussion</p>
      <div role="comment"><header>Author and date</header><p>First observation</p>
        <div class="replies"><div data-reply-id="77">
          <span class="username">Somebody</span><span class="replyText">Nested thought</span>
          <div class="actions"><p>Share it</p></div>
        </div></div>
      </div>
      <div itemscope itemtype="https://schema.org/Comment">
        <span itemprop="author">Person</span><span itemprop="text">A useful example</span>
      </div>
      <li class="comment"><div class="comment-meta"><p>Yesterday</p></div>
        <div class="comment-body"><p>Keep the <strong>important</strong> point</p><p>Another line</p></div>
        <div class="reply"><a href="#">Reply to person</a></div>
      </li>
    </section>
    <div data-testid="comment-content">Thanks</div>
    <aside><div class="comment-text">Sidebar thread</div></aside>
    <div class="related-comments"><div class="comment-body">A teaser from another discussion</div></div>
    <section aria-label="相关推荐"><div data-comment-id="2">Another recommended post</div></section>
    <section class="recommendations"><div role="comment"><p>Other post</p></div></section>`, {...ai,minParagraphWords:0});
  await toggle(page);
  await count(page,7);
  assert.deepEqual((await sent(page)).sort(), ['Original article','First observation','Nested thought',
    'A useful example','Keep the important point','Another line','Thanks'].sort());
  assert.equal(await page.locator('span.replyText '+output).count(),1);
  assert.equal(await page.locator('[itemprop=text] '+output).count(),1);
  await toggle(page);
  await count(page,0);
});

test('generic discussion detection combines headings or accessible names with repeated rows', async t => {
  const page = await setup(t, `<article><p>Main article</p></article>
    <section><h3>Comments (2)</h3><ul>
      <li><p>First discussion item</p></li><li><p>Second discussion item</p></li>
    </ul></section>
    <section aria-label="评论区"><div role="listitem"><time>Last week</time><p>Third thought</p></div></section>
    <section><h3>More stories</h3><ul><li><p>Related headline</p></li><li><p>Another teaser</p></li></ul></section>
    <section class="comments"><p>Comments have been disabled</p></section>`);
  await toggle(page);
  await count(page,4);
  assert.deepEqual((await sent(page)).sort(), ['First discussion item','Main article','Second discussion item','Third thought']);
});

test('discussion filters exclude controls, metadata, drafts and code while keeping mixed layouts', async t => {
  const page = await setup(t, `<main><article><p>Article</p>
      <div class="comment-actions"><p>Show all comments</p></div></article></main>
    <div class="ads-and-comments"><div class="advertisement"><p>Advertising text</p></div>
      <details class="all-comments" open><summary>Browse comments</summary>
      <ol class="commentlist"><li class="comment byuser comment-author-example">
        <div class="comment-author"><a href="#">Some author</a></div>
        <div class="comment-content">
          <p>Read <code>my_var</code> carefully.</p>
          <div class="comment-time"><p>Three hours ago</p></div>
          <p hidden>Not visible</p><p translate="no">Do not translate</p>
          <form><p>Fill this form</p></form><div contenteditable="true"><p>Private draft</p></div>
          <textarea>Another draft</textarea><pre>Code block here</pre>
          <button>Reply now</button><span class="score">Seven votes</span>
        </div>
      </li></ol></details>
    </div>`, {minParagraphWords:0});
  await toggle(page);
  await count(page,2);
  await page.waitForTimeout(300);
  assert.deepEqual((await sent(page)).sort(), ['Article','Read ⟦1⟧ carefully.']);
  assert.equal(await page.locator('.comment-content '+output).innerText(),'zh-CN Read my_var carefully.');
});

test('generic discussions support late loading, expansion, editing and removal', async t => {
  const page = await setup(t,'<main><article><p>Main article</p></article></main>');
  await toggle(page);
  await count(page,1);
  await page.locator('main').evaluate(el=>el.insertAdjacentHTML('beforeend',
    '<section class="discussion"><details><summary>Show replies</summary><div role="comment"><p>Late comment</p></div></details></section>'));
  await page.waitForTimeout(400);
  assert.deepEqual(await sent(page),['Main article']);
  await page.locator('summary').click();
  await count(page,2);
  await page.locator('details').evaluate(el=>el.insertAdjacentHTML('beforeend',
    '<div data-comment-id="123"><div class="reply-body">Added reply</div></div>'));
  await count(page,3);
  await page.locator('.reply-body').evaluate(el=>el.textContent='Edited reply');
  await page.locator(output).filter({hasText:'Edited reply'}).waitFor();
  await page.locator('details').evaluate(el=>el.remove());
  await count(page,1);
  assert.deepEqual(await sent(page),['Main article','Late comment','Added reply','Edited reply']);
});

test('repeated anonymous replies become eligible together and inline edits are retranslated', async t => {
  const page = await setup(t,`<article><p>Article</p></article>
    <section aria-label="Discussion"><div><time>Recently</time><p>Anonymous reply</p></div></section>
    <div class="comments" role="feed"><div role="comment"><span class="comment-copy">Original comment</span></div></div>`, {minParagraphWords:0});
  await toggle(page);
  await count(page,2);
  assert.deepEqual((await sent(page)).sort(), ['Article','Original comment']);
  await page.locator('section').evaluate(el=>el.insertAdjacentHTML('beforeend',
    '<div><time>Just now</time><p>Next reply</p><button>Vote</button></div>'));
  await count(page,4);
  await page.locator('.comment-copy').evaluate(el=>el.firstChild.data='Revised comment');
  await page.locator(output).filter({hasText:'Revised comment'}).waitFor();
  assert.deepEqual((await sent(page)).sort(), ['Anonymous reply','Article','Next reply','Original comment','Revised comment']);
});

const redditURL = 'https://www.reddit.com/r/PhD/comments/1hwv4cf/how_to_prepare_for_a_viva_if_you_want_to_pass/?rdt=48776';

test('Reddit matches the current title, post and comment bodies across layout and slot wrappers', async t => {
  const page = await setup(t, `
    <shreddit-app><div class="grid-container theme-rpl grid flex-nav-expanded">
    <div class="main-container grid fixed-sidebar xs:[&.flex-sidebar]:grid-cols-2">
    <main id="main-content">
      <shreddit-post id="t3_other"><h1 slot="title">Another post</h1><p>Other story</p></shreddit-post>
      <shreddit-post id="t3_1hwv4cf" view-context="CommentsPage">
        <h1 id="post-title-t3_1hwv4cf" slot="title">Preparing for a defence</h1>
        <div slot="flair">Post flair</div>
        <shreddit-post-text-body slot="text-body" post-id="t3_1hwv4cf">
          <template shadowrootmode="open"><slot name="text-body"></slot></template>
          <div slot="text-body"><div id="t3_1hwv4cf-post-rtjson-content" property="schema:articleBody">
            <p>Start with <strong>the thesis</strong>.</p><ol><li><p>Check the figures.</p></li></ol>
            <p translate="no">Do not send</p><p hidden>Hidden text</p>
          </div><p>Expand this post</p></div>
        </shreddit-post-text-body>
        <p>Voting and sharing</p>
      </shreddit-post>
      <shreddit-comment-tree id="comment-tree" post-id="t3_1hwv4cf"><section aria-label="Comments">
        <p>Sort comments by</p>
        <shreddit-comment postid="t3_1hwv4cf" aria-hidden="false">
          <details role="article" aria-label="Comment from an author" open>
            <summary><p>User name and score</p></summary>
            <div class="grid comment-main-grid"><div class="min-w-0">
              <div slot="comment" id="t1_aaa-comment-rtjson-content">
                <div id="t1_aaa-post-rtjson-content"><p>A reply to this post</p>
                  <p>Read the <strong>second</strong> chapter.</p><button>Like this</button>
                  <p translate="no">Excluded text</p><p hidden>Hidden in reply</p>
                </div>
              </div>
              <div slot="actionRow"><p>Share this comment</p></div>
              <div contenteditable="true"><p>Unsent draft</p></div>
            </div></div>
            <div id="comment-children">
              <shreddit-comment postid="t3_1hwv4cf" slot="children-t1_aaa-0">
                <div slot="comment"><p>Nested reply</p></div>
              </shreddit-comment>
            </div>
          </details>
        </shreddit-comment>
        <shreddit-comment postid="t3_other"><div slot="comment"><p>Wrong post</p></div></shreddit-comment>
        <shreddit-comment is-comment-deleted><div slot="comment"><p>Deleted comment</p></div></shreddit-comment>
        <shreddit-comment><article><p>Another response</p></article></shreddit-comment>
      </section></shreddit-comment-tree>
      <shreddit-comment-tree post-id="t3_other">
        <shreddit-comment><div slot="comment"><p>Other thread</p></div></shreddit-comment>
      </shreddit-comment-tree>
      <article><p>Related story</p></article>
    </main><aside><p>Community details</p>
      <shreddit-comment-tree post-id="t3_1hwv4cf">
        <shreddit-comment><div slot="comment"><p>Sidebar quote</p></div></shreddit-comment>
      </shreddit-comment-tree>
    </aside></div></div></shreddit-app>`, {}, redditURL);
  await toggle(page);
  await count(page, 7);
  await page.waitForTimeout(320);
  assert.deepEqual((await sent(page)).sort(), ['A reply to this post', 'Another response', 'Check the figures.',
    'Nested reply', 'Preparing for a defence', 'Read the second chapter.', 'Start with the thesis.']);
  assert.equal(await page.locator('shreddit-comment ' + output).count(), 4);
  await toggle(page);
  await count(page, 0);
});

test('Reddit waits for late slots and keeps only the active discussion when navigating between posts', async t => {
  const page = await setup(t, `
    <main><article><p>Unrelated recommendation</p></article>
    <shreddit-comment><p>Early comment</p></shreddit-comment></main>`,
    {'auto:https://www.reddit.com':true}, redditURL);
  await page.waitForTimeout(370);
  assert.deepEqual(await sent(page), []);
  await page.locator('main').evaluate(el => el.insertAdjacentHTML('afterbegin',
    '<shreddit-post id="t3_1hwv4cf"><h1 slot="title">First title</h1><div><p>First post</p></div></shreddit-post>'));
  await count(page, 1);
  await page.locator('shreddit-post div').evaluate(el => el.slot = 'text-body');
  await count(page, 2);
  await page.locator('main').evaluate(el=>el.insertAdjacentHTML('beforeend',
    '<shreddit-comment-tree post-id="t3_1hwv4cf"><shreddit-comment><div slot="comment"><p>First reply</p></div></shreddit-comment></shreddit-comment-tree>'));
  await count(page, 3);
  await page.evaluate(() => {
    history.pushState({}, '', '/r/test/comments/next2/another_post/');
    document.querySelector('main').insertAdjacentHTML('afterbegin',
      '<shreddit-post id="t3_next2"><h1 slot="title">Second title</h1><div slot="text-body"><p>Second post</p></div></shreddit-post>' +
      '<shreddit-comment-tree post-id="t3_next2"><shreddit-comment><div slot="comment"><p>Second reply</p></div></shreddit-comment></shreddit-comment-tree>');
  });
  await page.locator('#t3_next2 p ' + output).waitFor();
  await count(page, 3);
  assert.equal(await page.locator('shreddit-comment ' + output).innerText(), 'zh-CN Second reply');
  assert.equal(await page.locator('#t3_1hwv4cf ' + output).count(), 0);
  assert.deepEqual((await sent(page)).sort(), ['First post', 'First reply', 'First title', 'Second post', 'Second reply', 'Second title']);
  await page.evaluate(() => history.back());
  await page.locator('#t3_1hwv4cf p ' + output).waitFor();
  await count(page, 3);
  assert.equal(await page.locator('shreddit-comment ' + output).innerText(), 'zh-CN First reply');
  assert.equal(await page.locator('#t3_next2 ' + output).count(), 0);
  assert.equal((await sent(page)).length, 6);
});

test('Reddit translates expanded and lazy replies without resending earlier comments', async t => {
  const page = await setup(t, `<main><shreddit-post id="t3_1hwv4cf"><h1 slot="title">Main title</h1></shreddit-post>
    <shreddit-comment-tree><shreddit-comment postid="t3_1hwv4cf">
      <details><summary>Show thread</summary>
        <div slot="comment"><p>Initially folded</p></div>
        <shreddit-comment aria-hidden="true"><div id="t1_bbb-comment-rtjson-content"><p>Nested text</p></div></shreddit-comment>
      </details>
    </shreddit-comment>
    <shreddit-comment id="far" style="display:block;margin-top:4200px"><div slot="comment"><p>Far away</p></div></shreddit-comment>
    </shreddit-comment-tree></main>`, {...ai,minParagraphWords:0}, redditURL);
  await toggle(page);
  await count(page,1);
  await page.waitForTimeout(300);
  assert.deepEqual(await sent(page),['Main title']);
  await page.locator('summary').click();
  await count(page,2);
  await page.locator('shreddit-comment[aria-hidden]').evaluate(el=>el.setAttribute('aria-hidden','false'));
  await count(page,3);
  await page.locator('details').evaluate(el=>el.insertAdjacentHTML('beforeend',
    '<shreddit-comment><div slot="comment">Thanks</div><button>Vote</button></shreddit-comment>'));
  await count(page,4);
  assert.deepEqual(await sent(page), ['Main title','Initially folded','Nested text','Thanks']);
  await page.locator('#far').scrollIntoViewIfNeeded();
  await count(page,5);
  assert.deepEqual(await sent(page), ['Main title','Initially folded','Nested text','Thanks','Far away']);
  await toggle(page);
  await count(page,0);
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
  const prefs = await openSettings(page);
  await prefs.getByLabel('目标语言').selectOption('ja');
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
  const first = 'First item '.repeat(161).trim(); // Fill the first batch before moving the next paragraph.
  const page = await setup(t, `
    <div class="layout with-sidebar"><main><article>
      <p>${first}</p><p>Moved item</p><p>Last item</p>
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
  assert.deepEqual(await sent(page), [first,'Last item']);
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

const story = n => '<article>' + Array.from({length:n}, (_,i) => '<p>Story number ' + (i+1) + '</p>').join('') + '</article>';
const ai = {provider:'openai', api};
const requests = page => page.evaluate(() => calls);

test('Ark probe, strict batch and single retry all disable thinking for an opaque deployment ID', async t => {
  const page = await setup(t, story(2));
  const prefs = await openSettings(page);
  await button(prefs, 'OpenAI 兼容').click();
  await enterApi(prefs,{base:'https://ark.cn-beijing.volces.com/api/v3',model:'ep-demo'});
  await button(prefs, '测试连接').click();
  await prefs.getByText(/连接成功/).waitFor();
  assert.equal(await page.locator(progress).count(), 0);
  await button(prefs, '保存并启用').click();
  await prefs.getByText(/已保存并启用/).waitFor();
  await page.evaluate(() => {
    const request = window.GM_xmlhttpRequest;
    window.GM_xmlhttpRequest = options => {
      window.reply = calls.length === 1 ? JSON.stringify({choices:[{message:{content:'{"p1":"First"}'}}]}) : null;
      return request(options);
    };
  });
  await menuToggle(page);
  await count(page,2);
  const log = await requests(page);
  assert.deepEqual(log.map(c=>c.body.stream),[false,true,false]);
  assert.ok(log[1].body.response_format.json_schema.strict);
  assert.deepEqual(log[2].items,['Story number 2']);
  for (const call of log) {
    assert.equal(call.url, 'https://ark.cn-beijing.volces.com/api/v3/chat/completions');
    assert.deepEqual(call.body.thinking,{type:'disabled'});
  }
});

test('Doubao model names through a proxy disable thinking without changing unrelated compatible APIs', async t => {
  for (const [model, base, disabled] of [
    ['doubao-seed-1-6',api.base,true],
    ['volcengine/doubao-seed-2-0',api.base,true],
    ['test-model','https://ark.cn-beijing.volces.com.example.org/v1',false],
  ]) {
    const page = await setup(t, story(1), {provider:'openai',api:{model,base}});
    await toggle(page);
    await count(page,1);
    const [call] = await requests(page);
    assert.deepEqual(call.body.thinking, disabled ? {type:'disabled'} : undefined);
  }
});

for (const provider of ['google', 'openai']) {
  test(provider + ' packs a short page into one request and caches per paragraph', async t => {
    const page = await setup(t, story(10), {provider, api});
    await toggle(page);
    await count(page,10);
    assert.equal((await requests(page)).length,1);
    assert.equal((await sent(page)).length,10);
    await toggle(page);
    await page.locator('p').first().evaluate(p => p.textContent = 'Updated paragraph');
    await toggle(page);
    await count(page,10);
    const log = await requests(page);
    assert.equal(log.length,2);
    assert.deepEqual(log[1].items,['Updated paragraph']);
  });
}

test('the blue layer tracks dispatched blocks before any response, including shared requests', async t => {
  const page = await setup(t, story(32).replace('</article>', '<p>Story number 1</p></article>'), ai);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(() => {
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function(options) {
      const root = attach.call(this, options);
      if (this.dataset.duiduUi === 'progress') window.barLayers = root.children;
      return root;
    };
    window.GM_xmlhttpRequest = options => {
      calls.push(JSON.parse(options.data));
      return {abort() { options.onabort(); }};
    };
  });
  await toggle(page);
  await page.waitForFunction(() => calls.length === 2);
  const bar = page.locator(progress);
  assert.equal(await bar.getAttribute('aria-valuemax'), '33');
  assert.equal(await bar.getAttribute('aria-valuenow'), '0');
  assert.match(await bar.getAttribute('aria-valuetext'), /已发送请求，等待响应.*处理中 31 段/);
  const [sentWidth, doneWidth] = await page.evaluate(() =>
    [...barLayers].map(el => el.getBoundingClientRect().width / innerWidth));
  assert.ok(Math.abs(sentWidth - 31 / 33) < 0.001);
  assert.equal(doneWidth, 0);
  assert.equal(await page.locator(output).count(), 0);
  await toggle(page);
  assert.equal(await bar.count(), 0);
});

test('strict schema streams complete fields across split UTF-8, escapes, and out-of-order keys', async t => {
  const page = await setup(t, story(3), ai);
  await page.evaluate(() => {
    window.GM_xmlhttpRequest = options => {
      const body = JSON.parse(options.data);
      calls.push(body);
      const response = new ReadableStream({start(controller) {
        const encoder = new TextEncoder();
        window.emit = text => {
          const bytes = encoder.encode('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\r\n\r\n');
          for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        };
        window.end = () => {
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
          options.onload({status:200});
        };
      }});
      options.onloadstart({status:200, response});
      return {abort() { options.onabort(); }};
    };
  });
  await toggle(page);
  await page.waitForFunction(() => !!window.emit);
  const bar = page.locator(progress);
  assert.equal(await bar.getAttribute('aria-valuenow'), '0');
  assert.match(await bar.getAttribute('aria-valuetext'), /已发送请求，等待响应.*处理中 3 段/);
  const second = '第二段 "} , \\"p1\\":\\"fake\\" { 😄\n\\';
  await page.evaluate(second => {
    const prefix = '{\n "p2" : ' + JSON.stringify(second).slice(0,-1);
    for (const ch of prefix) emit(ch);
  }, second);
  await page.waitForTimeout(60);
  assert.equal(await page.locator(output).count(), 0);
  assert.match(await bar.getAttribute('aria-valuetext'), /正在接收译文.*已译 0 \/ 3 段/);
  assert.equal(await bar.getAttribute('aria-valuenow'), '0');
  await page.evaluate(() => emit('"'));
  await count(page,1);
  assert.equal(await page.locator('p').nth(1).locator(output).textContent(),second);
  assert.equal(await bar.getAttribute('aria-valuemax'), '3');
  assert.equal(await bar.getAttribute('aria-valuenow'), '1');
  assert.match(await bar.getAttribute('aria-valuetext'), /处理中 2 段/);
  assert.deepEqual(await bar.boundingBox(), {x:0,y:0,width:1024,height:4});
  assert.equal(await bar.evaluate(el => getComputedStyle(el).pointerEvents), 'none');
  await page.evaluate(() => {
    emit(', "p3":"\\u7b');
    emit('2c三段", "p1":"第一段"}');
    end();
  });
  await count(page,3);
  assert.deepEqual(await page.locator(output).allTextContents(),['第一段',second,'第三段']);
  const log = await requests(page);
  assert.equal(log.length,1);
  assert.equal(log[0].stream,true);
  assert.deepEqual(JSON.parse(log[0].messages[1].content), {
    p1:'Story number 1', p2:'Story number 2', p3:'Story number 3',
  });
  assert.deepEqual(log[0].response_format, {
    type:'json_schema', json_schema:{name:'translation',strict:true,schema:{
      type:'object', required:['p1','p2','p3'], additionalProperties:false,
      properties:{p1:{type:'string'},p2:{type:'string'},p3:{type:'string'}},
    }},
  });
  await bar.waitFor({state:'detached'});
});

test('one missing ID uses one single request, unrelated IDs are ignored', async t => {
  const page = await setup(t, story(3), ai);
  await page.evaluate(() => {
    const request = window.GM_xmlhttpRequest;
    window.GM_xmlhttpRequest = options => {
      if (!calls.length) window.reply = JSON.stringify({choices:[{message:{content:
        '{"p3":"Third answer","p99":"Stray","p02":"Wrong key","p1":"First answer","p1":"Duplicate"}'}}]});
      else window.reply = null;
      return request(options);
    };
  });
  await toggle(page);
  await count(page,3);
  const log = await requests(page);
  assert.equal(log.length,2);
  assert.deepEqual(log[1].items,['Story number 2']);
  assert.equal(log[1].body.stream,false);
  assert.equal('response_format' in log[1].body, false);
  assert.deepEqual(await page.locator(output).allTextContents(),['First answer','test-model Story number 2','Third answer']);
});

test('three missing paragraphs out of ten share one retry with fresh IDs', async t => {
  const page = await setup(t, story(10), ai);
  await page.evaluate(() => {
    const request = window.GM_xmlhttpRequest;
    window.GM_xmlhttpRequest = options => {
      const content = JSON.stringify(Object.fromEntries([10,8,7,5,4,3,1].map(id => ['p'+id,'Result '+id])));
      window.reply = calls.length ? null : JSON.stringify({choices:[{message:{content}}]});
      window.delay = calls.length ? 250 : 10;
      return request(options);
    };
  });
  await toggle(page);
  await count(page,7);
  await count(page,10);
  const log = await requests(page);
  assert.deepEqual(log.map(call => call.items.length), [10,3]);
  assert.deepEqual(JSON.parse(log[1].text), {
    p1:'Story number 2', p2:'Story number 6', p3:'Story number 9',
  });
  const schema = log[1].body.response_format.json_schema.schema;
  assert.deepEqual(schema.required, ['p1','p2','p3']);
  assert.deepEqual(Object.keys(schema.properties), schema.required);
  assert.deepEqual(await page.locator(output).allTextContents(), Array.from({length:10}, (_, i) =>
    ([2,6,9].includes(i+1) ? 'test-model Story number ' : 'Result ') + (i+1)));
});

test('nested fields, non-strings and whitespace are never accepted as translations', async t => {
  const page = await setup(t, story(5), ai);
  await page.evaluate(() => {
    const request = window.GM_xmlhttpRequest;
    window.GM_xmlhttpRequest = options => {
      const content = JSON.stringify({
        p1:{p2:'Wrong'}, p2:['Wrong',{p1:'Wrong'}], p3:17, p4:'   ', p5:'Fifth answer',
      });
      window.reply = calls.length ? null : JSON.stringify({choices:[{message:{content}}]});
      return request(options);
    };
  });
  await toggle(page);
  await count(page,5);
  const log = await requests(page);
  assert.deepEqual(log.map(c=>c.items.length), [5,4]);
  assert.deepEqual(log[1].items, log[0].items.slice(0,4));
  assert.equal(await page.locator(output).last().textContent(), 'Fifth answer');
});

test('buffered SSE ending mid-string keeps the last complete field and groups the rest', async t => {
  const page = await setup(t, story(3), ai);
  await page.evaluate(() => {
    const request = window.GM_xmlhttpRequest;
    window.GM_xmlhttpRequest = options => {
      const packet = {choices:[{delta:{content:'{"p2":"Complete","p1":"Cut off'},finish_reason:'length'}]};
      window.reply = calls.length ? null : 'data: ' + JSON.stringify(packet) + '\n\ndata: [DONE]\n\n';
      return request(options);
    };
  });
  await toggle(page);
  await count(page,3);
  const log = await requests(page);
  assert.deepEqual(log.map(c=>c.items.length), [3,2]);
  assert.deepEqual(log[1].items, ['Story number 1','Story number 3']);
  assert.deepEqual(await page.locator(output).allTextContents(),
    ['test-model Story number 1','Complete','test-model Story number 3']);
});

test('retries stay separate from new paragraphs and from other incomplete batches', async t => {
  const page = await setup(t, story(19), ai);
  await page.evaluate(() => {
    const request = window.GM_xmlhttpRequest;
    window.GM_xmlhttpRequest = options => {
      window.reply = null;
      if (calls.length < 2) {
        const rows = JSON.parse(JSON.parse(options.data).messages[1].content);
        const content = JSON.stringify(Object.fromEntries(Object.entries(rows).slice(2).map(([key,text]) => [key,'test-model '+text])));
        window.reply = JSON.stringify({choices:[{message:{content}}]});
      }
      return request(options);
    };
  });
  await toggle(page);
  await count(page,19);
  const log = await requests(page);
  assert.deepEqual(log.map(call => call.items.length), [15,4,2,2]);
  assert.deepEqual(log[2].items, ['Story number 1','Story number 2']);
  assert.deepEqual(log[3].items, ['Story number 16','Story number 17']);
});

test('a second omission stops automatic retries and manual retry keeps successful results', async t => {
  const page = await setup(t, story(4), ai);
  await page.evaluate(() => {
    const request = window.GM_xmlhttpRequest;
    window.GM_xmlhttpRequest = options => {
      const content = ['{}', '{"p2":"Second result"}'][calls.length];
      window.reply = content ? JSON.stringify({choices:[{message:{content}}]}) : null;
      return request(options);
    };
  });
  await toggle(page);
  const prefs = await openSettings(page);
  await prefs.locator('.failure').waitFor();
  await page.waitForTimeout(420);
  assert.deepEqual((await requests(page)).map(c => c.items.length), [4,4]);
  assert.deepEqual(await page.locator(output).allTextContents(), ['Second result']);
  await prefs.locator('.failure').click();
  await count(page,4);
  const log = await requests(page);
  assert.equal(log.length,3);
  assert.deepEqual(log[2].items, ['Story number 1','Story number 3','Story number 4']);
});

test('Google retries empty segments together if the separators are intact', async t => {
  const page = await setup(t, story(4));
  await page.evaluate(() => {
    const request = window.GM_xmlhttpRequest;
    window.GM_xmlhttpRequest = options => {
      window.reply = calls.length ? null : JSON.stringify([[['First⟦P1⟧⟦P2⟧⟦P3⟧Fourth']]]);
      return request(options);
    };
  });
  await toggle(page);
  await count(page,4);
  const log = await requests(page);
  assert.equal(log.length,2);
  assert.deepEqual(log[1].items, ['Story number 2','Story number 3']);
  assert.deepEqual(await page.locator(output).allTextContents(), ['First','zh-CN Story number 2','zh-CN Story number 3','Fourth']);
});

test('Google never shifts translations after a broken paragraph separator', async t => {
  const page = await setup(t, story(3));
  await page.evaluate(() => {
    const request = window.GM_xmlhttpRequest;
    window.GM_xmlhttpRequest = options => {
      window.reply = calls.length ? null : JSON.stringify([[['Wrong⟦P2⟧order⟦P1⟧ignored']]]);
      return request(options);
    };
  });
  await toggle(page);
  await count(page,3);
  assert.deepEqual((await requests(page)).map(c=>c.items.length),[3,1,1,1]);
  assert.deepEqual(await page.locator(output).allTextContents(),[1,2,3].map(i=>'zh-CN Story number '+i));
});

test('stream rejection retries the same endpoint without streaming and remembers it', async t => {
  const page = await setup(t, story(3), ai);
  await page.evaluate(() => {
    const request = window.GM_xmlhttpRequest;
    window.GM_xmlhttpRequest = options => {
      window.statusCode = JSON.parse(options.data).stream ? 422 : 200;
      window.reply = window.statusCode === 422 ? '{"error":{"message":"Streaming is not supported"}}' : null;
      return request(options);
    };
  });
  await toggle(page);
  await count(page,3);
  await page.locator('article').evaluate(el => el.insertAdjacentHTML('beforeend','<p>Next item</p><p>Another item</p>'));
  await count(page,5);
  const log = await requests(page);
  assert.deepEqual(log.map(c=>c.body.stream),[true,false,false]);
  assert.deepEqual(log[0].body.response_format,log[1].body.response_format);
  assert.ok(log.every(c=>c.body.response_format.json_schema.strict));
  assert.ok(log.every(c=>c.url===log[0].url));
});

test('a rejected schema pauses the queue without downgrading or exposing the error body', async t => {
  const page = await setup(t, story(32), ai);
  await page.evaluate(() => {
    window.GM_xmlhttpRequest = options => {
      calls.push(JSON.parse(options.data));
      const error = {param:'response_format',message:'json_schema request rejected with stream=true. Sensitive details'};
      const response = new Response(JSON.stringify({error})).body;
      options.onloadstart({status:400,response});
      options.onload({status:400});
      return {abort() { options.onabort(); }};
    };
  });
  await toggle(page);
  const prefs = await openSettings(page);
  await prefs.locator('.failure').waitFor();
  const message = await prefs.locator('.failure').textContent();
  assert.match(message, /JSON Schema/);
  assert.doesNotMatch(message, /Sensitive details/);
  await page.waitForTimeout(420);
  const log = await requests(page);
  assert.equal(log.length,1);
  assert.equal(log[0].response_format.type,'json_schema');
  assert.equal(await page.locator(output).count(),0);
});

test('rate limit pauses all pending batches without per-paragraph fallbacks', async t => {
  const page = await setup(t, story(32), ai);
  await page.evaluate(()=>window.statusCode = 429);
  await toggle(page);
  await page.waitForTimeout(650);
  assert.equal((await requests(page)).length,1);
  await page.evaluate(()=>window.statusCode = 200);
  const prefs = await openSettings(page);
  await prefs.locator('.failure').click();
  await count(page,32);
  assert.ok((await requests(page)).every(c => c.items.length <= 15));
});

test('scrolling preserves queue order and still loads distant content on demand', async t => {
  const page = await setup(t, '<style>p{height:90px;margin:0}</style>'+story(100), ai);
  await page.evaluate(()=>window.delay=460);
  await toggle(page);
  await page.waitForFunction(()=>calls.length===1);
  await page.evaluate(()=>scrollTo(0, 90*70));
  await page.waitForFunction(()=>calls.length>=2);
  const log = await requests(page);
  assert.deepEqual(log[0].items, Array.from({length:15}, (_, i) => 'Story number '+(i+1)));
  assert.equal(log[1].items[0],'Story number 16');
  assert.ok(log[1].items.includes('Story number 71'));
  assert.ok(!log.flatMap(c=>c.items).includes('Story number 50'));
  await toggle(page);
  await page.waitForTimeout(650);
  assert.equal((await requests(page)).length,2);
  assert.equal(await page.locator(output).count(),0);
});

test('batch sizes, concurrent requests and first-screen budget stay bounded', async t => {
  const page = await setup(t, '<article>'+Array.from({length:38},(_,i)=>
    '<p style="height:40px;margin:0">Paragraph '+i+' '+'word '.repeat(35)+'</p>').join('')+'</article>',ai);
  await page.evaluate(()=> {
    const request=window.GM_xmlhttpRequest;
    window.delay=520;
    window.running=0;
    window.peak=0;
    window.GM_xmlhttpRequest=options=>{
      window.peak=Math.max(peak,++window.running);
      const load=options.onload;
      options.onload=response=>{window.running--;load(response);};
      return request(options);
    };
  });
  await toggle(page);
  await count(page,38);
  const log = await requests(page);
  assert.equal(await page.evaluate(()=>peak),2);
  assert.ok(log.length<=4);
  assert.ok(log[0].items.join('').length<=1000);
  assert.ok(log.every(c=>c.items.length<=15 && c.items.join('').length<=3000));
});

test('truncated JSON and corrupted placeholders preserve complete fields and retry only damaged ones', async t => {
  const page = await setup(t, '<article><p>Keep <code>value</code></p><p>Second item</p><p>Third item</p></article>',{...ai,minParagraphWords:0});
  await page.evaluate(() => {
    const request = window.GM_xmlhttpRequest;
    window.GM_xmlhttpRequest = options => {
      window.reply = !calls.length ? JSON.stringify({choices:[{finish_reason:'length',message:{content:
        '{"p1":"Missing placeholder","p2":"Good","p3":"Unfinished'}}]}) : null;
      return request(options);
    };
  });
  await toggle(page);
  await count(page,3);
  assert.deepEqual((await requests(page)).map(c=>c.items),[
    ['Keep ⟦1⟧','Second item','Third item'],['Keep ⟦1⟧','Third item'],
  ]);
  assert.deepEqual(await page.locator(output).allTextContents(),['test-model Keep value','Good','test-model Third item']);
});

test('stopping an active stream clears early translations and prevents late writes', async t => {
  const page = await setup(t,story(2),ai);
  await page.evaluate(() => {
    window.GM_xmlhttpRequest = options => {
      const response = new ReadableStream({start(controller) {
        window.emit = id => {
          const content = id === 1 ? '{"p1":"Item 1"' : ',"p2":"Item 2"}';
          controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n'));
          if (id===2) controller.close();
        };
        emit(1);
      }});
      options.onloadstart({status:200,response});
      return {abort(){window.aborted = true;options.onabort();}};
    };
  });
  await toggle(page);
  await count(page,1);
  await toggle(page);
  await page.evaluate(()=>emit(2));
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(()=>window.aborted),true);
  assert.equal(await page.locator(output).count(),0);
});

const cacheRows = settings => Object.entries(settings)
  .filter(([key]) => /^translations:v1:\d+$/.test(key)).flatMap(([,rows]) => rows);

test('persistent caching is opt-in, syncs across settings tabs and clears without retranslation', async t => {
  const page = await setup(t, story(2), ai);
  const prefs = await openSettings(page);
  const other = await openSettings(page);
  const enabled = prefs.getByLabel('持久化缓存');
  const days = other.getByLabel('缓存有效期');
  assert.equal(await enabled.isChecked(), false);
  assert.equal(await days.inputValue(), '30');
  assert.equal(await days.isDisabled(), true);
  await menuToggle(page);
  await count(page, 2);
  assert.deepEqual(cacheRows(await page.evaluate(() => settings)), []);
  await menuToggle(page);
  await enabled.check();
  await days.and(other.locator(':enabled')).waitFor();
  for (const invalid of ['0','366','1.5','']) {
    await days.fill(invalid);
    await days.press('Enter');
    assert.equal(await days.inputValue(), '30');
  }
  await days.fill('7');
  await days.press('Enter');
  await prefs.waitForFunction(() => document.querySelector('[aria-label="缓存有效期"]').value === '7');
  await menuToggle(page);
  await count(page, 2);
  const saved = await page.evaluate(() => settings);
  assert.equal(cacheRows(saved).length, 2);
  assert.equal(saved.translationCachePolicy.days, 7);
  await button(prefs, '清空缓存').click();
  await prefs.getByText('已清空所有网站的翻译缓存。').waitFor();
  assert.deepEqual(cacheRows(await page.evaluate(() => settings)), []);
  assert.deepEqual(await page.evaluate(() => settings.api), api);
  assert.equal(await page.locator(output).count(), 2);
  assert.equal((await requests(page)).length, 2);
  await menuToggle(page);
  await menuToggle(page);
  await count(page, 2);
  assert.equal((await requests(page)).length, 3);
  await enabled.uncheck();
  await days.and(other.locator(':disabled')).waitFor();
  const off = await page.evaluate(() => settings);
  const after = await setup(t, story(3), off);
  await toggle(after);
  await count(after, 3);
  assert.equal((await sent(after)).length, 3);
  assert.deepEqual(cacheRows(await after.evaluate(() => settings)), cacheRows(off));
});

for (const provider of ['google', 'openai']) {
  test(provider + ' reuses persisted paragraphs on a new page and batches only misses', async t => {
    const page = await setup(t, story(10), {provider, api, translationCachePolicy:{enabled:true}});
    await toggle(page);
    await count(page, 10);
    const saved = await page.evaluate(() => settings);
    assert.equal(cacheRows(saved).length, 10);
    assert.equal((await requests(page)).length, 1);
    assert.deepEqual(await sent(page), Array.from({length:10}, (_,i) => 'Story number ' + (i+1)));
    const again = await setup(t, story(10), saved, 'https://reader.test/other');
    await toggle(again);
    await count(again, 10);
    assert.deepEqual(await sent(again), []);
    assert.deepEqual(await again.locator(output).allTextContents(), await page.locator(output).allTextContents());
    const edited = await setup(t, story(4).replace('number 1','version A').replace('number 3','version B'), saved);
    await toggle(edited);
    await count(edited, 4);
    assert.deepEqual(await sent(edited), ['Story version A', 'Story version B']);
    assert.equal((await requests(edited)).length, 1);
    const other = await setup(t, story(2), saved, 'https://other.test/article');
    await toggle(other);
    await count(other, 2);
    assert.equal((await sent(other)).length, 2);
  });
}

test('cache entries omit credentials and source text and keep provider, key, language and model separate', async t => {
  const html = '<article><p>Private source sentence.</p></article>';
  const page = await setup(t, html, {...ai, translationCachePolicy:{enabled:true}});
  await page.evaluate(() => window.reply = JSON.stringify({choices:[{message:{content:'模拟译文。'}}]}));
  await toggle(page);
  await count(page, 1);
  const saved = await page.evaluate(() => settings);
  const rows = cacheRows(saved);
  assert.equal(rows.length, 1);
  assert.equal(rows[0][2], '模拟译文。');
  assert.doesNotMatch(JSON.stringify(rows), /Private source|translate\.test|dummy-key|test-model|reader\.test/);
  const replay = await setup(t, html, saved);
  await toggle(replay);
  await count(replay, 1);
  assert.equal(await replay.locator(output).innerText(), '模拟译文。');
  assert.deepEqual(await sent(replay), []);
  for (const change of [{provider:'google'}, {api:{...api, key:'different'}}, {api:{...api, model:'next'}},
    {api:{...api,base:'https://another.test'}}, {target:'ja'}]) {
    const next = await setup(t, html, {...saved, ...change});
    await toggle(next);
    await count(next, 1);
    assert.equal((await sent(next)).length, 1);
  }
});

test('clearing the cache prevents a delayed response from restoring it', async t => {
  const page = await setup(t, story(1), {...ai, translationCachePolicy:{enabled:true}});
  const prefs = await openSettings(page);
  await page.evaluate(() => window.delay = 900);
  await menuToggle(page);
  await page.waitForFunction(() => calls.length === 1);
  await button(prefs, '清空缓存').click();
  await prefs.getByText('已清空所有网站的翻译缓存。').waitFor();
  await count(page, 1);
  assert.deepEqual(cacheRows(await page.evaluate(() => settings)), []);
  await page.evaluate(() => window.delay = 10);
  await menuToggle(page);
  await menuToggle(page);
  await count(page, 1);
  assert.equal((await requests(page)).length, 2);
});

test('automatic translation expires old results and does not persist unchanged text or rejected results', async t => {
  const page = await loadPage(t, story(2), {translationCachePolicy:{enabled:true}}, undefined, 'en');
  await count(page, 2);
  const saved = await page.evaluate(() => settings);
  const replay = await loadPage(t, story(2), saved, undefined, 'en');
  await count(replay, 2);
  assert.deepEqual(await sent(replay), []);
  for (const row of cacheRows(saved)) row[1] -= 31 * 86400000;
  const expired = await loadPage(t, story(2), saved, undefined, 'en');
  await count(expired, 2);
  assert.equal((await sent(expired)).length, 2);

  const same = await setup(t, story(1), {...ai, translationCachePolicy:{enabled:true}});
  await same.evaluate(() => window.reply = JSON.stringify({choices:[{message:{content:'Story number 1'}}]}));
  await toggle(same);
  await same.waitForFunction(() => calls.length === 1 && !document.querySelector('[role="progressbar"]'));
  assert.deepEqual(cacheRows(await same.evaluate(() => settings)), []);

  const rejected = await setup(t, '<p>Example with <code>literal</code> here.</p>', {...ai, translationCachePolicy:{enabled:true}});
  await rejected.evaluate(() => window.reply = JSON.stringify({choices:[{message:{content:'缺少占位符'}}]}));
  await toggle(rejected);
  const prefs = await openSettings(rejected);
  await prefs.locator('.failure').waitFor();
  assert.deepEqual(cacheRows(await rejected.evaluate(() => settings)), []);
});

// Site fixtures use the public OpenReview component structure and synthetic text.
const reviewField = (label, content, extra = '') =>
  '<div><strong class="note-content-field">' + label + ':</strong> ' + extra +
  '<span class="note-content-value">' + content + '</span></div>';

test('OpenReview skips even multiword venue names but keeps news and explicit single-paragraph requests', async t => {
  const page = await loadPage(t, `<main><section id="news"><h4>Important submission news</h4></section>
    <section id="active-venues"><ul class="conferences list-unstyled"><li><h2>Active Conference Title</h2></li></ul></section>
    <section id="all-venues"><ul class="conferences list-inline"><li><h2><a href="/group?id=x">Long Venue Name</a></h2></li></ul></section>
    </main>`, {minParagraphWords:0}, 'https://openreview.net/', 'en');
  await count(page, 1);
  assert.deepEqual(await sent(page), ['Important submission news']);
  await page.locator('a').hover();
  await page.keyboard.press('Alt+q');
  await count(page, 2);
  assert.equal((await sent(page)).at(-1), 'Long Venue Name');
  const list = await loadPage(t, `<main><p>More conference details</p>
    <ul class="row_abc"><li><h2><a href="/group?id=test">Long Venue Name</a></h2></li></ul>
    </main>`, {}, 'https://openreview.net/all-venues', 'en');
  await count(list, 1);
  assert.deepEqual(await sent(list), ['More conference details']);
});

test('OpenReview separates topic text, inline reviews and Markdown from controls and hidden fields', async t => {
  const page = await loadPage(t, `<main><div class="forum-note">
    <div class="forum-title"><h2 class="citation_title">Research paper title</h2><div class="forum-content-link">Download full paper</div></div>
    <div class="forum-authors">Author One and Author Two</div>
    <div class="note-content">${reviewField('Keywords','Machine learning')}
      ${reviewField('TL;DR','Brief paper summary')}
      ${reviewField('Abstract','A complete abstract')}
      ${reviewField('Comments','Private draft text','<span class="private-contents-icon"></span>')}
    </div></div><div class="forum-replies-container"><div id="forum-replies">
    <div class="note"><div class="heading"><h4><strong>Reviewer suggestions</strong></h4></div>
      <div class="subheading">Reviewer Alice</div><div class="note-content">
      ${reviewField('Rating','Eight out of ten')}${reviewField('Reviewer Confidence','Very confident')}
      ${reviewField('Confidential Comments To Area Chair','Do not share this')}
      <div><strong class="note-content-field">Strengths:</strong>
        <div class="note-content-value markdown-rendered"><p>The examples help.</p><ul><li>Excellent evidence here.</li></ul></div></div>
      </div><div class="note"><div class="heading"><h4><span>Reply by anonymous reviewer</span></h4></div>
      <div class="note-content">${reviewField('Reply','We appreciate this feedback.')}</div></div></div>
    <div class="note-private"><div class="note-content">${reviewField('Review','Private review content')}</div></div>
    <div class="note deleted"><div class="note-content">${reviewField('Review','Deleted review content')}</div></div>
    <form><div class="note-content">${reviewField('Review','Editable draft text')}</div></form>
    </div></div></main>`, ai, 'https://openreview.net/forum?id=test', 'en');
  await count(page, 7);
  assert.deepEqual((await sent(page)).sort(), ['Research paper title','Brief paper summary','A complete abstract',
    'Reviewer suggestions','The examples help.','Excellent evidence here.','We appreciate this feedback.'].sort());
  await page.locator('.note-content-value').filter({hasText:'A complete abstract'}).hover();
  await page.keyboard.press('Alt+q');
  await count(page, 6);
  assert.equal((await sent(page)).length, 7);
});

test('OpenReview waits for dynamic review fields, observes expansion, edits and removal', async t => {
  const page = await loadPage(t, '<main><p>Loading the submission</p><div id="forum-replies"></div></main>',
    {}, 'https://openreview.net/forum?id=dynamic', 'en');
  await page.waitForTimeout(280);
  assert.deepEqual(await sent(page), []);
  await page.locator('#forum-replies').evaluate((el, fields) => {
    el.innerHTML = '<div class="note-content-container collapsed"><div class="note-content">' + fields + '</div></div>';
  }, reviewField('Summary', 'Delayed reviewer summary'));
  await page.waitForTimeout(320);
  assert.deepEqual(await sent(page), []);
  await page.locator('.note-content-container').evaluate(el => el.classList.remove('collapsed'));
  await count(page, 1);
  await page.locator('.note-content-value').evaluate(el => el.firstChild.data = 'New reviewer summary');
  await page.locator(output).filter({hasText:'New reviewer summary'}).waitFor();
  await page.locator('.note-content-field').evaluate(el => el.firstChild.data = 'Rating:');
  await count(page, 0);
  assert.deepEqual(await sent(page), ['Delayed reviewer summary','New reviewer summary']);
});

test('OpenReview handles search and group listings after a same-document route change', async t => {
  for (const route of ['search','group']) {
    const page = await loadPage(t, '<main><p>Home page news</p></main>', {}, 'https://openreview.net/', 'en');
    await count(page, 1);
    await page.evaluate(({route,fields}) => {
      history.pushState(null,'','/' + route + '?id=example');
      document.querySelector('main').innerHTML = '<p>Filter your results</p><div class="note"><h4><a>New article title</a>' +
        '<a class="pdf-link">View full paper</a></h4><div class="note-authors">Sample Author</div>' +
        '<div class="note-content">' + fields + '</div></div>';
    }, {route, fields:reviewField('Abstract','New article abstract')});
    await count(page, 2);
    assert.deepEqual(await sent(page), ['Home page news','New article title','New article abstract']);
  }
});

test('arXiv abstract pages keep the paper title and abstract without labels or author metadata', async t => {
  const page = await loadPage(t, `<main><div class="subheader"><h1>Computer Science</h1></div><div id="abs">
    <h1 class="title mathjax"><span class="descriptor">Title:</span>Sample research article</h1>
    <div class="authors">Sample Author</div><div id="download-button-info">View a PDF copy</div>
    <blockquote class="abstract mathjax"><span class="descriptor">Abstract:</span>We propose a new algorithm.</blockquote>
    <div class="metatable"><p>Subject area information</p></div></div>
    <section class="submission-history"><h2>Submission history</h2></section></main>`,
    {}, 'https://arxiv.org/abs/2601.00123v2', 'en');
  await count(page, 2);
  assert.deepEqual(await sent(page), ['Sample research article','We propose a new algorithm.']);
  await menuToggle(page);
  await count(page, 0);
  assert.equal(await page.locator('h1.title').innerText(), 'Title:Sample research article');
});

test('arXiv HTML retains captions and inline math while skipping indexes, tables, equations and bibliography', async t => {
  const page = await loadPage(t, `<article class="ltx_document">
    <h1 class="ltx_title">Paper title</h1><div class="ltx_authors"><p>Alice Example</p></div>
    <section class="ltx_abstract"><p>Our paper abstract</p></section>
    <div class="ltx_TOC"><p>Table of contents</p></div>
    <section><h2 class="ltx_title"><span class="ltx_tag">2.1 </span>Main results</h2>
    <p class="ltx_p">We compute <math><mi>x</mi></math> exactly.</p>
    <table class="ltx_equation"><tr><td>Display equation</td></tr></table>
    <figure><table class="ltx_tabular"><tr><td>Data cell</td></tr></table>
      <figcaption class="ltx_caption"><span class="ltx_tag">Table 1:</span>Measured quality</figcaption></figure></section>
    <section class="ltx_bibliography"><h2>All references</h2><p>Never send this citation.</p></section>
    </article><div class="comments"><article><p>Unrelated site discussion</p><time>Today</time></article></div>`,
    ai, 'https://arxiv.org/html/2601.00123v1', 'en');
  await count(page, 5);
  assert.deepEqual(await sent(page), ['Paper title','Our paper abstract','Main results','We compute ⟦1⟧ exactly.','Measured quality']);
  assert.match(await page.locator('p.ltx_p ' + output).innerText(), /We compute x exactly/);
  await page.locator('.ltx_bibliography p').hover();
  await page.keyboard.press('Alt+q');
  await count(page, 6);
  assert.equal((await sent(page)).at(-1), 'Never send this citation.');
});

test('arXiv lists include available abstracts without submission comments', async t => {
  const page = await loadPage(t, `<main><div id="dlpage"><h1>Artificial Intelligence</h1>
    <dl id="articles"><dt>Download paper</dt><dd><div class="meta">
      <div class="list-title"><span class="descriptor">Title:</span>Efficient neural networks</div>
      <div class="list-authors">Many authors</div><div class="list-comments">Conference preprint</div>
      <div class="list-subjects">Machine learning</div><p class="mathjax">The abstract goes here.</p>
    </div></dd></dl></div></main>`, {}, 'https://arxiv.org/list/cs.AI/new', 'en');
  await count(page, 2);
  assert.deepEqual(await sent(page), ['Efficient neural networks', 'The abstract goes here.']);
});

test('arXiv search switches between visible abstract variants and excludes the expand link', async t => {
  const page = await loadPage(t, `<main><ol><li class="arxiv-result">
    <p class="list-title">Download full text</p><p class="title">A search result</p><p class="authors">Some Author</p>
    <p class="abstract"><span class="search-hit">Abstract</span>:
    <span class="abstract-short">Short abstract here. <a onclick="">Read more</a></span>
    <span class="abstract-full" style="display:none">A longer abstract here. <a onclick="">Show less</a></span></p>
    </li></ol></main>`, {}, 'https://arxiv.org/search/?query=test', 'en');
  await count(page, 2);
  assert.deepEqual(await sent(page), ['A search result', 'Short abstract here.']);
  await page.evaluate(() => {
    document.querySelector('.abstract-short').style.display = 'none';
    document.querySelector('.abstract-full').style.display = 'inline';
  });
  await page.locator('.abstract-full ' + output).waitFor();
  await count(page, 2);
  assert.deepEqual(await sent(page), ['A search result','Short abstract here.','A longer abstract here.']);
});

test('site rules cannot match a lookalike host or unrelated path, and preserve opt-outs', async t => {
  for (const url of ['https://arxiv.org.example.test/abs/1','https://arxiv.org/help/abs/1','https://openreview.net/forum-tools',
    'https://github.com.example.test/team/project/issues/7','https://github.com/team/project/issues/new']) {
    const page = await loadPage(t, '<article><p>Generic article content</p></article>', {}, url, 'en');
    await count(page, 1);
    assert.deepEqual(await sent(page), ['Generic article content']);
  }
  const page = await loadPage(t, '<main><h1 class="title">Article title</h1></main>',
    {excludedDomains:['arxiv.org']},'https://arxiv.org/abs/1','en');
  await page.waitForTimeout(280);
  assert.deepEqual(await sent(page), []);
  await menuToggle(page);
  await count(page, 1);
});

const projectRow = (name, description) => `<li class="project-row">
  <div class="project-details"><div class="flex-wrapper">
    <div class="project-title"><h2><a href="/example/project">
      <span class="project-full-name"><span class="namespace-name">Example / Team / </span><span class="project-name">${name}</span></span>
    </a></h2></div>
    <div class="description"><p>${description}</p></div>
  </div></div></li>`;

test('self-managed GitLab skips repository paths in initial and dynamically loaded rows', async t => {
  const page = await loadPage(t, '<main><ul class="projects-list">' +
    projectRow('Sample Tools', 'Tools for input / output processing.') + '</ul></main>',
    {...ai, minParagraphWords:0}, 'https://code.example.test/', 'en',
    '<head><meta content="GitLab" property="og:site_name"></head>');
  await count(page, 1);
  await page.locator('.projects-list').evaluate((list, html) => list.insertAdjacentHTML('beforeend', html),
    projectRow('Second Project', 'Another useful description.'));
  await count(page, 2);
  assert.deepEqual(await sent(page), ['Tools for input / output processing.', 'Another useful description.']);
  assert.equal(await page.locator('.project-title ' + output).count(), 0);
  assert.equal(await page.locator('.description ' + output).count(), 2);
});

test('GitLab project rules leave descriptions, other headings and non-GitLab sites alone', async t => {
  const html = '<main><h2>Projects / Dashboard</h2><ul class="projects-list">' +
    projectRow('Sample Tools', 'Project documentation goes here.') + '</ul></main>';
  const page = await loadPage(t, html, {}, 'https://gitlab.com/dashboard/projects', 'en');
  await count(page, 2);
  assert.deepEqual(await sent(page), ['Projects / Dashboard', 'Project documentation goes here.']);
  const other = await loadPage(t, html, {}, 'https://gitlab.com.example.test/', 'en');
  await count(other, 3);
  assert.ok((await sent(other)).includes('Example / Team / Sample Tools'));
});

const issueBody = content => `<div data-testid="issue-body" class="react-issue-body">
  <div class="headerRow"><div class="commentBorder">
    <div data-testid="issue-body-header-author">Sample Author</div>
    <div data-testid="issue-body-viewer"><div data-testid="markdown-body" class="markdown-body">
      <div class="markdown-body safe-html-box">${content}</div>
    </div></div>
  </div></div></div>`;

test('GitHub Issues translate the title and description, preserving inline code locally', async t => {
  const page = await loadPage(t, `<main>
    <h1><bdi data-testid="issue-title">Missing output files</bdi><span>#42</span></h1>
    <div data-testid="issue-title-sticky">Duplicate sticky title</div>
    ${issueBody(`<p><strong>Summary</strong></p>
      <p>Calling <code class="notranslate">save()</code> fails.</p>
      <pre class="notranslate"><code>Do not submit this code</code></pre>
      <ul><li>Run the example</li></ul><p hidden>Hidden information</p>
      <p class="notranslate">Excluded information</p><p translate="no">Explicit opt out</p>`)}
    <div data-testid="issue-viewer-metadata-pane">Sidebar text</div>
    <div data-testid="markdown-body"><p>Unsubmitted preview</p></div>
  </main>`, ai, 'https://github.com/team/project/issues/42#issue-123', 'en');
  await count(page, 3);
  assert.deepEqual(await sent(page), ['Missing output files','Calling ⟦1⟧ fails.','Run the example']);
  assert.match(await page.locator('p ' + output).innerText(), /Calling save\(\) fails\./);
  await menuToggle(page);
  await count(page, 0);
  assert.equal(await page.locator('h1').textContent(), 'Missing output files#42');
  assert.equal(await page.locator('p code').textContent(), 'save()');
});

test('GitHub Issues follow in-page navigation and newly rendered comments without translating timeline events', async t => {
  const page = await setup(t, '<main><article class="markdown-body"><p>Repository overview</p></article></main>',
    {}, 'https://github.com/team/project');
  await menuToggle(page);
  await count(page, 1);
  await page.evaluate(body => {
    history.pushState(null, '', '/team/project/issues/7/');
    document.querySelector('main').innerHTML = body +
      '<div data-testid="issue-viewer-comments-container"><ol id="issue-timeline"><li>Added a label</li></ol></div>';
  }, issueBody('<p>Steps to reproduce</p>'));
  await page.locator('[data-testid="issue-body-viewer"] ' + output).waitFor();
  await page.locator('#issue-timeline').evaluate(el => el.insertAdjacentHTML('beforeend', `
    <li><div class="react-issue-comment"><div data-testid="comment-header">Example Maintainer</div>
      <div data-testid="markdown-body" class="markdown-body"><p>Try another version.</p></div>
      <form><div data-testid="markdown-body"><p>Draft comment preview</p></div></form>
    </div></li>`));
  await count(page, 2);
  assert.deepEqual(await sent(page), ['Repository overview','Steps to reproduce','Try another version.']);
});

const stitchUrl = 'https://stitch.google.com/docs/mcp/setup';
const companionUrl = 'https://app-companion-430619.appspot.com/docs/mcp/setup';
async function stitchPage(t, settings, {url = stitchUrl, childFirst = false} = {}) {
  const docs = companionUrl + '/index.html';
  const embed = src => `<iframe width="700" height="480" src="${src}"></iframe>`;
  const article = `<nav>Documentation menu</nav><main data-pagefind-body>
    <p class="category-type">Setup category</p><h1>Setting up tools</h1>
    <div class="sl-markdown-content"><p>Run <code>tool()</code> locally.</p>
    <a class="sl-anchor-link">Link to section</a><div class="expressive-code"><div>Copy code</div>
    <pre>Do not send</pre></div></div><footer>Previous page</footer></main>`;
  const html = new Map([
    [url, embed(companionUrl) + embed('https://other.test/docs/mcp/setup')],
    [companionUrl, embed(docs)], [docs, article], ['https://other.test/docs/mcp/setup', article],
  ]);
  const page = await framePage(t, settings, url, html, childFirst);
  return {page, frame:page.frame({url:docs})};
}

async function framePage(t, settings, url, html, childFirst = false) {
  const page = await testPage(t);
  await page.route('**/*', route => {
    const content = html.get(route.request().url()) ?? '';
    return route.fulfill({contentType:'text/html', body:'<!doctype html>' +
      (content.startsWith('<html') ? content : '<html lang="en"><body>' + content)});
  });
  await page.goto(url);
  // Model Tampermonkey's shared values and remote change listeners across origins.
  await page.exposeBinding('shareValue', async ({frame:sender}, key, value) => {
    await Promise.all(page.frames().filter(f => f !== sender).map(f =>
      f.evaluate(([key, value]) => window.receiveValue?.(key, value), [key, value])));
  });
  const frames = page.frames();
  for (const f of frames) {
    await mockUserscript(f, settings);
    await f.evaluate(() => {
      const listeners = new Map();
      window.GM_addValueChangeListener = (key, fn) => listeners.set(key, fn);
      window.GM_setValue = (key, value) => shareValue(key, settings[key] = value);
      window.receiveValue = (key, value) => {
        const old = settings[key];
        settings[key] = value;
        listeners.get(key)?.(key, old, value, true);
      };
    });
  }
  for (const f of childFirst ? frames.reverse() : frames) await f.addScriptTag({content:code});
  return page;
}

test('Stitch translates only the nested docs, with one menu and working shortcuts and settings', async t => {
  assert.doesNotMatch(code, /@noframes/);
  const {page, frame} = await stitchPage(t, ai);
  await count(frame, 2);
  await page.waitForFunction(() => menus.get(0).name === '恢复原文');
  assert.deepEqual(await menuLabels(page), ['恢复原文','打开设置']);
  assert.deepEqual(await sent(frame), ['Setting up tools','Run ⟦1⟧ locally.']);
  for (const f of page.frames()) {
    if (f !== frame) assert.deepEqual(await sent(f), []);
    if (f !== page.mainFrame()) assert.deepEqual(await menuLabels(f), []);
  }
  await frame.locator('h1').hover();
  await page.keyboard.press('Alt+q');
  await count(frame, 1);
  await page.keyboard.press('Alt+q');
  await count(frame, 2);
  const settingsPage = await openSettings(page);
  await settingsPage.getByText('已译 2 段', {exact:true}).waitFor();
  await settingsPage.getByRole('button', {name:'添加本站'}).click();
  await count(frame, 0);
  await page.waitForFunction(() => menus.get(0).name === '翻译正文');
  assert.deepEqual(await page.evaluate(() => settings.excludedDomains), ['stitch.google.com']);
  await menuToggle(page);
  await count(frame, 2);
  await frame.locator('h1').click();
  await toggle(page);
  await count(frame, 0);
  await page.waitForFunction(() => menus.get(0).name === '翻译正文');
});

test('Stitch respects top-level site preferences when the document is ready before the outer page', async t => {
  const {page, frame} = await stitchPage(t, {'auto:https://stitch.google.com':false}, {childFirst:true});
  await page.waitForFunction(() => settings['frame:status']?.enabled === false);
  assert.deepEqual(await sent(frame), []);
  await menuToggle(page);
  await count(frame, 2);
  await menuToggle(page);
  await count(frame, 0);
});

test('Stitch prefetches nearby paragraphs inside its own viewport and stops outside docs', async t => {
  const {frame} = await stitchPage(t, {});
  await count(frame, 2);
  await frame.locator('main').evaluate(el => el.insertAdjacentHTML('beforeend',
    '<p style="margin-top:550px">Next screen</p><p style="margin-top:3000px">Distant content</p>'));
  await count(frame, 3);
  assert.equal((await sent(frame)).at(-1), 'Next screen');
  await frame.evaluate(() => {
    history.pushState(null, '', '/projects/123');
    document.body.innerHTML = '<article><p>Unrelated project details</p></article>';
  });
  await frame.waitForTimeout(400);
  assert.deepEqual(await sent(frame), ['Setting up tools','Run ⟦1⟧ locally.','Next screen']);
});

test('unrelated sites cannot activate an embedded Stitch document', async t => {
  const {page, frame} = await stitchPage(t, {}, {url:'https://unrelated.test/docs/mcp/setup'});
  await frame.evaluate(() => window.postMessage({action:'toggle', manual:true}, location.origin));
  await page.waitForTimeout(300);
  assert.deepEqual(await menuLabels(frame), []);
  assert.deepEqual(await sent(frame), []);
  assert.deepEqual(await sent(page), []);
});

const outerUrl = 'https://reader.test/book';
const innerUrl = 'https://papers.example.test/text';
const chapter = '<article><h1>Chapter one</h1><p>This document introduces the principles of fluid dynamics.</p>' +
  '<p>The next example illustrates why the pressure increases.</p></article>';
const large = (src, attrs = '') => `<iframe src="${src}" width="900" height="620" ${attrs}></iframe>`;

test('generic iframe recognition follows automatic translation for same-origin and cross-origin documents', async t => {
  for (const src of ['https://reader.test/page', innerUrl]) {
    const page = await framePage(t, ai, outerUrl, new Map([
      [outerUrl, large(src)], [src, '<nav>Chapter menu</nav>' + chapter + '<aside>Recommended papers</aside>'],
    ]));
    const frame = page.frame({url:src});
    await count(frame, 3);
    assert.deepEqual(await sent(frame), ['Chapter one','This document introduces the principles of fluid dynamics.',
      'The next example illustrates why the pressure increases.']);
    assert.deepEqual(await sent(page), []);
    assert.deepEqual(await menuLabels(frame), []);
    await page.waitForFunction(() => settings['frame:status']?.enabled === true);
    await menuToggle(page);
    await count(frame, 0);
    await menuToggle(page);
    await count(frame, 3);
  }
});

test('generic iframe checks outer and inner exclusions and requires two explicit languages for automatic translation', async t => {
  for (const [settings, lang] of [[{excludedDomains:['reader.test']},'en'],[{excludedDomains:['example.test']},'en'],
    [{'auto:https://papers.example.test':false},'en'],[{},'zh-Hans'],[{},'']]) {
    const page = await framePage(t, settings, outerUrl, new Map([
      [outerUrl, large(innerUrl)], [innerUrl, '<html lang="' + lang + '"><body>' + chapter],
    ]), true);
    const frame = page.frame({url:innerUrl});
    await page.waitForFunction(() => settings['frame:status']?.enabled === false);
    assert.deepEqual(await sent(frame), []);
    await menuToggle(page);
    await count(frame, 3);
  }
});

test('generic iframe waits for prose, supports a wrapper, and releases the menu when the frame disappears', async t => {
  const wrapper = 'https://papers.example.test/wrapper';
  const page = await framePage(t, {}, outerUrl, new Map([
    [outerUrl, large(wrapper)], [wrapper, large(innerUrl)], [innerUrl,'<main>Loading</main>'],
  ]));
  const frame = page.frame({url:innerUrl});
  await page.waitForTimeout(220);
  assert.deepEqual(await sent(frame), []);
  await frame.locator('main').evaluate((el, content) => el.innerHTML = content, chapter);
  await count(frame, 3);
  await page.locator('iframe').evaluate((el, content) => el.parentElement.innerHTML = content, chapter);
  await count(page, 3);
  await menuToggle(page);
  await count(page, 0);
});

test('generic iframe rejects widgets, hidden frames, forms, editors, link lists and secondary articles', async t => {
  for (const [shell, body] of [
    [large(innerUrl, 'hidden'),chapter], [large(innerUrl, 'title="Advertisement"'),chapter],
    ['<iframe src="' + innerUrl + '"></iframe>',chapter],
    [large(innerUrl),'<form><input type="password"></form>' + chapter],
    [large(innerUrl),'<div contenteditable="true">Draft</div>' + chapter],
    [large(innerUrl),'<main><h1>Menu</h1><p><a>These links are the only content on the page.</a></p></main>'],
    [large(innerUrl) + chapter,chapter],
  ]) {
    const page = await framePage(t, {}, outerUrl, new Map([[outerUrl,shell],[innerUrl,body]]));
    await page.waitForTimeout(300);
    assert.deepEqual(await sent(page.frame({url:innerUrl})), []);
    if (shell.includes(chapter)) assert.equal((await sent(page)).length, 3);
  }
});

test('generic iframe suspends when hidden and rechecks the document when visible again', async t => {
  const page = await framePage(t, {}, outerUrl, new Map([[outerUrl,large(innerUrl)],[innerUrl,chapter]]));
  const frame = page.frame({url:innerUrl});
  await count(frame, 3);
  await page.locator('iframe').evaluate(el => el.hidden = true);
  // Chromium pauses animation frames inside a hidden iframe.
  await page.waitForFunction(() => settings['frame:status']?.detached);
  assert.equal(await frame.locator(output).count(), 0);
  await frame.locator('article').evaluate(el => el.innerHTML += '<p>Later chapter text</p>');
  await page.waitForTimeout(280);
  assert.equal((await sent(frame)).length, 3);
  await page.locator('iframe').evaluate(el => el.hidden = false);
  await count(frame, 4);
  assert.equal((await sent(frame)).at(-1), 'Later chapter text');
  await frame.locator('article').evaluate(el => el.contentEditable = 'true');
  await count(frame, 0);
});

test('generic iframe ignores page-supplied translation commands and keeps manual stops through layout changes', async t => {
  const page = await framePage(t, {defaultTranslate:false}, outerUrl, new Map([[outerUrl,large(innerUrl)],[innerUrl,chapter]]));
  const frame = page.frame({url:innerUrl});
  await page.waitForFunction(() => settings['frame:status']?.enabled === false);
  await page.evaluate(() => document.querySelector('iframe').contentWindow.postMessage({action:'toggle',manual:true},'*'));
  await page.waitForTimeout(250);
  assert.deepEqual(await sent(frame), []);
  await menuToggle(page);
  await count(frame, 3);
  await menuToggle(page);
  await count(frame, 0);
  await page.locator('iframe').evaluate(el => el.style.display = 'none');
  await page.waitForTimeout(270);
  await page.locator('iframe').evaluate(el => el.style.display = '');
  await page.waitForTimeout(380);
  assert.deepEqual(await menuLabels(page), ['翻译正文','打开设置']);
  assert.equal(await frame.locator(output).count(), 0);
});
