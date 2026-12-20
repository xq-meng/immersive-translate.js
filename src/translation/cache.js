// Keep all persistent data in userscript storage. Only fingerprints, timestamps
// and validated translations are stored, never the input used to derive a key.
const POLICY = 'translationCachePolicy';
const PREFIX = 'translations:v1:';
const DAY = 86400000;
const BUCKETS = 32;
const BUCKET_SIZE = 24000;
const BUCKET_ENTRIES = 96;
const MEMORY_LIMIT = 400;
const memory = new Map();

export function clearMemory() {
  memory.clear();
}

function policy() {
  let stored;
  try { stored = GM_getValue(POLICY, null); }
  catch { /* Use memory only if userscript storage is unavailable. */ }
  const {enabled = false, days = 30, generation = ''} = stored || {};
  return {enabled:enabled === true, days:validDays(days) ? days : 30, generation};
}

function validDays(value) {
  return Number.isInteger(value) && value >= 1 && value <= 365;
}

export function cacheOptions() {
  const {enabled, days} = policy();
  return {enabled, days, available:!!globalThis.crypto?.subtle};
}

export function watchCache(onChange) {
  if (typeof GM_addValueChangeListener !== 'function') return;
  GM_addValueChangeListener(POLICY, (_key, _old, _next, remote) => {
    if (!remote) return;
    clearMemory();
    onChange();
  });
}

function fresh(time, days, now) {
  return Number.isSafeInteger(time) && time <= now && now - time < days * DAY;
}

function validRows(rows, days, now) {
  if (!Array.isArray(rows)) return [];
  return rows.filter(row => Array.isArray(row) && row.length === 3 &&
    typeof row[0] === 'string' && fresh(row[1], days, now) &&
    typeof row[2] === 'string' && row[2].trim());
}

// Bound both the number of keys and the size of any single read-modify-write.
// A busy site cannot make every lookup deserialize the entire cache.
function bucket(id) {
  return PREFIX + (parseInt(id.slice(0, 2), 16) % BUCKETS);
}

function clean(days, now, clear = false) {
  for (let i = 0; i < BUCKETS; i++) {
    const key = PREFIX + i;
    const rows = GM_getValue(key, null);
    if (rows == null) continue;
    const kept = clear ? [] : validRows(rows, days, now);
    if (!Array.isArray(rows) || kept.length !== rows.length) GM_setValue(key, kept);
  }
  GM_setValue(PREFIX + 'cleaned', now);
}

function trimBucket(rows) {
  // Include the JSON array delimiters and separators in the storage budget.
  let size = 2;
  for (let i = 0; i < rows.length; i++) {
    size += JSON.stringify(rows[i]).length + (i ? 1 : 0);
    if (size > BUCKET_SIZE || i >= BUCKET_ENTRIES) return rows.slice(0, i);
  }
  return rows;
}

export function changeCache(action, value) {
  const options = policy();
  if (action === 'cacheDays' && validDays(value)) {
    // Increasing retention must not bring already expired entries back.
    clean(Math.min(options.days, value), Date.now());
    options.days = value;
  } else if (action === 'cacheEnabled' && typeof value === 'boolean') {
    options.enabled = value;
  } else if (action === 'clearCache') {
    options.generation = crypto.getRandomValues(new Uint32Array(4)).join('-');
  } else return false;
  GM_setValue(POLICY, options);
  clearMemory();
  if (action === 'clearCache') clean(options.days, Date.now(), true);
  return true;
}

function remember(key, entry) {
  if (!memory.has(key) && memory.size >= MEMORY_LIMIT) memory.delete(memory.keys().next().value);
  memory.set(key, entry);
}

async function fingerprint(key, credential, generation) {
  try {
    const bytes = new TextEncoder().encode(JSON.stringify([generation, location.origin, credential, key]));
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  } catch { return null; }
}

// Resolve lookups from the same scan together. Web Crypto can finish out of
// order, but the queue must still receive misses in the original reading order.
let pending;
function groupDigest(key, credential, generation) {
  if (!pending) {
    pending = new Map();
    queueMicrotask(async () => {
      const group = pending;
      pending = null;
      const ids = await Promise.all([...group.values()].map(item => item.digest));
      let index = 0;
      for (const item of group.values()) item.resolve(ids[index++]);
    });
  }
  if (!pending.has(key)) {
    const digest = fingerprint(key, credential, generation);
    let resolve;
    const result = new Promise(done => { resolve = done; });
    pending.set(key, {digest, resolve, result});
  }
  return pending.get(key).result;
}

export async function lookup(key, credential) {
  const {enabled, days, generation} = policy();
  const ticket = {key, generation};
  const cached = memory.get(key);
  if (cached && cached.generation === generation && fresh(cached.time, days, Date.now())) {
    return {...ticket, value:cached.value};
  }
  if (!enabled || !globalThis.crypto?.subtle) return ticket;
  const id = await groupDigest(key, credential, generation);
  if (!id) return ticket;
  try {
    const now = Date.now();
    const current = policy();
    if (!current.enabled || current.generation !== generation || current.days !== days) return ticket;
    if (!fresh(GM_getValue(PREFIX + 'cleaned', 0), 1, now)) clean(days, now);
    const rows = validRows(GM_getValue(bucket(id), []), days, now);
    const match = rows.find(row => row[0] === id);
    if (match) {
      remember(key, {generation, time:match[1], value:match[2]});
      return {...ticket, value:match[2]};
    }
    ticket.id = id;
  } catch { /* Storage failures must not interrupt translation. */ }
  return ticket;
}

export function storeTranslation(ticket, value) {
  const {key, id, generation} = ticket;
  const time = Date.now();
  try {
    const current = policy();
    if (current.generation !== generation) return;
    remember(key, {generation, time, value});
    if (!id || !current.enabled) return;
    const storageKey = bucket(id);
    const row = [id, time, value];
    const rows = validRows(GM_getValue(storageKey, []), current.days, time);
    if (rows.some(entry => entry[0] === id)) return;
    const kept = trimBucket([row, ...rows]);
    if (kept.length) GM_setValue(storageKey, kept);
  } catch { /* The page can still use its in-memory copy. */ }
}
