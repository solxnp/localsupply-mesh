/**
 * LocalSupply Mesh — 买方中心（Buyer Hub）交互控制器
 * 连接声明式 OAW MVP 0.3 多智能体运行时、3 个独立供应商微站动作模块、
 * 运行时自有信任门控弹窗（Origin Consent / sly_data / Irreversible Action）、
 * 智能识别厂商的 BYOK 配置面板以及零依赖 OAW-DevTools v2.0 抽屉。
 */

import { OAWRuntime, BYOK_PROVIDERS, detectProviderFromKey } from "./oaw-runtime.js";
import { buyerStore, registerActions as registerBuyerActions } from "../site-actions.js";
import { registerActions as registerRoastCraft } from "../peers/roastcraft/site-actions.js";
import { registerActions as registerGreenBox } from "../peers/greenbox/site-actions.js";
import { registerActions as registerSwiftBike } from "../peers/swiftbike/site-actions.js";
import { OAWDevTools } from "../devtools/oaw-devtools.js";

const el = (id) => document.getElementById(id);

const DEFAULT_DEMO_PROMPT =
  "I need 200 eco-friendly opening gift kits (coffee beans + custom boxes + same-day local courier) under $600 total by Friday.";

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

function setModalVisible(modalEl, visible) {
  if (!modalEl) return;
  if (visible) {
    modalEl.classList.remove("hidden");
    modalEl.removeAttribute("hidden");
  } else {
    modalEl.classList.add("hidden");
    modalEl.setAttribute("hidden", "");
  }
}

/**
 * 弹出运行时自有确认对话框（支持键盘 Escape 立即拒绝，防止焦点死锁）。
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
    approveBtn.textContent = approveLabel || "Allow";
    denyBtn.textContent = denyLabel || "Deny";

    setModalVisible(backdrop, true);

    const onKeyDown = (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        finish({ approved: false });
      }
    };

    const cleanup = () => {
      setModalVisible(backdrop, false);
      approveBtn.onclick = null;
      denyBtn.onclick = null;
      document.removeEventListener("keydown", onKeyDown);
    };

    let settled = false;
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(outcome);
    };

    document.addEventListener("keydown", onKeyDown);

    approveBtn.onclick = () => {
      const extra = typeof getExtraResult === "function" ? getExtraResult() : {};
      finish({ approved: true, ...extra });
    };

    denyBtn.onclick = () => {
      finish({ approved: false });
    };
  });
}

async function init() {
  const runtime = new OAWRuntime({
    siteBaseUrl: new URL("./", window.location.href).href,
    mode: "demo",
    onOriginConsent: async (req) => {
      if (el("fast-origin-consent")?.checked) {
        return { approved: true, remember: true };
      }
      return showConsentDialog({
        badgeText: "Origin Consent · §3.2",
        badgeClass: "",
        title: `Allow contact with peer "${req.peerNetwork}"?`,
        approveLabel: "Allow Peer Discovery",
        denyLabel: "Deny Origin",
        bodyHtml: `
          <p>The Buyer Hub wants to retrieve a declarative agent manifest and network graph from a peer origin and execute it locally in your browser.</p>
          <div class="consent-kv">
            <div><strong>Peer Network:</strong> <code>${escapeHtml(req.peerNetwork)}</code></div>
            <div><strong>Destination Origin:</strong> <code>${escapeHtml(req.destinationOrigin)}</code></div>
            <div><strong>Manifest URL:</strong> <code>${escapeHtml(req.manifestUrl)}</code></div>
            <div><strong>Purpose:</strong> ${escapeHtml(req.purpose)}</div>
            <div><strong>Credential Isolation:</strong> 0 API keys &amp; 0 <code>sly_data</code> transmitted during discovery.</div>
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
            <div class="muted">${escapeHtml(req.preview[field])}</div>
          </div>
        </label>
      `).join("");

      return showConsentDialog({
        badgeText: "Private Context Gate · sly_data (§5)",
        badgeClass: "privacy",
        title: `Allow scoped sly_data release to "${req.destinationNetwork}"?`,
        approveLabel: "Allow Selected Fields",
        denyLabel: "Deny Private Data",
        bodyHtml: `
          <p><strong>${escapeHtml(req.destinationNetwork)}</strong> requests delivery fields to schedule your courier slot. Disclosure is strictly bound to this destination network.</p>
          <div class="consent-kv">
            <div><strong>Destination Network:</strong> <code>${escapeHtml(req.destinationNetwork)}</code></div>
            <div><strong>Purpose:</strong> ${escapeHtml(req.purpose)}</div>
            <div><strong>Other Peers:</strong> <code>roastcraft_studio</code> &amp; <code>greenbox_works</code> receive <strong>0</strong> private fields.</div>
          </div>
          <div class="consent-fields">${fieldChecks}</div>
          <div class="withheld-box">
            <strong>Withheld by Policy:</strong> ${req.withheldFields.map((f) => `<code>${escapeHtml(f)}</code>`).join(", ")}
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
        badgeText: "Irreversible Action · §3.1",
        badgeClass: "write",
        title: `Approve "${req.action}" on ${req.ownerNetwork}?`,
        approveLabel: "Allow & Issue Receipt",
        denyLabel: "Cancel Action",
        bodyHtml: `
          <p>This site action is declared <code>effect: "irreversible"</code>. The browser runtime owns confirmation before any state change runs.</p>
          <div class="consent-kv">
            <div><strong>Request ID:</strong> <code>${escapeHtml(req.requestId)}</code></div>
            <div><strong>Destination:</strong> <code>${escapeHtml(req.ownerNetwork)}</code> → <code>website_${escapeHtml(req.action)}</code></div>
            <div><strong>Purpose:</strong> ${escapeHtml(req.description)}</div>
            <div><strong>Arguments:</strong><pre style="margin:6px 0 0;white-space:pre-wrap;color:#5eead4">${escapeHtml(JSON.stringify(args, null, 2))}</pre></div>
          </div>
        `
      });
    }
  });

  globalThis.__OAW_RUNTIME__ = runtime;

  // 启动主站网络并挂载 3 个供应商站点动作注册表
  await runtime.boot(registerBuyerActions);
  runtime.registerPeerActions("roastcraft_studio", registerRoastCraft);
  runtime.registerPeerActions("greenbox_works", registerGreenBox);
  runtime.registerPeerActions("swiftbike_local", registerSwiftBike);

  if (runtime.byok.apiKey) {
    runtime.setMode("byok");
  }

  // 挂载零依赖独立组件 OAW-DevTools v2.0
  const devtools = OAWDevTools.mount(el("devtools-drawer"), { runtime });

  // 实时联动供应商席位状态与私密金库标签
  runtime.subscribe((event) => {
    if (event.type === "peer:loaded") {
      const name = event.detail.peerNetwork;
      const card = document.querySelector(`[data-peer="${name}"]`);
      const status = el(`status-${name}`);
      if (card) card.classList.add("active");
      if (status) { status.textContent = "Verified"; status.className = "peer-status ok"; }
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

  const updateModeUi = () => {
    if (runtime.mode === "byok" && !runtime.byok.apiKey) {
      runtime.setMode("demo");
    }
    const isByok = runtime.mode === "byok" && Boolean(runtime.byok.apiKey);
    el("mode-demo-btn").classList.toggle("active", !isByok);
    el("mode-byok-btn").classList.toggle("active", isByok);
    el("active-mode-badge").textContent = isByok
      ? `Active path: BYOK Live Multi-Agent Graph (${runtime.byok.provider} · ${runtime.byok.model} · 0 key leaks to peers)`
      : "Active path: Instant Live Demo (Real HTTP manifests, SHA-256 verification & consent gates · Zero API key needed)";
    el("run-btn").textContent = isByok ? "Send to Front Agent →" : "Run Decentralized Procurement →";
    devtools.updateTopologyAndLogs();
  };

  el("mode-demo-btn").addEventListener("click", () => {
    if (runtime.isFlowRunning) return;
    runtime.setMode("demo");
    if (!el("prompt-input").value.trim()) {
      el("prompt-input").value = DEFAULT_DEMO_PROMPT;
    }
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
    setModalVisible(el("byok-modal"), true);
  };

  const closeByokModal = () => {
    setModalVisible(el("byok-modal"), false);
    if (!runtime.byok.apiKey && runtime.mode === "byok") {
      runtime.setMode("demo");
    }
    updateModeUi();
  };

  el("open-byok-btn").addEventListener("click", openByokModal);
  el("close-byok-btn").addEventListener("click", closeByokModal);

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && !el("byok-modal").classList.contains("hidden")) {
      closeByokModal();
    }
  });

  el("byok-provider").addEventListener("change", (e) => {
    const preset = BYOK_PROVIDERS[e.target.value];
    if (preset) {
      el("byok-base-url").value = preset.baseUrl;
      el("byok-model").value = preset.defaultModel;
    }
  });

  // 粘贴或输入 API Key 时按前缀智能匹配对应厂商网关与推荐模型
  el("byok-key").addEventListener("input", (e) => {
    const matched = detectProviderFromKey(e.target.value);
    if (matched && el("byok-provider").value !== "custom") {
      el("byok-provider").value = matched.id;
      el("byok-base-url").value = matched.baseUrl;
      el("byok-model").value = matched.defaultModel;
    }
  });

  el("save-byok-btn").addEventListener("click", () => {
    if (runtime.isFlowRunning) return;
    const rawKey = el("byok-key").value.trim();
    const matched = detectProviderFromKey(rawKey);
    let selectedProvider = el("byok-provider").value;
    let baseUrl = el("byok-base-url").value;
    let model = el("byok-model").value;
    if (matched && selectedProvider !== "custom" && selectedProvider !== matched.id) {
      selectedProvider = matched.id;
      baseUrl = matched.baseUrl;
      model = matched.defaultModel;
    }
    runtime.saveByokProfile({
      provider: selectedProvider,
      baseUrl,
      model,
      apiKey: rawKey
    });
    if (runtime.byok.apiKey) {
      runtime.setMode("byok");
    } else {
      runtime.setMode("demo");
    }
    setModalVisible(el("byok-modal"), false);
    updateModeUi();
  });

  el("delete-byok-btn").addEventListener("click", () => {
    if (runtime.isFlowRunning) return;
    runtime.deleteByokProfile();
    el("byok-key").value = "";
    setModalVisible(el("byok-modal"), false);
    updateModeUi();
  });

  // DevTools 抽屉折叠开关
  el("toggle-devtools-btn").addEventListener("click", () => {
    const layout = el("app-layout");
    const hidden = layout.classList.toggle("devtools-hidden");
    el("toggle-devtools-btn").textContent = hidden ? "Open OAW-DevTools" : "Hide OAW-DevTools";
    el("toggle-devtools-btn").setAttribute("aria-expanded", String(!hidden));
  });

  // 预设场景芯片与混沌故障开关同步
  document.querySelectorAll(".scenario-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".scenario-chip").forEach((b) => b.classList.toggle("active", b === btn));
      el("prompt-input").value = btn.dataset.prompt || "";
      const isFault = btn.dataset.fault === "true";
      if (el("simulate-fault-toggle")) {
        el("simulate-fault-toggle").checked = isFault;
      }
    });
  });

  const resetQuoteBoards = () => {
    el("receipt-panel").classList.add("hidden");
    el("delta-strip")?.classList.add("hidden");
    el("r1-lines").innerHTML = `
      <li><span>RoastCraft Studio</span><span>--</span></li>
      <li><span>GreenBox Works</span><span>--</span></li>
      <li><span>SwiftBike Local</span><span>--</span></li>
    `;
    el("r1-total").textContent = "--";
    el("r1-badge").textContent = "Pending";
    el("r1-badge").className = "status-pill neutral";
    el("r2-lines").innerHTML = `
      <li><span>RoastCraft (Co-op Tier)</span><span>--</span></li>
      <li><span>GreenBox (Eco-Template #4)</span><span>--</span></li>
      <li><span>SwiftBike (2-Stop Relay)</span><span>--</span></li>
    `;
    el("r2-total").textContent = "--";
    el("r2-badge").textContent = "Pending";
    el("r2-badge").className = "status-pill neutral";
    document.querySelectorAll(".vault-state[data-field]").forEach((b) => {
      b.textContent = "Held locally";
      b.className = "vault-state";
    });
    ["roastcraft_studio", "greenbox_works", "swiftbike_local"].forEach((p) => {
      const s = el(`status-${p}`);
      if (s) { s.textContent = "Idle"; s.className = "peer-status"; }
      const c = document.querySelector(`[data-peer="${p}"]`);
      if (c) c.classList.remove("active");
    });
  };

  let byokThreadStarted = false;

  el("clear-thread-btn").addEventListener("click", () => {
    if (runtime.isFlowRunning) return;
    byokThreadStarted = false;
    runtime.clearConversationHistory();
    runtime.approvedOrigins.clear();
    runtime.deniedOrigins.clear();
    runtime.loadedPeers.clear();
    resetQuoteBoards();
    el("prompt-input").value = DEFAULT_DEMO_PROMPT;
    el("run-phase-label").textContent = "Ready";
    el("summary-output").innerHTML = `<p class="muted">Workspace reset. Ready for a fresh decentralized procurement run.</p>`;
  });

  const handleStepProgress = (step) => {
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
      badge.className = `status-pill ${r1Eval.withinBudget ? "under" : "over"}`;
    }
    if (step.phase === "round2_complete" && step.data) {
      const { finalRoast, finalBox, finalBike, finalEval } = step.data;
      el("r2-lines").innerHTML = `
        <li><span>RoastCraft (Co-op -$${(finalRoast.savingsVsStandardUsd || 0).toFixed(0)})</span><span>$${finalRoast.subtotalUsd.toFixed(2)}</span></li>
        <li><span>GreenBox (Eco Die -$${(finalBox.savingsVsCustomUsd || 0).toFixed(0)})</span><span>$${finalBox.subtotalUsd.toFixed(2)}</span></li>
        <li><span>SwiftBike (Thursday Relay)</span><span>$${finalBike.subtotalUsd.toFixed(2)}</span></li>
      `;
      el("r2-total").textContent = `$${finalEval.totalUsd.toFixed(2)}`;
      const badge = el("r2-badge");
      badge.textContent = finalEval.withinBudget ? `$${finalEval.surplusUsd.toFixed(2)} Under Budget` : `Over by $${finalEval.overrunUsd.toFixed(2)}`;
      badge.className = `status-pill ${finalEval.withinBudget ? "under" : "over"}`;
    }
  };

  const renderPurchaseReceipt = (po) => {
    if (!po || !po.ok) return;
    el("receipt-panel").classList.remove("hidden");
    el("receipt-body").innerHTML = `
      <div><strong>Order ID:</strong> <code>${escapeHtml(po.orderId)}</code></div>
      <div><strong>Courier Tracking:</strong> <code>${escapeHtml(po.dispatchTrackingId)}</code></div>
      <div><strong>Total Committed:</strong> <strong>$${Number(po.totalUsd).toFixed(2)}</strong> (${po.quantity} kits)</div>
      <div><strong>Delivery Window:</strong> ${escapeHtml(po.deliveryDate)}</div>
    `;
  };

  // 执行采购编排或 BYOK 真多智能体对话轮次
  const runBtn = el("run-btn");
  const triggerRun = async () => {
    if (runtime.isFlowRunning) return;
    const isByokActive = runtime.mode === "byok" && Boolean(runtime.byok.apiKey);
    let prompt = el("prompt-input").value.trim();
    if (!prompt) {
      if (!isByokActive) {
        prompt = DEFAULT_DEMO_PROMPT;
        el("prompt-input").value = prompt;
      } else {
        return;
      }
    }

    if (runtime.mode === "byok" && !runtime.byok.apiKey) {
      runtime.setMode("demo");
      updateModeUi();
      openByokModal();
      return;
    }

    runBtn.disabled = true;
    setModeControlsDisabled(true);
    runBtn.textContent = isByokActive ? "Agent Running..." : "Running Agent Mesh...";

    if (isByokActive) {
      // BYOK 多轮真智能体模式：清空输入框并保留历史对话输出，确保连续多轮（Turn A/B/C）上下文与页面标记完整累加
      el("prompt-input").value = "";
      if (!byokThreadStarted) {
        byokThreadStarted = true;
        resetQuoteBoards();
        el("summary-output").innerHTML = "";
      }
      runtime.deniedOrigins.clear();

      const turnEl = document.createElement("div");
      turnEl.className = "turn-entry";
      turnEl.innerHTML = `
        <div class="turn-user">You → ${escapeHtml(prompt)}</div>
        <div class="turn-reply"><p class="muted"> Executing published Neuro SAN graph (${escapeHtml(runtime.frontMan)})...</p></div>
      `;
      el("summary-output").appendChild(turnEl);
      el("summary-output").scrollTop = el("summary-output").scrollHeight;

      try {
        const res = await runtime.runAgentTurn(prompt, {
          buyerVault: buyerStore.privateVault,
          onStepProgress: handleStepProgress
        });
        turnEl.querySelector(".turn-reply").innerHTML = renderSimpleMarkdown(res.narrative);
        renderPurchaseReceipt(res.observedQuotes?.purchaseOrder);
        el("run-phase-label").textContent = "Completed";
      } catch (err) {
        el("run-phase-label").textContent = "Halted (Fail-Closed)";
        turnEl.querySelector(".turn-reply").innerHTML = `<p style="color:#fca5a5"><strong>Fail-Closed Stop:</strong> ${escapeHtml(err.message)}</p>`;
      } finally {
        el("summary-output").scrollTop = el("summary-output").scrollHeight;
        runBtn.disabled = false;
        setModeControlsDisabled(false);
        updateModeUi();
      }
      return;
    }

    // Instant Live Demo 模式：每次运行重置议价对比面板，执行真实跨站 HTTP 发现与多轮议价
    byokThreadStarted = false;
    resetQuoteBoards();
    el("summary-output").innerHTML = `<p class="muted">Running browser-native OAW protocol mesh...</p>`;
    runtime.approvedOrigins.clear();
    runtime.deniedOrigins.clear();
    runtime.loadedPeers.clear();

    try {
      const simulateStockFault = Boolean(el("simulate-fault-toggle")?.checked);
      const result = await runtime.runProcurementFlow(
        prompt,
        buyerStore.privateVault,
        handleStepProgress,
        { simulateStockFault }
      );

      if (!result.groundedBundle.negotiated) {
        el("r2-badge").textContent = "Not Needed";
        el("r2-badge").className = "status-pill neutral";
      }

      const b = result.groundedBundle;
      if (el("delta-strip") && b.legacyPlatformTotalUsd) {
        el("delta-legacy").textContent = `$${b.legacyPlatformTotalUsd.toFixed(2)}`;
        el("delta-oaw").textContent = `$${b.finalBudgetEval.totalUsd.toFixed(2)}`;
        el("delta-savings").textContent = `$${b.totalVsLegacySavingsUsd.toFixed(2)} saved`;
        el("delta-co2").textContent = `${b.finalQuotes.swiftbike_local.co2SavedKg} kg CO₂`;
        el("delta-strip").classList.remove("hidden");
      }

      el("summary-output").innerHTML = renderSimpleMarkdown(result.narrative);
      el("run-phase-label").textContent = "Completed";
      renderPurchaseReceipt(b.purchaseOrder);
    } catch (err) {
      el("run-phase-label").textContent = "Halted (Fail-Closed)";
      el("summary-output").innerHTML = `<p style="color:#fca5a5"><strong>Fail-Closed Stop:</strong> ${escapeHtml(err.message)}</p>`;
    } finally {
      runBtn.disabled = false;
      setModeControlsDisabled(false);
      updateModeUi();
    }
  };

  runBtn.addEventListener("click", triggerRun);
  el("prompt-input").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey) {
      ev.preventDefault();
      triggerRun();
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
