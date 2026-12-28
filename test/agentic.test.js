import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import { app } from '../src/index.js';
import {
  AGENT_NETWORK_NAME,
  FRONT_MAN,
  buildAgentManifest,
  buildEinvoiceNetwork,
} from '../src/agentic.js';
import { escapeHtml } from '../src/landing.js';
import { generateCiiXml } from '../src/generator.js';
import { canonicalInvoice } from '../src/samples.js';

const KOFI_TOKEN = 'unit-test-kofi-verification-token';

function makeKv() {
  const store = new Map();
  return {
    get: async (k) => store.get(k),
    put: async (k, v) => store.set(k, v),
  };
}

function mimeFor(filePath) {
  if (filePath.endsWith('.js')) return 'application/javascript; charset=utf-8';
  if (filePath.endsWith('.html')) return 'text/html; charset=utf-8';
  if (filePath.endsWith('.txt')) return 'text/plain; charset=utf-8';
  if (filePath.endsWith('.json')) return 'application/json; charset=utf-8';
  return 'application/octet-stream';
}

async function assetFetch(request) {
  const url = new URL(request.url);
  let rel = url.pathname.replace(/^\//, '');
  const file = path.join(process.cwd(), 'public', rel);
  try {
    const body = await readFile(file);
    return new Response(body, {
      status: 200,
      headers: { 'content-type': mimeFor(file) },
    });
  } catch {
    return new Response('not found', { status: 404 });
  }
}

function env(kv = makeKv()) {
  return {
    PAY_TO_BASE: '0x751a4c3841bE287544C371B4EE09Bd3366AeA7cf',
    KOFI_VERIFICATION_TOKEN: KOFI_TOKEN,
    EINVOICE_KV: kv,
    ASSETS: { fetch: assetFetch },
  };
}

function req(url, init = {}, e = env()) {
  return app.request(url, init, e);
}

describe('agentic web publication', () => {
  it('GET /agent-manifest.json CORS * and valid networks', async () => {
    const res = await req('http://localhost/agent-manifest.json');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    const j = await res.json();
    assert.ok(Array.isArray(j.networks) && j.networks.length);
    const n = j.networks[0];
    assert.equal(n.name, AGENT_NETWORK_NAME);
    assert.equal(n.front_man, FRONT_MAN);
    assert.ok(n.hocon);
  });

  it('GET /einvoice-assistant.network.json has front_man tool and no ${...}', async () => {
    const res = await req('http://localhost/einvoice-assistant.network.json');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    const text = await res.text();
    assert.ok(!/\$\{[^}]+\}/.test(text), 'unresolved substitutions');
    const net = JSON.parse(text);
    const names = (net.tools || []).map((t) => t.name);
    assert.ok(names.includes(FRONT_MAN), 'front_man agent in network');
    const front = net.tools.find((t) => t.name === FRONT_MAN);
    assert.ok(front.tools && front.tools.some((x) => String(x).startsWith('website_')), 'grounded site actions');
  });

  it('manifest and network builders stay consistent', () => {
    const m = buildAgentManifest();
    const net = buildEinvoiceNetwork('https://example.test');
    assert.equal(m.networks[0].front_man, FRONT_MAN);
    assert.ok(net.tools.some((t) => t.name === FRONT_MAN));
    assert.ok(m.actions.agentTools.includes('validate_invoice'));
  });

  it('GET /runtime/index.js serves 200 via assets', async () => {
    const res = await req('http://localhost/runtime/index.js');
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.ok(body.includes('boot') || body.length > 100);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
  });

  it('runtime LICENSE.txt is Apache 2.0', async () => {
    const res = await req('http://localhost/runtime/LICENSE.txt');
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(text.includes('Apache License'));
  });
});

describe('landing agentic hardening', () => {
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

  it('escapeHtml still neutralizes XSS payloads', () => {
    const script = escapeHtml('<script>alert(1)</script>');
    assert.ok(!script.includes('<script'));
  });

  it('page references agent-manifest and assistant mount', async () => {
    const res = await req('http://localhost/');
    const html = await res.text();
    assert.ok(html.includes('agent-app'));
    assert.ok(html.includes('/site.js'));
    assert.ok(html.includes('data-qa'));
  });
});

describe('grounded validate action (integration)', () => {
  it('sample result endpoint matches agent tool contract', async () => {
    const res = await req('http://localhost/api/samples/xrechnung-cii/result');
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.validation.valid, true);
    assert.ok(j.xml);
  });

  it('validate_invoice JSON shape works', async () => {
    const xml = generateCiiXml(canonicalInvoice());
    const res = await req('http://localhost/v1/validate', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '203.0.113.1' },
      body: JSON.stringify({ xml, profile: 'xrechnung' }),
    });
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.valid, true);
  });
});