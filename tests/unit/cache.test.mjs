import {beforeEach, afterEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {cacheOptions, changeCache, clearMemory, lookup, storeTranslation, watchCache} from '../../src/translation/cache.js';

const DAY = 86400000;
const key = JSON.stringify(['google','en','zh-CN','Original paragraph']);
const storage = new Map();
const buckets = () => [...storage.entries()].filter(([name]) => /^translations:v1:\d+$/.test(name));
const rows = () => buckets().flatMap(([,entries]) => entries);

beforeEach(() => {
  storage.clear();
  clearMemory();
  globalThis.location = {origin:'https://reader.test'};
  globalThis.GM_getValue = (name, fallback) => structuredClone(storage.get(name) ?? fallback);
  globalThis.GM_setValue = (name, value) => storage.set(name, structuredClone(value));
});

afterEach(() => {
  for (const name of ['location','GM_getValue','GM_setValue','GM_addValueChangeListener']) delete globalThis[name];
});

test('off by default, retaining only the page copy until the user opts in', async () => {
  assert.deepEqual(cacheOptions(), {enabled:false, days:30, available:true});
  storeTranslation(await lookup(key), '译文');
  assert.equal((await lookup(key)).value, '译文');
  assert.equal(storage.size, 0);
  clearMemory();
  assert.equal((await lookup(key)).value, undefined);
  for (const value of [0, -1, 1.5, 366, '7']) assert.equal(changeCache('cacheDays', value), false);
  assert.equal(changeCache('cacheEnabled', 'true'), false);
  assert.equal(storage.size, 0);
});

test('expiry is based on time written, not the last hit, including for memory hits', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  changeCache('cacheEnabled', true);
  storeTranslation(await lookup(key), '有效期');
  clearMemory();
  now += 30 * DAY - 1;
  assert.equal((await lookup(key)).value, '有效期');
  now++;
  assert.equal((await lookup(key)).value, undefined);
  clearMemory();
  assert.equal((await lookup(key)).value, undefined);
  changeCache('cacheDays', 365);
  assert.deepEqual(rows(), []);
});

test('shortening the retention period purges old rows without changing other storage', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  storage.set('api', {model:'example'});
  changeCache('cacheEnabled', true);
  storeTranslation(await lookup(key), '旧译文');
  now += 8 * DAY;
  storeTranslation(await lookup(key + '2'), '新译文');
  changeCache('cacheDays', 7);
  assert.deepEqual(rows().map(row => row[2]), ['新译文']);
  assert.equal((await lookup(key)).value, undefined);
  assert.deepEqual(storage.get('api'), {model:'example'});
});

test('other tabs invalidate memory on clear and delayed writes cannot restore previous generations', async () => {
  changeCache('cacheEnabled', true);
  let listener, updates = 0;
  globalThis.GM_addValueChangeListener = (name, callback) => {
    assert.equal(name, 'translationCachePolicy');
    listener = callback;
  };
  watchCache(() => updates++);
  const before = await lookup(key);
  storeTranslation(before, '旧译文');
  const old = storage.get('translationCachePolicy');
  const next = {...old, generation:'cleared-elsewhere'};
  storage.set('translationCachePolicy', next);
  for (const [name] of buckets()) storage.delete(name);
  listener('translationCachePolicy', old, next, true);
  assert.equal(updates, 1);
  storeTranslation(before, '迟到的译文');
  assert.deepEqual(rows(), []);
  assert.equal((await lookup(key)).value, undefined);
});

test('quota errors and corrupt buckets do not disable translation or page caching', async () => {
  changeCache('cacheEnabled', true);
  storeTranslation(await lookup(key), '旧译文');
  clearMemory();
  const [[name]] = buckets();
  storage.set(name, [null, {}, ['bad', 0, 123]]);
  const ticket = await lookup(key);
  assert.equal(ticket.value, undefined);
  globalThis.GM_setValue = () => { throw new Error('quota exceeded'); };
  storeTranslation(ticket, '新译文');
  assert.equal((await lookup(key)).value, '新译文');
  clearMemory();
  assert.equal((await lookup(key)).value, undefined);
});

test('eviction bounds each bucket and retains the newest complete translation', async () => {
  changeCache('cacheEnabled', true);
  const ticket = await lookup(key);
  for (let i = 0; i < 130; i++) {
    storeTranslation({...ticket, id:ticket.id.slice(0, 2) + String(i).padStart(62, '0')}, '文'.repeat(300) + i);
  }
  assert.equal(buckets().length, 1);
  assert.ok(JSON.stringify(rows()).length <= 24000);
  assert.ok(rows().length < 96);
  assert.ok(rows()[0][2].endsWith('129'));
  storeTranslation(ticket, '文'.repeat(25000));
  assert.ok(rows()[0][2].endsWith('129'));
});
