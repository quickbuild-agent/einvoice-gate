const API_KEY_IN_MESSAGE_RE = /\b(ei_[a-zA-Z0-9]{12,32})\b/;
export const API_KEY_VALIDATE_RE = /^ei_[a-z0-9]{12,32}$/;
const BEARER_KEY_RE = /^Bearer\s+(ei_[a-zA-Z0-9]{12,32})\s*$/i;

export function timingSafeEqual(a, b) {
  const sa = String(a);
  const sb = String(b);
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

export function verifyKofiToken(env, token) {
  const expected = env.KOFI_VERIFICATION_TOKEN;
  if (!expected || !String(expected).length) return false;
  if (token == null || token === '') return false;
  return timingSafeEqual(String(token), String(expected));
}

export function extractApiKeyFromMessage(message) {
  if (message == null || message === '') return null;
  const m = String(message).match(API_KEY_IN_MESSAGE_RE);
  if (!m) return null;
  return m[1].toLowerCase();
}

export function normalizeApiKey(key) {
  if (key == null || key === '') return null;
  const k = String(key).trim().toLowerCase();
  if (!API_KEY_VALIDATE_RE.test(k)) return null;
  return k;
}

export function apiKeyAuthAttempted(c) {
  if (c.req.header('X-API-Key') || c.req.header('x-api-key')) return true;
  const auth = c.req.header('Authorization') || c.req.header('authorization') || '';
  return BEARER_KEY_RE.test(String(auth).trim());
}

export function apiKeyFromRequest(c) {
  const h = c.req.header('X-API-Key') || c.req.header('x-api-key');
  if (h) return normalizeApiKey(h);
  const auth = c.req.header('Authorization') || c.req.header('authorization') || '';
  const m = String(auth).trim().match(BEARER_KEY_RE);
  if (m) return normalizeApiKey(m[1]);
  return null;
}

export function creditsFromAmount(amountRaw) {
  const amount = Number(amountRaw);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  if (amount >= 19) return Math.floor((amount / 19) * 1500);
  if (amount >= 5) return Math.floor((amount / 5) * 250);
  if (amount >= 1) return Math.floor(amount * 50);
  return 0;
}

export async function parseKofiWebhookPayload(c) {
  const ct = (c.req.header('content-type') || '').toLowerCase();
  if (ct.includes('application/json')) {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false };
    return { ok: true, payload: body };
  }
  const text = await c.req.text();
  if (ct.includes('application/x-www-form-urlencoded') || text.includes('data=')) {
    const params = new URLSearchParams(text);
    const data = params.get('data');
    if (!data) return { ok: false };
    try {
      const payload = JSON.parse(data);
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false };
      return { ok: true, payload };
    } catch {
      return { ok: false };
    }
  }
  if (!text.trim()) return { ok: false };
  try {
    const payload = JSON.parse(text);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false };
    return { ok: true, payload };
  } catch {
    return { ok: false };
  }
}

function kv(env) {
  return env.EINVOICE_KV;
}

async function readKofiKeyRecord(env, key) {
  const raw = await kv(env)?.get(`kofi_key:${key}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function getKofiKeyStatus(env, key) {
  const data = await readKofiKeyRecord(env, key);
  return {
    key,
    credits: data?.credits || 0,
    updatedAt: data?.updatedAt || null,
  };
}

export async function tryConsumeKofiCredit(env, key) {
  const store = kv(env);
  if (!store?.get) return { ok: false, reason: 'no_kv' };
  const data = await readKofiKeyRecord(env, key);
  const credits = data?.credits ?? 0;
  if (credits < 1) return { ok: false, reason: credits === 0 && data ? 'insufficient' : 'not_found' };
  const remaining = credits - 1;
  await store.put(
    `kofi_key:${key}`,
    JSON.stringify({ key, credits: remaining, updatedAt: new Date().toISOString() }),
  );
  return { ok: true, remaining };
}

export async function handleKofiWebhook(c) {
  const parsed = await parseKofiWebhookPayload(c);
  if (!parsed.ok) return c.json({ error: 'malformed payload' }, 400);

  const payload = parsed.payload;
  if (!verifyKofiToken(c.env, payload.verification_token)) {
    return c.json({ error: 'invalid verification token' }, 401);
  }

  const messageKey = extractApiKeyFromMessage(payload.message);
  if (!messageKey) {
    return c.json({ ok: true, ignored: true }, 200);
  }

  const txId = payload.kofi_transaction_id || payload.message_id;
  if (!txId) return c.json({ error: 'missing transaction id' }, 400);

  const store = kv(c.env);
  if (!store?.get) return c.json({ error: 'storage unavailable' }, 503);

  const txKey = `kofi_tx:${txId}`;
  const existingTx = await store.get(txKey);
  if (existingTx) {
    return c.json({ ok: true, duplicate: true, txId }, 200);
  }

  const credits = creditsFromAmount(payload.amount);
  const recordedAt = new Date().toISOString();

  if (credits <= 0) {
    await store.put(txKey, JSON.stringify({ txId, credited: 0, recordedAt }), { expirationTtl: 60 * 60 * 24 * 90 });
    return c.json({ ok: true, credited: 0, reason: 'amount_too_low' }, 200);
  }

  const existing = await readKofiKeyRecord(c.env, messageKey);
  const newCredits = (existing?.credits || 0) + credits;
  await store.put(
    `kofi_key:${messageKey}`,
    JSON.stringify({ key: messageKey, credits: newCredits, updatedAt: recordedAt }),
  );
  await store.put(txKey, JSON.stringify({ txId, key: messageKey, credits, amount: payload.amount, recordedAt }), {
    expirationTtl: 60 * 60 * 24 * 90,
  });
  return c.json({ ok: true, credited: credits, key: messageKey, totalCredits: newCredits }, 200);
}

export async function handleKofiStatus(c) {
  const keyParam = c.req.query('key');
  const key = normalizeApiKey(keyParam);
  if (!key) return c.json({ error: 'invalid key format' }, 400);
  return c.json(await getKofiKeyStatus(c.env, key), 200);
}