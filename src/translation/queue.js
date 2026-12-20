import {lookup, storeTranslation} from './cache.js';

const MAX_CHUNK_LENGTH = 1800;
const MAX_BATCH_SIZE = 15;
const FIRST_BATCH_BUDGET = 1000;
const MAX_CONCURRENT = 2;
const REQUEST_INTERVAL_MS = 200;

// Bound the request size, preferring sentence and word boundaries over hard splits.
export function chunks(text) {
  const result = [];
  const midpoint = MAX_CHUNK_LENGTH / 2;
  while (text.length > MAX_CHUNK_LENGTH) {
    const head = text.slice(0, MAX_CHUNK_LENGTH);
    const breaks = [...head.matchAll(/[。！？]|[.!?]\s+|\s+/gu)];
    const last = breaks.findLast(m => m.index > midpoint && /[。！？.!?]/u.test(m[0])) || breaks.at(-1);
    let cut = last && last.index > midpoint ? last.index + last[0].length : MAX_CHUNK_LENGTH;
    if (/[\uD800-\uDBFF]/.test(text[cut - 1])) cut--;
    if (head.lastIndexOf('⟦', cut - 1) > head.lastIndexOf('⟧', cut - 1)) {
      const start = head.lastIndexOf('⟦', cut - 1);
      if (start > cut - 10) cut = start;
    }
    result.push(text.slice(0, cut).trim());
    text = text.slice(cut).trimStart();
  }
  if (text) result.push(text);
  return result;
}

// Deduplicate before packing, then schedule network requests rather than individual
// DOM nodes. A slot only takes ownership of paragraphs when it is ready to send.
export class BatchQueue {
  constructor(signal, service, lang, onChange, {sourceLanguage = '', credential = ''} = {}) {
    this.signal = signal;
    this.lang = lang;
    this.service = service;
    this.sourceLanguage = sourceLanguage;
    this.credential = credential;
    this.onChange = onChange;
    this.paused = '';
    this.pending = new Map();
    this.waiting = new Set();
    this.running = 0;
    this.next = 0;
    this.first = true;
    signal.addEventListener('abort', () => this.stop(), {once:true});
  }

  async translate(text, consumer) {
    const key = JSON.stringify([this.service.id, this.sourceLanguage, this.lang, text]);
    const ticket = await lookup(key, this.credential);
    this.signal.throwIfAborted();
    if (ticket.value) return ticket.value;
    const values = [];
    for (const chunk of chunks(text)) {
      this.signal.throwIfAborted();
      values.push(await this.enqueue(chunk, consumer));
    }
    this.signal.throwIfAborted();
    const value = values.join(this.lang.startsWith('zh') || this.lang === 'ja' ? '' : ' ');
    // Unchanged output is not displayed. Keep it out of persistent storage.
    if (value === text) delete ticket.id;
    storeTranslation(ticket, value);
    return value;
  }

  enqueue(text, consumer) {
    let task = this.pending.get(text);
    if (!task) {
      task = {text, consumers:[]};
      task.promise = new Promise((resolve, reject) => Object.assign(task, {resolve, reject}));
      this.pending.set(text, task);
      this.waiting.add(task);
      this.schedule();
    }
    task.consumers.push(consumer);
    // A second copy of the paragraph may join a request already in flight.
    if (task.stage) consumer.record.stage = task.stage;
    return task.promise;
  }

  settle(task, value, error) {
    if (this.pending.get(task.text) !== task) return;
    this.pending.delete(task.text);
    this.waiting.delete(task);
    if (error) task.reject(error);
    else task.resolve(value);
  }

  schedule() {
    if (this.signal.aborted || this.timer || this.running >= MAX_CONCURRENT || !this.waiting.size) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.signal.aborted) return;
      if (this.paused) {
        for (const task of this.waiting) this.settle(task, null, new Error(this.paused));
        return;
      }
      const tasks = this.pick();
      if (!tasks.length) return;
      this.first = false;
      this.next = Date.now() + REQUEST_INTERVAL_MS;
      this.running++;
      this.send(tasks).catch(error => {
        if (error.pause) this.paused = error.message;
        for (const task of tasks) if (!task.done) this.settle(task, null, error);
      }).finally(() => {
        this.running--;
        this.schedule();
      });
      this.schedule();
    }, Math.max(0, this.next - Date.now()));
  }

  pick() {
    // Visibility controls admission only. Once queued, keep insertion order across scrolls.
    const {limit, overhead, single} = this.service;
    const cost = task => task.text.length + overhead;
    const longPage = this.first && (this.waiting.size > MAX_BATCH_SIZE ||
      [...this.waiting].reduce((sum, task) => sum + cost(task), 0) > limit);
    const budget = longPage ? Math.min(limit, FIRST_BATCH_BUDGET) : limit;
    const batch = [];
    const validity = new Map();
    let size = 0;
    for (const task of this.waiting) {
      if (batch.length && (task.retryGroup !== batch[0].retryGroup || single(task.text) || size + cost(task) > budget)) break;
      const valid = task.consumers.some(({needed}) => {
        if (!validity.has(needed)) validity.set(needed, needed());
        return validity.get(needed);
      });
      if (!valid) {
        this.settle(task, null, new DOMException('段落已改变', 'AbortError'));
        continue;
      }
      this.waiting.delete(task);
      batch.push(task);
      size += cost(task);
      if (single(task.text) || batch.length === MAX_BATCH_SIZE) break;
    }
    return batch;
  }

  async send(tasks) {
    const {lang, signal} = this;
    const mark = stage => {
      if (signal.aborted) return;
      for (const task of tasks) {
        if (task.done) continue;
        task.stage = stage;
        for (const {record} of task.consumers) record.stage = stage;
      }
      this.onChange();
    };
    const accept = (id, value) => {
      if (signal.aborted || !Number.isInteger(id) || id < 1 || id > tasks.length) return;
      const task = tasks[id - 1];
      if (task.done || typeof value !== 'string' || !value.trim()) return;
      const tokens = s => (s.match(/⟦\d+⟧/g) || []).sort().join('');
      if (tokens(value) !== tokens(task.text)) return;
      task.done = true;
      this.settle(task, value.trim());
    };
    await this.service.translate(tasks.map(task => task.text), {lang, signal, mark, accept});
    if (signal.aborted) return;
    if (tasks.length === 1 && !tasks[0].done) throw new Error('译文中的占位符不匹配');
    // Keep omissions from this response together and out of unrelated batches.
    const retryGroup = Symbol();
    for (const task of tasks) {
      if (task.done) continue;
      if (task.retryGroup) {
        this.settle(task, null, new Error('补译后仍未收到有效译文'));
        continue;
      }
      task.retryGroup = retryGroup;
      this.waiting.add(task);
    }
  }

  stop() {
    clearTimeout(this.timer);
    for (const task of this.pending.values()) this.settle(task, null, this.signal.reason);
  }
}
