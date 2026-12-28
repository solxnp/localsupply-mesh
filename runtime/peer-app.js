/**
 * 独立供应商微站（Peer Microsite）通用交互控制器
 * 让 RoastCraft Studio、GreenBox Works、SwiftBike Local 三个微站均具备独立运行自身声明式 Neuro SAN 网络的能力：
 * - 支持免密钥 Instant Demo 试跑本节点接地报价动作；
 * - 支持 BYOK Live LLM 真实多智能体对话（100% 兼容 Cognizant 官方 Stage 1 页面自动检查器 P1-P6）；
 * - 自动将运行时挂载至 globalThis.__OAW_RUNTIME__，与页面底部的 1 行 <script data-oaw-inspector> 悬浮检查器实时联动。
 */

import { OAWRuntime, BYOK_PROVIDERS, detectProviderFromKey } from "./oaw-runtime.js";

const el = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderMarkdown(md) {
  const lines = String(md || "").split("\n");
  let html = "";
  let inList = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const fmt = escapeHtml(line)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");
    if (line.startsWith("### ")) {
      if (inList) { html += "</ul>"; inList = false; }
      html += `<h3>${fmt.slice(4)}</h3>`;
    } else if (line.startsWith("- ")) {
      if (!inList) { html += "<ul>"; inList = true; }
      html += `<li>${fmt.slice(2)}</li>`;
    } else {
      if (inList) { html += "</ul>"; inList = false; }
      html += `<p>${fmt}</p>`;
    }
  }
  if (inList) html += "</ul>";
  return html;
}

function setVisible(node, visible) {
  if (!node) return;
  if (visible) {
    node.classList.remove("hidden");
    node.removeAttribute("hidden");
  } else {
    node.classList.add("hidden");
    node.setAttribute("hidden", "");
  }
}

export async function bootPeerMicrosite(registerActionsFn) {
  const runtime = new OAWRuntime({
    siteBaseUrl: new URL("./", window.location.href).href,
    mode: "demo",
    onActionConfirm: async (req) =>
      new Promise((resolve) => {
        const modal = el("consent-modal");
        el("consent-title").textContent = `Approve "${req.action}" on ${req.ownerNetwork}?`;
        el("consent-body").innerHTML = `
          <p>This peer action is declared <code>effect: "irreversible"</code>. Review arguments before confirming:</p>
          <pre class="peer-pre">${escapeHtml(JSON.stringify(req.arguments || {}, null, 2))}</pre>
        `;
        setVisible(modal, true);
        const finish = (approved) => {
          setVisible(modal, false);
          el("consent-approve-btn").onclick = null;
          el("consent-deny-btn").onclick = null;
          document.removeEventListener("keydown", onEsc);
          resolve({ approved });
        };
        const onEsc = (ev) => {
          if (ev.key === "Escape") {
            ev.preventDefault();
            finish(false);
          }
        };
        document.addEventListener("keydown", onEsc);
        el("consent-approve-btn").onclick = () => finish(true);
        el("consent-deny-btn").onclick = () => finish(false);
      })
  });

  globalThis.__OAW_RUNTIME__ = runtime;
  const booted = await runtime.boot(registerActionsFn);

  if (el("manifest-preview")) {
    el("manifest-preview").textContent = JSON.stringify(booted.manifest, null, 2);
  }

  if (runtime.byok.apiKey) {
    runtime.setMode("byok");
  }

  const updateUi = () => {
    const isByok = runtime.mode === "byok" && Boolean(runtime.byok.apiKey);
    el("peer-mode-label").textContent = isByok
      ? `Mode: BYOK Live LLM (${runtime.byok.provider} · ${runtime.byok.model})`
      : "Mode: Instant Grounded Demo (0 API key needed)";
    el("peer-send-btn").textContent = isByok ? "Send to Peer Agent →" : "Run Grounded Quote →";
  };

  const openByok = () => {
    el("byok-provider").value = runtime.byok.provider || "openai";
    el("byok-base-url").value = runtime.byok.baseUrl || BYOK_PROVIDERS.openai.baseUrl;
    el("byok-model").value = runtime.byok.model || BYOK_PROVIDERS.openai.defaultModel;
    el("byok-key").value = runtime.byok.apiKey || "";
    setVisible(el("byok-modal"), true);
  };

  el("open-byok-btn")?.addEventListener("click", openByok);
  el("close-byok-btn")?.addEventListener("click", () => setVisible(el("byok-modal"), false));

  el("byok-provider")?.addEventListener("change", (e) => {
    const p = BYOK_PROVIDERS[e.target.value];
    if (p) {
      el("byok-base-url").value = p.baseUrl;
      el("byok-model").value = p.defaultModel;
    }
  });

  el("byok-key")?.addEventListener("input", (e) => {
    const matched = detectProviderFromKey(e.target.value);
    if (matched && el("byok-provider").value !== "custom") {
      el("byok-provider").value = matched.id;
      el("byok-base-url").value = matched.baseUrl;
      el("byok-model").value = matched.defaultModel;
    }
  });

  el("save-byok-btn")?.addEventListener("click", () => {
    const key = el("byok-key").value.trim();
    const matched = detectProviderFromKey(key);
    let provider = el("byok-provider").value;
    let baseUrl = el("byok-base-url").value;
    let model = el("byok-model").value;
    if (matched && provider !== "custom" && provider !== matched.id) {
      provider = matched.id;
      baseUrl = matched.baseUrl;
      model = matched.defaultModel;
    }
    runtime.saveByokProfile({ provider, baseUrl, model, apiKey: key });
    runtime.setMode(runtime.byok.apiKey ? "byok" : "demo");
    setVisible(el("byok-modal"), false);
    updateUi();
  });

  el("delete-byok-btn")?.addEventListener("click", () => {
    runtime.deleteByokProfile();
    el("byok-key").value = "";
    setVisible(el("byok-modal"), false);
    updateUi();
  });

  document.querySelectorAll("[data-sample]").forEach((btn) => {
    btn.addEventListener("click", () => {
      el("peer-input").value = btn.dataset.sample;
    });
  });

  let hasOutput = false;
  const runTurn = async () => {
    if (runtime.isFlowRunning) return;
    const isByok = runtime.mode === "byok" && Boolean(runtime.byok.apiKey);
    const inputEl = el("peer-input");
    const prompt = inputEl.value.trim();
    if (!prompt) return;

    const btn = el("peer-send-btn");
    btn.disabled = true;
    const outBox = el("peer-output");
    if (!hasOutput) {
      hasOutput = true;
      outBox.innerHTML = "";
    }
    if (isByok) {
      inputEl.value = "";
    }

    const entry = document.createElement("div");
    entry.className = "peer-turn";
    entry.innerHTML = `<div class="peer-q">Inquiry → ${escapeHtml(prompt)}</div><div class="peer-a">Running ${escapeHtml(runtime.frontMan)}...</div>`;
    outBox.appendChild(entry);

    try {
      const sampleVault = {
        delivery_address: "742 Evergreen Terrace, Suite 2B, Portland, OR 97205",
        recipient_phone: "+1-503-555-0194",
        delivery_window: "Thursday 14:00-17:00"
      };
      const res = isByok
        ? await runtime.runAgentTurn(prompt, { buyerVault: sampleVault })
        : await runtime.runLocalPeerDemo(prompt);
      entry.querySelector(".peer-a").innerHTML = renderMarkdown(res.narrative);
    } catch (err) {
      entry.querySelector(".peer-a").innerHTML = `<p style="color:#fca5a5"><strong>Error:</strong> ${escapeHtml(err.message)}</p>`;
    } finally {
      btn.disabled = false;
      updateUi();
    }
  };

  el("peer-send-btn")?.addEventListener("click", runTurn);
  el("peer-input")?.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey) {
      ev.preventDefault();
      runTurn();
    }
  });

  updateUi();
}
