/**
 * LocalSupply Mesh — Buyer Hub Interactive Application Controller
 * Connects the declarative OAW MVP 0.3 runtime, 3 peer supplier site-action modules,
 * human-in-the-loop consent/confirmation modals, BYOK settings, and OAW-DevTools.
 */

import { OAWRuntime, BYOK_PROVIDERS } from "./oaw-runtime.js";
import { buyerStore, registerActions as registerBuyerActions } from "../site-actions.js";
import { registerActions as registerRoastCraft } from "../peers/roastcraft/site-actions.js";
import { registerActions as registerGreenBox } from "../peers/greenbox/site-actions.js";
import { registerActions as registerSwiftBike } from "../peers/swiftbike/site-actions.js";
import { OAWDevTools } from "../devtools/oaw-devtools.js";

const el = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderSimpleMarkdown(md) {
  const lines = String(md || "").split("\n");
  let html = "";
  let inList = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const formatted = escapeHtml(line)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");
    if (line.startsWith("### ")) {
      if (inList) { html += "</ul>"; inList = false; }
      html += `<h3>${formatted.slice(4)}</h3>`;
    } else if (line.startsWith("- ")) {
      if (!inList) { html += "<ul>"; inList = true; }
      html += `<li>${formatted.slice(2)}</li>`;
    } else {
      if (inList) { html += "</ul>"; inList = false; }
      html += `<p>${formatted}</p>`;
    }
  }
  if (inList) html += "</ul>";
  return html;
}

/**
 * Show an interactive runtime-owned modal for Origin Consent, sly_data Consent, or Irreversible Write Confirmation.
 */
function showConsentDialog({ badgeText, badgeClass, title, bodyHtml, approveLabel, denyLabel, getExtraResult }) {
  return new Promise((resolve) => {
    const backdrop = el("consent-modal");
    const badge = el("consent-badge");
    const titleEl = el("consent-title");
    const bodyEl = el("consent-body");
    const approveBtn = el("consent-approve-btn");
    const denyBtn = el("consent-deny-btn");

    badge.textContent = badgeText;
    badge.className = `consent-badge ${badgeClass || ""}`;
    titleEl.textContent = title;
    bodyEl.innerHTML = bodyHtml;
    approveBtn.textContent = approveLabel || "Approve";
    denyBtn.textContent = denyLabel || "Deny";

    backdrop.classList.remove("hidden");

    const cleanup = () => {
      backdrop.classList.add("hidden");
      approveBtn.onclick = null;
      denyBtn.onclick = null;
    };

    approveBtn.onclick = () => {
      const extra = typeof getExtraResult === "function" ? getExtraResult() : {};
      cleanup();
      resolve({ approved: true, ...extra });
    };

    denyBtn.onclick = () => {
      cleanup();
      resolve({ approved: false });
    };
  });
}

async function init() {
  const runtime = new OAWRuntime({
    siteBaseUrl: new URL("./", window.location.href).href,
    mode: "demo",
    onOriginConsent: async (req) => {
      if (el("fast-origin-consent").checked) {
        return { approved: true, remember: true };
      }
      return showConsentDialog({
        badgeText: "ORIGIN CONSENT · §3.2",
        badgeClass: "",
        title: `Allow contact with peer "${req.peerNetwork}"?`,
        approveLabel: "Approve Peer Discovery",
        denyLabel: "Deny Origin",
        bodyHtml: `
          <p>The Buyer Hub wants to fetch a declarative agent manifest and network definition from a peer site and run it locally in your browser.</p>
          <div class="consent-kv">
            <div><strong>Peer Network:</strong> <code>${escapeHtml(req.peerNetwork)}</code></div>
            <div><strong>Destination Origin:</strong> <code>${escapeHtml(req.destinationOrigin)}</code></div>
            <div><strong>Manifest URL:</strong> <code>${escapeHtml(req.manifestUrl)}</code></div>
            <div><strong>Purpose:</strong> ${escapeHtml(req.purpose)}</div>
            <div><strong>Credential Isolation:</strong> 0 API keys &amp; 0 <code>sly_data</code> sent during discovery.</div>
          </div>
        `
      });
    },

    onSlyDataConsent: async (req) => {
      const fieldChecks = req.requestedFields.map((field) => `
        <label class="consent-field-row">
          <input type="checkbox" class="sly-field-cb" value="${escapeHtml(field)}" checked />
          <div>
            <strong><code>${escapeHtml(field)}</code></strong>
            <div class="muted small">${escapeHtml(req.preview[field])}</div>
          </div>
        </label>
      `).join("");

      return showConsentDialog({
        badgeText: "PRIVATE CONTEXT GATE · sly_data (§5)",
        badgeClass: "privacy",
        title: `Approve scoped sly_data release to "${req.destinationNetwork}"?`,
        approveLabel: "Approve Selected Fields",
        denyLabel: "Deny Private Data",
        bodyHtml: `
          <p><strong>${escapeHtml(req.destinationNetwork)}</strong> requires delivery details to schedule your courier slot. Access is strictly scoped to this destination network only.</p>
          <div class="consent-kv">
            <div><strong>Destination Network:</strong> <code>${escapeHtml(req.destinationNetwork)}</code></div>
            <div><strong>Purpose:</strong> ${escapeHtml(req.purpose)}</div>
            <div><strong>Other Peers:</strong> <code>roastcraft_studio</code> &amp; <code>greenbox_works</code> receive <strong>0</strong> private fields.</div>
          </div>
          <div class="consent-fields">${fieldChecks}</div>
          <div class="withheld-box">
            <strong>Always Withheld (Blocked by Policy):</strong> ${req.withheldFields.map((f) => `<code>${escapeHtml(f)}</code>`).join(", ")}
          </div>
        `,
        getExtraResult: () => {
          const selectedFields = Array.from(document.querySelectorAll(".sly-field-cb:checked")).map((cb) => cb.value);
          return { selectedFields };
        }
      });
    },

    onActionConfirm: async (req) => {
      const args = req.arguments || {};
      return showConsentDialog({
        badgeText: "IRREVERSIBLE ACTION · §3.1",
        badgeClass: "write",
        title: `Confirm "${req.action}" on ${req.ownerNetwork}?`,
        approveLabel: "Confirm & Issue Receipt",
        denyLabel: "Cancel Write",
        bodyHtml: `
          <p>This site action is declared <code>effect: "irreversible"</code>. The browser runtime (not the model) owns confirmation before executing.</p>
          <div class="consent-kv">
            <div><strong>Request ID:</strong> <code>${escapeHtml(req.requestId)}</code></div>
            <div><strong>Action:</strong> <code>website_${escapeHtml(req.action)}</code></div>
            <div><strong>Description:</strong> ${escapeHtml(req.description)}</div>
            <div><strong>Arguments:</strong><pre style="margin:6px 0 0;white-space:pre-wrap;color:#5eead4">${escapeHtml(JSON.stringify(args, null, 2))}</pre></div>
          </div>
        `
      });
    }
  });

  // Boot caller site & register peer site-action modules
  await runtime.boot(registerBuyerActions);
  runtime.registerPeerActions("roastcraft_studio", registerRoastCraft);
  runtime.registerPeerActions("greenbox_works", registerGreenBox);
  runtime.registerPeerActions("swiftbike_local", registerSwiftBike);

  // Mount standalone reusable OAW-DevTools drawer
  const devtools = OAWDevTools.mount(el("devtools-drawer"), { runtime });

  // Sync peer cards & vault badges with runtime telemetry
  runtime.subscribe((event) => {
    if (event.type === "peer:loaded") {
      const name = event.detail.peerNetwork;
      const card = document.querySelector(`[data-peer="${name}"]`);
      const status = el(`status-${name}`);
      if (card) card.classList.add("active");
      if (status) { status.textContent = "Loaded"; status.className = "peer-status ok"; }
    } else if (event.type === "consent:origin_denied") {
      const name = event.detail.peerNetwork;
      const status = el(`status-${name}`);
      if (status) { status.textContent = "Denied"; status.className = "peer-status denied"; }
    } else if (event.type === "privacy:sly_data_approved") {
      for (const field of event.detail.sharedFields || []) {
        const badge = document.querySelector(`.vault-state[data-field="${field}"]`);
        if (badge) { badge.textContent = `Shared → ${event.detail.destinationNetwork}`; badge.className = "vault-state shared"; }
      }
    } else if (event.type === "privacy:sly_data_denied") {
      for (const field of event.detail.deniedFields || []) {
        const badge = document.querySelector(`.vault-state[data-field="${field}"]`);
        if (badge) { badge.textContent = "Declined (Blocked)"; badge.className = "vault-state denied"; }
      }
    }
  });

  const setModeControlsDisabled = (disabled) => {
    for (const id of ["mode-demo-btn", "mode-byok-btn", "open-byok-btn", "save-byok-btn", "delete-byok-btn"]) {
      const btn = el(id);
      if (btn) btn.disabled = Boolean(disabled);
    }
  };

  // Mode toggle & BYOK modal wiring
  const updateModeUi = () => {
    if (runtime.mode === "byok" && !runtime.byok.apiKey) {
      runtime.setMode("demo");
    }
    const isByok = runtime.mode === "byok" && Boolean(runtime.byok.apiKey);
    el("mode-demo-btn").classList.toggle("active", !isByok);
    el("mode-byok-btn").classList.toggle("active", isByok);
    el("active-mode-badge").textContent = isByok
      ? `Mode: BYOK Live LLM (${runtime.byok.provider} · ${runtime.byok.model})`
      : "Mode: Instant Live Demo (Real Protocol Runtime · No API Key Needed)";
    devtools.updateTopologyAndLogs();
  };

  el("mode-demo-btn").addEventListener("click", () => {
    if (runtime.isFlowRunning) return;
    runtime.setMode("demo");
    updateModeUi();
  });

  el("mode-byok-btn").addEventListener("click", () => {
    if (runtime.isFlowRunning) return;
    if (!runtime.byok.apiKey) {
      openByokModal();
      return;
    }
    runtime.setMode("byok");
    updateModeUi();
  });

  const openByokModal = () => {
    if (runtime.isFlowRunning) return;
    el("byok-provider").value = runtime.byok.provider || "openai";
    el("byok-base-url").value = runtime.byok.baseUrl || BYOK_PROVIDERS.openai.baseUrl;
    el("byok-model").value = runtime.byok.model || BYOK_PROVIDERS.openai.defaultModel;
    el("byok-key").value = runtime.byok.apiKey || "";
    el("byok-modal").classList.remove("hidden");
  };

  el("open-byok-btn").addEventListener("click", openByokModal);
  el("close-byok-btn").addEventListener("click", () => {
    el("byok-modal").classList.add("hidden");
    if (!runtime.byok.apiKey && runtime.mode === "byok") {
      runtime.setMode("demo");
    }
    updateModeUi();
  });

  el("byok-provider").addEventListener("change", (e) => {
    const preset = BYOK_PROVIDERS[e.target.value];
    if (preset) {
      el("byok-base-url").value = preset.baseUrl;
      el("byok-model").value = preset.defaultModel;
    }
  });

  el("save-byok-btn").addEventListener("click", () => {
    if (runtime.isFlowRunning) return;
    runtime.saveByokProfile({
      provider: el("byok-provider").value,
      baseUrl: el("byok-base-url").value,
      model: el("byok-model").value,
      apiKey: el("byok-key").value
    });
    if (runtime.byok.apiKey) {
      runtime.setMode("byok");
    } else {
      runtime.setMode("demo");
    }
    el("byok-modal").classList.add("hidden");
    updateModeUi();
  });

  el("delete-byok-btn").addEventListener("click", () => {
    if (runtime.isFlowRunning) return;
    runtime.deleteByokProfile();
    el("byok-key").value = "";
    el("byok-modal").classList.add("hidden");
    updateModeUi();
  });

  // DevTools drawer toggle
  el("toggle-devtools-btn").addEventListener("click", () => {
    const layout = el("app-layout");
    const hidden = layout.classList.toggle("devtools-hidden");
    el("toggle-devtools-btn").textContent = hidden ? "Open OAW-DevTools" : "Hide OAW-DevTools";
    el("toggle-devtools-btn").setAttribute("aria-expanded", String(!hidden));
  });

  // Quick prompt chips
  document.querySelectorAll("[data-prompt]").forEach((btn) => {
    btn.addEventListener("click", () => {
      el("prompt-input").value = btn.dataset.prompt;
    });
  });

  // Run Procurement Flow
  const runBtn = el("run-btn");
  runBtn.addEventListener("click", async () => {
    const prompt = el("prompt-input").value.trim();
    if (!prompt) return;

    if (runtime.mode === "byok" && !runtime.byok.apiKey) {
      runtime.setMode("demo");
      updateModeUi();
      openByokModal();
      return;
    }

    // Reset per-run visual state (including Round 1 / Round 2 quote panels to prevent stale data)
    runBtn.disabled = true;
    setModeControlsDisabled(true);
    runBtn.textContent = "Running Agent Mesh...";
    el("receipt-panel").classList.add("hidden");
    el("summary-output").innerHTML = `<p class="muted">Running browser-native OAW runtime...</p>`;
    el("r1-lines").innerHTML = `
      <li><span>RoastCraft Studio</span><span>—</span></li>
      <li><span>GreenBox Works</span><span>—</span></li>
      <li><span>SwiftBike Local</span><span>—</span></li>
    `;
    el("r1-total").textContent = "—";
    el("r1-badge").textContent = "Pending";
    el("r1-badge").className = "pill neutral";
    el("r2-lines").innerHTML = `
      <li><span>RoastCraft (Co-op Tier)</span><span>—</span></li>
      <li><span>GreenBox (Eco-Template #4)</span><span>—</span></li>
      <li><span>SwiftBike (2-Stop Relay)</span><span>—</span></li>
    `;
    el("r2-total").textContent = "—";
    el("r2-badge").textContent = "Pending";
    el("r2-badge").className = "pill neutral";
    document.querySelectorAll(".vault-state[data-field]").forEach((b) => {
      b.textContent = "Held Locally";
      b.className = "vault-state";
    });
    runtime.approvedOrigins.clear();
    runtime.deniedOrigins.clear();
    runtime.loadedPeers.clear();
    ["roastcraft_studio", "greenbox_works", "swiftbike_local"].forEach((p) => {
      const s = el(`status-${p}`);
      if (s) { s.textContent = "Idle"; s.className = "peer-status"; }
      const c = document.querySelector(`[data-peer="${p}"]`);
      if (c) c.classList.remove("active");
    });

    try {
      const result = await runtime.runProcurementFlow(prompt, buyerStore.privateVault, (step) => {
        el("run-phase-label").textContent = step.title;
        if (step.phase === "round1_complete" && step.data) {
          const { r1Roast, r1Box, r1Bike, r1Eval } = step.data;
          el("r1-lines").innerHTML = `
            <li><span>RoastCraft (Standard)</span><span>$${r1Roast.subtotalUsd.toFixed(2)}</span></li>
            <li><span>GreenBox (Custom Die + $25)</span><span>$${r1Box.subtotalUsd.toFixed(2)}</span></li>
            <li><span>SwiftBike (2-Stop Relay)</span><span>$${r1Bike.subtotalUsd.toFixed(2)}</span></li>
          `;
          el("r1-total").textContent = `$${r1Eval.totalUsd.toFixed(2)}`;
          const badge = el("r1-badge");
          badge.textContent = r1Eval.withinBudget ? "Within Budget" : `Over by $${r1Eval.overrunUsd.toFixed(2)}`;
          badge.className = `pill ${r1Eval.withinBudget ? "under" : "over"}`;
        }
        if (step.phase === "round2_complete" && step.data) {
          const { finalRoast, finalBox, finalBike, finalEval } = step.data;
          el("r2-lines").innerHTML = `
            <li><span>RoastCraft (Co-op -$${finalRoast.savingsVsStandardUsd.toFixed(0)})</span><span>$${finalRoast.subtotalUsd.toFixed(2)}</span></li>
            <li><span>GreenBox (Eco Die -$${finalBox.savingsVsCustomUsd.toFixed(0)})</span><span>$${finalBox.subtotalUsd.toFixed(2)}</span></li>
            <li><span>SwiftBike (Thursday Relay)</span><span>$${finalBike.subtotalUsd.toFixed(2)}</span></li>
          `;
          el("r2-total").textContent = `$${finalEval.totalUsd.toFixed(2)}`;
          const badge = el("r2-badge");
          badge.textContent = finalEval.withinBudget ? `$${finalEval.surplusUsd.toFixed(2)} Under Budget` : `Over by $${finalEval.overrunUsd.toFixed(2)}`;
          badge.className = `pill ${finalEval.withinBudget ? "under" : "over"}`;
        }
      });

      if (!result.groundedBundle.negotiated) {
        el("r2-badge").textContent = "Not Needed";
        el("r2-badge").className = "pill neutral";
      }

      el("summary-output").innerHTML = renderSimpleMarkdown(result.narrative);
      el("run-phase-label").textContent = "Completed";

      const po = result.groundedBundle.purchaseOrder;
      if (po && po.ok) {
        el("receipt-panel").classList.remove("hidden");
        el("receipt-body").innerHTML = `
          <div><strong>Order ID:</strong> <code>${escapeHtml(po.orderId)}</code></div>
          <div><strong>Courier Tracking:</strong> <code>${escapeHtml(po.dispatchTrackingId)}</code></div>
          <div><strong>Total Committed:</strong> <strong>$${po.totalUsd.toFixed(2)}</strong> (${po.quantity} kits)</div>
          <div><strong>Delivery Window:</strong> ${escapeHtml(po.deliveryDate)}</div>
        `;
      }
    } catch (err) {
      el("run-phase-label").textContent = "Halted (Fail-Closed)";
      el("summary-output").innerHTML = `<p style="color:#fca5a5"><strong>Fail-Closed Stop:</strong> ${escapeHtml(err.message)}</p>`;
    } finally {
      runBtn.disabled = false;
      setModeControlsDisabled(false);
      runBtn.textContent = "Run Decentralized Procurement →";
    }
  });

  updateModeUi();
}

init().catch((err) => {
  console.error("Failed to boot LocalSupply Mesh:", err);
  const out = el("summary-output");
  if (out) {
    out.innerHTML = `<p style="color:#fca5a5"><strong>Boot Error:</strong> ${escapeHtml(err.message)}</p>`;
  }
});
