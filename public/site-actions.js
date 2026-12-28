// Site actions for E-Invoice Gate — registered with the nsDeploy browser runtime (Apache 2.0).
// Manifest lists these names in actions.agentTools; agents call them as website_<name>.

const SAMPLE_NAMES = ['xrechnung-cii', 'zugferd-pdf', 'invalid-xml'];
const PROFILES = ['auto', 'xrechnung', 'en16931'];

function origin() {
  return window.location.origin;
}

async function readResponse(res) {
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 2000) };
  }
  return { ok: res.ok, status: res.status, body: json };
}

/**
 * Register validate, parse, and sample actions against this origin's API.
 *
 * :param actions: Runtime registry with register(definition).
 */
export async function registerActions(actions) {
  actions.register({
    name: 'validate_invoice',
    description:
      'Validate EU e-invoice XML or ZUGFeRD PDF via POST /v1/validate on E-Invoice Gate. Returns validation report and parsed invoice when successful.',
    effect: 'read',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        xml: {
          type: 'string',
          maxLength: 500000,
          description: 'CII or UBL invoice XML. Omit when pdf_base64 is set.',
        },
        pdf_base64: {
          type: 'string',
          maxLength: 700000,
          description: 'Base64-encoded ZUGFeRD / Factur-X PDF. Omit when xml is set.',
        },
        profile: {
          type: 'string',
          enum: PROFILES,
          description: 'Validation profile. Leave out for auto.',
        },
      },
    },
    execute: async (args) => {
      if (!args.xml && !args.pdf_base64) {
        return { ok: false, reason: 'Provide xml or pdf_base64.' };
      }
      const headers = { 'Content-Type': 'application/json' };
      if (args.profile) headers['X-Validation-Profile'] = args.profile;
      const payload = {};
      if (args.xml) payload.xml = args.xml;
      if (args.pdf_base64) payload.pdf_base64 = args.pdf_base64;
      if (args.profile) payload.profile = args.profile;
      const res = await fetch(`${origin()}/v1/validate`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      const out = await readResponse(res);
      return { ok: out.ok, status: out.status, result: out.body };
    },
  });

  actions.register({
    name: 'parse_invoice',
    description: 'Parse invoice XML or ZUGFeRD PDF to structured JSON via POST /v1/parse.',
    effect: 'read',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        xml: { type: 'string', maxLength: 500000 },
        pdf_base64: { type: 'string', maxLength: 700000 },
      },
    },
    execute: async (args) => {
      if (!args.xml && !args.pdf_base64) {
        return { ok: false, reason: 'Provide xml or pdf_base64.' };
      }
      const payload = {};
      if (args.xml) payload.xml = args.xml;
      if (args.pdf_base64) payload.pdf_base64 = args.pdf_base64;
      const res = await fetch(`${origin()}/v1/parse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const out = await readResponse(res);
      return { ok: out.ok, status: out.status, result: out.body };
    },
  });

  actions.register({
    name: 'get_sample_result',
    description:
      'GET /api/samples/:name/result for bundled demos (xrechnung-cii, zugferd-pdf, invalid-xml) with parse and validation JSON.',
    effect: 'read',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: {
          type: 'string',
          enum: SAMPLE_NAMES,
          description: 'Which bundled sample to load.',
        },
      },
    },
    execute: async (args) => {
      const res = await fetch(`${origin()}/api/samples/${encodeURIComponent(args.name)}/result`);
      const out = await readResponse(res);
      return { ok: out.ok, status: out.status, result: out.body };
    },
  });
}