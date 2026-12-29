import { telemetryStub, doCall } from './telemetry.js';

const FREE_DAILY = 10;

export function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

export function rateLimitKvKey(ip, day = todayKey()) {
  return `rl:${day}:${ip}`;
}

// Free-tier counters live in the SQLite Durable Object when TELEMETRY_DO is bound (production),
// so free validate/parse calls no longer write KV. Without the binding (unit tests) the
// legacy KV path is used unchanged.
async function legacyKvUsed(env, ip) {
  const store = env.EINVOICE_KV;
  if (!store?.get) return 0;
  const raw = await store.get(rateLimitKvKey(ip));
  const used = raw ? Number(raw) : 0;
  return Number.isFinite(used) ? used : 0;
}

export async function getFreeRemaining(env, ip) {
  if (telemetryStub(env)) {
    try {
      const r = await doCall(env, '/rl/remaining', { day: todayKey(), ip });
      return r.remaining;
    } catch {
      return FREE_DAILY;
    }
  }
  const store = env.EINVOICE_KV;
  if (!store?.get) return FREE_DAILY;
  return Math.max(0, FREE_DAILY - (await legacyKvUsed(env, ip)));
}

export async function consumeFreeRequest(env, ip) {
  if (telemetryStub(env)) {
    try {
      return await doCall(env, '/rl/consume', { day: todayKey(), ip });
    } catch {
      // DO unavailable: allow the free call rather than write KV or block users
      return { ok: true, remaining: FREE_DAILY };
    }
  }
  const store = env.EINVOICE_KV;
  if (!store?.get) return { ok: true, remaining: FREE_DAILY };
  const key = rateLimitKvKey(ip);
  const raw = await store.get(key);
  const used = raw ? Number(raw) : 0;
  if (used >= FREE_DAILY) return { ok: false, remaining: 0 };
  const next = used + 1;
  await store.put(key, String(next), { expirationTtl: 60 * 60 * 48 });
  return { ok: true, remaining: FREE_DAILY - next };
}

export function clientIp(c) {
  const cf = c.req.header('CF-Connecting-IP');
  if (cf) return cf;
  const xff = c.req.header('X-Forwarded-For');
  if (xff) return xff.split(',')[0].trim();
  return '127.0.0.1';
}
