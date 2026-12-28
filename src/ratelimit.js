const FREE_DAILY = 10;

export function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

export function rateLimitKvKey(ip, day = todayKey()) {
  return `rl:${day}:${ip}`;
}

export async function getFreeRemaining(env, ip) {
  const store = env.EINVOICE_KV;
  if (!store?.get) return FREE_DAILY;
  const raw = await store.get(rateLimitKvKey(ip));
  const used = raw ? Number(raw) : 0;
  return Math.max(0, FREE_DAILY - (Number.isFinite(used) ? used : 0));
}

export async function consumeFreeRequest(env, ip) {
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