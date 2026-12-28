import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFName, PDFDict, PDFStream, PDFArray } from 'pdf-lib';
import { generateCiiXml, generateUblXml, generateZugferdPdf } from '../src/generator.js';
import { parseXmlInvoice, parseInvoiceInput } from '../src/parser.js';
import { validateInvoice, conformanceLevelForGuideline } from '../src/validator.js';
import { canonicalInvoice } from '../src/samples.js';

function creditNote(sign = 1) {
  return canonicalInvoice({
    type_code: '381',
    invoice_number: 'CN-2026-0001',
    lines: [
      { id: '1', description: 'Beratungsleistung', quantity: 10, unit_code: 'HUR', unit_price: 100, line_total: sign * 1000, vat_rate: 19, vat_category: 'S' },
      { id: '2', description: 'Reisekosten', quantity: 1, unit_code: 'C62', unit_price: 50, line_total: sign * 50, vat_rate: 19, vat_category: 'S' },
    ],
    vat_breakdown: [{ rate: 19, category: 'S', taxable_amount: sign * 1050, tax_amount: sign * 199.5 }],
    totals: {
      line_total: sign * 1050,
      tax_exclusive: sign * 1050,
      tax_total: sign * 199.5,
      tax_inclusive: sign * 1249.5,
      prepaid: 0,
      payable: sign * 1249.5,
      charges: 0,
      allowances: 0,
    },
  });
}

function rulesOf(report) {
  return report.errors.map((e) => e.rule);
}

describe('validation layer disclosure', () => {
  it('clean invoice passes and declares pre-flight-js layer', () => {
    const parsed = parseXmlInvoice(generateCiiXml(canonicalInvoice()));
    const r = validateInvoice(parsed, { profile: 'xrechnung' });
    assert.equal(r.valid, true, rulesOf(r).join(','));
    assert.equal(r.validation_layer.layer, 'pre-flight-js');
    assert.match(r.validation_layer.scope, /not full KoSIT/);
    assert.match(r.validation_layer.authoritative_reference, /KoSIT/);
  });
});

describe('credit notes', () => {
  for (const [label, gen] of [['CII', generateCiiXml], ['UBL', generateUblXml]]) {
    it(`${label} credit note 381 with negative amounts passes`, () => {
      const parsed = parseXmlInvoice(gen(creditNote(-1)));
      const r = validateInvoice(parsed, { profile: 'xrechnung' });
      assert.equal(r.valid, true, rulesOf(r).join(','));
      assert.equal(r.document_kind, 'credit_note');
      assert.equal(r.validation_layer.layer, 'pre-flight-js');
    });
    it(`${label} credit note 381 with positive amounts passes`, () => {
      const parsed = parseXmlInvoice(gen(creditNote(1)));
      const r = validateInvoice(parsed, { profile: 'xrechnung' });
      assert.equal(r.valid, true, rulesOf(r).join(','));
    });
  }

  it('negative credit note with broken payable still fails arithmetic', () => {
    const cn = creditNote(-1);
    cn.totals.payable = -1;
    const r = validateInvoice(parseXmlInvoice(generateCiiXml(cn)), { profile: 'xrechnung' });
    assert.equal(r.valid, false);
    assert.ok(rulesOf(r).includes('BR-CO-17'), rulesOf(r).join(','));
  });
});

describe('broken fixtures per rule family', () => {
  it('BR-CO arithmetic: line sum, gross and payable mismatches', () => {
    const inv = canonicalInvoice();
    inv.totals.line_total = 999;
    inv.totals.tax_inclusive = 1;
    inv.totals.payable = 2;
    const r = validateInvoice(parseXmlInvoice(generateCiiXml(inv)), { profile: 'xrechnung' });
    assert.equal(r.valid, false);
    const rules = rulesOf(r);
    assert.ok(rules.includes('BR-CO-11'), rules.join(','));
    assert.ok(rules.includes('BR-CO-16'), rules.join(','));
    assert.ok(rules.includes('BR-CO-17'), rules.join(','));
  });

  it('BR-DE-15: missing buyer reference on XRechnung', () => {
    const inv = canonicalInvoice({ buyer_reference: null });
    const r = validateInvoice(parseXmlInvoice(generateCiiXml(inv)), { profile: 'xrechnung' });
    assert.ok(rulesOf(r).includes('BR-DE-15'), rulesOf(r).join(','));
  });

  it('BR-DE-16: seller without VAT id or tax registration', () => {
    const inv = canonicalInvoice({ seller: { vat_id: null, tax_reg: null } });
    const parsed = parseXmlInvoice(generateCiiXml(inv));
    const r = validateInvoice(parsed, { profile: 'xrechnung' });
    assert.ok(rulesOf(r).includes('BR-DE-16'), rulesOf(r).join(','));
  });

  it('BR-CL-16: currency outside ISO 4217', () => {
    const inv = canonicalInvoice({ currency: 'EURO' });
    const r = validateInvoice(parseXmlInvoice(generateCiiXml(inv)), { profile: 'xrechnung' });
    const hit = r.errors.find((e) => e.rule === 'BR-CL-16' || e.codelist_rule === 'BR-CL-16');
    assert.ok(hit, JSON.stringify(r.errors));
  });

  it('BR-DE-18: free-text Skonto in payment terms', () => {
    const xml = generateCiiXml(canonicalInvoice()).replace(
      '<ram:SpecifiedTradePaymentTerms>',
      '<ram:SpecifiedTradePaymentTerms><ram:Description>2% Skonto bei Zahlung in 14 Tagen</ram:Description>',
    );
    const parsed = parseXmlInvoice(xml);
    assert.match(parsed.payment_terms, /Skonto/);
    const r = validateInvoice(parsed, { profile: 'xrechnung' });
    assert.ok(rulesOf(r).includes('BR-DE-18'), rulesOf(r).join(','));
  });

  it('BR-DE-18: structured Skonto line is accepted', () => {
    const xml = generateUblXml(canonicalInvoice()).replace(
      '</cac:PaymentMeans>',
      '</cac:PaymentMeans><cac:PaymentTerms><cbc:Note>#SKONTO#TAGE=14#PROZENT=2.00#</cbc:Note></cac:PaymentTerms>',
    );
    const r = validateInvoice(parseXmlInvoice(xml), { profile: 'xrechnung' });
    assert.equal(r.valid, true, rulesOf(r).join(','));
  });
});

function streamText(stream) {
  const raw = stream.getContents();
  const filter = stream.dict.get(PDFName.of('Filter'));
  const flate = filter && filter.decodeText && filter.decodeText() === 'FlateDecode';
  const data = flate ? inflateSync(Buffer.from(raw)) : Buffer.from(raw);
  return new TextDecoder('utf-8').decode(data);
}

describe('generated hybrid PDF profile alignment', () => {
  it('Guideline ID in embedded XML matches XMP profile and container entries exist', async () => {
    const pdf = await generateZugferdPdf(canonicalInvoice());
    const doc = await PDFDocument.load(pdf);

    assert.ok(doc.catalog.get(PDFName.of('AF')), 'Catalog /AF missing');
    const oi = doc.catalog.get(PDFName.of('OutputIntents'));
    assert.ok(oi, 'OutputIntents missing');

    const names = doc.context.lookup(doc.catalog.get(PDFName.of('Names')));
    const emb = doc.context.lookup(names.get(PDFName.of('EmbeddedFiles')));
    const arr = doc.context.lookup(emb.get(PDFName.of('Names')));
    let xml = null;
    let filespec = null;
    for (let i = 0; i < arr.size(); i += 2) {
      filespec = doc.context.lookup(arr.get(i + 1));
      const ef = doc.context.lookup(filespec.get(PDFName.of('EF')));
      const stream = doc.context.lookup(ef.get(PDFName.of('F')));
      xml = streamText(stream);
    }
    assert.ok(filespec instanceof PDFDict);
    const fname = filespec.get(PDFName.of('F'));
    assert.equal(fname.decodeText(), 'factur-x.xml');
    assert.equal(filespec.get(PDFName.of('AFRelationship')).decodeText(), 'Alternative');

    const metaStream = doc.context.lookup(doc.catalog.get(PDFName.of('Metadata')));
    assert.ok(metaStream instanceof PDFStream);
    const xmp = streamText(metaStream);
    const level = xmp.match(/<fx:ConformanceLevel>([^<]+)<\/fx:ConformanceLevel>/)[1];
    const version = xmp.match(/<fx:Version>([^<]+)<\/fx:Version>/)[1];
    assert.equal(version, '1.0');
    assert.match(xmp, /<fx:DocumentFileName>factur-x\.xml<\/fx:DocumentFileName>/);
    const guideline = xml.match(/<ram:ID>([^<]+)<\/ram:ID>/);
    // Guideline is inside GuidelineSpecifiedDocumentContextParameter
    const g = xml.match(/GuidelineSpecifiedDocumentContextParameter>[\s\S]*?<ram:ID>([^<]+)<\/ram:ID>/)[1];
    assert.equal(conformanceLevelForGuideline(g), level);
    assert.equal(level, 'EN 16931');

    const parsed = await parseInvoiceInput(pdf);
    const r = validateInvoice(parsed, { profile: 'xrechnung' });
    assert.equal(r.valid, true, rulesOf(r).join(','));
    assert.equal(parsed.pdf_container.xmp.conformance_level, 'EN 16931');
    assert.equal(r.warnings.some((w) => w.rule === 'FX-PROFILE-MISMATCH'), false);
  });

  it('flags Guideline ID / XMP profile mismatch', async () => {
    const pdf = await generateZugferdPdf(canonicalInvoice());
    const parsed = await parseInvoiceInput(pdf);
    parsed.pdf_container.xmp.conformance_level = 'BASIC';
    const r = validateInvoice(parsed, { profile: 'xrechnung' });
    assert.ok(r.warnings.some((w) => w.rule === 'FX-PROFILE-MISMATCH'));
  });
});
