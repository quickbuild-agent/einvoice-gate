import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFName, PDFDict, PDFRef, PDFStream, PDFHexString } from 'pdf-lib';
import {
  innerBlock,
  childText,
  allChildBlocks,
  firstBlock,
  parseCiiDate,
  decodeXmlText,
  rootLocalName,
  detectXmlProfile,
  attrValue,
} from './xmlutil.js';

function partyFromTradeParty(block) {
  if (!block) return { name: null, country: null, vat_id: null, tax_reg: null, electronic_address: null, contact: {} };
  const name = childText(block, 'Name');
  const country = childText(innerBlock(block, 'PostalTradeAddress') || '', 'CountryID');
  const taxRegBlock = firstBlock(block, 'SpecifiedTaxRegistration') || '';
  let vat_id = null;
  let tax_reg = null;
  for (const tr of allChildBlocks(block, 'SpecifiedTaxRegistration')) {
    const id = childText(tr, 'ID');
    const scheme = attrValue(firstBlock(tr, 'ID') || tr, 'schemeID') || '';
    if (/^vat$/i.test(scheme) || /^\s*va\b/i.test(scheme)) vat_id = id;
    else if (!tax_reg) tax_reg = id;
  }
  if (!vat_id) vat_id = childText(taxRegBlock, 'ID');
  const uri = childText(innerBlock(block, 'URIUniversalCommunication') || '', 'URIID');
  const contactBlock = innerBlock(block, 'DefinedTradeContact') || '';
  const contact = {
    name: childText(contactBlock, 'PersonName'),
    phone: childText(innerBlock(contactBlock, 'TelephoneUniversalCommunication') || '', 'CompleteNumber'),
    email: childText(innerBlock(contactBlock, 'EmailURIUniversalCommunication') || '', 'URIID'),
  };
  return {
    name: name ? decodeXmlText(name) : null,
    country: country ? decodeXmlText(country) : null,
    vat_id: vat_id ? decodeXmlText(vat_id) : null,
    tax_reg: tax_reg ? decodeXmlText(tax_reg) : null,
    electronic_address: uri ? decodeXmlText(uri) : null,
    contact,
  };
}

function parseCii(xml) {
  const root = innerBlock(xml, 'CrossIndustryInvoice') || xml;
  const doc = innerBlock(root, 'ExchangedDocument') || '';
  const txn = innerBlock(root, 'SupplyChainTradeTransaction') || '';
  const agreement = innerBlock(txn, 'ApplicableHeaderTradeAgreement') || '';
  const settlement = innerBlock(txn, 'ApplicableHeaderTradeSettlement') || '';
  const summation = innerBlock(settlement, 'SpecifiedTradeSettlementHeaderMonetarySummation') || '';

  const invoice_number = childText(doc, 'ID');
  const issue_date = parseCiiDate(doc);
  const type_code = childText(doc, 'TypeCode');
  const currency = childText(settlement, 'InvoiceCurrencyCode');
  const buyer_reference = childText(agreement, 'BuyerReference');
  const seller = partyFromTradeParty(innerBlock(agreement, 'SellerTradeParty') || '');
  const buyer = partyFromTradeParty(innerBlock(agreement, 'BuyerTradeParty') || '');

  const lines = [];
  for (const lineBlock of allChildBlocks(txn, 'IncludedSupplyChainTradeLineItem')) {
    const docLine = innerBlock(lineBlock, 'AssociatedDocumentLineDocument') || '';
    const product = innerBlock(lineBlock, 'SpecifiedTradeProduct') || '';
    const delivery = innerBlock(lineBlock, 'SpecifiedLineTradeDelivery') || '';
    const settlementLine = innerBlock(lineBlock, 'SpecifiedLineTradeSettlement') || '';
    const lineTotalBlock = innerBlock(settlementLine, 'SpecifiedTradeSettlementLineMonetarySummation') || '';
    const taxBlock = innerBlock(settlementLine, 'ApplicableTradeTax') || '';
    const qty = childText(delivery, 'BilledQuantity');
    const qtyUnit = attrValue(firstBlock(delivery, 'BilledQuantity') || '', 'unitCode');
    const unit_price = Number(childText(innerBlock(settlementLine, 'NetPriceProductTradePrice') || '', 'ChargeAmount'));
    const line_total = Number(childText(lineTotalBlock, 'LineTotalAmount'));
    const vat_rate = Number(childText(taxBlock, 'RateApplicablePercent'));
    const vat_category = childText(taxBlock, 'CategoryCode');
    lines.push({
      id: childText(docLine, 'LineID'),
      description: decodeXmlText(childText(product, 'Name') || ''),
      quantity: Number(qty),
      unit_code: qtyUnit,
      unit_price: unit_price,
      line_total: line_total,
      vat_rate: vat_rate,
      vat_category: vat_category,
    });
  }

  const vatMap = new Map();
  for (const tax of allChildBlocks(settlement, 'ApplicableTradeTax')) {
    const rate = Number(childText(tax, 'RateApplicablePercent'));
    const cat = childText(tax, 'CategoryCode');
    const key = `${cat}|${rate}`;
    if (!vatMap.has(key)) {
      vatMap.set(key, {
        rate,
        category: cat,
        taxable_amount: Number(childText(tax, 'BasisAmount')) || 0,
        tax_amount: Number(childText(tax, 'CalculatedAmount')) || 0,
      });
    }
  }
  const vat_breakdown = [...vatMap.values()];

  const totals = {
    line_total: Number(childText(summation, 'LineTotalAmount')) || 0,
    tax_exclusive: Number(childText(summation, 'TaxBasisTotalAmount')) || 0,
    tax_total: Number(childText(summation, 'TaxTotalAmount')) || 0,
    tax_inclusive: Number(childText(summation, 'GrandTotalAmount')) || 0,
    prepaid: Number(childText(summation, 'TotalPrepaidAmount')) || 0,
    payable: Number(childText(summation, 'DuePayableAmount')) || 0,
    charges: Number(childText(summation, 'ChargeTotalAmount')) || 0,
    allowances: Number(childText(summation, 'AllowanceTotalAmount')) || 0,
  };

  const due_date = parseCiiDate(innerBlock(settlement, 'SpecifiedTradePaymentTerms') || '');
  const payment_terms = childText(innerBlock(settlement, 'SpecifiedTradePaymentTerms') || '', 'Description');
  const payMeans = innerBlock(settlement, 'SpecifiedTradeSettlementPaymentMeans') || '';
  const payment = {
    means_code: childText(payMeans, 'TypeCode'),
    iban: childText(innerBlock(payMeans, 'PayeePartyCreditorFinancialAccount') || '', 'IBANID'),
    account_name: childText(innerBlock(payMeans, 'PayeePartyCreditorFinancialAccount') || '', 'AccountName'),
  };

  return {
    format: 'cii',
    detected_profile: detectXmlProfile(xml),
    invoice_number: invoice_number ? decodeXmlText(invoice_number) : null,
    issue_date,
    due_date,
    type_code: type_code ? decodeXmlText(type_code) : null,
    currency: currency ? decodeXmlText(currency) : null,
    buyer_reference: buyer_reference ? decodeXmlText(buyer_reference) : null,
    seller,
    buyer,
    lines,
    vat_breakdown,
    totals,
    payment,
    payment_terms: payment_terms ? payment_terms : null,
    document_root: 'CrossIndustryInvoice',
    customization_id: childText(innerBlock(root, 'ExchangedDocumentContext') || '', 'GuidelineSpecifiedDocumentContextParameter') ?
      childText(
        innerBlock(innerBlock(root, 'ExchangedDocumentContext') || '', 'GuidelineSpecifiedDocumentContextParameter') || '',
        'ID',
      ) : childText(innerBlock(xml, 'ExchangedDocumentContext') || '', 'ID'),
  };
}

function partyFromUbl(partyBlock) {
  if (!partyBlock) return { name: null, country: null, vat_id: null, tax_reg: null, electronic_address: null, contact: {} };
  const name = childText(innerBlock(partyBlock, 'PartyName') || '', 'Name') || childText(partyBlock, 'Name');
  const country = childText(innerBlock(innerBlock(partyBlock, 'PostalAddress') || '', 'Country') || '', 'IdentificationCode');
  let vat_id = null;
  let tax_reg = null;
  for (const tid of allChildBlocks(partyBlock, 'PartyTaxScheme')) {
    const id = childText(tid, 'CompanyID');
    const scheme = childText(tid, 'TaxScheme') ? childText(innerBlock(tid, 'TaxScheme') || '', 'ID') : 'VAT';
    if (/vat/i.test(scheme || '')) vat_id = id;
    else tax_reg = id;
  }
  const endpoint = childText(innerBlock(partyBlock, 'EndpointID') || '', 'EndpointID') || childText(partyBlock, 'EndpointID');
  const contactBlock = innerBlock(partyBlock, 'Contact') || '';
  return {
    name: name ? decodeXmlText(name) : null,
    country: country ? decodeXmlText(country) : null,
    vat_id: vat_id ? decodeXmlText(vat_id) : null,
    tax_reg: tax_reg ? decodeXmlText(tax_reg) : null,
    electronic_address: endpoint ? decodeXmlText(endpoint) : null,
    contact: {
      name: decodeXmlText(childText(contactBlock, 'Name') || ''),
      phone: decodeXmlText(childText(contactBlock, 'Telephone') || ''),
      email: decodeXmlText(childText(contactBlock, 'ElectronicMail') || ''),
    },
  };
}

function parseUbl(xml, kind) {
  const rootTag = kind === 'CreditNote' ? 'CreditNote' : 'Invoice';
  const root = innerBlock(xml, rootTag) || xml;
  const invoice_number = childText(root, 'ID');
  const issue_date = childText(root, 'IssueDate');
  const type_code = childText(root, 'InvoiceTypeCode') || childText(root, 'CreditNoteTypeCode');
  const currency = childText(root, 'DocumentCurrencyCode');
  const buyer_reference = childText(root, 'BuyerReference');
  const seller = partyFromUbl(innerBlock(innerBlock(root, 'AccountingSupplierParty') || '', 'Party') || '');
  const buyer = partyFromUbl(innerBlock(innerBlock(root, 'AccountingCustomerParty') || '', 'Party') || '');

  const lines = [];
  const lineTag = kind === 'CreditNote' ? 'CreditNoteLine' : 'InvoiceLine';
  for (const line of allChildBlocks(root, lineTag)) {
    const qty = childText(line, 'InvoicedQuantity') || childText(line, 'CreditedQuantity');
    const unit_code = attrValue(firstBlock(line, 'InvoicedQuantity') || firstBlock(line, 'CreditedQuantity') || '', 'unitCode');
    const unit_price = Number(childText(innerBlock(line, 'Price') || '', 'PriceAmount'));
    const line_total = Number(childText(line, 'LineExtensionAmount'));
    const taxBlock = innerBlock(line, 'Item') ? innerBlock(innerBlock(line, 'Item') || '', 'ClassifiedTaxCategory') : null;
    const taxBlock2 = taxBlock || innerBlock(line, 'TaxTotal') || '';
    lines.push({
      id: childText(line, 'ID'),
      description: decodeXmlText(childText(innerBlock(line, 'Item') || '', 'Name') || ''),
      quantity: Number(qty),
      unit_code,
      unit_price,
      line_total,
      vat_rate: Number(childText(taxBlock2, 'Percent')),
      vat_category: childText(taxBlock2, 'ID'),
    });
  }

  const taxTotal = innerBlock(root, 'TaxTotal') || '';
  const vat_breakdown = [];
  for (const sub of allChildBlocks(taxTotal, 'TaxSubtotal')) {
    vat_breakdown.push({
      rate: Number(childText(innerBlock(sub, 'TaxCategory') || '', 'Percent')),
      category: childText(innerBlock(sub, 'TaxCategory') || '', 'ID'),
      taxable_amount: Number(childText(sub, 'TaxableAmount')),
      tax_amount: Number(childText(sub, 'TaxAmount')),
    });
  }

  const legal = innerBlock(root, 'LegalMonetaryTotal') || '';
  const totals = {
    line_total: Number(childText(legal, 'LineExtensionAmount')) || 0,
    tax_exclusive: Number(childText(legal, 'TaxExclusiveAmount')) || 0,
    tax_total: Number(childText(taxTotal, 'TaxAmount')) || 0,
    tax_inclusive: Number(childText(legal, 'TaxInclusiveAmount')) || 0,
    prepaid: Number(childText(legal, 'PrepaidAmount')) || 0,
    payable: Number(childText(legal, 'PayableAmount')) || 0,
    charges: 0,
    allowances: Number(childText(legal, 'AllowanceTotalAmount')) || 0,
  };

  const due_date = childText(innerBlock(innerBlock(root, 'PaymentMeans') || '', 'PaymentTerms') || '', 'PaymentDueDate');
  const termsBlock = innerBlock(root, 'PaymentTerms');
  const payment_terms = termsBlock ? childText(termsBlock, 'Note') : null;
  const payMeans = innerBlock(root, 'PaymentMeans') || '';
  const payment = {
    means_code: childText(payMeans, 'PaymentMeansCode'),
    iban: childText(innerBlock(payMeans, 'PayeeFinancialAccount') || '', 'ID'),
    account_name: childText(innerBlock(payMeans, 'PayeeFinancialAccount') || '', 'Name'),
  };

  return {
    format: 'ubl',
    detected_profile: detectXmlProfile(xml),
    invoice_number: invoice_number ? decodeXmlText(invoice_number) : null,
    issue_date: issue_date ? decodeXmlText(issue_date) : null,
    due_date: due_date ? decodeXmlText(due_date) : null,
    type_code: type_code ? decodeXmlText(type_code) : null,
    currency: currency ? decodeXmlText(currency) : null,
    buyer_reference: buyer_reference ? decodeXmlText(buyer_reference) : null,
    seller,
    buyer,
    lines,
    vat_breakdown,
    totals,
    payment,
    payment_terms: payment_terms ? payment_terms : null,
    document_root: kind === 'CreditNote' ? 'CreditNote' : 'Invoice',
    customization_id: childText(root, 'CustomizationID'),
  };
}

const EMBEDDED_NAMES = ['factur-x.xml', 'zugferd-invoice.xml', 'xrechnung.xml'];

function decompressPdfStream(bytes, dict) {
  const filter = dict.get(PDFName.of('Filter'));
  const filters = [];
  if (filter instanceof PDFName) filters.push(filter.decodeText());
  else if (filter && filter.size) {
    for (let i = 0; i < filter.size(); i++) filters.push(filter.get(i).decodeText());
  }
  let data = bytes;
  if (filters.includes('FlateDecode')) {
    data = inflateSync(Buffer.from(data));
  }
  return new Uint8Array(data);
}

async function extractEmbeddedXmlFromPdf(pdfBytes) {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const catalog = doc.catalog;
  const namesRef = catalog.get(PDFName.of('Names'));
  if (!namesRef) return null;
  const names = doc.context.lookup(namesRef);
  if (!(names instanceof PDFDict)) return null;
  const embRef = names.get(PDFName.of('EmbeddedFiles'));
  if (!embRef) return null;
  const emb = doc.context.lookup(embRef);
  if (!(emb instanceof PDFDict)) return null;
  const arrRef = emb.get(PDFName.of('Names'));
  const arr = doc.context.lookup(arrRef);
  if (!arr || !arr.size) return null;
  const candidates = [];
  for (let i = 0; i < arr.size(); i += 2) {
    const nameObj = arr.get(i);
    let fname = '';
    if (nameObj instanceof PDFHexString) fname = nameObj.decodeText();
    else if (nameObj && nameObj.decodeText) fname = nameObj.decodeText();
    else fname = String(nameObj);
    const fileSpecRef = arr.get(i + 1);
    const fileSpec = doc.context.lookup(fileSpecRef);
    if (!(fileSpec instanceof PDFDict)) continue;
    const ef = fileSpec.get(PDFName.of('EF'));
    const efDict = ef ? doc.context.lookup(ef) : null;
    const fRef = efDict instanceof PDFDict ? efDict.get(PDFName.of('F')) : null;
    const stream = fRef ? doc.context.lookup(fRef) : null;
    if (!(stream instanceof PDFStream)) continue;
    const contents = decompressPdfStream(stream.getContents(), stream.dict);
    const text = new TextDecoder('utf-8').decode(contents);
    const lower = fname.toLowerCase();
    const score =
      EMBEDDED_NAMES.includes(lower) ? 10 : lower.endsWith('.xml') ? 5 : 0;
    candidates.push({ fname, text, score });
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.text || null;
}

const VALID_XML_ROOTS = new Set(['CrossIndustryInvoice', 'Invoice', 'CreditNote']);

function assertXmlRootWellFormed(xml) {
  const root = rootLocalName(xml);
  if (!root) throw new Error('malformed XML');
  if (!VALID_XML_ROOTS.has(root)) throw new Error(`Unknown invoice XML root: ${root}`);
  const closeRe = new RegExp(`</(?:[A-Za-z0-9._-]+:)?${root}\\s*>`, 'i');
  if (!closeRe.test(xml)) throw new Error('malformed XML: unclosed root element');
}

function xmpValue(xmp, name) {
  const re = new RegExp(`<(?:[A-Za-z0-9._-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[A-Za-z0-9._-]+:)?${name}>`, 'i');
  const m = xmp.match(re);
  return m ? decodeXmlText(m[1].trim()) : null;
}

/** Read Factur-X/ZUGFeRD container facts from a hybrid PDF (XMP profile, /AF, OutputIntent, version). */
export async function readPdfContainer(pdfBytes) {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const header = new TextDecoder('latin1').decode(pdfBytes.slice(0, 16));
  const vm = header.match(/%PDF-(\d\.\d)/);
  let xmp = null;
  const metaRef = doc.catalog.get(PDFName.of('Metadata'));
  if (metaRef) {
    const stream = doc.context.lookup(metaRef);
    if (stream instanceof PDFStream) {
      try {
        const text = new TextDecoder('utf-8').decode(decompressPdfStream(stream.getContents(), stream.dict));
        xmp = {
          document_type: xmpValue(text, 'DocumentType'),
          document_filename: xmpValue(text, 'DocumentFileName'),
          version: xmpValue(text, 'Version'),
          conformance_level: xmpValue(text, 'ConformanceLevel'),
        };
      } catch {
        xmp = null;
      }
    }
  }
  const af = doc.catalog.get(PDFName.of('AF'));
  const oi = doc.catalog.get(PDFName.of('OutputIntents'));
  return {
    pdf_version: vm ? vm[1] : null,
    has_af: Boolean(af),
    has_output_intent: Boolean(oi),
    xmp,
  };
}

export async function parseInvoiceInput(input, contentType = '') {
  let xml = null;
  let formatHint = null;
  let pdfContainer = null;
  if (typeof input === 'string') {
    xml = input.trim();
    if (!xml) throw new Error('empty body');
  } else if (input instanceof Uint8Array || Buffer.isBuffer(input)) {
    if (input.length === 0) throw new Error('empty body');
    const head = String.fromCharCode(...input.slice(0, 5));
    if (head === '%PDF-') {
      try {
        xml = await extractEmbeddedXmlFromPdf(input);
      } catch {
        throw new Error('invalid or corrupt PDF');
      }
      formatHint = 'zugferd-pdf';
      if (!xml) throw new Error('No embedded XML found in PDF');
      try {
        pdfContainer = await readPdfContainer(input);
      } catch {
        pdfContainer = null;
      }
    } else {
      xml = new TextDecoder('utf-8').decode(input).trim();
      if (!xml) throw new Error('empty body');
    }
  } else {
    throw new Error('Unsupported input type');
  }
  const parsed = parseXmlInvoice(xml, formatHint);
  if (pdfContainer) parsed.pdf_container = pdfContainer;
  return parsed;
}

export function parseXmlInvoice(xml, formatHint = null) {
  assertXmlRootWellFormed(xml);
  const root = rootLocalName(xml);
  let parsed;
  if (root === 'CrossIndustryInvoice') parsed = parseCii(xml);
  else if (root === 'Invoice' || root === 'CreditNote') {
    parsed = parseUbl(xml, root);
    if (root === 'CreditNote' && !parsed.type_code) parsed.type_code = '381';
  }
  else throw new Error(`Unknown invoice XML root: ${root}`);
  if (formatHint === 'zugferd-pdf') {
    parsed.format = 'zugferd-pdf';
    if (!parsed.detected_profile || parsed.detected_profile === 'en16931') parsed.detected_profile = 'factur-x';
  }
  return parsed;
}

export { extractEmbeddedXmlFromPdf };