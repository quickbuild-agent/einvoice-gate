# E-Invoice Gate

Open-source **EU B2B e-invoice** API and web viewer for Germany’s mandatory electronic invoicing rollout (**1 January 2027**), built for the **Open Agentic Web Challenge**. Validate and generate documents aligned with **EN 16931**, **XRechnung 3.0**, **ZUGFeRD**, and **Factur-X**—with both a human UI and machine discovery for autonomous agents.

## The problem

From **2027**, German B2B suppliers must issue structured e-invoices. Compliance means correct **EN 16931** business terms (`BT-*`), arithmetic rules (`BR-CO-*`), German **XRechnung** profile rules (`BR-DE-*`), and payment identifiers such as **IBAN** (ISO 13616 mod-97). Manual checks are slow, error-prone, and hard to automate.

**E-Invoice Gate** provides a single edge-hosted surface: drag-and-drop validation for humans, and standard agent discovery plus paid APIs for software and AI agents.

## Architecture: human + agentic web

| Surface | Paths | Purpose |
|--------|--------|---------|
| **Human** | `GET /`, `GET /docs` | Interactive drag-and-drop **XML / ZUGFeRD PDF** viewer and validator |
| **Agentic discovery** | `/.well-known/agent.json`, `/llms.txt`, `/.well-known/x402`, `/openapi.json`, `/health` | Capability discovery, pricing, and OpenAPI for LLMs and agents |
| **Agentic Web MVP** | `GET /agent-manifest.json`, `GET /einvoice-assistant.network.json`, `GET /runtime/*`, in-browser assistant on `GET /` | [Cognizant Agentic Web](https://github.com/cognizant-ai-labs/agentic-web) Profile 0.2/0.3 (nsDeploy BYOK in browser). Conformance: `node /tmp/agentic-web/conformance/check_site.mjs <origin>` |
| **B2B API** | `POST /v1/validate`, `POST /v1/parse`, `POST /v1/generate` | Validate, parse to JSON, generate `xrechnung-cii`, `xrechnung-ubl`, or `zugferd-pdf` |

Generated PDFs are labeled honestly as **Hybrid ZUGFeRD / Factur-X PDF (embedded factur-x.xml + EN 16931 XML)**—we do **not** claim PDF/A-3B.

### Validation scope

**Two-layer boundary.** `/v1/validate` runs **pre-flight JS checks** only (`validation_layer.layer = "pre-flight-js"`): deterministic checks for BR-CO arithmetic, BR-DE presence (including BR-DE-15, BR-DE-16, BR-DE-18 Skonto), ISO 4217 codelist (BR-CL-16), dates, and CreditNote handling. This is **not** full KoSIT/Schematron EN 16931 certification. The UI badges results as "Pre-flight JS Checks (not full KoSIT EN 16931)". For the final verdict, extract `factur-x.xml` and run the official KoSIT validator.

Generated hybrid PDFs write Guideline ID `urn:cen.eu:en16931:2017` in the embedded XML and `fx:ConformanceLevel` `EN 16931` in XMP so the two agree. A mismatch on an uploaded PDF is reported as warning `FX-PROFILE-MISMATCH`.

Rule-family fixtures live in `test/preflight-feedback.test.js` (clean invoice, CreditNote 381 with negative amounts, broken BR-CO / BR-DE-15 / BR-DE-16 / BR-CL-16 / BR-DE-18, and PDF Guideline ID vs XMP).


- EN 16931 mandatory **BT-*** fields  
- Arithmetic **BR-CO-10** … **BR-CO-17**  
- German **BR-DE** rules for **XRechnung 3.0**  
- **ISO 13616** IBAN mod-97 checksum (**BR-DE-IBAN**)

### Payments

- **x402** on **Base** USDC for machine-to-machine calls (Bazaar discovery on HTTP 402)  
- **Ko-fi API keys** (`ei_…`) for human-oriented billing and higher volume  

Free tier: **10** validate/parse calls per day per IP.

## Quick demo (agent flow)

```bash
node demo/demo-flow.mjs
```

Optional paid generation when you have credentials:

```bash
EINVOICE_API_KEY=ei_... node demo/demo-flow.mjs --live-pay
# or
X402_PAYMENT_SIGNATURE=... node demo/demo-flow.mjs --live-pay
```

Default run uses the public worker and costs **$0** (discovery, validate, parse, and unpaid generate challenge only).

## Self-host on Cloudflare Workers

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Create a KV namespace** and bind it in `wrangler.toml` as `EINVOICE_KV` (rate limits and Ko-fi key storage):

   ```bash
   npx wrangler kv namespace create EINVOICE_KV
   ```

   Copy the returned `id` into the `[[kv_namespaces]]` block in `wrangler.toml`.

3. **Deploy**

   ```bash
   npx wrangler deploy
   ```

Set `PAY_TO_BASE` (and optionally `KOFI_VERIFICATION_TOKEN`) as Worker secrets if you enable paid routes in production.

## Hackathon demo script

See **`demo/storyboard-2min.md`** for a sub-2-minute video outline (human UI → `demo/demo-flow.mjs` → x402 generate → self-host CTA).

## License

MIT — see [LICENSE](LICENSE).