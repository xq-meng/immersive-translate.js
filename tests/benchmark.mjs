// Offline scheduler benchmark. Both versions pay 150 ms/request + 15 ms/output paragraph.
// Pass one or more userscript paths to compare builds using the same scrolling pattern.
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const scripts = process.argv.slice(2);
if (!scripts.length) scripts.push(new URL('../immersive-translate.user.js', import.meta.url));
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH });
const text = 'A well-designed page lets the reader follow the story without interruptions. Each section contains a different observation, and the next section continues the argument. ';
const sample = Array.from({length:100}, (_,i) => ('Paragraph ' + i + '. ' + text.repeat(2)).slice(0,200));
const html = '<!doctype html><style>body{margin:0;overflow-anchor:none}p{margin:0;height:100px;line-height:18px}</style><article>'
  + sample.map(s => '<p>' + s + '</p>').join('') + '</article>';

try {
  for (const path of scripts) {
    const code = await readFile(path, 'utf8');
    const page = await browser.newPage({viewport:{width:1024,height:800}});
    await page.setContent(html);
    await page.evaluate(() => {
      window.requests = [];
      const settings = {defaultTranslate:false, provider:'openai', api:{base:'https://mock.test/v1', model:'demo', key:''}};
      window.GM_getValue = (k,d) => settings[k] ?? d;
      window.GM_setValue = () => {};
      window.GM_registerMenuCommand = (_, fn) => { window.startReading ??= fn; };
      window.GM_xmlhttpRequest = options => {
        const body = JSON.parse(options.data);
        const input = body.messages[1].content;
        const structured = body.response_format?.type === 'json_schema';
        const items = structured ? Object.entries(JSON.parse(input)).map(([id,text]) => ({id,text}))
          : input.startsWith('[{') ? JSON.parse(input) : [{id:1, text:input}];
        requests.push(items.length);
        const results = items.map(({id, text}) => ({id, text:'段落 ' + text.match(/Paragraph (\d+)/)[1]}));
        if (body.stream) {
          const encoder = new TextEncoder();
          const response = new ReadableStream({start(controller) {
            results.forEach((result,i) => setTimeout(() => {
              const content = structured
                ? (i ? ',' : '{') + JSON.stringify(result.id) + ':' + JSON.stringify(result.text) + (i === results.length - 1 ? '}' : '')
                : JSON.stringify(result) + '\n';
              controller.enqueue(encoder.encode('data: ' + JSON.stringify({choices:[{delta:{content}}]}) + '\n\n'));
              if (i === results.length - 1) {
                controller.enqueue(encoder.encode('data: [DONE]\n\n'));
                controller.close();
              }
            }, 150 + (i + 1) * 15));
          }});
          options.onloadstart({status:200, response});
        } else {
          const content = structured ? JSON.stringify(Object.fromEntries(results.map(({id,text}) => [id,text])))
            : items.length === 1 ? results[0].text : JSON.stringify(results);
          const responseText = JSON.stringify({choices:[{message:{content}}]});
          setTimeout(() => options.onload({status:200,responseText}),150 + items.length * 15);
        }
        return {abort() {}};
      };
    });
    await page.addScriptTag({content: code});
    const results = await page.evaluate(async () => {
      const paragraphs = [...document.querySelectorAll('p')];
      const start = performance.now();
      const translated = p => p.querySelector('[data-duidu-text]');
      const waitFor = async check => {
        while (!check()) {
          if (performance.now() - start > 45000) throw Error('Timed out waiting for translation');
          await new Promise(done => requestAnimationFrame(done));
        }
        return Math.round(performance.now() - start);
      };
      window.startReading();
      const first = await waitFor(() => translated(paragraphs[0]));
      const screen = await waitFor(() => paragraphs.slice(0,8).every(translated));
      for (let i=8; i<100; i+=8) {
        scrollTo(0,i*100);
        await waitFor(() => paragraphs.slice(i,i+8).every(translated));
      }
      const total = Math.round(performance.now()-start);
      return {first, screen, total, calls:requests.length, sizes:requests,
        correct:paragraphs.every((p,i)=>translated(p)?.textContent === '段落 '+i)};
    });
    console.log(code.match(/@version\s+(\S+)/)[1],results);
    assert.ok(results.correct);
    await page.close();
  }
} finally { await browser.close(); }
