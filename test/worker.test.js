import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import { PDFDocument } from 'pdf-lib';
import { app } from '../src/index.js';
import { generateCiiXml, generateZugferdPdf } from '../src/generator.js';
import { canonicalInvoice } from '../src/samples.js';
import { escapeHtml } from '../src/landing.js';
import {
  verifyKofiToken,
  creditsFromAmount,
  extractApiKeyFromMessage,
} from '../src/kofi.js';

const KOFI_TOKEN = 'unit-test-kofi-verification-token';
const TEST_KEY = 'ei_kofitestkey123456789';

function makeKv() {
  const store = new Map();
  return {
    get: async (k) => store.get(k),
    put: async (k, v) => store.set(k, v),
    _store: store,
  };
}

function env(kv = makeKv()) {
  return {
    PAY_TO_BASE: '0x751a4c3841bE287544C371B4EE09Bd3366AeA7cf',
    KOFI_VERIFICATION_TOKEN: KOFI_TOKEN,
    EINVOICE_KV: kv,
  };
}

function req(url, init = {}, e = env()) {
  return app.request(url, init, e);
}

describe('support contact', () => {
  it('GET / and GET /docs include support mailto and copy', async () => {
    const supportText =
      'Need a monthly invoice, higher volume, or having trouble paying?';
    const mailto = 'mailto:quickbuild@mail.grokbot.com';
    for (const path of ['/', '/docs']) {
      const res = await req(`http://localhost${path}`);
      const html = await res.text();
      assert.ok(html.includes(mailto), path);
      assert.ok(html.includes(supportText), path);
    }
  });
});

describe('discovery', () => {
  for (const path of [
    '/health',
    '/openapi.json',
    '/llms.txt',
    '/.well-known/x402',
    '/.well-known/x402.json',
    '/.well-known/agent.json',
    '/agents.md',
    '/skill.md',
    '/docs',
  ]) {
    it(`GET ${path} -> 200`, async () => {
      const res = await req(`http://localhost${path}`);
      assert.equal(res.status, 200);
    });
  }
});

describe('landing scripts', () => {
  it('inline script blocks compile with vm.Script', async () => {
    const res = await req('http://localhost/');
    const html = await res.text();
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
    assert.ok(scripts.length >= 1);
    for (const code of scripts) {
      assert.doesNotThrow(() => {
        // eslint-disable-next-line no-new
        new vm.Script(code);
      });
    }
  });
});

describe('free tier', () => {
  it('allows 10 free validate per IP then 402', async () => {
    const kv = makeKv();
    const e = env(kv);
    const xml = generateCiiXml(canonicalInvoice());
    let lastStatus = 200;
    for (let i = 0; i < 11; i++) {
      const res = await req('http://localhost/v1/validate', {
        method: 'POST',
        headers: { 'content-type': 'application/xml', 'CF-Connecting-IP': '203.0.113.50' },
        body: xml,
      }, e);
      lastStatus = res.status;
    }
    assert.equal(lastStatus, 402);
  });
});

function decodePaymentRequired(res) {
  const hdr = res.headers.get('payment-required');
  assert.ok(hdr, 'payment-required header missing');
  return JSON.parse(
    new TextDecoder().decode(Uint8Array.from(atob(hdr), (ch) => ch.charCodeAt(0))),
  );
}

describe('x402', () => {
  it('validate unpaid returns 402 with extensions.bazaar', async () => {
    const kv = makeKv();
    await kv.put('rl:2099-01-01:203.0.113.99', '10');
    const xml = generateCiiXml(canonicalInvoice());
    const res = await req('http://localhost/v1/validate?paid=1', {
      method: 'POST',
      headers: { 'content-type': 'application/xml', 'CF-Connecting-IP': '203.0.113.99' },
      body: xml,
    }, env(kv));
    assert.equal(res.status, 402);
    const pr = decodePaymentRequired(res);
    assert.ok(pr.extensions?.bazaar || pr.accepts?.[0]?.extensions?.bazaar);
  });
});

describe('kofi webhook', () => {
  it('wrong token -> 401', async () => {
    const res = await req('http://localhost/api/kofi/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ verification_token: 'bad', kofi_transaction_id: 't1' }),
    });
    assert.equal(res.status, 401);
  });

  it('$5 gives 250 credits', async () => {
    const kv = makeKv();
    const e = env(kv);
    const payload = {
      verification_token: KOFI_TOKEN,
      kofi_transaction_id: 'tx-five',
      amount: '5',
      message: `key ${TEST_KEY}`,
    };
    const res = await req('http://localhost/api/kofi/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }, e);
    const j = await res.json();
    assert.equal(j.credited, 250);
    assert.equal(j.totalCredits, 250);
  });

  it('$19 gives 1500 credits', async () => {
    assert.equal(creditsFromAmount('19'), 1500);
  });

  it('replay does not double credit', async () => {
    const kv = makeKv();
    const e = env(kv);
    const payload = {
      verification_token: KOFI_TOKEN,
      kofi_transaction_id: 'tx-replay',
      amount: '5',
      message: TEST_KEY,
    };
    await req('http://localhost/api/kofi/webhook', {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'content-type': 'application/json' },
    }, e);
    const res2 = await req('http://localhost/api/kofi/webhook', {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'content-type': 'application/json' },
    }, e);
    assert.equal((await res2.json()).duplicate, true);
    const st = await req(`http://localhost/api/kofi/status?key=${TEST_KEY}`, {}, e);
    assert.equal((await st.json()).credits, 250);
  });

  it('pg_ and arg_ ignored with zero KV writes', async () => {
    const kv = makeKv();
    const e = env(kv);
    const res = await req('http://localhost/api/kofi/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        verification_token: KOFI_TOKEN,
        kofi_transaction_id: 'tx-ignore',
        amount: '5',
        message: 'pg_abcdefghijklmnop',
      }),
    }, e);
    const j = await res.json();
    assert.equal(j.ignored, true);
    assert.equal(kv._store.size, 0);
    assert.equal(extractApiKeyFromMessage('arg_abcdefghijklmnop'), null);
  });
});

describe('QA: 400 before 402 on bad payload (?paid=1)', () => {
  const kv = () => {
    const k = makeKv();
    return env(k);
  };
  const exhaustedIp = '203.0.113.200';

  async function assert400(path, init) {
    const k = makeKv();
    await k.put('rl:2099-01-01:' + exhaustedIp, '10');
    const res = await req(`http://localhost${path}?paid=1`, {
      ...init,
      headers: { ...(init.headers || {}), 'CF-Connecting-IP': exhaustedIp },
    }, env(k));
    assert.equal(res.status, 400, `${path} expected 400 got ${res.status}`);
  }

  for (const path of ['/v1/validate', '/v1/parse']) {
    it(`${path} empty body -> 400`, async () => {
      await assert400(path, {
        method: 'POST',
        headers: { 'content-type': 'application/xml' },
        body: '',
      });
    });

    it(`${path} garbage XML root -> 400`, async () => {
      await assert400(path, {
        method: 'POST',
        headers: { 'content-type': 'application/xml' },
        body: '<foo>bar</foo>',
      });
    });

    it(`${path} unclosed XML -> 400`, async () => {
      const partial = generateCiiXml(canonicalInvoice()).replace(/<\/[^>]*CrossIndustryInvoice>\s*$/i, '');
      await assert400(path, {
        method: 'POST',
        headers: { 'content-type': 'application/xml' },
        body: partial,
      });
    });

    it(`${path} invalid PDF bytes -> 400`, async () => {
      await assert400(path, {
        method: 'POST',
        headers: { 'content-type': 'application/pdf' },
        body: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0xff, 0xff]),
      });
    });

    it(`${path} pdf-lib PDF without embedded XML -> 400`, async () => {
      const doc = await PDFDocument.create();
      doc.addPage();
      const bytes = await doc.save();
      await assert400(path, {
        method: 'POST',
        headers: { 'content-type': 'application/pdf' },
        body: bytes,
      });
    });
  }
});

describe('QA: X-Demo-Sample bypass removed', () => {
  it('valid CII with X-Demo-Sample still hits 402 when paid=1', async () => {
    const kv = makeKv();
    await kv.put('rl:2099-01-01:203.0.113.201', '10');
    const xml = generateCiiXml(canonicalInvoice());
    const res = await req('http://localhost/v1/validate?paid=1', {
      method: 'POST',
      headers: {
        'content-type': 'application/xml',
        'CF-Connecting-IP': '203.0.113.201',
        'X-Demo-Sample': '1',
      },
      body: xml,
    }, env(kv));
    assert.equal(res.status, 402);
  });

  it('valid ZUGFeRD PDF with X-Demo-Sample still hits 402 when paid=1', async () => {
    const kv = makeKv();
    await kv.put('rl:2099-01-01:203.0.113.202', '10');
    const pdf = await generateZugferdPdf(canonicalInvoice());
    const res = await req('http://localhost/v1/parse?paid=1', {
      method: 'POST',
      headers: {
        'content-type': 'application/pdf',
        'CF-Connecting-IP': '203.0.113.202',
        'X-Demo-Sample': '1',
      },
      body: pdf,
    }, env(kv));
    assert.equal(res.status, 402);
  });
});

describe('QA: sample result endpoints', () => {
  it('xrechnung-cii valid', async () => {
    const res = await req('http://localhost/api/samples/xrechnung-cii/result');
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.validation.valid, true);
    assert.ok(j.xml);
  });

  it('zugferd-pdf valid', async () => {
    const res = await req('http://localhost/api/samples/zugferd-pdf/result');
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.validation.valid, true);
  });

  it('invalid-xml sample invalid', async () => {
    const res = await req('http://localhost/api/samples/invalid-xml/result');
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.validation.valid, false);
  });

  it('unknown sample -> 404', async () => {
    const res = await req('http://localhost/api/samples/not-a-sample/result');
    assert.equal(res.status, 404);
  });
});

describe('QA: escapeHtml XSS hardening', () => {
  it('neutralizes script and img onerror payloads', () => {
    const script = escapeHtml('<script>alert(1)</script>');
    assert.ok(!script.includes('<script'));
    const img = escapeHtml('<img src=x onerror=alert(1)>');
    assert.ok(!img.includes('<img'));
  });
});

describe('API key credits', () => {
  it('deducts credit and exhaustion returns 402', async () => {
    const kv = makeKv();
    const e = env(kv);
    await kv.put(`kofi_key:${TEST_KEY}`, JSON.stringify({ key: TEST_KEY, credits: 1 }));
    const body = { format: 'xrechnung-cii', invoice: canonicalInvoice() };
    const ok = await req('http://localhost/v1/generate', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-API-Key': TEST_KEY },
      body: JSON.stringify(body),
    }, e);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('X-Credits-Remaining'), '0');
    const fail = await req('http://localhost/v1/generate', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-API-Key': TEST_KEY },
      body: JSON.stringify(body),
    }, e);
    assert.equal(fail.status, 402);
    assert.equal(fail.headers.get('X-API-Key-Error'), 'invalid_or_insufficient_credits');
  });
});