import test from 'node:test';
import assert from 'node:assert/strict';
import {BatchQueue, chunks} from '../../src/translation/queue.js';
import {clearMemory} from '../../src/translation/cache.js';
import {summarize} from '../../src/progress.js';

function makeQueue(translate, signal = new AbortController().signal) {
  clearMemory();
  const service = {id:'test', limit:3000, overhead:0, single:() => false, translate};
  return new BatchQueue(signal, service, 'zh-CN', () => {});
}

const consumer = () => ({record:{state:'queued'}, needed:() => true});

test('long paragraphs split without breaking Unicode characters or placeholders', () => {
  const prefix = 'a'.repeat(1799);
  for (const suffix of ['⟦12⟧example', '🌐example']) {
    assert.deepEqual(chunks(prefix + suffix), [prefix, suffix]);
  }
});

test('duplicates share a request, progress and a validated cached result', async () => {
  const first = consumer(), second = consumer();
  const records = new Set([first.record, second.record]);
  const calls = [];
  const queue = makeQueue(async (texts, {mark, accept}) => {
    calls.push(texts);
    mark('sent');
    assert.equal(summarize(records).active, 2);
    mark('receiving');
    assert.equal(summarize(records).receiving, true);
    accept(1, '你好');
  });
  const input = 'Hello world';
  assert.deepEqual(await Promise.all([queue.translate(input, first), queue.translate(input, second)]), ['你好','你好']);
  assert.equal(await queue.translate(input, consumer()), '你好');
  assert.deepEqual(calls, [[input]]);
});

test('only missing or damaged fields are combined for a single retry', async () => {
  const calls = [];
  const queue = makeQueue(async (texts, {accept}) => {
    calls.push(texts);
    if (calls.length === 1) {
      accept(1, '第一段');
      accept(2, '丢失占位符');
    } else {
      accept(1, '第二段 ⟦1⟧');
      accept(2, '第三段');
    }
  });
  const input = ['First paragraph', 'Second paragraph ⟦1⟧', 'Third paragraph'];
  const results = await Promise.all(input.map(text => queue.translate(text, consumer())));
  assert.deepEqual(results, ['第一段','第二段 ⟦1⟧','第三段']);
  assert.deepEqual(calls, [input, input.slice(1)]);
});

test('a queued paragraph that changed is discarded before making a request', async () => {
  const queue = makeQueue(async () => assert.fail('stale text was sent'));
  await assert.rejects(queue.translate('Changed text', {record:{}, needed:() => false}), {name:'AbortError'});
});

test('ending a reading session cancels all pending consumers before dispatch', async () => {
  const controller = new AbortController();
  const queue = makeQueue(async () => assert.fail('cancelled text was sent'), controller.signal);
  const pending = ['First paragraph', 'Second paragraph'].map(text => queue.translate(text, consumer()));
  controller.abort();
  await Promise.all(pending.map(result => assert.rejects(result, {name:'AbortError'})));
});
