import { Hono } from 'hono';
import { paymentMiddleware, x402ResourceServer } from '@x402/hono';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import { HTTPFacilitatorClient } from '@x402/core/server';
import { bazaarResourceServerExtension } from '@x402/extensions/bazaar';
import { facilitator } from '@payai/facilitator';
import { PAYMENT } from './payment.js';
import { renderLandingHtml } from './landing.js';
import { buildOpenApiSpec } from './openapi.js';
import {
  invoiceBazaarExtensions,
  buildWellKnownX402,
  buildWellKnownX402Json,
  buildLlmsTxt,
  buildAgentsMd,
  buildSkillMd,
  buildAgentJson,
  buildDocsHtml,
  VALIDATE_PATH,
  PARSE_PATH,
  GENERATE_PATH,
} from './discovery.js';
import {
  apiKeyAuthAttempted,
  apiKeyFromRequest,
  tryConsumeKofiCredit,
  handleKofiWebhook,
  handleKofiStatus,
} from './kofi.js';
import { parseInvoiceInput, parseXmlInvoice } from './parser.js';
import { validateInvoice } from './validator.js';
import { generateInvoice, generateCiiXml, generateZugferdPdf } from './generator.js';
import { validateGenerateInput } from './generator-input.js';
import { canonicalInvoice, invalidSampleXml } from './samples.js';
import { clientIp, consumeFreeRequest, getFreeRemaining } from './ratelimit.js';
import {
  shouldCount,
  buildEvent,
  recordRequest,
  readStats,
} from './telemetry.js';
import {
  buildAgentManifest,
  buildEinvoiceNetwork,
  buildLinksJson,
  corsJson,
} from './agentic.js';

const BASE = PAYMENT.network;

const PAYAI_SUPPORTED = {
  kinds: [{ x402Version: 2, scheme: 'exact', network: BASE }],
  extensions: ['bazaar'],
  signers: { 'eip155:*': [] },
};

class PayAIFacilitator extends HTTPFacilitatorClient {
  async getSupported() {
    return PAYAI_SUPPORTED;
  }
}

const CORS_EXPOSE =
  'PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-PAYMENT-RESPONSE, X-Credits-Remaining, X-Payment-Method, X-API-Key-Error, X-Free-Remaining';

function exposeCors(res) {
  const h = new Headers(res.headers);
  h.set('access-control-allow-origin', '*');
  h.set('access-control-expose-headers', CORS_EXPOSE);
  return new Response(res.body, { status: res.status, headers: h });
}

async function with402Body(res) {
  if (!res || res.status !== 402) return res;
  const hdr = res.headers.get('payment-required');
  if (!hdr) return res;
  let pr;
  try {
    pr = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(hdr), (ch) => ch.charCodeAt(0))));
  } catch {
    return res;
  }
  const h = new Headers(res.headers);
  h.set('content-type', 'application/json; charset=utf-8');
  h.delete('content-length');
  h.set('access-control-allow-origin', '*');
  h.set('access-control-expose-headers', CORS_EXPOSE);
  return new Response(JSON.stringify(pr), { status: 402, headers: h });
}

const mws = {};
function getMw(env, routeKey, priceLabel, atomic, path, description) {
  const cacheKey = `${routeKey}:${atomic}`;
  if (mws[cacheKey]) return mws[cacheKey];
  const server = new x402ResourceServer(new PayAIFacilitator(facilitator)).register(BASE, new ExactEvmScheme());
  try {
    server.registerExtension?.(bazaarResourceServerExtension);
  } catch {}
  const payTo = env.PAY_TO_BASE || PAYMENT.payTo;
  const ext = invoiceBazaarExtensions(path.includes('generate') ? 'generate' : 'validate');
  const routes = {
    [`POST ${path}`]: {
      accepts: [{ scheme: 'exact', price: priceLabel, network: BASE, payTo }],
      description,
      mimeType: 'application/json',
      serviceName: 'EInvoiceGate',
      tags: ['einvoice', 'xrechnung', 'zugferd'],
      extensions: { ...ext },
    },
  };
  mws[cacheKey] = paymentMiddleware(routes, server);
  return mws[cacheKey];
}

export const app = new Hono();

app.options('*', (c) =>
  new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers':
        c.req.header('access-control-request-headers') ||
        'content-type, payment-signature, x-payment, x-api-key, authorization, x-validation-profile',
      'access-control-expose-headers': CORS_EXPOSE,
      'access-control-max-age': '86400',
    },
  }),
);

app.get('/', (c) => c.html(renderLandingHtml()));

app.get('/agent-manifest.json', (c) => corsJson(buildAgentManifest()));
app.get('/einvoice-assistant.network.json', (c) => {
  const origin = new URL(c.req.url).origin;
  return corsJson(buildEinvoiceNetwork(origin));
});
app.get('/links.json', (c) => corsJson(buildLinksJson()));

app.get('/api/stats', async (c) =>
  c.json(await readStats(c.env, 7), 200, {
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  }),
);

app.get('/health', (c) =>
  c.json({
    ok: true,
    service: 'einvoice-gate',
    version: 1,
    freeDailyPerIp: 10,
    prices: { validateUsdc: PAYMENT.validateUsdc, generateUsdc: PAYMENT.generateUsdc },
    payTo: c.env.PAY_TO_BASE || PAYMENT.payTo,
    network: PAYMENT.network,
    kofi: { url: 'https://ko-fi.com/quynb51448', tiers: '$5=250, $19=1500', keyPrefix: 'ei_' },
    endpoints: {
      validate: `POST ${VALIDATE_PATH}`,
      parse: `POST ${PARSE_PATH}`,
      generate: `POST ${GENERATE_PATH}`,
      samples: '/api/samples/*',
      openapi: '/openapi.json',
    },
  }),
);

app.get('/openapi.json', (c) => c.json(buildOpenApiSpec(new URL(c.req.url).origin)));
app.get('/llms.txt', (c) => c.text(buildLlmsTxt(new URL(c.req.url).origin), 200, { 'content-type': 'text/plain; charset=utf-8' }));
app.get('/.well-known/x402.json', (c) => {
  const origin = new URL(c.req.url).origin;
  return c.json(buildWellKnownX402Json(origin, c.env.PAY_TO_BASE || PAYMENT.payTo), 200, {
    'cache-control': 'public, max-age=300',
  });
});
app.get('/.well-known/x402', (c) => {
  const origin = new URL(c.req.url).origin;
  return c.json(buildWellKnownX402(origin, c.env.PAY_TO_BASE || PAYMENT.payTo), 200, { 'cache-control': 'public, max-age=300' });
});
app.get('/.well-known/agent.json', (c) => {
  const origin = new URL(c.req.url).origin;
  return c.json(buildAgentJson(origin, c.env.PAY_TO_BASE || PAYMENT.payTo), 200);
});
app.get('/agents.md', (c) => c.text(buildAgentsMd(new URL(c.req.url).origin), 200, { 'content-type': 'text/markdown; charset=utf-8' }));
app.get('/skill.md', (c) => c.text(buildSkillMd(new URL(c.req.url).origin), 200, { 'content-type': 'text/markdown; charset=utf-8' }));
app.get('/docs', (c) => c.html(buildDocsHtml(new URL(c.req.url).origin)));

app.post('/api/kofi/webhook', handleKofiWebhook);
app.get('/api/kofi/status', handleKofiStatus);

let sampleZugferd;
async function getSampleZugferd() {
  if (!sampleZugferd) sampleZugferd = await generateZugferdPdf(canonicalInvoice());
  return sampleZugferd;
}

app.get('/api/samples/xrechnung-cii', (c) =>
  c.body(generateCiiXml(canonicalInvoice()), 200, { 'content-type': 'application/xml; charset=utf-8' }),
);

app.get('/api/samples/invalid-xml', () => {
  const { inv } = invalidSampleXml();
  return new Response(generateCiiXml(inv), {
    status: 200,
    headers: { 'content-type': 'application/xml; charset=utf-8' },
  });
});

app.get('/api/samples/zugferd-pdf', async (c) => {
  const bytes = await getSampleZugferd();
  return new Response(bytes, { status: 200, headers: { 'content-type': 'application/pdf' } });
});

const SAMPLE_RESULT_NAMES = new Set(['xrechnung-cii', 'zugferd-pdf', 'invalid-xml']);

app.get('/api/samples/:name/result', async (c) => {
  const name = c.req.param('name');
  if (!SAMPLE_RESULT_NAMES.has(name)) return c.json({ error: 'unknown sample' }, 404);
  let bytes;
  let xml;
  let format;
  if (name === 'xrechnung-cii') {
    xml = generateCiiXml(canonicalInvoice());
    bytes = new TextEncoder().encode(xml);
    format = 'xrechnung-cii';
  } else if (name === 'invalid-xml') {
    const { inv } = invalidSampleXml();
    xml = generateCiiXml(inv);
    bytes = new TextEncoder().encode(xml);
    format = 'xrechnung-cii';
  } else {
    bytes = await getSampleZugferd();
    format = 'zugferd-pdf';
  }
  const parsed = await parseInvoiceInput(bytes);
  const validation = validateInvoice(parsed, { profile: 'xrechnung' });
  const body = { sample: name, format, parsed, validation };
  if (xml) body.xml = xml;
  return c.json(body);
});

async function readRequestPayload(c) {
  const ct = (c.req.header('content-type') || '').toLowerCase();
  if (ct.includes('application/json')) {
    const j = await c.req.json().catch(() => null);
    if (!j) return { ok: false, error: 'invalid JSON' };
    if (j.xml) return { ok: true, bytes: new TextEncoder().encode(j.xml), profile: j.profile };
    if (j.pdf_base64) {
      const bin = Uint8Array.from(atob(j.pdf_base64), (ch) => ch.charCodeAt(0));
      return { ok: true, bytes: bin, profile: j.profile };
    }
    return { ok: false, error: 'JSON must include xml or pdf_base64' };
  }
  if (ct.includes('multipart/form-data')) {
    const form = await c.req.formData();
    const file = form.get('file') || form.get('pdf') || form.get('xml');
    if (file && typeof file.arrayBuffer === 'function') {
      return { ok: true, bytes: new Uint8Array(await file.arrayBuffer()), profile: form.get('profile') };
    }
    return { ok: false, error: 'multipart file missing' };
  }
  const buf = new Uint8Array(await c.req.arrayBuffer());
  if (buf.length === 0) return { ok: false, error: 'empty body' };
  return { ok: true, bytes: buf, profile: c.req.header('X-Validation-Profile') || c.req.query('profile') };
}

async function parsePayloadMiddleware(c, next) {
  const { bytes, profile } = c.get('payloadMeta');
  try {
    const invoice = await parseInvoiceInput(bytes);
    c.set('parsedInvoice', invoice);
    c.set('validationProfile', profile || 'auto');
  } catch (e) {
    return c.json({ error: String(e.message || e) }, 400);
  }
  return next();
}

async function freeOrPaidGate(c, next) {
  const paidQuery = c.req.query('paid') === '1';
  const ip = clientIp(c);
  c.set('clientIp', ip);

  if (apiKeyAuthAttempted(c)) {
    const key = apiKeyFromRequest(c);
    if (key) {
      const credit = await tryConsumeKofiCredit(c.env, key);
      if (credit.ok) {
        c.set('kofiPaid', true);
        c.set('kofiCreditsRemaining', credit.remaining);
        return next();
      }
    }
    c.set('apiKeyError', true);
  }

  if (!paidQuery) {
    const free = await consumeFreeRequest(c.env, ip);
    if (free.ok) {
      c.set('freeUsed', true);
      c.set('freeRemaining', free.remaining);
      return next();
    }
  }

  const path = c.req.path;
  const isGen = path === GENERATE_PATH;
  const atomic = isGen ? PAYMENT.generateAtomic : PAYMENT.validateAtomic;
  const price = isGen ? `$${PAYMENT.generateUsdc}` : `$${PAYMENT.validateUsdc}`;
  const desc = isGen ? 'Generate XRechnung / ZUGFeRD invoice' : 'Validate or parse EU e-invoice';
  const gate = await getMw(c.env, path, price, atomic, path, desc)(c, next);
  if (gate instanceof Response) {
    let out = exposeCors(await with402Body(gate));
    if (c.get('apiKeyError') && out.status === 402) {
      const h = new Headers(out.headers);
      h.set('X-API-Key-Error', 'invalid_or_insufficient_credits');
      out = new Response(out.body, { status: out.status, headers: h });
    }
    return out;
  }
  return gate;
}

async function ingestMiddleware(c, next) {
  const payload = await readRequestPayload(c);
  if (!payload.ok) return c.json({ error: payload.error }, 400);
  c.set('payloadMeta', payload);
  return next();
}

async function validateHandler(c) {
  const invoice = c.get('parsedInvoice');
  try {
    const report = validateInvoice(invoice, { profile: c.get('validationProfile') });
    const res = c.json({ ...report, invoice });
    if (c.get('kofiPaid')) {
      res.headers.set('X-Credits-Remaining', String(c.get('kofiCreditsRemaining')));
      res.headers.set('X-Payment-Method', 'kofi-credits');
    }
    if (c.get('freeUsed')) res.headers.set('X-Free-Remaining', String(c.get('freeRemaining')));
    return res;
  } catch (e) {
    return c.json({ error: String(e.message || e) }, 400);
  }
}

async function parseHandler(c) {
  const invoice = c.get('parsedInvoice');
  try {
    const res = c.json(invoice);
    if (c.get('kofiPaid')) {
      res.headers.set('X-Credits-Remaining', String(c.get('kofiCreditsRemaining')));
    }
    if (c.get('freeUsed')) res.headers.set('X-Free-Remaining', String(c.get('freeRemaining')));
    return res;
  } catch (e) {
    return c.json({ error: String(e.message || e) }, 400);
  }
}

async function generatePaymentGate(c, next) {
  const body = await c.req.json().catch(() => null);
  const v = validateGenerateInput(body);
  if (!v.ok) return c.json({ error: v.error }, 400);
  c.set('genBody', body);

  if (apiKeyAuthAttempted(c)) {
    const key = apiKeyFromRequest(c);
    if (key) {
      const credit = await tryConsumeKofiCredit(c.env, key);
      if (credit.ok) {
        c.set('kofiPaid', true);
        c.set('kofiCreditsRemaining', credit.remaining);
        return next();
      }
    }
    c.set('apiKeyError', true);
  }

  const gate = await getMw(
    c.env,
    'gen',
    `$${PAYMENT.generateUsdc}`,
    PAYMENT.generateAtomic,
    GENERATE_PATH,
    'Generate XRechnung / ZUGFeRD invoice',
  )(c, next);
  if (gate instanceof Response) {
    let out = exposeCors(await with402Body(gate));
    if (c.get('apiKeyError') && out.status === 402) {
      const h = new Headers(out.headers);
      h.set('X-API-Key-Error', 'invalid_or_insufficient_credits');
      out = new Response(out.body, { status: out.status, headers: h });
    }
    return out;
  }
  return gate;
}

async function generateHandler(c) {
  const gen = await generateInvoice(c.get('genBody'));
  if (!gen.ok) return c.json({ error: gen.error }, gen.status || 400);
  const body = gen.body;
  const headers = { 'content-type': gen.contentType };
  const res = new Response(body, { status: 200, headers });
  res.headers.set('access-control-allow-origin', '*');
  res.headers.set('access-control-expose-headers', CORS_EXPOSE);
  if (c.get('kofiPaid')) {
    res.headers.set('X-Credits-Remaining', String(c.get('kofiCreditsRemaining')));
    res.headers.set('X-Payment-Method', 'kofi-credits');
  }
  return res;
}

app.post(VALIDATE_PATH, ingestMiddleware, parsePayloadMiddleware, freeOrPaidGate, validateHandler);
app.post(PARSE_PATH, ingestMiddleware, parsePayloadMiddleware, freeOrPaidGate, parseHandler);
app.post(GENERATE_PATH, generatePaymentGate, generateHandler);

const AGENTIC_ASSET_PREFIXES = ['/runtime/', '/bridge/'];
const AGENTIC_ASSET_EXACT = new Set(['/site.js', '/site-actions.js']);

function isAgenticPublicPath(pathname) {
  if (AGENTIC_ASSET_EXACT.has(pathname)) return true;
  return AGENTIC_ASSET_PREFIXES.some((p) => pathname.startsWith(p));
}

async function serveAgenticAsset(c) {
  if (!c.env.ASSETS) return c.notFound();
  const assetRes = await c.env.ASSETS.fetch(c.req.raw);
  if (assetRes.status === 404) return c.notFound();
  if (!isAgenticPublicPath(new URL(c.req.url).pathname)) return assetRes;
  const h = new Headers(assetRes.headers);
  h.set('access-control-allow-origin', '*');
  return new Response(assetRes.body, { status: assetRes.status, headers: h });
}

app.get('/site.js', serveAgenticAsset);
app.get('/site-actions.js', serveAgenticAsset);
app.get('/runtime/*', serveAgenticAsset);
app.get('/bridge/*', serveAgenticAsset);

export default {
  async fetch(request, env, ctx) {
    const response = await app.fetch(request, env, ctx);
    try {
      const pathname = new URL(request.url).pathname;
      if (shouldCount(request, pathname)) {
        const event = buildEvent(request, response);
        const task = recordRequest(env, event).catch(() => {});
        if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(task);
      }
    } catch {
      // telemetry must never affect responses
    }
    return response;
  },
};

export { parseXmlInvoice, validateInvoice, getFreeRemaining };
export { TelemetryDO } from './telemetry-do.js';