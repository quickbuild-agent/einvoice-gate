import { ISO4217_CODES as ISO4217 } from './iso4217.js';

const TYPE_CODES = new Set(['380', '381', '384', '389', '326', '751']);
const ISO3166 = new Set([
  'DE',
  'AT',
  'BE',
  'BG',
  'HR',
  'CY',
  'CZ',
  'DK',
  'EE',
  'ES',
  'FI',
  'FR',
  'GR',
  'HU',
  'IE',
  'IT',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'PL',
  'PT',
  'RO',
  'SE',
  'SI',
  'SK',
  'GB',
  'US',
  'CH',
  'NO',
]);

const TOL = 0.01;

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function near(a, b) {
  return Math.abs(Number(a) - Number(b)) <= TOL;
}

function err(errors, rule, bt, message, expected, actual) {
  const e = { rule, bt, severity: 'error', message };
  if (expected !== undefined) e.expected = expected;
  if (actual !== undefined) e.actual = actual;
  errors.push(e);
}

function warn(warnings, rule, bt, message) {
  warnings.push({ rule, bt, severity: 'warning', message });
}

function validCalendarDate(s) {
  if (!s || typeof s !== 'string') return false;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** ISO 13616 IBAN mod-97 === 1 */
export function validateIban(ibanRaw) {
  if (!ibanRaw || typeof ibanRaw !== 'string') return false;
  const iban = ibanRaw.replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]+$/.test(iban)) return false;
  const country = iban.slice(0, 2);
  const lengths = { DE: 22, AT: 20, FR: 27, NL: 18, BE: 16, PL: 28, CH: 21, GB: 22 };
  if (lengths[country] && iban.length !== lengths[country]) return false;
  const rearr = iban.slice(4) + iban.slice(0, 4);
  let num = '';
  for (const ch of rearr) {
    if (ch >= 'A' && ch <= 'Z') num += String(ch.charCodeAt(0) - 55);
    else num += ch;
  }
  let mod = 0n;
  for (let i = 0; i < num.length; i += 7) {
    const chunk = num.slice(i, i + 7);
    mod = BigInt(String(mod) + chunk) % 97n;
  }
  return mod === 1n;
}

function needsBrDe(invoice, profile) {
  const p = (profile || 'auto').toLowerCase();
  if (p === 'xrechnung') return true;
  if (p === 'en16931') return false;
  if (invoice.detected_profile === 'xrechnung') return true;
  const cid = String(invoice.customization_id || '').toLowerCase();
  if (cid.includes('xrechnung')) return true;
  if (p === 'auto') {
    if (invoice.seller?.country === 'DE' || invoice.buyer?.country === 'DE') return true;
  }
  return false;
}

/**
 * Which validation layer produced a report. This Worker runs deterministic JS
 * pre-flight checks only; it is NOT the KoSIT Schematron verdict.
 */
export const VALIDATION_LAYER = Object.freeze({
  layer: 'pre-flight-js',
  scope:
    'Deterministic JS pre-flight checks (BR-CO arithmetic, BR-DE presence, codelists, dates, CreditNote handling) — not full KoSIT/Schematron EN 16931 certification',
  authoritative_reference: 'Run official KoSIT validator on extracted XML for final EN 16931 / XRechnung verdict',
});

/** Credit note: UNTDID 1001 code 381, or a UBL <CreditNote> root. */
export function isCreditNote(invoice) {
  return String(invoice?.type_code || '') === '381' || invoice?.document_root === 'CreditNote';
}

/**
 * Map an XML Guideline ID / CustomizationID (BT-24) to the Factur-X / ZUGFeRD
 * XMP fx:ConformanceLevel it must agree with. Returns null when unknown.
 */
export function conformanceLevelForGuideline(guideline) {
  const g = String(guideline || '').trim().toLowerCase();
  if (!g) return null;
  if (g.includes('xrechnung')) return 'XRECHNUNG';
  if (g.includes('minimum')) return 'MINIMUM';
  if (g.includes('basicwl') || g.includes('basic wl')) return 'BASIC WL';
  if (g.includes(':basic')) return 'BASIC';
  if (g.includes('extended')) return 'EXTENDED';
  if (g === 'urn:cen.eu:en16931:2017' || g.includes('en16931')) return 'EN 16931';
  return null;
}

/** BR-DE-18: structured Skonto / Verzug entry in payment terms (BT-20). */
const SKONTO_LINE = /^#(SKONTO|VERZUG)#TAGE=\d+#PROZENT=\d+\.\d{2}#(BASISBETRAG=-?\d+\.\d{2}#)?$/;

export function checkSkontoTerms(terms) {
  if (terms == null || String(terms).trim() === '') return { present: false, ok: true, bad: [] };
  const text = String(terms).replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const hashLine = lines.some((l) => l.trim().startsWith('#'));
  if (!/skonto|verzug/i.test(text) && !hashLine) return { present: false, ok: true, bad: [] };
  const bad = [];
  let structured = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      if (SKONTO_LINE.test(line)) structured += 1;
      else bad.push(line);
    } else if (/skonto/i.test(line)) {
      bad.push(line);
    }
  }
  if (structured === 0 && bad.length === 0) bad.push(text.trim());
  return { present: true, ok: bad.length === 0, bad };
}

function leitwegOk(ref) {
  if (!ref) return false;
  return /^\d{2,12}-\d{1,30}(-\d{1,30}){0,2}$/.test(ref) || ref.length >= 3;
}

export function validateInvoice(invoice, options = {}) {
  const profile = options.profile || 'auto';
  const errors = [];
  const warnings = [];

  if (!invoice.invoice_number) err(errors, 'BR-2', 'BT-1', 'Invoice number (BT-1) is required');
  if (!validCalendarDate(invoice.issue_date)) {
    err(errors, 'BR-3', 'BT-2', 'Issue date (BT-2) must be YYYY-MM-DD', 'YYYY-MM-DD', invoice.issue_date);
  }
  if (!TYPE_CODES.has(String(invoice.type_code))) {
    err(errors, 'BR-4', 'BT-3', 'Type code (BT-3) must be 380/381/384/389/326/751', '380', invoice.type_code);
  }
  const currencyUpper = invoice.currency ? String(invoice.currency).toUpperCase() : '';
  if (!invoice.currency || !ISO4217.has(currencyUpper)) {
    // BR-5 (presence) and BR-CL-16 (ISO 4217 codelist) — rule id BR-5 kept for compatibility.
    err(errors, 'BR-5', 'BT-5', 'Currency (BT-5) must be a valid ISO 4217 code (BR-CL-16)', 'EUR', invoice.currency);
    errors[errors.length - 1].codelist_rule = 'BR-CL-16';
  } else if (invoice.currency !== currencyUpper) {
    err(errors, 'BR-CL-16', 'BT-5', 'Currency code (BT-5) must be an upper-case ISO 4217 alphabetic code', currencyUpper, invoice.currency);
  }

  if (!invoice.seller?.name) err(errors, 'BR-6', 'BT-27', 'Seller name (BT-27) is required');
  if (!invoice.seller?.country || !ISO3166.has(invoice.seller.country)) {
    err(errors, 'BR-8', 'BT-40', 'Seller country (BT-40) ISO 3166-1 alpha-2 required', 'DE', invoice.seller?.country);
  }
  if (!invoice.buyer?.name) err(errors, 'BR-7', 'BT-44', 'Buyer name (BT-44) is required');
  if (!invoice.buyer?.country || !ISO3166.has(invoice.buyer.country)) {
    err(errors, 'BR-10', 'BT-55', 'Buyer country (BT-55) ISO 3166-1 alpha-2 required', 'DE', invoice.buyer?.country);
  }
  if (!invoice.seller?.vat_id && !invoice.seller?.tax_reg) {
    err(errors, 'BR-CO-26', 'BT-31', 'Seller VAT ID (BT-31) or tax registration (BT-32) required');
  }

  if (!Array.isArray(invoice.lines) || invoice.lines.length < 1) {
    err(errors, 'BR-16', 'BG-25', 'At least one invoice line (BG-25) required');
  }

  const creditNote = isCreditNote(invoice);
  // Credit notes may carry positive amounts (UBL/CII convention) or negative amounts.
  // For credit notes, magnitudes are compared so a consistent negative representation
  // is not a false positive, while broken arithmetic still fails.
  const agree = (a, b) =>
    near(a, b) || (creditNote && near(Math.abs(Number(a) || 0), Math.abs(Number(b) || 0)));

  let sumLines = 0;
  for (const [i, line] of (invoice.lines || []).entries()) {
    const expected = round2(Number(line.quantity) * Number(line.unit_price));
    if (!agree(line.line_total, expected)) {
      err(
        errors,
        'BR-CO-10',
        'BT-131',
        `Line ${i + 1}: qty * unit price must equal line total`,
        expected,
        line.line_total,
      );
    }
    sumLines += Number(line.line_total) || 0;
  }
  sumLines = round2(sumLines);

  const t = invoice.totals || {};
  if (!agree(sumLines, t.line_total)) {
    err(errors, 'BR-CO-11', 'BT-106', 'Sum of line totals must match BT-106', sumLines, t.line_total);
  }

  const docSign = creditNote && Number(t.line_total) < 0 ? -1 : 1;
  const taxExExpected = round2((t.line_total || 0) + docSign * (t.charges || 0) - docSign * (t.allowances || 0));
  if (!agree(taxExExpected, t.tax_exclusive)) {
    err(errors, 'BR-CO-12', 'BT-109', 'Tax exclusive amount mismatch', taxExExpected, t.tax_exclusive);
  }

  for (const vb of invoice.vat_breakdown || []) {
    const expectedTax = round2((Number(vb.taxable_amount) * Number(vb.rate)) / 100);
    if (!agree(expectedTax, vb.tax_amount)) {
      err(errors, 'BR-CO-14', 'BT-117', 'VAT line amount must match rate * taxable', expectedTax, vb.tax_amount);
    }
  }

  const vatSum = round2((invoice.vat_breakdown || []).reduce((s, v) => s + (Number(v.tax_amount) || 0), 0));
  if (!agree(vatSum, t.tax_total)) {
    err(errors, 'BR-CO-15', 'BT-110', 'Sum of VAT amounts must match tax total', vatSum, t.tax_total);
  }

  const taxIncExpected = round2((t.tax_exclusive || 0) + (t.tax_total || 0));
  if (!agree(taxIncExpected, t.tax_inclusive)) {
    err(errors, 'BR-CO-16', 'BT-112', 'Tax inclusive must equal exclusive + tax', taxIncExpected, t.tax_inclusive);
  }

  const payableSign = creditNote && Number(t.tax_inclusive) < 0 ? -1 : 1;
  const payableExpected = round2((t.tax_inclusive || 0) - payableSign * (t.prepaid || 0));
  if (!agree(payableExpected, t.payable)) {
    err(errors, 'BR-CO-17', 'BT-115', 'Amount due must equal tax inclusive - prepaid', payableExpected, t.payable);
  }

  const brDe = needsBrDe(invoice, profile);
  const resolvedProfile = brDe ? 'xrechnung' : 'en16931';

  if (brDe) {
    if (!leitwegOk(invoice.buyer_reference)) {
      err(errors, 'BR-DE-15', 'BT-10', 'Buyer reference / Leitweg-ID (BT-10) required for XRechnung', '991-12345', invoice.buyer_reference);
    }
    if (!invoice.seller?.electronic_address) {
      err(errors, 'BR-DE-2', 'BT-34', 'Seller electronic address (BT-34) required');
    }
    const c = invoice.seller?.contact || {};
    if (!c.name) err(errors, 'BR-DE-5', 'BT-41', 'Seller contact name (BT-41) required');
    if (!c.phone) err(errors, 'BR-DE-6', 'BT-42', 'Seller contact phone (BT-42) required');
    if (!c.email) err(errors, 'BR-DE-7', 'BT-43', 'Seller contact email (BT-43) required');
    if (!invoice.payment?.means_code) {
      err(errors, 'BR-DE-23', 'BT-81', 'Payment means code (BT-81) required');
    }
    if (invoice.payment?.iban && !validateIban(invoice.payment.iban)) {
      err(errors, 'BR-DE-IBAN', 'BT-84', 'IBAN must pass ISO 13616 mod-97 check', 'valid IBAN', invoice.payment.iban);
    }
    if (!invoice.payment?.iban) {
      warn(warnings, 'BR-DE-IBAN', 'BT-84', 'Payment IBAN (BT-84) recommended for XRechnung');
    }
    // BR-DE-16: when VAT categories S, Z, E, AE, K, G, L or M are used, the seller must
    // provide BT-31 (VAT ID), BT-32 (tax registration) or a tax representative (BG-11).
    const cats = new Set(
      [...(invoice.vat_breakdown || []), ...(invoice.lines || [])]
        .map((x) => String(x.category || x.vat_category || '').toUpperCase())
        .filter(Boolean),
    );
    const brDe16Cats = ['S', 'Z', 'E', 'AE', 'K', 'G', 'L', 'M'];
    const brDe16Applies = cats.size === 0 || [...cats].some((c) => brDe16Cats.includes(c));
    if (brDe16Applies && !invoice.seller?.vat_id && !invoice.seller?.tax_reg && !invoice.seller_tax_representative) {
      err(
        errors,
        'BR-DE-16',
        'BT-31',
        'Seller VAT identifier (BT-31), tax registration (BT-32) or tax representative (BG-11) required for XRechnung',
      );
    }
    // BR-DE-18: Skonto / early-payment discount entries in payment terms (BT-20).
    const sk = checkSkontoTerms(invoice.payment_terms);
    if (sk.present && !sk.ok) {
      err(
        errors,
        'BR-DE-18',
        'BT-20',
        'Skonto terms (BT-20) must use #SKONTO#TAGE=n#PROZENT=n.nn# (optional #BASISBETRAG=n.nn#), one entry per line',
        '#SKONTO#TAGE=14#PROZENT=2.00#',
        sk.bad.join(' | ').slice(0, 200),
      );
    }
  }

  // Guideline ID (BT-24) vs PDF XMP fx:ConformanceLevel, only when input was a hybrid PDF.
  const xmp = invoice.pdf_container?.xmp;
  if (xmp && xmp.conformance_level) {
    const expectedLevel = conformanceLevelForGuideline(invoice.customization_id);
    const actualLevel = String(xmp.conformance_level).trim().toUpperCase();
    if (expectedLevel && expectedLevel !== actualLevel) {
      warn(
        warnings,
        'FX-PROFILE-MISMATCH',
        'BT-24',
        `Embedded XML Guideline ID (${invoice.customization_id}) implies Factur-X profile "${expectedLevel}" but PDF XMP fx:ConformanceLevel is "${xmp.conformance_level}"; receivers may reject the hybrid PDF`,
      );
    }
  }

  const valid = errors.length === 0;
  return {
    valid,
    validation_layer: { ...VALIDATION_LAYER },
    document_kind: creditNote ? 'credit_note' : 'invoice',
    profile: resolvedProfile,
    format: invoice.format,
    errors,
    warnings,
    summary: {
      error_count: errors.length,
      warning_count: warnings.length,
      invoice_number: invoice.invoice_number,
      issue_date: invoice.issue_date,
      payable: t.payable,
      currency: invoice.currency,
    },
  };
}