import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inflateSync } from 'node:zlib';
import vm from 'node:vm';
import { PDFDocument, PDFName, PDFDict, PDFStream, PDFHexString } from 'pdf-lib';
import { generateZugferdPdf, HYBRID_ZUGFERD_LABEL } from '../src/generator.js';
import { parseInvoiceInput } from '../src/parser.js';
import { validateInvoice } from '../src/validator.js';
import { canonicalInvoice } from '../src/samples.js';
import { app } from '../src/index.js';
import {
  buildDocsHtml,
  buildLlmsTxt,
  buildAgentsMd,
  buildAgentJson,
} from '../src/discovery.js';
import { buildOpenApiSpec } from '../src/openapi.js';
import { renderLandingHtml } from '../src/landing.js';

const PDFA_CLAIM = /PDF-A-3B|PDF\/A-3B|PDF\/A-3/i;

function decompressStream(stream) {
  const filter = stream.dict.get(PDFName.of('Filter'));
  let flate = false;
  if (filter && filter.decodeText && filter.decodeText() === 'FlateDecode') flate = true;
  const raw = stream.getContents();
  const data = flate ? inflateSync(Buffer.from(raw)) : Buffer.from(raw);
  return new TextDecoder('utf-8').decode(data);
}

async function facturXFileSpec(pdfBytes) {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const catalog = doc.catalog;
  const namesRef = catalog.get(PDFName.of('Names'));
  assert.ok(namesRef);
  const names = doc.context.lookup(namesRef);
  const embRef = names.get(PDFName.of('EmbeddedFiles'));
  const emb = doc.context.lookup(embRef);
  const arr = doc.context.lookup(emb.get(PDFName.of('Names')));
  for (let i = 0; i < arr.size(); i += 2) {
    const nameObj = arr.get(i);
    let fname = nameObj instanceof PDFHexString ? nameObj.decodeText() : nameObj.decodeText?.() || '';
    if (fname.toLowerCase() !== 'factur-x.xml') continue;
    const fileSpecRef = arr.get(i + 1);
    return { doc, fileSpec: doc.context.lookup(fileSpecRef), fileSpecRef };
  }
  return null;
}

describe('zugferd-pdf structure & labeling', () => {
  it('FileSpec has /AFRelationship /Alternative, Catalog Metadata XML mentions factur-x.xml', async () => {
    const pdf = await generateZugferdPdf(canonicalInvoice());
    const found = await facturXFileSpec(pdf);
    assert.ok(found, 'factur-x.xml FileSpec missing');
    const { doc, fileSpec } = found;
    assert.ok(fileSpec instanceof PDFDict);
    const rel = fileSpec.get(PDFName.of('AFRelationship'));
    assert.ok(rel);
    assert.equal(rel.decodeText(), 'Alternative');

    const afRef = doc.catalog.get(PDFName.of('AF'));
    assert.ok(afRef, 'Catalog /AF missing');

    const metaRef = doc.catalog.get(PDFName.of('Metadata'));
    assert.ok(metaRef, 'Catalog /Metadata missing');
    const metaStream = doc.context.lookup(metaRef);
    assert.ok(metaStream instanceof PDFStream);
    assert.equal(metaStream.dict.get(PDFName.of('Type')).decodeText(), 'Metadata');
    assert.equal(metaStream.dict.get(PDFName.of('Subtype')).decodeText(), 'XML');
    const xmp = decompressStream(metaStream);
    assert.ok(xmp.includes('factur-x.xml'), 'full XMP must name embedded file');
    assert.ok(!PDFA_CLAIM.test(xmp));
    assert.ok(!xmp.includes('pdfaid:part'));
  });

  it('no PDF/A self-claims in PDF bytes; Subject uses hybrid label', async () => {
    const pdf = await generateZugferdPdf(canonicalInvoice());
    const latin = new TextDecoder('latin1').decode(pdf);
    assert.ok(!PDFA_CLAIM.test(latin));
    const doc = await PDFDocument.load(pdf, { ignoreEncryption: true });
    assert.equal(doc.getSubject(), HYBRID_ZUGFERD_LABEL);
  });

  it('generate -> parse -> validate valid', async () => {
    const pdf = await generateZugferdPdf(canonicalInvoice());
    const parsed = await parseInvoiceInput(pdf);
    const r = validateInvoice(parsed, { profile: 'xrechnung' });
    assert.equal(r.valid, true, r.errors.map((e) => e.message).join('; '));
  });

  it('UI/docs/discovery contain no PDF/A-3B claims', async () => {
    const origin = 'https://einvoice-gate.example';
    const surfaces = [
      renderLandingHtml(),
      buildDocsHtml(origin),
      JSON.stringify(buildOpenApiSpec(origin)),
      buildLlmsTxt(origin),
      buildAgentsMd(origin),
      JSON.stringify(buildAgentJson(origin, '0x0')),
    ];
    for (const text of surfaces) {
      assert.ok(!PDFA_CLAIM.test(text), 'PDF/A claim found in user-facing surface');
    }
  });
});

describe('GET /docs', () => {
  it('returns developer docs with endpoints, curl, pricing, validation scope', async () => {
    const res = await app.request('http://localhost/docs', {}, {});
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('/v1/validate'));
    assert.ok(html.includes('/v1/parse'));
    assert.ok(html.includes('/v1/generate'));
    assert.ok(html.includes('curl -sS'));
    assert.ok(html.includes('$5'));
    assert.ok(html.includes('$19'));
    assert.ok(html.includes('$0.02'));
    assert.ok(html.includes('$0.05'));
    assert.ok(html.includes('BR-CO'));
    assert.ok(html.includes('BR-DE'));
    assert.ok(html.toLowerCase().includes('mod-97'));
    assert.ok(html.includes('Hybrid ZUGFeRD'));
    assert.ok(!PDFA_CLAIM.test(html));
  });

  it('inline script blocks compile with vm.Script when present', async () => {
    const res = await app.request('http://localhost/docs', {}, {});
    const html = await res.text();
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
    for (const code of scripts) {
      assert.doesNotThrow(() => {
        // eslint-disable-next-line no-new
        new vm.Script(code);
      });
    }
  });
});