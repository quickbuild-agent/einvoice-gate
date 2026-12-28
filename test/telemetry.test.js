import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import worker, { app } from '../src/index.js';
import {
  normalizeRoute,
  classifySource,
  isPaidOk,
  recordRequest,
  statsKey,
  utcDay,
  MAX_SOURCE_KEYS,
} from '../src/telemetry.js';
import { generateCiiXml } from '../src/generator.js';
import { canonicalInvoice } from '../src/samples.js';

function makeKv() {
  const store = new Map();
  return {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => void store.set(k, v),
    _store: store,
  };
}

function env(kv = makeKv()) {
  return { PAY_TO_BASE: '0x751a4c3841bE287544C371B4EE09Bd3366AeA7cf', EINVOICE_KV: kv };
}

function makeCtx() {
  const tasks = [];
  return { tasks, waitUntil: (p) => tasks.push(p), passThroughOnException() {} };
}

async function call(url, init, e, ctx) {
  const res = await worker.fetch(new Request(url, init), e, ctx);
  await Promise.all(ctx.tasks);
  return res;
}

describe('telemetry helpers', () => {
  it('normalizes known routes and buckets unknown paths', () => {
    assert.equal(normalizeRoute('/'), '/');
    assert.equal(normalizeRoute('/v1/validate'), '/v1/validate');
    assert.equal(normalizeRoute('/docs/'), '/docs');
    assert.equal(normalizeRoute('/api/samples/zugferd-pdf'), '/api/samples/:name');
    assert.equal(normalizeRoute('/api/samples/invalid-xml/result'), '/api/samples/:name/result');
    assert.equal(normalizeRoute('/runtime/abc.js'), '/runtime/*');
    assert.equal(normalizeRoute('/wp-login.php'), 'other');
  });

  it('classifies source from X-Source, Referer host, then User-Agent', () => {
    const h = (o) => new Headers(o);
    assert.equal(classifySource(h({ 'x-source': 'GitHub-Action', referer: 'https://x.com' })), 'github-action');
    assert.equal(classifySource(h({ referer: 'https://www.github.com/quickbuild-agent' })), 'ref:github.com');
    assert.equal(classifySource(h({ 'user-agent': 'curl/8.5.0' })), 'curl');
    assert.equal(classifySource(h({ 'user-agent': 'Mozilla/5.0 Chrome/120' })), 'browser');
    assert.equal(classifySource(h({ 'user-agent': 'Googlebot/2.1' })), 'bot');
    assert.equal(classifySource(h({})), 'direct');
  });

  it('detects paid success only from payment evidence headers', () => {
    assert.equal(isPaidOk(new Response('x', { status: 200, headers: { 'x-payment-method': 'kofi-credits' } })), true);
    assert.equal(isPaidOk(new Response('x', { status: 200, headers: { 'payment-response': 'abc' } })), true);
    assert.equal(isPaidOk(new Response('x', { status: 200, headers: { 'x-free-remaining': '9' } })), false);
    assert.equal(isPaidOk(new Response('x', { status: 402, headers: { 'payment-response': 'abc' } })), false);
  });

  it('caps by_source keys at 30', async () => {
    const kv = makeKv();
    for (let i = 0; i < 45; i++) {
      await recordRequest({ EINVOICE_KV: kv }, { day: '2026-01-01', route: '/v1/validate', source: 'src' + i, status: 200, shard: 0 });
    }
    const s = JSON.parse(kv._store.get(statsKey('2026-01-01') + ':0'));
    assert.equal(s.total, 45);
    assert.ok(Object.keys(s.by_source).length <= MAX_SOURCE_KEYS, JSON.stringify(s.by_source));
    assert.ok(s.by_source.other > 0);
  });
});

describe('telemetry recording via worker', () => {
  it('counts requests by route and source without storing bodies, IPs or PII', async () => {
    const e = env();
    const ctx = makeCtx();
    const xml = generateCiiXml(canonicalInvoice());
    const res = await call(
      'https://example.com/v1/validate',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/xml',
          'x-source': 'github-action',
          'cf-connecting-ip': '203.0.113.77',
        },
        body: xml,
      },
      e,
      ctx,
    );
    assert.equal(res.status, 200);
    await call('https://example.com/docs', { headers: { 'user-agent': 'Mozilla/5.0' } }, e, ctx);
    await call('https://example.com/', { headers: { referer: 'https://dev.to/quickbuild_agent' } }, e, ctx);

    const day = utcDay();
    const shardEntries = [...e.EINVOICE_KV._store.entries()].filter(([k]) => k.startsWith(statsKey(day) + ':'));
    assert.ok(shardEntries.length >= 1 && shardEntries.length <= 3, 'shard writes per request');
    const raw = JSON.stringify(shardEntries.map(([, v]) => JSON.parse(v)));
    assert.ok(raw, 'stats key written');
    const s = (await (await app.request('http://localhost/api/stats', {}, e)).json()).days[0];
    assert.equal(s.total, 3);
    assert.equal(s.by_route['/v1/validate'], 1);
    assert.equal(s.by_route['/docs'], 1);
    assert.equal(s.by_route['/'], 1);
    assert.equal(s.by_source['github-action'], 1);
    assert.equal(s.by_source['browser'], 1);
    assert.equal(s.by_source['ref:dev.to'], 1);
    assert.ok(!raw.includes('203.0.113.77'), 'no IP stored');
    assert.ok(!raw.includes('CrossIndustryInvoice') && !raw.includes(canonicalInvoice().invoiceNumber || '###none###'), 'no invoice content');
    for (const k of e.EINVOICE_KV._store.keys()) {
      if (k.startsWith('stats:')) assert.match(k, /^stats:\d{4}-\d{2}-\d{2}:[0-7]$/);
    }
  });

  it('uses ctx.waitUntil and does not block the response', async () => {
    const e = env();
    let scheduled = 0;
    const pending = [];
    const ctx = { waitUntil: (p) => { scheduled++; pending.push(p); }, passThroughOnException() {} };
    const res = await worker.fetch(new Request('https://example.com/health'), e, ctx);
    assert.equal(res.status, 200);
    assert.equal(scheduled, 1);
    await Promise.all(pending);
  });

  it('does not count OPTIONS or /api/stats reads', async () => {
    const e = env();
    const ctx = makeCtx();
    await call('https://example.com/v1/validate', { method: 'OPTIONS' }, e, ctx);
    await call('https://example.com/api/stats', {}, e, ctx);
    assert.equal([...e.EINVOICE_KV._store.keys()].filter((k) => k.startsWith('stats:')).length, 0);
  });

  it('counts 402 challenges as paid_402', async () => {
    const e = env();
    const ctx = makeCtx();
    const res = await call(
      'https://example.com/v1/validate?paid=1',
      {
        method: 'POST',
        headers: { 'content-type': 'application/xml' },
        body: generateCiiXml(canonicalInvoice()),
      },
      e,
      ctx,
    );
    assert.equal(res.status, 402);
    const s = (await (await app.request('http://localhost/api/stats', {}, e)).json()).days[0];
    assert.equal(s.paid_402, 1);
    assert.equal(s.paid_ok, 0);
    assert.equal(s.by_route['/v1/validate'], 1);
  });
});

describe('GET /api/stats', () => {
  it('returns last 7 UTC days of aggregate stats', async () => {
    const kv = makeKv();
    const today = utcDay();
    kv._store.set(statsKey(today), JSON.stringify({ date: today, total: 5, by_route: { '/v1/validate': 5 }, by_source: { curl: 5 }, paid_402: 1, paid_ok: 2 }));
    const res = await app.request('http://localhost/api/stats', {}, env(kv));
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.days.length, 7);
    assert.equal(j.days[0].date, today);
    assert.equal(j.days[0].total, 5);
    assert.equal(j.days[1].total, 0);
    assert.equal(j.totals_7d.total, 5);
    assert.equal(j.totals_7d.paid_402, 1);
    assert.equal(j.totals_7d.paid_ok, 2);
    assert.equal(j.timezone, 'UTC');
  });

  it('is read-only (POST not allowed)', async () => {
    const res = await app.request('http://localhost/api/stats', { method: 'POST' }, env());
    assert.equal(res.status, 404);
  });
});
