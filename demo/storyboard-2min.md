# E-Invoice Gate — 2-minute hackathon demo storyboard

Total runtime target: **under 2:00**. Five scenes, ~15–25 seconds each.

---

## Scene 1 — `0:00–0:20` The pain

**Visual:** Title card → calendar flip to **1 Jan 2027** → stack of PDF/XML invoices with red “rejected” stamps; euro cost counter ticking up.

**On screen text:**
- “Germany B2B e-invoices mandatory — 01/01/2027”
- “EN 16931 · XRechnung 3.0 · ZUGFeRD / Factur-X”

**Voiceover:**  
“From January 2027, German B2B invoices must be structured and compliant. One wrong VAT total, missing buyer reference, or bad IBAN—and finance tools reject the file. Manual validation does not scale.”

---

## Scene 2 — `0:20–0:50` Human surface

**Visual:** Browser on **`GET /`** — drag broken sample XML onto the drop zone. Validation panel expands: highlight **BR-CO-10** (line math), **BR-DE-15** (missing BT-10), **BR-DE-IBAN** (mod-97 fail).

**Terminal (optional corner):**
```bash
curl -sS "https://YOUR-WORKER/v1/validate" \
  -H "Content-Type: application/xml" \
  --data-binary @invoice.xml
```

**Voiceover:**  
“E-Invoice Gate gives teams a drag-and-drop viewer at the root URL. Upload CII XML or a hybrid ZUGFeRD PDF—the UI flags EN 16931 and German XRechnung rules in seconds, with the same reports agents get from the API.”

**Cut:** Quick flash of **`GET /docs`** API table.

---

## Scene 3 — `0:50–1:25` Agentic web in action

**Visual:** Split screen — left: browser tabs on `/.well-known/agent.json` and `/llms.txt`; right: terminal running the demo.

**Terminal (full width mid-scene):**
```bash
export BASE_URL=https://YOUR-WORKER.workers.dev
node demo/demo-flow.mjs
```

**On screen highlights (scroll terminal):**
- `OK: discovered agent "einvoice-gate"`
- `OK: validate caught 5 errors: BR-CO-10, BR-CO-14, BR-CO-16, BR-DE-15, BR-DE-IBAN`
- `OK: repaired XML validates (valid: true, 0 errors)`

**Voiceover:**  
“For the Open Agentic Web, we publish standard discovery files. Watch an autonomous agent read `agent.json`, pull the broken sample, catch five rule violations, programmatically fix arithmetic and BT-10, and re-validate to green—all with zero UI.”

---

## Scene 4 — `1:25–1:45` Machine-to-machine commerce

**Visual:** Terminal tail: `POST /v1/parse` → `POST /v1/generate` with `{ "format": "zugferd-pdf" }`. HTTP **402** JSON; zoom **0.05 USDC** on Base and `extensions.bazaar`. Optional: Ko-fi page + `ei_…` key in Insomnia header.

**On screen text:**
- “Hybrid ZUGFeRD / Factur-X PDF (embedded factur-x.xml + EN 16931 XML)”
- “x402 $0.05 generate · Ko-fi `ei_` API keys”

**Voiceover:**  
“Parsing yields normalized JSON; generation returns a hybrid ZUGFeRD PDF—labeled honestly, not PDF/A. Unpaid calls get an x402 USDC challenge on Base with Bazaar metadata. Humans can use Ko-fi API keys instead.”

---

## Scene 5 — `1:45–2:00` Outro

**Visual:** Three-step checklist animates in:

1. `npm install`
2. Create KV → bind `EINVOICE_KV` in `wrangler.toml`
3. `npx wrangler deploy`

**On screen:** MIT badge · GitHub repo name · QR to live demo worker.

**Voiceover:**  
“E-Invoice Gate is MIT open source—deploy to Cloudflare Workers in three steps. Fork it, point your ERP or agent at the API, and ship compliant e-invoices before the 2027 mandate.”

**End card:** Logo + `node demo/demo-flow.mjs` + URL to `/health`.