#!/usr/bin/env node
/**
 * Autonomous agent demo: discover → validate broken sample → repair → parse → generate (x402).
 * Zero npm dependencies; Node 20+.
 */
const BASE_URL = (process.env.BASE_URL || 'https://einvoice-gate.quynguyenbac.workers.dev').replace(
  /\/$/,
  '',
);
const LIVE_PAY = process.argv.includes('--live-pay');

const EXPECTED_INVALID_RULES = ['BR-CO-10', 'BR-CO-14', 'BR-CO-16', 'BR-DE-15', 'BR-DE-IBAN'];

function fail(msg) {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
}

function ok(msg) {
  console.log(`OK: ${msg}`);
}

async function getJson(path, init) {
  const res = await fetch(`${BASE_URL}${path}`, init);
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { _raw: text };
  }
  return { res, body };
}

function decodePaymentRequired(res) {
  const hdr = res.headers.get('payment-required');
  if (!hdr) return null;
  try {
    return JSON.parse(Buffer.from(hdr, 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

function repairBrokenInvoiceXml(xml) {
  let x = xml;
  x = x.replace(/<ram:LineTotalAmount>150\.00<\/ram:LineTotalAmount>/g, '<ram:LineTotalAmount>200.00</ram:LineTotalAmount>');
  x = x.replace(/<ram:BasisAmount>150\.00<\/ram:BasisAmount>/, '<ram:BasisAmount>200.00</ram:BasisAmount>');
  x = x.replace(/<ram:CalculatedAmount>50\.00<\/ram:CalculatedAmount>/, '<ram:CalculatedAmount>38.00</ram:CalculatedAmount>');
  x = x.replace(/<ram:TaxBasisTotalAmount>150\.00<\/ram:TaxBasisTotalAmount>/, '<ram:TaxBasisTotalAmount>200.00</ram:TaxBasisTotalAmount>');
  x = x.replace(/<ram:TaxTotalAmount>50\.00<\/ram:TaxTotalAmount>/, '<ram:TaxTotalAmount>38.00</ram:TaxTotalAmount>');
  x = x.replace(/<ram:GrandTotalAmount>250\.00<\/ram:GrandTotalAmount>/, '<ram:GrandTotalAmount>238.00</ram:GrandTotalAmount>');
  x = x.replace(/<ram:DuePayableAmount>250\.00<\/ram:DuePayableAmount>/, '<ram:DuePayableAmount>238.00</ram:DuePayableAmount>');
  x = x.replace(
    /<ram:IBANID>DE00000000000000000000<\/ram:IBANID>/,
    '<ram:IBANID>DE89370400440532013000</ram:IBANID>',
  );
  if (!x.includes('<ram:BuyerReference>')) {
    x = x.replace(
      /<ram:ApplicableHeaderTradeAgreement>\s*/,
      '<ram:ApplicableHeaderTradeAgreement>\n      <ram:BuyerReference>04011000-12345-34</ram:BuyerReference>\n      ',
    );
  }
  return x;
}

function assertInvalidRules(errors) {
  const rules = errors.map((e) => e.rule).sort();
  const expected = [...EXPECTED_INVALID_RULES].sort();
  if (rules.length !== expected.length) {
    fail(`expected ${expected.length} errors, got ${rules.length}: ${rules.join(', ')}`);
  }
  for (const r of expected) {
    if (!rules.includes(r)) fail(`missing error rule ${r}; got: ${rules.join(', ')}`);
  }
}

console.log(`E-Invoice Gate agent demo → ${BASE_URL}\n`);

// Step 1 — discovery
{
  const agent = await getJson('/.well-known/agent.json');
  if (agent.res.status !== 200 || !agent.body.name) fail('agent.json discovery failed');
  ok(`discovered agent "${agent.body.name}" (openapi: ${agent.body.openapi ? 'yes' : 'no'})`);

  const llms = await fetch(`${BASE_URL}/llms.txt`);
  const llmsText = await llms.text();
  if (!llms.ok || !llmsText.includes('POST /v1/validate')) fail('llms.txt discovery failed');
  ok('discovered llms.txt with validate endpoint');
}

// Step 2 — broken sample + validate
let brokenXml;
{
  const sampleRes = await fetch(`${BASE_URL}/api/samples/invalid-xml`);
  brokenXml = await sampleRes.text();
  if (!sampleRes.ok || !brokenXml.includes('CrossIndustryInvoice')) fail('could not fetch invalid-xml sample');

  const { res, body } = await getJson('/v1/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/xml' },
    body: brokenXml,
  });
  if (res.status !== 200) fail(`validate broken XML status ${res.status}`);
  if (body.valid !== false) fail('expected valid: false on broken sample');
  assertInvalidRules(body.errors || []);
  ok(`validate caught ${body.errors.length} errors: ${EXPECTED_INVALID_RULES.join(', ')}`);
}

// Step 3 — repair + re-validate
let fixedXml;
{
  fixedXml = repairBrokenInvoiceXml(brokenXml);
  const { res, body } = await getJson('/v1/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/xml' },
    body: fixedXml,
  });
  if (res.status !== 200) fail(`re-validate status ${res.status}`);
  if (body.valid !== true || (body.errors && body.errors.length > 0)) {
    fail(`expected valid: true after repair; errors: ${JSON.stringify(body.errors)}`);
  }
  ok('repaired XML validates (valid: true, 0 errors)');
}

// Step 4 — parse + generate (x402 challenge)
{
  const { res: parseRes, body: invoice } = await getJson('/v1/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/xml' },
    body: fixedXml,
  });
  if (parseRes.status !== 200 || !invoice.invoice_number) fail('parse failed');

  const headers = { 'Content-Type': 'application/json' };
  const apiKey = process.env.EINVOICE_API_KEY;
  const x402Sig = process.env.X402_PAYMENT_SIGNATURE;
  if (LIVE_PAY) {
    if (apiKey) headers['X-API-Key'] = apiKey;
    else if (x402Sig) headers['X-PAYMENT'] = x402Sig;
    else fail('--live-pay requires EINVOICE_API_KEY or X402_PAYMENT_SIGNATURE');
  }

  const genRes = await fetch(`${BASE_URL}/v1/generate`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ format: 'zugferd-pdf', invoice }),
  });

  if (LIVE_PAY && genRes.status === 200) {
    const ct = genRes.headers.get('content-type') || '';
    ok(`live-pay generate succeeded (${ct})`);
    console.log('\nDemo complete (live-pay).');
    process.exit(0);
  }

  if (genRes.status !== 402) fail(`expected HTTP 402 for unpaid generate, got ${genRes.status}`);

  const body = await genRes.json().catch(() => ({}));
  const pr = decodePaymentRequired(genRes) || body;
  const accept = pr.accepts?.[0];
  const amount = accept?.amount || accept?.maxAmountRequired;
  const hasBazaar = !!(pr.extensions?.bazaar || accept?.extensions?.bazaar);

  if (amount !== '50000') fail(`expected 0.05 USDC (50000 atomic), got ${amount}`);
  if (!hasBazaar) fail('expected extensions.bazaar on x402 challenge');

  ok('generate returned x402 Base USDC challenge ($0.05, extensions.bazaar present)');
}

console.log('\nDemo complete (no payment spent).');
process.exit(0);