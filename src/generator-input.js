const TYPE_CODES = new Set(['380', '381', '384', '389', '326', '751']);

export function validateGenerateInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'JSON body with invoice and format required' };
  }
  const format = body.format;
  if (!['xrechnung-cii', 'xrechnung-ubl', 'zugferd-pdf'].includes(format)) {
    return { ok: false, error: 'format must be xrechnung-cii | xrechnung-ubl | zugferd-pdf' };
  }
  const invoice = body.invoice;
  if (!invoice || typeof invoice !== 'object') {
    return { ok: false, error: 'invoice object required' };
  }
  if (!invoice.invoice_number || !invoice.issue_date || !invoice.type_code) {
    return { ok: false, error: 'invoice_number, issue_date, type_code required' };
  }
  if (!TYPE_CODES.has(String(invoice.type_code))) {
    return { ok: false, error: 'invalid type_code' };
  }
  if (!invoice.currency || !invoice.seller?.name || !invoice.buyer?.name) {
    return { ok: false, error: 'currency, seller.name, buyer.name required' };
  }
  if (!Array.isArray(invoice.lines) || invoice.lines.length < 1) {
    return { ok: false, error: 'at least one line required' };
  }
  if (!invoice.totals || typeof invoice.totals !== 'object') {
    return { ok: false, error: 'totals object required' };
  }
  return { ok: true, format, invoice };
}