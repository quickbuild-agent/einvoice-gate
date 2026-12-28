import { declareDiscoveryExtension } from '@x402/extensions/bazaar';
import { PAYMENT } from './payment.js';
import { canonicalInvoice } from './samples.js';
import { HYBRID_ZUGFERD_LABEL } from './generator.js';

export const VALIDATE_PATH = '/v1/validate';
export const PARSE_PATH = '/v1/parse';
export const GENERATE_PATH = '/v1/generate';

const INVOICE_INPUT_EXAMPLE = {
  profile: 'auto',
  xml: '<?xml version="1.0"?><!-- CII or UBL invoice XML -->',
};

export function invoiceBazaarExtensions(kind) {
  const price = kind === 'generate' ? PAYMENT.generateUsdc : PAYMENT.validateUsdc;
  return declareDiscoveryExtension({
    method: 'POST',
    bodyType: kind === 'generate' ? 'json' : 'text',
    input: kind === 'generate' ? { format: 'xrechnung-cii', invoice: canonicalInvoice() } : INVOICE_INPUT_EXAMPLE,
    output: {
      example: kind === 'generate' ? { format: 'application/xml', body: '...' } : { valid: true, errors: [] },
      schema: { type: 'object' },
    },
    description: `${kind} EU e-invoice (${price} USDC on Base)`,
  });
}

function acceptBlock(payTo, atomic) {
  return [
    {
      scheme: 'exact',
      network: PAYMENT.network,
      asset: PAYMENT.usdcBase,
      amount: atomic,
      payTo,
      maxTimeoutSeconds: 300,
      extra: { name: 'USD Coin', version: '2' },
    },
  ];
}

export function buildWellKnownX402Json(origin, payTo) {
  const o = origin.replace(/\/$/, '');
  return {
    x402Version: 2,
    name: 'E-Invoice Gate',
    description: 'Parse, validate, and generate XRechnung / ZUGFeRD e-invoices on Cloudflare Workers.',
    site: o,
    contact: 'quickbuild@mail.grokbot.com',
    openapi: `${o}/openapi.json`,
    updated: '2026-12-28',
    resources: [
      {
        url: `${o}${VALIDATE_PATH}`,
        method: 'POST',
        title: 'Validate e-invoice',
        price: `$${PAYMENT.validateUsdc}`,
        accepts: acceptBlock(payTo, PAYMENT.validateAtomic),
      },
      {
        url: `${o}${GENERATE_PATH}`,
        method: 'POST',
        title: 'Generate e-invoice',
        price: `$${PAYMENT.generateUsdc}`,
        accepts: acceptBlock(payTo, PAYMENT.generateAtomic),
      },
    ],
  };
}

export function buildWellKnownX402(origin, payTo) {
  const o = origin.replace(/\/$/, '');
  return {
    version: 1,
    resources: [`${o}${VALIDATE_PATH}`, `${o}${PARSE_PATH}`, `${o}${GENERATE_PATH}`],
    instructions: `Validate/parse: ${PAYMENT.validateUsdc} USDC; generate: ${PAYMENT.generateUsdc} USDC on Base. Free tier: 10 calls/day per IP. Ko-fi ei_ keys: $5=250, $19=1500 credits at https://ko-fi.com/quynb51448. See ${o}/agents.md`,
    accepts: {
      [`POST ${VALIDATE_PATH}`]: acceptBlock(payTo, PAYMENT.validateAtomic),
      [`POST ${GENERATE_PATH}`]: acceptBlock(payTo, PAYMENT.generateAtomic),
    },
  };
}

export function buildAgentJson(origin, payTo) {
  const o = origin.replace(/\/$/, '');
  return {
    schema_version: '1.0',
    name: 'einvoice-gate',
    description: `EU e-invoice viewer, EN 16931 / XRechnung validator, CII/UBL generator; ${HYBRID_ZUGFERD_LABEL}`,
    url: o,
    openapi: `${o}/openapi.json`,
    llms_txt: `${o}/llms.txt`,
    payment: { network: PAYMENT.network, payTo, validateUsdc: PAYMENT.validateUsdc, generateUsdc: PAYMENT.generateUsdc },
  };
}

export function buildLlmsTxt(origin) {
  const o = origin.replace(/\/$/, '');
  return `# E-Invoice Gate
Base: ${o}

Free (10/day/IP): POST ${VALIDATE_PATH}, POST ${PARSE_PATH} with XML or ZUGFeRD PDF.
Paid: ${PAYMENT.validateUsdc} USDC validate/parse; ${PAYMENT.generateUsdc} USDC generate (x402 or X-API-Key ei_...).
Samples: GET /api/samples/xrechnung-cii | zugferd-pdf | invalid-xml
Ko-fi: https://ko-fi.com/quynb51448 ($5=250, $19=1500 credits)
Discovery: /health /openapi.json /.well-known/x402 /agents.md /skill.md /docs
`;
}

export function buildAgentsMd(origin) {
  const o = origin.replace(/\/$/, '');
  return `# E-Invoice Gate

URL: ${o}

## Endpoints
- \`POST ${VALIDATE_PATH}\` — EN 16931 + BR-DE validation report (XML, PDF, multipart, or JSON)
- \`POST ${PARSE_PATH}\` — parse to normalized JSON
- \`POST ${GENERATE_PATH}\` — CII / UBL / ZUGFeRD PDF from JSON invoice

## Free tier
10 requests/day per IP on validate & parse. Built-in demos: \`GET /api/samples/{xrechnung-cii|zugferd-pdf|invalid-xml}/result\`.

## Payment
- Validate/parse: **${PAYMENT.validateUsdc} USDC** (${PAYMENT.validateAtomic} atomic) on Base \`${PAYMENT.network}\` → \`${PAYMENT.payTo}\`
- Generate: **${PAYMENT.generateUsdc} USDC** (${PAYMENT.generateAtomic} atomic)
- x402: retry with payment signature after HTTP 402 (\`extensions.bazaar\` present)
- Ko-fi: \`X-API-Key: ei_...\` ($5=250, $19=1500 at https://ko-fi.com/quynb51448)

## Ko-fi status
\`GET /api/kofi/status?key=ei_...\`
`;
}

export function buildSkillMd(origin) {
  return buildAgentsMd(origin);
}

export function buildDocsHtml(origin) {
  const o = origin.replace(/\/$/, '');
  const invJson = JSON.stringify(
    { format: 'zugferd-pdf', invoice: canonicalInvoice() },
    null,
    2,
  )
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const hybrid = HYBRID_ZUGFERD_LABEL.replace(/</g, '&lt;');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>E-Invoice Gate — API Docs</title>
<style>
:root { --bg:#0f1419; --card:#1a2332; --text:#e7ecf3; --muted:#9aa8bc; --accent:#3d9cf5; --border:#2a3548; }
* { box-sizing: border-box; }
body { margin:0; font-family: system-ui, sans-serif; background: var(--bg); color: var(--text); line-height: 1.55; }
header { padding: 1.5rem 2rem; border-bottom: 1px solid var(--border); }
header a { color: var(--accent); }
main { max-width: 960px; margin: 0 auto; padding: 1.5rem 2rem 3rem; }
h1 { margin: 0 0 .35rem; font-size: 1.75rem; }
h2 { margin: 2rem 0 .75rem; font-size: 1.2rem; border-bottom: 1px solid var(--border); padding-bottom: .35rem; }
.lead { color: var(--muted); margin: 0; }
table { width: 100%; border-collapse: collapse; font-size: .9rem; margin: .75rem 0; }
th, td { border: 1px solid var(--border); padding: .5rem .65rem; text-align: left; vertical-align: top; }
th { background: #141c28; }
code, pre { font-family: ui-monospace, monospace; font-size: .82rem; }
pre { background: #0d1117; padding: 1rem; border-radius: 8px; overflow-x: auto; border: 1px solid var(--border); }
.note { background: #141c28; border: 1px solid var(--border); border-radius: 8px; padding: 1rem; font-size: .92rem; }
.note strong { color: var(--accent); }
ul { margin: .5rem 0; padding-left: 1.25rem; }
</style>
</head>
<body>
<header>
  <h1>E-Invoice Gate API</h1>
  <p class="lead">Interactive UI: <a href="${o}/">${o}/</a> · <a href="${o}/openapi.json">OpenAPI</a> · <a href="${o}/agents.md">agents.md</a> · <a href="${o}/llms.txt">llms.txt</a></p>
</header>
<main>

<h2>Endpoints</h2>
<table>
<thead><tr><th>Method</th><th>Path</th><th>Description</th></tr></thead>
<tbody>
<tr><td><code>POST</code></td><td><code>${VALIDATE_PATH}</code></td><td>Validate XML or ZUGFeRD PDF; returns EN 16931 / BR-DE report JSON.</td></tr>
<tr><td><code>POST</code></td><td><code>${PARSE_PATH}</code></td><td>Parse XML or PDF to normalized invoice JSON.</td></tr>
<tr><td><code>POST</code></td><td><code>${GENERATE_PATH}</code></td><td>Generate CII XML, UBL XML, or ${hybrid} from JSON.</td></tr>
<tr><td><code>GET</code></td><td><code>/api/samples/:name/result</code></td><td>Demo parse+validate for <code>xrechnung-cii</code>, <code>zugferd-pdf</code>, <code>invalid-xml</code>.</td></tr>
<tr><td><code>GET</code></td><td><code>/api/kofi/status</code></td><td>Ko-fi credit balance for <code>ei_…</code> API key (<code>?key=</code>).</td></tr>
<tr><td><code>GET</code></td><td><code>/health</code></td><td>Service health, pricing snapshot, endpoint index.</td></tr>
<tr><td><code>GET</code></td><td><code>/openapi.json</code></td><td>OpenAPI 3.1 specification.</td></tr>
</tbody>
</table>

<h2>curl examples</h2>
<p>XML validation (free tier: 10 calls/day per IP on validate &amp; parse):</p>
<pre>curl -sS -X POST "${o}${VALIDATE_PATH}" \\
  -H "Content-Type: application/xml" \\
  --data-binary @invoice.xml</pre>

<p>Parse a ZUGFeRD / Factur-X PDF:</p>
<pre>curl -sS -X POST "${o}${PARSE_PATH}" \\
  -H "Content-Type: application/pdf" \\
  --data-binary @invoice.pdf</pre>

<p>Generate ${hybrid} with Ko-fi API key:</p>
<pre>curl -sS -X POST "${o}${GENERATE_PATH}" \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: ei_YOUR_KEY" \\
  -d @generate-zugferd.json</pre>
<pre>${invJson}</pre>

<h2>Pricing</h2>
<table>
<thead><tr><th>Method</th><th>Limit / price</th><th>Notes</th></tr></thead>
<tbody>
<tr><td>Free tier</td><td>10 calls/day per IP</td><td><code>POST ${VALIDATE_PATH}</code> and <code>POST ${PARSE_PATH}</code> only.</td></tr>
<tr><td>Ko-fi API keys (<code>ei_…</code>)</td><td>$5 = 250 calls; $19 = 1,500 calls</td><td>Purchase at <a href="https://ko-fi.com/quynb51448">ko-fi.com/quynb51448</a>; send <code>X-API-Key</code> on paid routes.</td></tr>
<tr><td>x402 Base USDC</td><td>$0.02 USDC validate/parse; $0.05 USDC generate</td><td>HTTP 402 with <code>payment-required</code>; retry with x402 payment signature on Base (<code>${PAYMENT.network}</code>).</td></tr>
</tbody>
</table>
<p>Need a monthly invoice, higher volume, or having trouble paying? Email <a href="mailto:quickbuild@mail.grokbot.com">quickbuild@mail.grokbot.com</a>.</p>

<h2>Validation scope &amp; accuracy</h2>
<div class="note">
<ul>
<li>EN 16931 structural fields (<code>BT-*</code> business terms)</li>
<li>Accounting math rules <code>BR-CO-10</code> … <code>BR-CO-17</code></li>
<li><strong>Validation layer: pre-flight-js.</strong> These are deterministic JS pre-flight checks (BR-CO arithmetic, BR-DE presence including BR-DE-15/16/18, ISO 4217 codelist BR-CL-16, dates, CreditNote handling) — not full KoSIT/Schematron EN 16931 certification. Run the official KoSIT validator on the extracted XML for the final EN 16931 / XRechnung verdict. Every <code>/v1/validate</code> response states this in <code>validation_layer</code>.</li>
<li>German <code>BR-DE</code> XRechnung 3.0 profile rules</li>
<li>ISO 13616 IBAN mod-97 checksum (<code>BR-DE-IBAN</code>)</li>
<li>Generated PDFs are labeled honestly as: <strong>${hybrid}</strong> (embedded <code>factur-x.xml</code> + EN 16931 XML; we do not claim PDF/A conformance).</li>
</ul>
</div>

</main>
</body>
</html>`;
}