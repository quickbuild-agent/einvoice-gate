import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { generateCiiXml, generateUblXml, generateZugferdPdf, generateInvoice } from '../src/generator.js';
import { parseXmlInvoice, parseInvoiceInput } from '../src/parser.js';
import { validateInvoice, validateIban } from '../src/validator.js';
import { canonicalInvoice, invalidSampleXml } from '../src/samples.js';

describe('validator', () => {
  it('valid canonical invoice passes', () => {
    const inv = canonicalInvoice();
    const r = validateInvoice(inv, { profile: 'xrechnung' });
    assert.equal(r.valid, true);
    assert.equal(r.errors.length, 0);
  });

  it('invalid sample catches VAT, BT-10, IBAN', () => {
    const { inv } = invalidSampleXml();
    const parsed = parseXmlInvoice(generateCiiXml(inv));
    const r = validateInvoice(parsed, { profile: 'xrechnung' });
    assert.equal(r.valid, false);
    const rules = r.errors.map((e) => e.rule);
    assert.ok(rules.includes('BR-CO-10') || rules.includes('BR-CO-15'));
    assert.ok(rules.some((x) => x.includes('BR-DE-15') || x === 'BR-DE-15'));
    assert.ok(rules.includes('BR-DE-IBAN'));
  });

  it('missing BT-31 fails', () => {
    const inv = canonicalInvoice({ seller: { vat_id: null, tax_reg: null } });
    const r = validateInvoice(inv, { profile: 'en16931' });
    assert.ok(r.errors.some((e) => e.bt === 'BT-31'));
  });

  it('IBAN mod-97', () => {
    assert.equal(validateIban('DE89370400440532013000'), true);
    assert.equal(validateIban('DE00000000000000000000'), false);
  });
});

describe('round-trip', () => {
  const inv = canonicalInvoice();

  it('xrechnung-cii generate -> parse -> validate', async () => {
    const xml = generateCiiXml(inv);
    const parsed = parseXmlInvoice(xml);
    const r = validateInvoice(parsed, { profile: 'xrechnung' });
    assert.equal(r.valid, true, r.errors.map((e) => e.message).join('; '));
  });

  it('xrechnung-ubl generate -> parse -> validate', () => {
    const xml = generateUblXml(inv);
    const parsed = parseXmlInvoice(xml);
    const r = validateInvoice(parsed, { profile: 'xrechnung' });
    assert.equal(r.valid, true, r.errors.map((e) => e.message).join('; '));
  });

  it('zugferd-pdf generate -> parse -> validate', async () => {
    const pdf = await generateZugferdPdf(inv);
    const parsed = await parseInvoiceInput(pdf);
    const r = validateInvoice(parsed, { profile: 'xrechnung' });
    assert.equal(r.valid, true, r.errors.map((e) => e.message).join('; '));
  });
});

describe('generate API input', () => {
  it('rejects invalid format', async () => {
    const g = await generateInvoice({ format: 'bad', invoice: canonicalInvoice() });
    assert.equal(g.ok, false);
  });
});