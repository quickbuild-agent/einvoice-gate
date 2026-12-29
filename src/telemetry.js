// Lightweight anonymous telemetry: aggregate daily counters only.
// Never stores invoice contents, XML, PDFs, IPs, or any PII.

export const STATS_PREFIX = 'stats:';
// KV is eventually consistent and has no atomic increment, so each day is split
// across STATS_SHARDS keys (stats:YYYY-MM-DD:0 .. :N-1) to cut lost updates; reads merge them.
export const STATS_SHARDS = 8;
export const MAX_SOURCE_KEYS = 30;
export const MAX_ROUTE_KEYS = 40;
const STATS_TTL_SECONDS = 60 * 60 * 24 * 45;

const KNOWN_ROUTES = new Set([
  '/',
  '/v1/validate',
  '/v1/parse',
  '/v1/generate',
  '/docs',
  '/openapi.json',
  '/llms.txt',
  '/health',
  '/agents.md',
  '/skill.md',
  '/.well-known/x402',
  '/.well-known/x402.json',
  '/.well-known/agent.json',
  '/agent-manifest.json',
  '/einvoice-assistant.network.json',
  '/links.json',
  '/api/kofi/webhook',
  '/api/kofi/status',
  '/site.js',
  '/site-actions.js',
]);

const SAMPLE_RE = /^\/api\/samples\/([a-z0-9-]+)(\/result)?$/;

export function utcDay(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

export function statsKey(day) {
  return STATS_PREFIX + day;
}

export function shardKey(day, shard) {
  return STATS_PREFIX + day + ':' + shard;
}

function mergeInto(target, parsed) {
  target.total += Number(parsed.total) || 0;
  target.paid_402 += Number(parsed.paid_402) || 0;
  target.paid_ok += Number(parsed.paid_ok) || 0;
  for (const [k, v] of Object.entries(parsed.by_route || {})) target.by_route[k] = (target.by_route[k] || 0) + (Number(v) || 0);
  for (const [k, v] of Object.entries(parsed.by_source || {})) target.by_source[k] = (target.by_source[k] || 0) + (Number(v) || 0);
}

export function normalizeRoute(pathname) {
  let p = String(pathname || '/');
  if (p.length > 1) p = p.replace(/\/+$/, '') || '/';
  if (KNOWN_ROUTES.has(p)) return p;
  const m = SAMPLE_RE.exec(p);
  if (m) return '/api/samples/:name' + (m[2] || '');
  if (p.startsWith('/runtime/')) return '/runtime/*';
  if (p.startsWith('/bridge/')) return '/bridge/*';
  return 'other';
}

function cleanToken(value, max = 40) {
  return String(value || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9._:-]/g, '')
    .slice(0, max);
}

export function classifySource(headers) {
  const get = (name) => (headers && typeof headers.get === 'function' ? headers.get(name) : null) || '';
  const xs = cleanToken(get('x-source'));
  if (xs) return xs;

  const ref = get('referer') || get('referrer');
  if (ref) {
    try {
      const host = new URL(ref).hostname.toLowerCase().replace(/^www\./, '');
      const clean = cleanToken(host, 60);
      if (clean) return 'ref:' + clean;
    } catch {
      // ignore malformed referer
    }
  }

  const ua = get('user-agent').toLowerCase();
  if (!ua) return 'direct';
  if (ua.includes('github-actions') || ua.includes('einvoice-gate-action')) return 'github-action';
  if (ua.startsWith('curl/') || ua.startsWith('wget/') || ua.startsWith('httpie/')) return 'curl';
  if (/bot|crawler|spider|slurp|preview|monitor|scan/.test(ua)) return 'bot';
  if (ua.includes('mozilla/')) return 'browser';
  if (/node|undici|python|go-http|java|okhttp|axios|deno|bun/.test(ua)) return 'http-client';
  return 'other-ua';
}

export function isPaidOk(response) {
  if (!response || response.status < 200 || response.status >= 300) return false;
  const h = response.headers;
  if (h.get('x-payment-method') === 'kofi-credits') return true;
  if (h.get('payment-response') || h.get('x-payment-response')) return true;
  return false;
}

export function shouldCount(request, pathname) {
  if (request.method === 'OPTIONS') return false;
  if (pathname === '/api/stats' || pathname === '/api/stats/') return false;
  return true;
}

function emptyDay(date) {
  return { date, total: 0, by_route: {}, by_source: {}, paid_402: 0, paid_ok: 0 };
}

function bumpCapped(obj, key, cap) {
  if (Object.prototype.hasOwnProperty.call(obj, key)) {
    obj[key] += 1;
    return;
  }
  const keys = Object.keys(obj);
  if (keys.length >= cap - 1 && !Object.prototype.hasOwnProperty.call(obj, 'other')) {
    obj.other = (obj.other || 0) + 1;
    return;
  }
  if (keys.length >= cap) {
    obj.other = (obj.other || 0) + 1;
    return;
  }
  obj[key] = 1;
}

// Telemetry backend: SQLite Durable Object (TELEMETRY_DO). NEVER writes to EINVOICE_KV.
// If TELEMETRY_DO is absent (unit tests) or fails, counters fall back to isolate memory.
const memoryByEnv = new WeakMap();
const memoryNoEnv = new Map();

function memoryFor(env) {
  if (!env || typeof env !== 'object') return memoryNoEnv;
  let m = memoryByEnv.get(env);
  if (!m) {
    m = new Map();
    memoryByEnv.set(env, m);
  }
  return m;
}

export function telemetryStub(env) {
  const ns = env && env.TELEMETRY_DO;
  if (!ns || typeof ns.idFromName !== 'function' || typeof ns.get !== 'function') return null;
  return ns.get(ns.idFromName('global'));
}

export async function doCall(env, path, body) {
  const stub = telemetryStub(env);
  if (!stub) return null;
  const res = await stub.fetch('https://telemetry-do' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  if (!res.ok) throw new Error('telemetry do ' + path + ' ' + res.status);
  return res.json();
}

function memoryRecord(env, event) {
  const day = event.day || utcDay();
  const memoryDays = memoryFor(env);
  let stats = memoryDays.get(day);
  if (!stats) {
    stats = emptyDay(day);
    memoryDays.set(day, stats);
  }
  stats.total += 1;
  bumpCapped(stats.by_route, event.route || 'other', MAX_ROUTE_KEYS);
  bumpCapped(stats.by_source, event.source || 'direct', MAX_SOURCE_KEYS);
  if (event.status === 402) stats.paid_402 += 1;
  if (event.paidOk) stats.paid_ok += 1;
}

export async function recordRequest(env, event) {
  const ev = { ...event, day: event.day || utcDay() };
  if (telemetryStub(env)) {
    try {
      await doCall(env, '/record', { event: ev, caps: { maxRouteKeys: MAX_ROUTE_KEYS, maxSourceKeys: MAX_SOURCE_KEYS } });
      return;
    } catch {
      // DO unavailable: keep counting in memory, never fall back to KV writes
    }
  }
  memoryRecord(env, ev);
}

export function buildEvent(request, response, now = new Date()) {
  const pathname = new URL(request.url).pathname;
  return {
    day: utcDay(now),
    route: normalizeRoute(pathname),
    source: classifySource(request.headers),
    status: response.status,
    paidOk: isPaidOk(response),
  };
}

async function readKvDay(kv, day) {
  const stats = emptyDay(day);
  if (!kv || typeof kv.get !== 'function') return stats;
  const keys = [statsKey(day), ...Array.from({ length: STATS_SHARDS }, (_, i) => shardKey(day, i))];
  const raws = await Promise.all(keys.map((k) => kv.get(k).catch(() => null)));
  for (const raw of raws) {
    if (!raw) continue;
    try {
      mergeInto(stats, JSON.parse(raw));
    } catch {
      // ignore corrupt shard
    }
  }
  return stats;
}

export async function readStats(env, days = 7, now = new Date()) {
  const kv = env && env.EINVOICE_KV; // read-only: historical KV counters written before v0.3.1
  const dayList = [];
  for (let i = 0; i < days; i++) dayList.push(utcDay(new Date(now.getTime() - i * 86400000)));

  let storage = 'memory';
  let doDays = null;
  if (telemetryStub(env)) {
    try {
      doDays = await doCall(env, '/read', { days: dayList });
      storage = 'durable-object-sqlite';
    } catch {
      doDays = null;
    }
  }

  const out = [];
  for (const day of dayList) {
    const stats = await readKvDay(kv, day);
    const live = doDays ? doDays[day] : memoryFor(env).get(day);
    if (live) mergeInto(stats, live);
    out.push(stats);
  }
  const totals = { total: 0, paid_402: 0, paid_ok: 0, by_route: {}, by_source: {} };
  for (const s of out) {
    totals.total += Number(s.total) || 0;
    totals.paid_402 += Number(s.paid_402) || 0;
    totals.paid_ok += Number(s.paid_ok) || 0;
    for (const [k, v] of Object.entries(s.by_route || {})) totals.by_route[k] = (totals.by_route[k] || 0) + v;
    for (const [k, v] of Object.entries(s.by_source || {})) totals.by_source[k] = (totals.by_source[k] || 0) + v;
  }
  return {
    service: 'einvoice-gate',
    timezone: 'UTC',
    privacy: 'aggregate counts only; no invoice contents, XML, PDFs, IPs or PII stored',
    note: 'OPTIONS preflights and GET /api/stats reads are not counted. Days are UTC.',
    storage,
    days: out,
    totals_7d: totals,
  };
}
