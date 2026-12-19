// The caller supplies the provider's request body and decoder. Keep timeouts
// and cancellation active until the last streamed chunk has been consumed.
export class TranslationError extends Error {}

export function post(body, {signal, timeout, stream = false, onSent, decode, batch = false, pauseOnInvalid = false}) {
  let timer, abort, finished = false;
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    let handle, reading = false;
    abort = () => {
      reject(signal.reason);
      handle?.abort();
    };
    function fail(message) {
      reject(new Error(message));
    }
    async function rejectStatus(status, data) {
      // Retry only an explicit stream error. Never remove the requested schema.
      if (stream && (status === 400 || status === 422)) {
        let detail = '';
        try {
          const text = data?.getReader ? await new Response(data).text() : data;
          detail = text;
          const error = JSON.parse(text)?.error;
          detail = error ? [error.param, error.code, error.message].join(' ') : text;
        } catch { /* Only a specific stream rejection permits a retry. */ }
        if (finished || signal.aborted) return;
        if (/\bstream(?:ing|_options)?\b/i.test(detail) && !/schema|response_format/i.test(detail)) {
          reject(Object.assign(new Error('接口拒绝流式请求'), {streamRejected:true}));
          return;
        }
      }
      const invalid = batch ? '批量请求无效，请检查模型名称和接口对 JSON Schema 的支持' : '请求无效，请检查模型和接口格式';
      const problem = {
        400: invalid,
        401: '认证失败，请检查 API Key',
        403: '翻译请求被拒绝',
        404: '请检查 Base URL 和模型名称',
        422: invalid,
        429: '请求过多或额度不足，请稍后重试',
      }[status];
      const error = new Error(problem || '翻译服务返回 ' + status);
      if (problem && (pauseOnInvalid || status === 429 || status === 403)) error.pause = true;
      reject(error);
    }
    async function handleResponse(status, data) {
      if (finished || signal.aborted || reading) return;
      reading = true;
      if (status !== 200) return rejectStatus(status, data);
      try {
        resolve(await decode(data, () => !finished && !signal.aborted));
      } catch (error) {
        fail(error instanceof TranslationError ? error.message : '无法解析翻译结果');
      }
    }
    timer = setTimeout(() => {
      fail('翻译超时');
      handle?.abort();
    }, timeout);
    signal.addEventListener('abort', abort, { once: true });
    handle = GM_xmlhttpRequest({
      method: 'POST', ...body, anonymous: true, timeout,
      ...(stream ? {
        responseType: 'stream',
        onloadstart(response) {
          if (response.response?.getReader) handleResponse(response.status || 200, response.response);
        },
      } : {}),
      onerror: () => fail('请检查网络或油猴的连接权限'),
      ontimeout: () => fail('翻译超时'),
      onabort: () => fail('翻译已取消'),
      onload(response) {
        handleResponse(response.status, response.responseText || response.response);
      },
    });
    onSent?.();
  }).finally(() => {
    finished = true;
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  });
}
