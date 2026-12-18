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
      const text = new URLSearchParams(options.data).get('q');
      const lang = new URL(options.url).searchParams.get('tl');
      const info = { text, lang, aborted: false };
      calls.push(info);
      const status = window.statusCode || 200;
      const responseText = JSON.stringify([[[lang + ' ' + text, text]]]);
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
    <div>Outer text<p>Inner text</p>After text</div>
    <section style="margin-top:3000px"><p id="far">Not yet visible</p></section>`);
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
