export function endpoint(base) {
  let url;
  try { url = new URL(base); } catch { throw new Error('请填写完整的 Base URL'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new Error('请使用 HTTPS，只有本机服务可用 HTTP');
  }
  if (url.username || url.password || /[?#]/.test(url.href)) {
    throw new Error('地址中不能包含凭据、查询参数或片段');
  }
  let path = url.pathname.replace(/\/+$/, '') || '/v1';
  if (!path.endsWith('/chat/completions')) path += '/chat/completions';
  return url.origin + path;
}
