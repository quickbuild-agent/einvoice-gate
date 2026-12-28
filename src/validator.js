const TYPE_CODES = new Set(['380', '381', '384', '389', '326', '751']);
const ISO4217 = new Set(['EUR', 'USD', 'GBP', 'CHF', 'PLN', 'CZK', 'SEK', 'NOK', 'DKK', 'HUF', 'RON', 'BGN']);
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
  if (!invoice.currency || !ISO4217.has(invoice.currency)) {
    err(errors, 'BR-5', 'BT-5', 'Currency (BT-5) must be valid ISO 4217', 'EUR', invoice.currency);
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

  let sumLines = 0;
  for (const [i, line] of (invoice.lines || []).entries()) {
    const expected = round2(Number(line.quantity) * Number(line.unit_price));
    if (!near(line.line_total, expected)) {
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
  if (!near(sumLines, t.line_total)) {
    err(errors, 'BR-CO-11', 'BT-106', 'Sum of line totals must match BT-106', sumLines, t.line_total);
  }

  const taxExExpected = round2((t.line_total || 0) + (t.charges || 0) - (t.allowances || 0));
  if (!near(taxExExpected, t.tax_exclusive)) {
    err(errors, 'BR-CO-12', 'BT-109', 'Tax exclusive amount mismatch', taxExExpected, t.tax_exclusive);
  }

  for (const vb of invoice.vat_breakdown || []) {
    const expectedTax = round2((Number(vb.taxable_amount) * Number(vb.rate)) / 100);
    if (!near(expectedTax, vb.tax_amount)) {
      err(errors, 'BR-CO-14', 'BT-117', 'VAT line amount must match rate * taxable', expectedTax, vb.tax_amount);
    }
  }

  const vatSum = round2((invoice.vat_breakdown || []).reduce((s, v) => s + (Number(v.tax_amount) || 0), 0));
  if (!near(vatSum, t.tax_total)) {
    err(errors, 'BR-CO-15', 'BT-110', 'Sum of VAT amounts must match tax total', vatSum, t.tax_total);
  }

  const taxIncExpected = round2((t.tax_exclusive || 0) + (t.tax_total || 0));
  if (!near(taxIncExpected, t.tax_inclusive)) {
    err(errors, 'BR-CO-16', 'BT-112', 'Tax inclusive must equal exclusive + tax', taxIncExpected, t.tax_inclusive);
  }

  const payableExpected = round2((t.tax_inclusive || 0) - (t.prepaid || 0));
  if (!near(payableExpected, t.payable)) {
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
  }

  const valid = errors.length === 0;
  return {
    valid,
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