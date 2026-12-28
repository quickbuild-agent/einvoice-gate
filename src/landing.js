export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderLandingHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>E-Invoice Gate — EU Viewer & Validator</title>
<style>
:root { --bg:#0f1419; --card:#1a2332; --text:#e7ecf3; --muted:#9aa8bc; --accent:#3d9cf5; --ok:#3dd68c; --err:#ff6b6b; }
* { box-sizing: border-box; }
body { margin:0; font-family: system-ui, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }
header { padding: 1.5rem 2rem; border-bottom: 1px solid #2a3548; }
h1 { margin: 0 0 .25rem; font-size: 1.6rem; }
.sub { color: var(--muted); margin: 0; }
main { max-width: 1100px; margin: 0 auto; padding: 1.5rem; display: grid; gap: 1rem; }
.card { background: var(--card); border-radius: 10px; padding: 1.25rem; border: 1px solid #2a3548; }
label { display: block; font-size: .85rem; color: var(--muted); margin-bottom: .35rem; }
input, select, textarea, button { font: inherit; }
textarea { width: 100%; min-height: 140px; background: #0d1117; color: var(--text); border: 1px solid #2a3548; border-radius: 8px; padding: .75rem; }
.drop { border: 2px dashed #3d4f6a; border-radius: 10px; padding: 2rem; text-align: center; color: var(--muted); cursor: pointer; }
.drop.drag { border-color: var(--accent); color: var(--accent); }
.row { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
button, .btn { background: var(--accent); color: #051018; border: 0; padding: .5rem 1rem; border-radius: 8px; cursor: pointer; font-weight: 600; }
button.secondary { background: #2a3548; color: var(--text); }
button.sample { background: #243044; color: var(--text); font-size: .85rem; }
.tabs { display: flex; gap: .5rem; margin-bottom: .75rem; }
.tab { padding: .35rem .75rem; border-radius: 6px; background: #243044; cursor: pointer; font-size: .85rem; }
.tab.active { background: var(--accent); color: #051018; }
pre { background: #0d1117; padding: .75rem; border-radius: 8px; overflow: auto; font-size: .8rem; }
table { width: 100%; border-collapse: collapse; font-size: .85rem; }
th, td { border-bottom: 1px solid #2a3548; padding: .45rem .35rem; text-align: left; }
.badge-ok { color: var(--ok); font-weight: 700; }
.badge-err { color: var(--err); font-weight: 700; }
.hidden { display: none; }
#summary { font-size: .9rem; }
small { color: var(--muted); }
.assistant { margin-top: 1rem; }
#agent-app {
  --ns-font: system-ui, sans-serif;
  --ns-bg: #1a2332;
  --ns-fg: #e7ecf3;
  --ns-primary: #3d9cf5;
  --ns-accent: #3d9cf5;
  --ns-border: #2a3548;
  --ns-panelbg: #1a2332;
  --ns-msgbg: #243044;
  --ns-muted: #9aa8bc;
}
.assistant-panels { display: grid; grid-template-columns: minmax(0, 1fr) 220px; gap: 12px; margin-top: 12px; }
#agent-app.ns-composed-app [data-ns-slot="chat"] { height: 420px; }
#agent-app .ns-chat { background: var(--ns-bg); }
#agent-app button { margin: 0; }
.assistant-note { font-size: .85rem; color: var(--muted); }
.qa-row { display: flex; flex-wrap: wrap; gap: .5rem; margin: .5rem 0; }
#qa-out { font-size: .85rem; max-height: 200px; overflow: auto; }
</style>
</head>
<body>
<header>
  <h1>E-Invoice Gate</h1>
  <p class="sub">EN 16931 &amp; XRechnung 3.0 (BR-DE) viewer &amp; validator — CII, UBL, ZUGFeRD / Factur-X</p>
  <p class="sub">Results are <strong>Pre-flight JS Checks (not full KoSIT EN 16931)</strong>. A green result is not a KoSIT/Schematron certification; run the official KoSIT validator on the extracted XML for the final verdict.</p>
</header>
<main>
  <section class="card">
    <div class="row" style="margin-bottom:1rem">
      <div>
        <label for="profile">Validation profile</label>
        <select id="profile"><option value="auto">auto</option><option value="xrechnung">xrechnung</option><option value="en16931">en16931</option></select>
      </div>
      <div class="row">
        <button type="button" class="sample" data-sample="cii">Valid XRechnung 3.0 CII XML</button>
        <button type="button" class="sample" data-sample="zugferd">Valid hybrid ZUGFeRD PDF</button>
        <button type="button" class="sample" data-sample="invalid">Invalid Invoice</button>
      </div>
    </div>
    <div id="drop" class="drop">Drag &amp; drop XML or ZUGFeRD PDF here, or click to choose file</div>
    <input type="file" id="file" accept=".xml,.pdf,text/xml,application/xml,application/pdf" class="hidden">
    <label style="margin-top:1rem">Or paste XML</label>
    <textarea id="xml" placeholder="Paste UN/CEFACT CII or UBL Invoice XML…"></textarea>
    <div class="row" style="margin-top:.75rem">
      <button type="button" id="btnValidate">Validate</button>
      <button type="button" id="btnParse" class="secondary">Parse JSON</button>
    </div>
  </section>
  <section class="card">
    <h2 style="margin-top:0;font-size:1.1rem">Invoice summary</h2>
    <div id="summary"><em>Upload or paste an invoice to begin.</em></div>
  </section>
  <section class="card">
    <h2 style="margin-top:0;font-size:1.1rem">Validation report</h2>
    <p id="validStatus"></p>
    <table id="report"><thead><tr><th>Rule</th><th>BT</th><th>Severity</th><th>Message</th></tr></thead><tbody></tbody></table>
  </section>
  <section class="card">
    <h2 style="margin-top:0;font-size:1.1rem">API quickstart</h2>
    <div class="tabs">
      <span class="tab active" data-tab="curl">curl</span>
      <span class="tab" data-tab="node">Node.js</span>
      <span class="tab" data-tab="py">Python</span>
    </div>
    <pre id="code-curl" class="code">curl -sS -X POST "$ORIGIN/v1/validate" -H "Content-Type: application/xml" --data-binary @invoice.xml</pre>
    <pre id="code-node" class="code hidden">const r = await fetch(origin + "/v1/validate", { method: "POST", headers: { "Content-Type": "application/xml" }, body: xml });
const j = await r.json();</pre>
    <pre id="code-py" class="code hidden">import requests
r = requests.post(origin + "/v1/validate", data=open("invoice.xml","rb"), headers={"Content-Type":"application/xml"})
print(r.json())</pre>
    <button type="button" id="btnCopy" class="secondary" style="margin-top:.5rem">Copy snippet</button>
  </section>
  <section class="card">
    <h2 style="margin-top:0;font-size:1.1rem">Ko-fi API credits</h2>
    <p><small>Pay at <a href="https://ko-fi.com/quynb51448" style="color:var(--accent)">ko-fi.com/quynb51448</a> — $5 = 250 calls, $19 = 1,500 calls. Paste <code>ei_…</code> key in the Ko-fi message.</small></p>
  <div class="row">
    <input id="eiKey" placeholder="ei_yourkeyhere123" style="flex:1;padding:.5rem;border-radius:8px;border:1px solid #2a3548;background:#0d1117;color:var(--text)">
    <button type="button" id="btnGenKey">Generate ei_ key</button>
    <button type="button" id="btnCredits" class="secondary">Check credits</button>
  </div>
    <p id="kofiMsg" style="font-size:.9rem;color:var(--muted)"></p>
    <p><small>x402: validate/parse <strong>0.02 USDC</strong>, generate <strong>0.05 USDC</strong> on Base (USDC).</small></p>
    <p><small>ZUGFeRD PDF output: hybrid ZUGFeRD / Factur-X PDF (embedded factur-x.xml + EN 16931 XML).</small></p>
    <p><small>Need a monthly invoice, higher volume, or having trouble paying? Email <a href="mailto:quickbuild@mail.grokbot.com">quickbuild@mail.grokbot.com</a>.</small></p>
  </section>
  <section class="card assistant" id="assistant" aria-labelledby="assistant-heading">
    <h2 id="assistant-heading" style="margin-top:0;font-size:1.1rem">In-Browser Agentic Assistant</h2>
    <p class="assistant-note">Client-side BYOK only — your LLM key stays in the browser. Grounded actions call <code>POST /v1/validate</code>, <code>POST /v1/parse</code>, and <code>GET /api/samples/:name/result</code> on this origin. Runtime: <a href="/runtime/LICENSE.txt" style="color:var(--accent)">nsDeploy (Apache 2.0)</a>.</p>
    <p><strong>Quick validation (grounded API, no LLM)</strong></p>
    <div class="qa-row">
      <button type="button" class="sample" id="qa-xrechnung" data-qa="xrechnung-cii">XRechnung CII sample</button>
      <button type="button" class="sample" id="qa-zugferd" data-qa="zugferd-pdf">ZUGFeRD PDF sample</button>
      <button type="button" class="sample" id="qa-invalid" data-qa="invalid-xml">Invalid sample</button>
    </div>
    <pre id="qa-out" class="hidden"></pre>
    <p id="assistant-status" role="status" class="assistant-note">Connecting the assistant…</p>
    <div id="agent-app" style="--ns-primary:#3d9cf5">
      <div data-ns-slot="header"></div>
      <div class="assistant-panels">
        <div data-ns-slot="chat"></div>
        <div data-ns-slot="agents"></div>
      </div>
      <div data-ns-slot="settings"></div>
    </div>
  </section>
</main>
<script type="module" src="/site.js"></script>
<script>
(function () {
  var origin = window.location.origin;
  var drop = document.getElementById("drop");
  var fileInput = document.getElementById("file");
  var xmlBox = document.getElementById("xml");
  function escapeHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
  function esc(v) { return v == null || v === "" ? "" : escapeHtml(v); }
  document.querySelectorAll("#code-curl, #code-node, #code-py").forEach(function (el) {
    el.textContent = el.textContent.replace(/\\$ORIGIN|origin/g, origin);
  });
  function setSummary(inv) {
    var el = document.getElementById("summary");
    if (!inv) { el.innerHTML = "<em>No data.</em>"; return; }
    var seller = inv.seller || {};
    var buyer = inv.buyer || {};
    var totals = inv.totals || {};
    var pay = inv.payment || {};
    var html = "<strong>" + esc(inv.invoice_number) + "</strong> — " + esc(inv.issue_date) + "<br>";
    html += "Currency: " + esc(inv.currency) + " · Buyer ref: " + esc(inv.buyer_reference) + "<br>";
    html += "Seller: " + esc(seller.name || "-") + " (VAT " + esc(seller.vat_id) + ", " + esc(seller.country) + ")<br>";
    html += "Buyer: " + esc(buyer.name || "-") + " (VAT " + esc(buyer.vat_id) + ", " + esc(buyer.country) + ")<br>";
    if (seller.contact) {
      html += "Seller contact: " + esc(seller.contact.name) + " / " + esc(seller.contact.phone) + " / " + esc(seller.contact.email) + "<br>";
    }
  if (inv.lines && inv.lines.length) {
      html += "<table><thead><tr><th>ID</th><th>Item</th><th>Unit</th><th>Total</th></tr></thead><tbody>";
      inv.lines.forEach(function (ln) {
        html += "<tr><td>" + esc(ln.id) + "</td><td>" + esc(ln.description) + "</td><td>" + esc(ln.unit_code) + "</td><td>" + esc(ln.line_total) + "</td></tr>";
      });
      html += "</tbody></table>";
    }
    if (inv.vat_breakdown && inv.vat_breakdown.length) {
      html += "VAT: ";
      inv.vat_breakdown.forEach(function (v, i) {
        if (i) html += "; ";
        html += esc(v.category) + " @" + esc(v.rate) + "% = " + esc(v.tax_amount);
      });
      html += "<br>";
    }
    html += "Payable: " + esc(totals.payable != null ? totals.payable : "-") + " " + esc(inv.currency);
    html += " · IBAN " + esc(pay.iban) + " BIC/account " + esc(pay.account_name);
    el.innerHTML = html;
  }
  function setReport(report) {
    var st = document.getElementById("validStatus");
    var tbody = document.querySelector("#report tbody");
    tbody.innerHTML = "";
    if (!report) { st.textContent = ""; return; }
    var layerBadge = ' <span class="badge-layer" style="display:inline-block;margin-left:.4rem;padding:.1rem .45rem;border:1px solid #c9a227;border-radius:6px;color:#f0d27a;font-size:.8rem;font-weight:600">Pre-flight JS Checks (not full KoSIT EN 16931)</span>';
    st.innerHTML = (report.valid ? '<span class="badge-ok">VALID</span>' : '<span class="badge-err">INVALID</span>') + layerBadge;
    if (report.validation_layer && report.validation_layer.authoritative_reference) {
      st.innerHTML += '<br><small>' + esc(report.validation_layer.scope || '') + '. ' + esc(report.validation_layer.authoritative_reference) + '.</small>';
    }
    var rows = (report.errors || []).concat(report.warnings || []);
    rows.forEach(function (r) {
      var tr = document.createElement("tr");
      var msg = esc(r.message);
      if (r.expected != null || r.actual != null) {
        msg += " (expected " + esc(r.expected) + ", actual " + esc(r.actual) + ")";
      }
      tr.innerHTML = "<td>" + esc(r.rule) + "</td><td>" + esc(r.bt) + "</td><td>" + esc(r.severity) + "</td><td>" + msg + "</td>";
      tbody.appendChild(tr);
    });
  }
  async function bodyForRequest() {
    var text = xmlBox.value.trim();
    if (text) return { headers: { "Content-Type": "application/xml" }, body: text };
    var f = fileInput.files && fileInput.files[0];
    if (!f) throw new Error("Provide XML or file");
    var buf = await f.arrayBuffer();
    var ct = f.name.toLowerCase().indexOf(".pdf") >= 0 ? "application/pdf" : "application/xml";
    return { headers: { "Content-Type": ct }, body: buf };
  }
  async function doValidate() {
    var b = await bodyForRequest();
    b.headers["X-Validation-Profile"] = document.getElementById("profile").value;
    var res = await fetch(origin + "/v1/validate", { method: "POST", headers: b.headers, body: b.body });
    var j = await res.json();
  if (j.invoice) setSummary(j.invoice);
    setReport(j);
  }
  async function doParse() {
    var b = await bodyForRequest();
    var res = await fetch(origin + "/v1/parse", { method: "POST", headers: b.headers, body: b.body });
    var j = await res.json();
    setSummary(j);
  }
  drop.addEventListener("click", function () { fileInput.click(); });
  drop.addEventListener("dragover", function (e) { e.preventDefault(); drop.classList.add("drag"); });
  drop.addEventListener("dragleave", function () { drop.classList.remove("drag"); });
  drop.addEventListener("drop", function (e) {
    e.preventDefault(); drop.classList.remove("drag");
    if (e.dataTransfer.files.length) { fileInput.files = e.dataTransfer.files; xmlBox.value = ""; }
  });
  document.getElementById("btnValidate").addEventListener("click", function () { doValidate().catch(function (e) { alert(e.message); }); });
  document.getElementById("btnParse").addEventListener("click", function () { doParse().catch(function (e) { alert(e.message); }); });
  document.querySelectorAll(".sample").forEach(function (btn) {
    btn.addEventListener("click", async function () {
      var kind = btn.getAttribute("data-sample");
      var sampleName = kind === "cii" ? "xrechnung-cii" : kind === "zugferd" ? "zugferd-pdf" : "invalid-xml";
      var res = await fetch(origin + "/api/samples/" + sampleName + "/result");
      if (!res.ok) { alert("Sample unavailable"); return; }
      var j = await res.json();
      if (j.xml) {
        xmlBox.value = j.xml;
        fileInput.value = "";
      } else if (kind === "zugferd") {
        var pdfRes = await fetch(origin + "/api/samples/zugferd-pdf");
        var blob = await pdfRes.blob();
        xmlBox.value = "";
        var fd = new File([blob], "sample.pdf", { type: "application/pdf" });
        var dt = new DataTransfer(); dt.items.add(fd); fileInput.files = dt.files;
      }
      if (j.parsed) setSummary(j.parsed);
      if (j.validation) setReport(j.validation);
    });
  });
  document.querySelectorAll(".tab").forEach(function (t) {
    t.addEventListener("click", function () {
      document.querySelectorAll(".tab").forEach(function (x) { x.classList.remove("active"); });
      t.classList.add("active");
      document.querySelectorAll(".code").forEach(function (c) { c.classList.add("hidden"); });
      document.getElementById("code-" + t.getAttribute("data-tab")).classList.remove("hidden");
    });
  });
  document.getElementById("btnCopy").addEventListener("click", function () {
    var id = "code-" + document.querySelector(".tab.active").getAttribute("data-tab");
    navigator.clipboard.writeText(document.getElementById(id).textContent);
  });
  document.getElementById("btnGenKey").addEventListener("click", function () {
    var chars = "abcdefghijklmnopqrstuvwxyz0123456789";
    var s = "ei_";
    for (var i = 0; i < 16; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
    document.getElementById("eiKey").value = s;
    document.getElementById("kofiMsg").textContent = "Generated key (pay on Ko-fi with this in your message to load credits).";
  });
  document.querySelectorAll("[data-qa]").forEach(function (btn) {
    btn.addEventListener("click", async function () {
      var name = btn.getAttribute("data-qa");
      var out = document.getElementById("qa-out");
      out.classList.remove("hidden");
      out.textContent = "Loading " + name + "…";
      var res = await fetch(origin + "/api/samples/" + name + "/result");
      var j = await res.json();
      if (j.xml) {
        xmlBox.value = j.xml;
        fileInput.value = "";
      }
      if (j.parsed) setSummary(j.parsed);
      if (j.validation) setReport(j.validation);
      out.textContent = JSON.stringify({
        sample: name,
        valid: j.validation && j.validation.valid,
        errorCount: j.validation && j.validation.errors ? j.validation.errors.length : 0,
      }, null, 2);
    });
  });
  document.getElementById("btnCredits").addEventListener("click", async function () {
    var k = document.getElementById("eiKey").value.trim();
    if (!k) { alert("Enter ei_ key"); return; }
    var res = await fetch(origin + "/api/kofi/status?key=" + encodeURIComponent(k));
    var j = await res.json();
    document.getElementById("kofiMsg").textContent = "Credits: " + j.credits + (j.updatedAt ? " (updated " + j.updatedAt + ")" : "");
  });
})();
</script>
</body>
</html>`;
}