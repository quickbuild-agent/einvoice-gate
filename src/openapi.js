import { PAYMENT } from './payment.js';
import { VALIDATE_PATH, PARSE_PATH, GENERATE_PATH } from './discovery.js';

export function buildOpenApiSpec(baseUrl) {
  const b = baseUrl.replace(/\/$/, '');
  return {
    openapi: '3.1.0',
    info: {
      title: 'E-Invoice Gate API',
      version: '1.0.0',
      description:
        'Parse, validate (EN 16931 / XRechnung BR-DE), and generate CII, UBL, and hybrid ZUGFeRD/Factur-X PDF (embedded factur-x.xml + EN 16931 XML). Free tier: 10 validate/parse calls per IP per day. Validation responses include validation_layer.layer = pre-flight-js: deterministic JS pre-flight checks, not full KoSIT/Schematron EN 16931 certification. Run the official KoSIT validator on extracted XML for the final verdict.',
    },
    servers: [{ url: b }],
    paths: {
      '/health': { get: { summary: 'Health', responses: { '200': { description: 'OK' } } } },
      [VALIDATE_PATH]: {
        post: {
          summary: 'Validate invoice XML or ZUGFeRD PDF (pre-flight JS checks, not full KoSIT EN 16931)',
          description: 'Returns the existing validation report plus validation_layer { layer: pre-flight-js, scope, authoritative_reference }. valid=true means the deterministic JS pre-flight checks passed; it is not a KoSIT/Schematron certification.',
          responses: { '200': { description: 'Validation report with validation_layer.layer = pre-flight-js' }, '402': { description: 'Payment required' } },
        },
      },
      [PARSE_PATH]: {
        post: {
          summary: 'Parse to normalized JSON',
          responses: { '200': { description: 'Parsed invoice' }, '402': { description: 'Payment required' } },
        },
      },
      [GENERATE_PATH]: {
        post: {
          summary: 'Generate CII, UBL, or ZUGFeRD PDF',
          responses: { '200': { description: 'Generated document' }, '400': { description: 'Invalid input' }, '402': { description: 'Payment required' } },
        },
      },
      '/api/kofi/webhook': { post: { summary: 'Ko-fi webhook' } },
      '/api/kofi/status': { get: { summary: 'Ko-fi credit balance' } },
    },
    'x-payment': {
      validateUsdc: PAYMENT.validateUsdc,
      generateUsdc: PAYMENT.generateUsdc,
      network: PAYMENT.network,
      payTo: PAYMENT.payTo,
    },
  };
}