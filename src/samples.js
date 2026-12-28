/** Canonical valid XRechnung / EN 16931 invoice used for samples and round-trip tests. */
export function canonicalInvoice(overrides = {}) {
  const base = {
    format: 'cii',
    detected_profile: 'xrechnung',
    invoice_number: 'XR-2026-0001',
    issue_date: '2026-06-15',
    due_date: '2026-07-15',
    type_code: '380',
    currency: 'EUR',
    buyer_reference: '991-12345abcde-33',
    customization_id: 'urn:cen.eu:en16931:2017#compliant#urn:xoev-de:kosit:standard:xrechnung_3.0',
    seller: {
      name: 'Muster Lieferant GmbH',
      country: 'DE',
      vat_id: 'DE123456789',
      tax_reg: null,
      electronic_address: 'seller@electronic.example',
      contact: {
        name: 'Max Mustermann',
        phone: '+49 30 123456',
        email: 'billing@muster-lieferant.example',
      },
    },
    buyer: {
      name: 'Öffentlicher Auftraggeber',
      country: 'DE',
      vat_id: null,
      tax_reg: null,
      electronic_address: null,
      contact: {},
    },
    lines: [
      {
        id: '1',
        description: 'Beratungsleistung',
        quantity: 10,
        unit_code: 'HUR',
        unit_price: 100.0,
        line_total: 1000.0,
        vat_rate: 19,
        vat_category: 'S',
      },
      {
        id: '2',
        description: 'Reisekosten',
        quantity: 1,
        unit_code: 'C62',
        unit_price: 50.0,
        line_total: 50.0,
        vat_rate: 19,
        vat_category: 'S',
      },
    ],
    vat_breakdown: [{ rate: 19, category: 'S', taxable_amount: 1050.0, tax_amount: 199.5 }],
    totals: {
      line_total: 1050.0,
      tax_exclusive: 1050.0,
      tax_total: 199.5,
      tax_inclusive: 1249.5,
      prepaid: 0,
      payable: 1249.5,
      charges: 0,
      allowances: 0,
    },
    payment: {
      means_code: '58',
      iban: 'DE89370400440532013000',
      account_name: 'Muster Lieferant GmbH',
    },
  };
  return { ...base, ...overrides, seller: { ...base.seller, ...overrides.seller }, buyer: { ...base.buyer, ...overrides.buyer }, totals: { ...base.totals, ...overrides.totals } };
}

export function invalidSampleXml() {
  const inv = canonicalInvoice({
    buyer_reference: null,
    payment: { means_code: '58', iban: 'DE00000000000000000000', account_name: 'X' },
    lines: [
      {
        id: '1',
        description: 'Bad math line',
        quantity: 2,
        unit_code: 'C62',
        unit_price: 100,
        line_total: 150,
        vat_rate: 19,
        vat_category: 'S',
      },
    ],
    vat_breakdown: [{ rate: 19, category: 'S', taxable_amount: 150, tax_amount: 50 }],
    totals: {
      line_total: 150,
      tax_exclusive: 150,
      tax_total: 50,
      tax_inclusive: 250,
      prepaid: 0,
      payable: 250,
      charges: 0,
      allowances: 0,
    },
  });
  return { inv, note: 'VAT math error, missing BT-10, invalid IBAN' };
}