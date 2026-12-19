// Count only the current run of queued blocks. A later scroll starts a new run.
let progress, hideTimer;

export function removeProgress() {
  clearTimeout(hideTimer);
  hideTimer = null;
  progress?.host.remove();
  progress = null;
}

// Count blocks, not network calls. A shared request can cover several blocks
// and one long block may need multiple requests before it is complete.
export function summarize(records) {
  let done = 0, shown = 0, errors = 0, active = 0, receiving = false, lastError;
  for (const record of records.values()) {
    if (record.state === 'done') { done++; shown += record.nodes.length; }
    else if (record.state === 'error') { errors++; lastError = record.error; }
    else if (record.stage) {
      active++;
      if (record.stage === 'receiving') receiving = true;
    }
  }
  const finished = done + errors === records.size;
  const stage = finished ? '' : receiving ? '正在接收译文' : active ? '已发送请求，等待响应' : '正在排队';
  return {done, shown, errors, active, receiving, lastError, finished, stage};
}

export function paintProgress(session) {
  const work = session?.work;
  if (!work?.size) {
    if (!hideTimer) removeProgress();
    return;
  }
  clearTimeout(hideTimer);
  hideTimer = null;
  const total = work.size;
  const {done, errors, active, receiving, finished, stage} = summarize(work);
  if (finished) work.clear();
  if (!progress) {
    if (finished && !errors) return;
    const host = document.createElement('div');
    host.dataset.duiduUi = 'progress';
    host.translate = false;
    host.setAttribute('role', 'progressbar');
    host.setAttribute('aria-label', '翻译进度');
    host.setAttribute('aria-valuemin', '0');
    host.style.cssText = 'all:initial!important;display:block!important;position:fixed!important;inset:0 0 auto!important;' +
      'height:4px!important;pointer-events:none!important;z-index:2147483647!important;overflow:hidden!important;' +
      'background:rgba(16,148,125,.17)!important';
    const shadow = host.attachShadow({mode:'closed'});
    const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const layer = () => {
      const el = document.createElement('div');
      el.style.cssText = 'position:absolute;inset:0;transform-origin:left;transform:scaleX(0)';
      if (motion) el.style.transition = 'transform 160ms ease-out';
      shadow.append(el);
      return el;
    };
    const sent = layer(), fill = layer();
    fill.style.background = 'linear-gradient(90deg,#087b68,#26d4ad)';
    document.documentElement.append(host);
    progress = {host, sent, fill};
  }
  const {host, sent, fill} = progress;
  host.setAttribute('aria-valuemax', total);
  host.setAttribute('aria-valuenow', done);
  host.setAttribute('aria-valuetext', (stage ? stage + ' · ' : '') + '已译 ' + done + ' / ' + total + ' 段' +
    (active ? '，处理中 ' + active + ' 段' : '') + (errors ? '，失败 ' + errors + ' 段' : ''));
  sent.style.background = receiving ? '#38bde4' : '#6399ed';
  sent.style.transform = 'scaleX(' + (done + active) / total + ')';
  fill.style.transform = 'scaleX(' + done / total + ')';
  host.style.setProperty('background', errors ? '#e8a03c99' : '#10947d2b', 'important');
  if (finished) hideTimer = setTimeout(removeProgress, errors ? 1000 : 360);
}

export function readingStatus(session) {
  if (!session) return {text:'当前页面未开启翻译', failure:''};
  const {stage, shown, errors, lastError} = summarize(session.records);
  const text = stage ? stage + ' · 已译 ' + shown + ' 段' :
    errors ? errors + ' 段失败' : shown ? '已译 ' + shown + ' 段' :
      session.full && !session.regions.length ? '未识别到正文' : '暂无可译内容';
  return {text, failure:errors ? (session.batches.paused || lastError) + ' · 点此重试' : ''};
}
