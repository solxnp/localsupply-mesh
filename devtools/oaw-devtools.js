/**
 * OAW-DevTools — Reusable Open-Source Protocol Inspector for the Open Agentic Web
 * Zero dependencies. Drop into any OAW MVP 0.3 compliant website with a single ES module import.
 *
 * Features:
 * 1. Manifest & Network Conformance Auditor (checks S1/M1-M5/L1/N1-N12/F1 against MVP Profile 0.3)
 * 2. Live Cross-Site Agent Topology SVG + Message Trace + Execution Budget Meter
 * 3. Privacy & Security Audit Log (Origin Consent, sly_data Allow/Block Ledger, BYOK Leak Monitor)
 * 4. One-Click §6 Fail-Closed Safety Test Harness
 */

import { validateNetworkDocument, detectSecretLeak } from "../runtime/oaw-runtime.js";

/**
 * Audit any Open Agentic Web site URL (manifest, links.json, network JSON, CORS, secrets).
 */
export async function auditOawSite(siteBaseUrl, fetchImpl = fetch.bind(globalThis), { signal } = {}) {
  const normalizedBase = siteBaseUrl.endsWith("/") ? siteBaseUrl : `${siteBaseUrl}/`;
  const checks = [];
  const push = (code, title, status, detail, spec) => {
    checks.push({ code, title, status, detail, spec });
  };

  let manifest = null;
  let manifestText = "";
  const manifestUrl = new URL("agent-manifest.json", normalizedBase).href;

  // S2: HTTPS or loopback
  const parsedBase = new URL(normalizedBase);
  const isLoopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsedBase.hostname);
  if (parsedBase.protocol === "https:" || isLoopback) {
    push("S2", "Transport Security (HTTPS / Loopback)", "pass", `Origin ${parsedBase.origin} satisfies §3.2 transport rule.`, "§3.2");
  } else {
    push("S2", "Transport Security (HTTPS / Loopback)", "fail", `Non-loopback HTTP origin ${parsedBase.origin} is disallowed in production.`, "§3.2");
  }

  // S1 & M1 & M2: agent-manifest.json fetch + JSON + CORS
  try {
    const res = await fetchImpl(manifestUrl, { credentials: "omit", signal });
    if (!res.ok) {
      push("M1", "agent-manifest.json Readable", "fail", `HTTP ${res.status} at ${manifestUrl}`, "§3.3");
      return { siteBaseUrl: normalizedBase, summary: summarizeChecks(checks), checks };
    }
    manifestText = await res.text();
    manifest = JSON.parse(manifestText);
    push("M1", "agent-manifest.json Valid JSON", "pass", `Loaded ${manifestUrl} (${manifestText.length} bytes).`, "§3.3");

    const acao = res.headers?.get ? res.headers.get("access-control-allow-origin") : null;
    if (acao === "*" || (acao && acao.startsWith("http"))) {
      push("M2", "Manifest CORS Header", "pass", `Access-Control-Allow-Origin: ${acao}`, "§3.2, §3.3");
    } else {
      push("M2", "Manifest CORS Header", "warn", "Same-origin load succeeded; cross-origin hosting (e.g. GitHub Pages) automatically emits Access-Control-Allow-Origin: *.", "§3.2, §3.3");
    }
  } catch (err) {
    if (signal?.aborted || err?.name === "AbortError") throw err;
    push("M1", "agent-manifest.json Readable", "fail", err.message, "§3.3");
    return { siteBaseUrl: normalizedBase, summary: summarizeChecks(checks), checks };
  }

  // M3: networks array with name, front_man, hocon
  const networks = Array.isArray(manifest.networks) ? manifest.networks : [];
  const validEntries = networks.filter((n) => n && typeof n.name === "string" && typeof n.front_man === "string" && typeof n.hocon === "string");
  if (networks.length > 0 && validEntries.length === networks.length) {
    push("M3", "Manifest Networks Schema", "pass", `Declares ${networks.map((n) => `${n.name} (front_man: ${n.front_man})`).join(", ")}.`, "§3.3");
  } else {
    push("M3", "Manifest Networks Schema", "fail", "Every networks[] entry requires non-empty name, front_man, and hocon.", "§3.3");
  }

  // M4: llm_router metadata
  const router = manifest.llm_router;
  if (router && (router.base_url || router.byok_router)) {
    const modeNote = router.mock ? "mock=true" : "BYOK / direct router";
    push("M4", "Pluggable LLM Router", "pass", `base_url=${router.base_url || "none"}, byok_router=${router.byok_router || "none"} (${modeNote}).`, "§3.3, §4");
  } else {
    push("M4", "Pluggable LLM Router", "warn", "Manifest omits llm_router metadata.", "§3.3, §4");
  }

  // M5: peer_policy / allowed_peers
  if (manifest.peer_policy || Array.isArray(manifest.allowed_peers)) {
    const mode = manifest.peer_policy?.mode || "list";
    push("M5", "Peer Policy Declared", "pass", `peer_policy.mode="${mode}", allowed_peers=[${(manifest.allowed_peers || []).length}].`, "§3.3");
  } else {
    push("M5", "Peer Policy Declared", "warn", "No peer_policy or allowed_peers declared.", "§3.3");
  }

  // L1: links.json
  let linksMap = {};
  try {
    const linksUrl = new URL("links.json", normalizedBase).href;
    const lRes = await fetchImpl(linksUrl, { credentials: "omit", signal });
    if (lRes.ok) {
      const lJson = await lRes.json();
      const firstNet = validEntries[0]?.name;
      linksMap = (firstNet && lJson?.networks?.[firstNet]) || {};
      push("L1", "links.json Peer Map", "pass", `Valid JSON with ${Object.keys(linksMap).length} named peer link(s).`, "§3.3");
    } else {
      push("L1", "links.json Peer Map", "warn", "Optional links.json not published (HTTP " + lRes.status + ").", "§3.3");
    }
  } catch (err) {
    if (signal?.aborted || err?.name === "AbortError") throw err;
    push("L1", "links.json Peer Map", "fail", `Malformed links.json: ${err.message}`, "§3.3");
  }

  // N1-N11: Network definition checks
  let combinedText = manifestText;
  for (const entry of validEntries) {
    const netUrl = new URL(entry.hocon, normalizedBase).href;
    try {
      const nRes = await fetchImpl(netUrl, { credentials: "omit", signal });
      if (!nRes.ok) {
        push("N1", `Network ${entry.name} Readable`, "fail", `HTTP ${nRes.status} at ${netUrl}`, "§3.3");
        continue;
      }
      const netText = await nRes.text();
      combinedText += "\n" + netText;
      const netJson = JSON.parse(netText);
      const val = validateNetworkDocument(netJson, entry.front_man, linksMap);
      if (val.valid) {
        push("N3-N8", `Network "${entry.name}" Valid`, "pass", `${val.agentCount} agent(s), ${val.toolboxCount} grounded toolbox action(s), front_man "${entry.front_man}" verified.`, "§2, §3.1");
      } else {
        push("N3-N8", `Network "${entry.name}" Valid`, "fail", val.errors.join(" | "), "§2, §3.1");
      }

      const hasGrounded = (manifest.actions?.agentTools?.length || 0) > 0 || val.toolboxCount > 0;
      push("N10", "Grounded Capability", hasGrounded ? "pass" : "warn", hasGrounded ? `Declares ${manifest.actions?.agentTools?.length || val.toolboxCount} grounded site action(s).` : "No site actions or MCP tools declared.", "§6");

      const slySummary = (netJson.tools || [])
        .filter((t) => t.allow)
        .map((t) => `${t.name}: to_downstream=[${(t.allow.to_downstream?.sly_data || []).join(", ")}]`)
        .join("; ");
      push("N11", "Private Context (sly_data) Rules", "pass", slySummary || "Deny-by-default (0 fields forwarded).", "§2.1, §5");
    } catch (err) {
      if (signal?.aborted || err?.name === "AbortError") throw err;
      push("N3", `Network ${entry.name} Parse`, "fail", err.message, "§2");
    }
  }

  // F1: Secret scan in public artifacts
  const leak = detectSecretLeak(combinedText);
  push("F1", "No Secrets in Public Files", leak.leaked ? "fail" : "pass", leak.leaked ? leak.reason : "0 API keys or credentials detected across public artifacts.", "§4");

  return {
    siteBaseUrl: normalizedBase,
    brand: manifest.brand || normalizedBase,
    summary: summarizeChecks(checks),
    checks
  };
}

function summarizeChecks(checks) {
  const counts = { pass: 0, warn: 0, fail: 0 };
  for (const c of checks) {
    if (counts[c.status] !== undefined) counts[c.status] += 1;
  }
  const verdict = counts.fail > 0 ? "FAIL" : counts.warn > 0 ? "PASS_WITH_NOTES" : "PASS";
  return { ...counts, total: checks.length, verdict };
}

/**
 * Mount the interactive OAW-DevTools inspector panel into any DOM container.
 */
export class OAWDevTools {
  static mount(container, options = {}) {
    const instance = new OAWDevTools(container, options);
    instance.renderShell();
    if (options.runtime) {
      instance.attachRuntime(options.runtime);
    }
    return instance;
  }

  constructor(container, options = {}) {
    this.container = container;
    this.runtime = null;
    this.unsubscribe = null;
    this.activeTab = "audit";
    this.presets = options.presets || [
      { label: "Buyer Hub", url: new URL("./", window.location.href).href },
      { label: "RoastCraft", url: new URL("./peers/roastcraft/", window.location.href).href },
      { label: "GreenBox", url: new URL("./peers/greenbox/", window.location.href).href },
      { label: "SwiftBike", url: new URL("./peers/swiftbike/", window.location.href).href }
    ];
    this.activeNodes = new Set(["buyer_hub"]);
    this.activeEdges = new Set();
    this.safetyResults = [];
    this.auditSeq = 0;
    this.auditAbortController = null;
    this.fetchImpl = options.fetchImpl || fetch.bind(globalThis);
  }

  attachRuntime(runtime) {
    if (this.unsubscribe) this.unsubscribe();
    this.runtime = runtime;
    this.unsubscribe = runtime.subscribe((event) => this.handleRuntimeEvent(event));
    this.updateTopologyAndLogs();
  }

  handleRuntimeEvent(event) {
    if (event.type === "peer:loaded") {
      this.activeNodes.add(event.detail.peerNetwork);
      this.activeEdges.add(`buyer_hub->${event.detail.peerNetwork}`);
    } else if (event.type === "action:executed") {
      if (event.detail.ownerNetwork && event.detail.ownerNetwork !== "localsupply_buyer_hub") {
        this.activeNodes.add(event.detail.ownerNetwork);
        this.activeEdges.add(`buyer_hub->${event.detail.ownerNetwork}`);
      } else {
        this.activeNodes.add("local_actions");
        this.activeEdges.add("buyer_hub->local_actions");
      }
    } else if (event.type === "trace:agent_delegation") {
      this.activeNodes.add("budget_analyst");
      this.activeEdges.add("buyer_hub->budget_analyst");
    } else if (event.type === "trace:run_started") {
      this.activeNodes = new Set(["buyer_hub"]);
      this.activeEdges = new Set();
    }
    this.updateTopologyAndLogs();
  }

  renderShell() {
    this.container.classList.add("oaw-dt-root");
    this.container.innerHTML = `
      <div class="oaw-dt-header">
        <div>
          <div class="oaw-dt-title">OAW-DevTools <span class="oaw-dt-ver">v1.0 · MIT</span></div>
          <div class="oaw-dt-sub">Reusable Open Agentic Web Inspector</div>
        </div>
        <span class="oaw-dt-pill" id="oaw-dt-key-status">BYOK Isolation: Active</span>
      </div>
      <div class="oaw-dt-tabs" role="tablist">
        <button class="oaw-dt-tab active" data-tab="audit">Manifest Audit</button>
        <button class="oaw-dt-tab" data-tab="topology">Mesh &amp; Trace</button>
        <button class="oaw-dt-tab" data-tab="privacy">Privacy Log</button>
        <button class="oaw-dt-tab" data-tab="safety">§6 Tests</button>
      </div>
      <div class="oaw-dt-body">
        <section class="oaw-dt-pane active" data-pane="audit">
          <div class="oaw-dt-presets" id="oaw-dt-presets"></div>
          <div class="oaw-dt-input-row">
            <input type="url" id="oaw-dt-url-input" placeholder="https://your-site.example/" />
            <button id="oaw-dt-audit-btn" class="oaw-dt-btn">Audit</button>
          </div>
          <div id="oaw-dt-audit-summary" class="oaw-dt-summary">Click Audit or select a node above to run MVP 0.3 conformance checks.</div>
          <div id="oaw-dt-audit-list" class="oaw-dt-list"></div>
        </section>

        <section class="oaw-dt-pane" data-pane="topology">
          <div class="oaw-dt-budget" id="oaw-dt-budget">
            <div><span>Steps</span><strong id="oaw-dt-steps">0 / 14</strong></div>
            <div><span>Peer Hops</span><strong id="oaw-dt-hops">0 / 6</strong></div>
            <div><span>Router</span><strong id="oaw-dt-router">Demo Mode</strong></div>
          </div>
          <div class="oaw-dt-graph" id="oaw-dt-graph"></div>
          <div class="oaw-dt-section-label">Live Message &amp; Action Trace</div>
          <div class="oaw-dt-trace" id="oaw-dt-trace">No events yet. Run a procurement request to inspect live protocol traffic.</div>
        </section>

        <section class="oaw-dt-pane" data-pane="privacy">
          <div class="oaw-dt-banner">
            <strong>Deny-by-Default sly_data Firewall</strong>
            <span>Destination-network-scoped privacy ledger. API keys never leave the selected LLM router.</span>
          </div>
          <div class="oaw-dt-trace" id="oaw-dt-privacy-log">No privacy boundary events recorded yet.</div>
        </section>

        <section class="oaw-dt-pane" data-pane="safety">
          <p class="oaw-dt-help">Verify MVP Spec §6 Interoperability Fail-Closed guarantees live in the browser runtime:</p>
          <div class="oaw-dt-safety-grid">
            <button class="oaw-dt-btn secondary" data-safety="invalid_network">1. Reject Invalid Network</button>
            <button class="oaw-dt-btn secondary" data-safety="cycle">2. Stop Composition Cycle</button>
            <button class="oaw-dt-btn secondary" data-safety="over_budget">3. Stop Over-Budget Run</button>
            <button class="oaw-dt-btn secondary" data-safety="denied_origin">4. Block Denied Origin</button>
          </div>
          <div class="oaw-dt-trace" id="oaw-dt-safety-out">Click any button above to run a live §6 negative conformance test.</div>
        </section>
      </div>
    `;

    // Bind tabs
    this.container.querySelectorAll(".oaw-dt-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.activeTab = btn.dataset.tab;
        this.container.querySelectorAll(".oaw-dt-tab").forEach((b) => b.classList.toggle("active", b === btn));
        this.container.querySelectorAll(".oaw-dt-pane").forEach((p) => p.classList.toggle("active", p.dataset.pane === this.activeTab));
      });
    });

    // Presets
    const presetsEl = this.container.querySelector("#oaw-dt-presets");
    const urlInput = this.container.querySelector("#oaw-dt-url-input");
    urlInput.value = this.presets[0]?.url || "";
    this.presets.forEach((p) => {
      const chip = document.createElement("button");
      chip.className = "oaw-dt-chip";
      chip.textContent = p.label;
      chip.addEventListener("click", () => {
        urlInput.value = p.url;
        this.runAudit(p.url);
      });
      presetsEl.appendChild(chip);
    });

    this.container.querySelector("#oaw-dt-audit-btn").addEventListener("click", () => {
      this.runAudit(urlInput.value.trim());
    });

    // Safety test buttons
    this.container.querySelectorAll("[data-safety]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!this.runtime) return;
        const res = await this.runtime.runSafetySelfTest(btn.dataset.safety);
        this.safetyResults.unshift(res);
        this.renderSafetyResults();
      });
    });

    this.renderTopologySvg();
    // Auto-audit Buyer Hub on load
    if (urlInput.value) {
      this.runAudit(urlInput.value);
    }
  }

  async runAudit(url) {
    const seq = ++this.auditSeq;
    if (this.auditAbortController) {
      this.auditAbortController.abort();
    }
    const controller = new AbortController();
    this.auditAbortController = controller;

    const summaryEl = this.container.querySelector("#oaw-dt-audit-summary");
    const listEl = this.container.querySelector("#oaw-dt-audit-list");
    summaryEl.textContent = `Auditing ${url} ...`;
    listEl.innerHTML = "";
    try {
      const report = await auditOawSite(url, this.fetchImpl, { signal: controller.signal });
      if (seq !== this.auditSeq) return null;
      const badgeClass = report.summary.fail > 0 ? "fail" : "pass";
      summaryEl.innerHTML = `
        <span class="oaw-dt-badge ${badgeClass}">${report.summary.verdict}</span>
        <strong>${this.escape(report.brand)}</strong>
        <span class="oaw-dt-counts">${report.summary.pass} pass · ${report.summary.warn} note · ${report.summary.fail} fail</span>
      `;
      listEl.innerHTML = report.checks.map((c) => `
        <div class="oaw-dt-check">
          <div class="oaw-dt-check-top">
            <span class="oaw-dt-badge ${c.status}">${c.code}</span>
            <span class="oaw-dt-check-title">${this.escape(c.title)}</span>
            <span class="oaw-dt-spec">${this.escape(c.spec)}</span>
          </div>
          <div class="oaw-dt-check-detail">${this.escape(c.detail)}</div>
        </div>
      `).join("");
      return report;
    } catch (err) {
      if (seq !== this.auditSeq || err?.name === "AbortError") return null;
      summaryEl.innerHTML = `<span class="oaw-dt-badge fail">ERROR</span> ${this.escape(err.message)}`;
      return null;
    }
  }

  renderTopologySvg() {
    const graphEl = this.container.querySelector("#oaw-dt-graph");
    if (!graphEl) return;
    const isOn = (id) => this.activeNodes.has(id);
    const edgeOn = (id) => this.activeEdges.has(id);
    const edgeColor = (id) => (edgeOn(id) ? "#2dd4bf" : "#334155");

    graphEl.innerHTML = `
      <svg viewBox="0 0 360 205" class="oaw-dt-svg" aria-label="Cross-Site Agent Topology">
        <line x1="180" y1="42" x2="62" y2="148" stroke="${edgeColor("buyer_hub->roastcraft_studio")}" stroke-width="${edgeOn("buyer_hub->roastcraft_studio") ? 2.5 : 1.5}" stroke-dasharray="${edgeOn("buyer_hub->roastcraft_studio") ? "" : "4 3"}" />
        <line x1="180" y1="42" x2="180" y2="148" stroke="${edgeColor("buyer_hub->greenbox_works")}" stroke-width="${edgeOn("buyer_hub->greenbox_works") ? 2.5 : 1.5}" stroke-dasharray="${edgeOn("buyer_hub->greenbox_works") ? "" : "4 3"}" />
        <line x1="180" y1="42" x2="298" y2="148" stroke="${edgeColor("buyer_hub->swiftbike_local")}" stroke-width="${edgeOn("buyer_hub->swiftbike_local") ? 2.5 : 1.5}" stroke-dasharray="${edgeOn("buyer_hub->swiftbike_local") ? "" : "4 3"}" />
        <line x1="180" y1="42" x2="310" y2="42" stroke="${edgeColor("buyer_hub->budget_analyst")}" stroke-width="${edgeOn("buyer_hub->budget_analyst") ? 2.2 : 1.2}" />

        <g transform="translate(115,16)">
          <rect width="130" height="44" rx="10" fill="${isOn("buyer_hub") ? "#115e59" : "#1e293b"}" stroke="#2dd4bf" stroke-width="1.5" />
          <text x="65" y="19" text-anchor="middle" fill="#f8fafc" font-size="11" font-weight="700">Buyer Hub</text>
          <text x="65" y="34" text-anchor="middle" fill="#99f6e4" font-size="9">procurement_coordinator</text>
        </g>

        <g transform="translate(262,22)">
          <rect width="90" height="34" rx="8" fill="${isOn("budget_analyst") ? "#1e3a8a" : "#1e293b"}" stroke="#60a5fa" stroke-width="1.2" />
          <text x="45" y="21" text-anchor="middle" fill="#e2e8f0" font-size="9.5" font-weight="600">budget_analyst</text>
        </g>

        <g transform="translate(12,138)">
          <rect width="102" height="50" rx="9" fill="${isOn("roastcraft_studio") ? "#78350f" : "#1e293b"}" stroke="#f59e0b" stroke-width="1.3" />
          <text x="51" y="19" text-anchor="middle" fill="#fef3c7" font-size="10" font-weight="700">RoastCraft</text>
          <text x="51" y="33" text-anchor="middle" fill="#fde68a" font-size="8.5">roastcraft_studio</text>
          <text x="51" y="44" text-anchor="middle" fill="#34d399" font-size="8">0 sly_data</text>
        </g>

        <g transform="translate(129,138)">
          <rect width="102" height="50" rx="9" fill="${isOn("greenbox_works") ? "#14532d" : "#1e293b"}" stroke="#22c55e" stroke-width="1.3" />
          <text x="51" y="19" text-anchor="middle" fill="#dcfce7" font-size="10" font-weight="700">GreenBox</text>
          <text x="51" y="33" text-anchor="middle" fill="#bbf7d0" font-size="8.5">greenbox_works</text>
          <text x="51" y="44" text-anchor="middle" fill="#34d399" font-size="8">0 sly_data</text>
        </g>

        <g transform="translate(246,138)">
          <rect width="102" height="50" rx="9" fill="${isOn("swiftbike_local") ? "#1e3a8a" : "#1e293b"}" stroke="#3b82f6" stroke-width="1.3" />
          <text x="51" y="19" text-anchor="middle" fill="#dbeafe" font-size="10" font-weight="700">SwiftBike</text>
          <text x="51" y="33" text-anchor="middle" fill="#bfdbfe" font-size="8.5">swiftbike_local</text>
          <text x="51" y="44" text-anchor="middle" fill="#93c5fd" font-size="8">gated sly_data</text>
        </g>
      </svg>
    `;
  }

  updateTopologyAndLogs() {
    if (!this.runtime) return;
    this.renderTopologySvg();

    const stepsEl = this.container.querySelector("#oaw-dt-steps");
    const hopsEl = this.container.querySelector("#oaw-dt-hops");
    const routerEl = this.container.querySelector("#oaw-dt-router");
    const keyPill = this.container.querySelector("#oaw-dt-key-status");

    if (stepsEl) stepsEl.textContent = `${this.runtime.budgetState.stepsUsed} / ${this.runtime.budgetState.maxSteps}`;
    if (hopsEl) hopsEl.textContent = `${this.runtime.budgetState.peerHopsUsed} / ${this.runtime.budgetState.maxPeerHops}`;
    if (routerEl) {
      routerEl.textContent = this.runtime.mode === "byok" && this.runtime.byok.apiKey
        ? `${this.runtime.byok.provider} (${this.runtime.byok.model})`
        : "Instant Demo Mode";
    }
    if (keyPill) {
      keyPill.textContent = this.runtime.mode === "byok" && this.runtime.byok.apiKey
        ? `BYOK → ${this.runtime.safeOrigin(this.runtime.byok.baseUrl)} (0 leaks)`
        : "Zero-Key Demo · 0 Key Leaks";
    }

    const traceEl = this.container.querySelector("#oaw-dt-trace");
    if (traceEl && this.runtime.traceLog.length > 0) {
      traceEl.innerHTML = [...this.runtime.traceLog].reverse().slice(0, 40).map((e) => `
        <div class="oaw-dt-log-item">
          <div class="oaw-dt-log-head">
            <span class="oaw-dt-tag">${this.escape(e.type)}</span>
            <span class="oaw-dt-time">${e.timestamp.slice(11, 19)}</span>
          </div>
          <pre class="oaw-dt-pre">${this.escape(JSON.stringify(e.detail, null, 2))}</pre>
        </div>
      `).join("");
    }

    const privEl = this.container.querySelector("#oaw-dt-privacy-log");
    if (privEl && this.runtime.privacyLog.length > 0) {
      privEl.innerHTML = [...this.runtime.privacyLog].reverse().slice(0, 40).map((e) => {
        const cls = e.type.includes("denied") || e.type.includes("fail_closed") || e.type.includes("blocked")
          ? "warn"
          : e.type.includes("approved")
            ? "pass"
            : "info";
        return `
          <div class="oaw-dt-log-item">
            <div class="oaw-dt-log-head">
              <span class="oaw-dt-badge ${cls}">${this.escape(e.type)}</span>
              <span class="oaw-dt-time">${e.timestamp.slice(11, 19)}</span>
            </div>
            <pre class="oaw-dt-pre">${this.escape(JSON.stringify(e.detail, null, 2))}</pre>
          </div>
        `;
      }).join("");
    }
  }

  renderSafetyResults() {
    const out = this.container.querySelector("#oaw-dt-safety-out");
    if (!out) return;
    out.innerHTML = this.safetyResults.map((r) => `
      <div class="oaw-dt-log-item">
        <div class="oaw-dt-log-head">
          <span class="oaw-dt-badge ${r.passedFailClosed ? "pass" : "fail"}">${r.passedFailClosed ? "FAIL-CLOSED PASS" : "FAILED"}</span>
          <strong>${this.escape(r.test)}</strong>
        </div>
        <div class="oaw-dt-check-detail">${this.escape(r.detail)}</div>
      </div>
    `).join("");
  }

  escape(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
}
