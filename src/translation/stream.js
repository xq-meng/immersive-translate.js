import {TranslationError} from './request.js';

export function readCompletion(data, batch = false) {
  if (data?.error) throw new TranslationError('模型服务返回错误，请检查配置或额度');
  const choice = data?.choices?.[0];
  if (choice?.finish_reason === 'length' && !batch) throw new TranslationError('模型输出被截断');
  if (choice?.message?.refusal || choice?.finish_reason === 'content_filter') throw new TranslationError('模型拒绝翻译此段');
  const value = choice?.message?.content;
  return typeof value === 'string' ? value.trim() : '';
}

// Read SSE incrementally, including split UTF-8 characters. Some compatible proxies
// return ordinary JSON even when stream=true, or buffer the entire SSE response.
export async function readBatch(body, onDelta, signal) {
  let raw = '', pending = '', sse = false, complete = false, received = false;
  function accept(text) {
    pending += text;
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const event of lines) {
      if (!event.startsWith('data:')) continue;
      sse = true;
      const data = event.slice(5).trim();
      if (!data) continue;
      if (data === '[DONE]') { complete = true; return; }
      const packet = JSON.parse(data);
      if (packet.error) throw new TranslationError('模型服务返回错误，请检查配置或额度');
      const choice = packet.choices?.[0];
      if (choice?.delta?.refusal || choice?.finish_reason === 'content_filter') throw new TranslationError('模型拒绝翻译此段');
      const delta = choice?.delta?.content ?? choice?.message?.content;
      if (typeof delta !== 'string') continue;
      if (delta.trim()) received = true;
      onDelta(delta);
    }
  }
  if (body?.getReader) {
    const decoder = new TextDecoder();
    const reader = body.getReader();
    try {
      while (!complete) {
        const {done, value} = await reader.read();
        signal.throwIfAborted();
        if (done) break;
        const text = typeof value === 'string' ? value : decoder.decode(value, {stream:true});
        if (!sse) raw += text;
        accept(text);
      }
      accept(decoder.decode());
    } finally { reader.releaseLock(); }
  } else {
    raw = body;
    accept(raw);
  }
  accept('\n');
  if (!sse) {
    const output = readCompletion(JSON.parse(raw), true);
    received = !!output;
    onDelta(output);
  }
  if (!received) throw new TranslationError('接口未返回有效的 Chat Completions 文本');
}

function parseJSON(text) {
  try { return JSON.parse(text); } catch { return null; }
}

// Decode one flat JSON object. A closing value quote is enough to display that
// paragraph, even if the connection ends halfway through the following field.
export function paragraphDecoder(keys, accept) {
  let depth = 0, field = '', quoted = false, escaped = false, inValue = false;
  return delta => {
    for (const ch of delta) {
      if (depth < 0) return;
      if (depth === 0) {
        if (/\s/.test(ch)) continue;
        depth = ch === '{' ? 1 : -1;
        continue;
      }
      if (quoted) {
        field += ch;
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') {
          quoted = false;
          if (depth === 1 && inValue) {
            const pair = parseJSON('{' + field + '}');
            if (pair) {
              const key = Object.keys(pair)[0];
              accept(keys.indexOf(key) + 1, pair[key]);
            }
          }
        }
        continue;
      }
      if (depth === 1 && ch === ',') {
        field = '';
        inValue = false;
        continue;
      }
      field += ch;
      if (ch === '"') quoted = true;
      else if (ch === ':' && depth === 1) inValue = true;
      else if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') {
        if (--depth === 0) depth = -1;
      }
    }
  };
}
