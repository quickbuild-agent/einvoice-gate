import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import worker, { app } from '../src/index.js';
import { TelemetryDO } from '../src/telemetry-do.js';
import {
  normalizeRoute,
  classifySource,
  isPaidOk,
  recordRequest,
  readStats,
  statsKey,
  utcDay,
  MAX_SOURCE_KEYS,
} from '../src/telemetry.js';
import { generateCiiXml } from '../src/generator.js';
import { canonicalInvoice } from '../src/samples.js';

function makeKv() {
  const store = new Map();
  const kv = {
    puts: 0,
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => {
      kv.puts++;
      store.set(k, v);
    },
    _store: store,
  };
  return kv;
}

// Minimal Durable Object SQLite emulation backed by node:sqlite.
function makeSqlStorage() {
  const db = new DatabaseSync(':memory:');
  return {
    sql: {
      exec(query, ...bindings) {
        const stmt = db.prepare(query);
        if (/^\s*(select|with)/i.test(query) || /returning/i.test(query)) {
          const rows = stmt.all(...bindings);
          return { toArray: () => rows };
        }
        stmt.run(...bindings);
        return { toArray: () => [] };
      },
    },
  };
}

function makeDoNamespace() {
  const instances = new Map();
  return {
    idFromName: (name) => name,
    get(id) {
      if (!instances.has(id)) instances.set(id, new TelemetryDO({ storage: makeSqlStorage() }, {}));
      const inst = instances.get(id);
      return { fetch: (url, init) => inst.fetch(new Request(url, init)) };
    },
  };
}

function env(kv = makeKv(), withDo = false) {
  const e = { PAY_TO_BASE: '0x751a4c3841bE287544C371B4EE09Bd3366AeA7cf', EINVOICE_KV: kv };
  if (withDo) e.TELEMETRY_DO = makeDoNamespace();
  return e;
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

  for (const withDo of [false, true]) {
    it(`caps by_source keys at 30 (${withDo ? 'Durable Object' : 'memory fallback'})`, async () => {
      const e = env(makeKv(), withDo);
      for (let i = 0; i < 45; i++) {
        await recordRequest(e, { day: '2026-01-01', route: '/v1/validate', source: 'src' + i, status: 200 });
      }
      const s = (await readStats(e, 1, new Date('2026-01-01T12:00:00Z'))).days[0];
      assert.equal(s.total, 45);
      assert.ok(Object.keys(s.by_source).length <= MAX_SOURCE_KEYS, JSON.stringify(s.by_source));
      assert.ok(s.by_source.other > 0);
      assert.equal(e.EINVOICE_KV.puts, 0, 'telemetry must never write KV');
    });
  }
});

for (const withDo of [false, true]) {
  const label = withDo ? 'Durable Object SQLite' : 'memory fallback';
  describe(`telemetry recording via worker (${label})`, () => {
    it('counts requests by route and source without KV writes, bodies, IPs or PII', async () => {
      const e = env(makeKv(), withDo);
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

      const j = await (await app.request('http://localhost/api/stats', {}, e)).json();
      const s = j.days[0];
      assert.equal(j.storage, withDo ? 'durable-object-sqlite' : 'memory');
      assert.equal(s.total, 3);
      assert.equal(s.by_route['/v1/validate'], 1);
      assert.equal(s.by_route['/docs'], 1);
      assert.equal(s.by_route['/'], 1);
      assert.equal(s.by_source['github-action'], 1);
      assert.equal(s.by_source['browser'], 1);
      assert.equal(s.by_source['ref:dev.to'], 1);
      const raw = JSON.stringify(j);
      assert.ok(!raw.includes('203.0.113.77'), 'no IP stored');
      assert.ok(!raw.includes('CrossIndustryInvoice'), 'no invoice content');
      const statsWrites = [...e.EINVOICE_KV._store.keys()].filter((k) => k.startsWith('stats:'));
      assert.equal(statsWrites.length, 0, 'no stats keys written to KV');
      // free validate writes one legacy rl: key only when no DO is bound (unit-test path)
      assert.equal(e.EINVOICE_KV.puts, withDo ? 0 : 1);
    });

    it('uses ctx.waitUntil and does not block the response', async () => {
      const e = env(makeKv(), withDo);
      let scheduled = 0;
      const pending = [];
      const ctx = { waitUntil: (p) => { scheduled++; pending.push(p); }, passThroughOnException() {} };
      const res = await worker.fetch(new Request('https://example.com/health'), e, ctx);
      assert.equal(res.status, 200);
      assert.equal(scheduled, 1);
      await Promise.all(pending);
      assert.equal(e.EINVOICE_KV.puts, 0);
    });

    it('does not count OPTIONS or /api/stats reads', async () => {
      const e = env(makeKv(), withDo);
      const ctx = makeCtx();
      await call('https://example.com/v1/validate', { method: 'OPTIONS' }, e, ctx);
      await call('https://example.com/api/stats', {}, e, ctx);
      const j = await (await app.request('http://localhost/api/stats', {}, e)).json();
      assert.equal(j.days[0].total, 0);
      assert.equal(e.EINVOICE_KV.puts, 0);
    });

    it('counts 402 challenges as paid_402', async () => {
      const e = env(makeKv(), withDo);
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
      assert.equal(e.EINVOICE_KV.puts, 0);
    });
  });
}

describe('Durable Object backend specifics', () => {
  it('EINVOICE_KV.put is called 0 times across page views, free API calls and /api/stats reads', async () => {
    const e = env(makeKv(), true);
    const ctx = makeCtx();
    const xml = generateCiiXml(canonicalInvoice());
    for (const p of ['/', '/health', '/docs', '/openapi.json', '/llms.txt', '/agent-manifest.json', '/.well-known/agent.json']) {
      assert.equal((await call('https://example.com' + p, {}, e, ctx)).status, 200, p);
    }
    for (let i = 0; i < 12; i++) {
      await call(
        'https://example.com/v1/validate',
        { method: 'POST', headers: { 'content-type': 'application/xml', 'cf-connecting-ip': '203.0.113.5' }, body: xml },
        e,
        ctx,
      );
    }
    await call('https://example.com/v1/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }, e, ctx);
    const stats = await call('https://example.com/api/stats', {}, e, ctx);
    assert.equal(stats.status, 200);
    assert.equal(e.EINVOICE_KV.puts, 0, 'zero KV writes');
    const j = await stats.json();
    assert.equal(j.storage, 'durable-object-sqlite');
    assert.ok(j.days[0].total >= 20, 'DO counted requests: ' + j.days[0].total);
  });

  it('free tier: 10 free validate per IP then 402, without KV writes', async () => {
    const e = env(makeKv(), true);
    const ctx = makeCtx();
    const xml = generateCiiXml(canonicalInvoice());
    const statuses = [];
    for (let i = 0; i < 11; i++) {
      const r = await call(
        'https://example.com/v1/validate',
        { method: 'POST', headers: { 'content-type': 'application/xml', 'cf-connecting-ip': '203.0.113.9' }, body: xml },
        e,
        ctx,
      );
      statuses.push(r.status);
    }
    assert.deepEqual(statuses.slice(0, 10), Array(10).fill(200));
    assert.equal(statuses[10], 402);
    assert.equal(e.EINVOICE_KV.puts, 0);
  });

  it('merges read-only historical KV stats with DO counts', async () => {
    const kv = makeKv();
    const today = utcDay();
    kv._store.set(statsKey(today) + ':0', JSON.stringify({ date: today, total: 5, by_route: { '/': 5 }, by_source: { curl: 5 }, paid_402: 1, paid_ok: 0 }));
    const e = env(kv, true);
    const ctx = makeCtx();
    await call('https://example.com/health', {}, e, ctx);
    const j = await (await app.request('http://localhost/api/stats', {}, e)).json();
    assert.equal(j.days[0].total, 6);
    assert.equal(j.days[0].by_route['/'], 5);
    assert.equal(j.days[0].by_route['/health'], 1);
    assert.equal(j.days[0].paid_402, 1);
    assert.equal(kv.puts, 0);
  });

  it('falls back to memory with zero KV writes if the DO errors', async () => {
    const e = env(makeKv(), true);
    e.TELEMETRY_DO = { idFromName: (n) => n, get: () => ({ fetch: async () => new Response('boom', { status: 500 }) }) };
    const ctx = makeCtx();
    assert.equal((await call('https://example.com/health', {}, e, ctx)).status, 200);
    const j = await (await app.request('http://localhost/api/stats', {}, e)).json();
    assert.equal(j.storage, 'memory');
    assert.equal(j.days[0].total, 1);
    assert.equal(e.EINVOICE_KV.puts, 0);
  });
});

describe('GET /api/stats', () => {
  it('returns last 7 UTC days of aggregate stats (historical KV, read-only)', async () => {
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
    assert.equal(kv.puts, 0);
  });

  it('is read-only (POST not allowed)', async () => {
    const res = await app.request('http://localhost/api/stats', { method: 'POST' }, env());
    assert.equal(res.status, 404);
  });
});
