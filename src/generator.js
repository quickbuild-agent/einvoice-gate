import { PDFDocument, StandardFonts, rgb, AFRelationship, PDFName } from 'pdf-lib';
import { escapeXml } from './xmlutil.js';
import { validateGenerateInput } from './generator-input.js';

export const HYBRID_ZUGFERD_LABEL =
  'Hybrid ZUGFeRD / Factur-X PDF (embedded factur-x.xml + EN 16931 XML)';

/**
 * Guideline ID written into the factur-x.xml embedded in generated hybrid PDFs.
 * Must agree with XMP fx:ConformanceLevel "EN 16931" (Factur-X 1.0).
 * Plain XML outputs (xrechnung-cii / xrechnung-ubl) keep the XRechnung 3.0 guideline.
 */
export const FACTURX_PDF_GUIDELINE_ID = 'urn:cen.eu:en16931:2017';
export const FACTURX_PDF_CONFORMANCE_LEVEL = 'EN 16931';

function ciiDate(iso) {
  return iso ? iso.replace(/-/g, '') : '';
}

function amount(n) {
  return Number(n).toFixed(2);
}

export function generateCiiXml(invoice) {
  const cid =
    invoice.customization_id ||
    'urn:cen.eu:en16931:2017#compliant#urn:xoev-de:kosit:standard:xrechnung_3.0';
  const lines = (invoice.lines || [])
    .map(
      (ln, idx) => `
    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument><ram:LineID>${escapeXml(ln.id || idx + 1)}</ram:LineID></ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct><ram:Name>${escapeXml(ln.description)}</ram:Name></ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeDelivery>
        <ram:BilledQuantity unitCode="${escapeXml(ln.unit_code || 'C62')}">${ln.quantity}</ram:BilledQuantity>
      </ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement>
        <ram:ApplicableTradeTax>
          <ram:TypeCode>VAT</ram:TypeCode>
          <ram:CategoryCode>${escapeXml(ln.vat_category || 'S')}</ram:CategoryCode>
          <ram:RateApplicablePercent>${ln.vat_rate ?? 0}</ram:RateApplicablePercent>
        </ram:ApplicableTradeTax>
        <ram:SpecifiedTradeSettlementLineMonetarySummation>
          <ram:LineTotalAmount>${amount(ln.line_total)}</ram:LineTotalAmount>
        </ram:SpecifiedTradeSettlementLineMonetarySummation>
        <ram:NetPriceProductTradePrice><ram:ChargeAmount>${amount(ln.unit_price)}</ram:ChargeAmount></ram:NetPriceProductTradePrice>
      </ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>`,
    )
    .join('');

  const vatXml = (invoice.vat_breakdown || [])
    .map(
      (v) => `
      <ram:ApplicableTradeTax>
        <ram:CalculatedAmount>${amount(v.tax_amount)}</ram:CalculatedAmount>
        <ram:TypeCode>VAT</ram:TypeCode>
        <ram:BasisAmount>${amount(v.taxable_amount)}</ram:BasisAmount>
        <ram:CategoryCode>${escapeXml(v.category || 'S')}</ram:CategoryCode>
        <ram:RateApplicablePercent>${v.rate}</ram:RateApplicablePercent>
      </ram:ApplicableTradeTax>`,
    )
    .join('');

  const t = invoice.totals;
  const pay = invoice.payment || {};
  const seller = invoice.seller;
  const buyer = invoice.buyer;

  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"
  xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"
  xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext>
    <ram:GuidelineSpecifiedDocumentContextParameter>
      <ram:ID>${escapeXml(cid)}</ram:ID>
    </ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument>
    <ram:ID>${escapeXml(invoice.invoice_number)}</ram:ID>
    <ram:TypeCode>${escapeXml(invoice.type_code)}</ram:TypeCode>
    <ram:IssueDateTime><udt:DateTimeString format="102">${ciiDate(invoice.issue_date)}</udt:DateTimeString></ram:IssueDateTime>
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:ApplicableHeaderTradeAgreement>
      ${invoice.buyer_reference ? `<ram:BuyerReference>${escapeXml(invoice.buyer_reference)}</ram:BuyerReference>` : ''}
      <ram:SellerTradeParty>
        <ram:Name>${escapeXml(seller.name)}</ram:Name>
        <ram:PostalTradeAddress><ram:CountryID>${escapeXml(seller.country)}</ram:CountryID></ram:PostalTradeAddress>
        <ram:URIUniversalCommunication><ram:URIID>${escapeXml(seller.electronic_address || '')}</ram:URIID></ram:URIUniversalCommunication>
        <ram:DefinedTradeContact>
          <ram:PersonName>${escapeXml(seller.contact?.name || '')}</ram:PersonName>
          <ram:TelephoneUniversalCommunication><ram:CompleteNumber>${escapeXml(seller.contact?.phone || '')}</ram:CompleteNumber></ram:TelephoneUniversalCommunication>
          <ram:EmailURIUniversalCommunication><ram:URIID>${escapeXml(seller.contact?.email || '')}</ram:URIID></ram:EmailURIUniversalCommunication>
        </ram:DefinedTradeContact>
        <ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">${escapeXml(seller.vat_id || seller.tax_reg || '')}</ram:ID></ram:SpecifiedTaxRegistration>
      </ram:SellerTradeParty>
      <ram:BuyerTradeParty>
        <ram:Name>${escapeXml(buyer.name)}</ram:Name>
        <ram:PostalTradeAddress><ram:CountryID>${escapeXml(buyer.country)}</ram:CountryID></ram:PostalTradeAddress>
      </ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery/>
    ${lines}
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>${escapeXml(invoice.currency)}</ram:InvoiceCurrencyCode>
      ${vatXml}
      <ram:SpecifiedTradePaymentTerms>
        ${invoice.due_date ? `<ram:DueDateDateTime><udt:DateTimeString format="102">${ciiDate(invoice.due_date)}</udt:DateTimeString></ram:DueDateDateTime>` : ''}
      </ram:SpecifiedTradePaymentTerms>
      <ram:SpecifiedTradeSettlementPaymentMeans>
        <ram:TypeCode>${escapeXml(pay.means_code || '58')}</ram:TypeCode>
        <ram:PayeePartyCreditorFinancialAccount>
          <ram:IBANID>${escapeXml(pay.iban || '')}</ram:IBANID>
          <ram:AccountName>${escapeXml(pay.account_name || seller.name)}</ram:AccountName>
        </ram:PayeePartyCreditorFinancialAccount>
      </ram:SpecifiedTradeSettlementPaymentMeans>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:LineTotalAmount>${amount(t.line_total)}</ram:LineTotalAmount>
        <ram:ChargeTotalAmount>${amount(t.charges || 0)}</ram:ChargeTotalAmount>
        <ram:AllowanceTotalAmount>${amount(t.allowances || 0)}</ram:AllowanceTotalAmount>
        <ram:TaxBasisTotalAmount>${amount(t.tax_exclusive)}</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount>${amount(t.tax_total)}</ram:TaxTotalAmount>
        <ram:GrandTotalAmount>${amount(t.tax_inclusive)}</ram:GrandTotalAmount>
        <ram:TotalPrepaidAmount>${amount(t.prepaid || 0)}</ram:TotalPrepaidAmount>
        <ram:DuePayableAmount>${amount(t.payable)}</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;
}

export function generateUblXml(invoice) {
  const typeTag = invoice.type_code === '381' ? 'CreditNote' : 'Invoice';
  const lineTag = typeTag === 'CreditNote' ? 'CreditNoteLine' : 'InvoiceLine';
  const qtyTag = typeTag === 'CreditNote' ? 'CreditedQuantity' : 'InvoicedQuantity';
  const typeCodeTag = typeTag === 'CreditNote' ? 'CreditNoteTypeCode' : 'InvoiceTypeCode';
  const seller = invoice.seller;
  const buyer = invoice.buyer;
  const pay = invoice.payment || {};
  const t = invoice.totals;

  const lines = (invoice.lines || [])
    .map(
      (ln, idx) => `
    <cac:${lineTag}>
      <cbc:ID>${escapeXml(ln.id || idx + 1)}</cbc:ID>
      <cbc:${qtyTag} unitCode="${escapeXml(ln.unit_code || 'C62')}">${ln.quantity}</cbc:${qtyTag}>
      <cbc:LineExtensionAmount currencyID="${escapeXml(invoice.currency)}">${amount(ln.line_total)}</cbc:LineExtensionAmount>
      <cac:Item>
        <cbc:Name>${escapeXml(ln.description)}</cbc:Name>
        <cac:ClassifiedTaxCategory><cbc:ID>${escapeXml(ln.vat_category || 'S')}</cbc:ID><cbc:Percent>${ln.vat_rate ?? 0}</cbc:Percent></cac:ClassifiedTaxCategory>
      </cac:Item>
      <cac:Price><cbc:PriceAmount currencyID="${escapeXml(invoice.currency)}">${amount(ln.unit_price)}</cbc:PriceAmount></cac:Price>
    </cac:${lineTag}>`,
    )
    .join('');

  const vatSubs = (invoice.vat_breakdown || [])
    .map(
      (v) => `
      <cac:TaxSubtotal>
        <cbc:TaxableAmount currencyID="${escapeXml(invoice.currency)}">${amount(v.taxable_amount)}</cbc:TaxableAmount>
        <cbc:TaxAmount currencyID="${escapeXml(invoice.currency)}">${amount(v.tax_amount)}</cbc:TaxAmount>
        <cac:TaxCategory><cbc:ID>${escapeXml(v.category || 'S')}</cbc:ID><cbc:Percent>${v.rate}</cbc:Percent></cac:TaxCategory>
      </cac:TaxSubtotal>`,
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<${typeTag} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${typeTag}-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:xoev-de:kosit:standard:xrechnung_3.0</cbc:CustomizationID>
  <cbc:ID>${escapeXml(invoice.invoice_number)}</cbc:ID>
  <cbc:IssueDate>${escapeXml(invoice.issue_date)}</cbc:IssueDate>
  <cbc:${typeCodeTag}>${escapeXml(invoice.type_code)}</cbc:${typeCodeTag}>
  <cbc:DocumentCurrencyCode>${escapeXml(invoice.currency)}</cbc:DocumentCurrencyCode>
  ${invoice.buyer_reference ? `<cbc:BuyerReference>${escapeXml(invoice.buyer_reference)}</cbc:BuyerReference>` : ''}
  <cac:AccountingSupplierParty><cac:Party>
    <cbc:EndpointID schemeID="EM">${escapeXml(seller.electronic_address || '')}</cbc:EndpointID>
    <cac:PartyName><cbc:Name>${escapeXml(seller.name)}</cbc:Name></cac:PartyName>
    <cac:PostalAddress><cac:Country><cbc:IdentificationCode>${escapeXml(seller.country)}</cbc:IdentificationCode></cac:Country></cac:PostalAddress>
    <cac:PartyTaxScheme><cbc:CompanyID>${escapeXml(seller.vat_id || seller.tax_reg || '')}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>
    <cac:Contact>
      <cbc:Name>${escapeXml(seller.contact?.name || '')}</cbc:Name>
      <cbc:Telephone>${escapeXml(seller.contact?.phone || '')}</cbc:Telephone>
      <cbc:ElectronicMail>${escapeXml(seller.contact?.email || '')}</cbc:ElectronicMail>
    </cac:Contact>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party>
    <cac:PartyName><cbc:Name>${escapeXml(buyer.name)}</cbc:Name></cac:PartyName>
    <cac:PostalAddress><cac:Country><cbc:IdentificationCode>${escapeXml(buyer.country)}</cbc:IdentificationCode></cac:Country></cac:PostalAddress>
  </cac:Party></cac:AccountingCustomerParty>
  ${lines}
  <cac:TaxTotal><cbc:TaxAmount currencyID="${escapeXml(invoice.currency)}">${amount(t.tax_total)}</cbc:TaxAmount>${vatSubs}</cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="${escapeXml(invoice.currency)}">${amount(t.line_total)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="${escapeXml(invoice.currency)}">${amount(t.tax_exclusive)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="${escapeXml(invoice.currency)}">${amount(t.tax_inclusive)}</cbc:TaxInclusiveAmount>
    <cbc:PrepaidAmount currencyID="${escapeXml(invoice.currency)}">${amount(t.prepaid || 0)}</cbc:PrepaidAmount>
    <cbc:PayableAmount currencyID="${escapeXml(invoice.currency)}">${amount(t.payable)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  <cac:PaymentMeans>
    <cbc:PaymentMeansCode>${escapeXml(pay.means_code || '58')}</cbc:PaymentMeansCode>
    <cac:PayeeFinancialAccount>
      <cbc:ID>${escapeXml(pay.iban || '')}</cbc:ID>
      <cbc:Name>${escapeXml(pay.account_name || seller.name)}</cbc:Name>
    </cac:PayeeFinancialAccount>
  </cac:PaymentMeans>
</${typeTag}>`;
}

async function embedXmlInPdf(pdfDoc, xml, invoice) {
  const bytes = new TextEncoder().encode(xml);
  const fileName = 'factur-x.xml';
  const now = new Date();
  await pdfDoc.attach(bytes, fileName, {
    mimeType: 'text/xml',
    description: 'EN 16931 invoice XML (Factur-X)',
    creationDate: now,
    modificationDate: now,
    afRelationship: AFRelationship.Alternative,
  });
  const meta = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#">
      <fx:DocumentType>INVOICE</fx:DocumentType>
      <fx:DocumentFileName>${fileName}</fx:DocumentFileName>
      <fx:Version>1.0</fx:Version>
      <fx:ConformanceLevel>${FACTURX_PDF_CONFORMANCE_LEVEL}</fx:ConformanceLevel>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
  const metadataStream = pdfDoc.context.flateStream(new TextEncoder().encode(meta), {
    Type: 'Metadata',
    Subtype: 'XML',
  });
  const metadataStreamRef = pdfDoc.context.register(metadataStream);
  pdfDoc.catalog.set(PDFName.of('Metadata'), metadataStreamRef);
  pdfDoc.setTitle(`Invoice ${invoice.invoice_number}`);
  pdfDoc.setProducer('E-Invoice Gate');
  pdfDoc.setSubject(HYBRID_ZUGFERD_LABEL);

  // OutputIntent (sRGB). This marks the intended output colour space; it is not a PDF/A conformance claim.
  const outputIntent = pdfDoc.context.obj({
    Type: 'OutputIntent',
    S: 'GTS_PDFA1',
    OutputConditionIdentifier: 'sRGB IEC61966-2.1',
    Info: 'sRGB IEC61966-2.1',
  });
  pdfDoc.catalog.set(PDFName.of('OutputIntents'), pdfDoc.context.obj([outputIntent]));
}

export async function generateZugferdPdf(invoice) {
  const xml = generateCiiXml({ ...invoice, customization_id: FACTURX_PDF_GUIDELINE_ID });
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([595.28, 841.89]);
  let y = 800;
  const draw = (text, size = 10, f = font) => {
    page.drawText(String(text).slice(0, 90), { x: 50, y, size, font: f, color: rgb(0.1, 0.1, 0.1) });
    y -= size + 6;
  };
  draw('ELECTRONIC INVOICE (ZUGFeRD / Factur-X)', 16, bold);
  draw(`Invoice No: ${invoice.invoice_number}`, 12, bold);
  draw(`Issue date: ${invoice.issue_date}`, 10);
  draw(`Seller: ${invoice.seller.name} (${invoice.seller.country})`, 10);
  draw(`Buyer: ${invoice.buyer.name} (${invoice.buyer.country})`, 10);
  draw(`Buyer ref: ${invoice.buyer_reference || '-'}`, 10);
  y -= 8;
  draw('Line items:', 11, bold);
  for (const ln of invoice.lines || []) {
    draw(`  ${ln.description} — ${ln.quantity} x ${ln.unit_price} = ${ln.line_total} EUR (${ln.vat_rate}% VAT)`, 9);
  }
  y -= 8;
  const t = invoice.totals;
  draw(`Net: ${t.tax_exclusive} EUR  |  VAT: ${t.tax_total} EUR  |  Total: ${t.payable} EUR`, 11, bold);
  draw(`Payment: SEPA ${invoice.payment?.iban || ''}`, 9);
  draw(HYBRID_ZUGFERD_LABEL.slice(0, 90), 8);
  await embedXmlInPdf(pdfDoc, xml, invoice);
  return pdfDoc.save();
}

export async function generateInvoice(body) {
  const v = validateGenerateInput(body);
  if (!v.ok) return { ok: false, status: 400, error: v.error };
  const { format, invoice } = v;
  if (format === 'xrechnung-cii') {
    return { ok: true, contentType: 'application/xml', body: generateCiiXml(invoice) };
  }
  if (format === 'xrechnung-ubl') {
    return { ok: true, contentType: 'application/xml', body: generateUblXml(invoice) };
  }
  const bytes = await generateZugferdPdf(invoice);
  return { ok: true, contentType: 'application/pdf', body: bytes };
}