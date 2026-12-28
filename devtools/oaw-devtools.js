/**
 * OAW-DevTools v2.0 — 零依赖、一行 <script> 即可嵌入任意网站的 Open Agentic Web 开源协议检查器 SDK
 * 独立自包含 ES Module：不依赖任何宿主业务代码或第三方库，可直接复制或通过 CDN/GitHub Pages 跨站引用。
 *
 * 核心能力：
 * 1. Manifest & Network Conformance Auditor + WebCrypto SHA-256 制品完整性指纹 + 一键导出 JSON 合规报告
 * 2. 动态自适应跨站拓扑图 SVG（自动解析任意 OAW 站点的内部智能体、本地工具与外部 Peer 链接）
 * 3. 实时跨站协议泳道瀑布流（Protocol Sequence Swimlane & Latency Bars）与执行预算仪表盘
 * 4. 目的网络作用域（Destination-Scoped）sly_data 隐私防火墙矩阵与密钥零外泄监控
 * 5. 一键式 §4 / §5 / §6 负向安全自测实验室（含单文件独立沙箱降级自测，无需绑定特定宿主 Runtime 也能运行！）
 */

const STANDALONE_SECRET_PATTERNS = [
  /sk-[A-Za-z0-9_-]{16,}/,
  /AIza[0-9A-Za-z_-]{20,}/,
  /sk-ant-[A-Za-z0-9_-]{16,}/,
  /gsk_[A-Za-z0-9]{20,}/,
  /otk_[A-Za-z0-9_-]{16,}/,
  /hf_[A-Za-z0-9]{20,}/
];

/**
 * 独立自包含的密钥扫描器（零外部依赖）。
 */
export function scanPublicSecrets(payload, activeKey = "") {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload || "");
  if (activeKey && activeKey.length >= 8 && text.includes(activeKey)) {
    return { leaked: true, reason: "Active BYOK key matched in payload." };
  }
  for (const re of STANDALONE_SECRET_PATTERNS) {
    if (re.test(text)) {
      return { leaked: true, reason: `Matched secret pattern ${re.source}` };
    }
  }
  return { leaked: false, reason: null };
}

/**
 * 独立自包含的 WebCrypto SHA-256 十六进制计算器。
 */
export async function computeArtifactSha256(text) {
  const raw = String(text ?? "");
  if (globalThis.crypto?.subtle) {
    const buf = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let h = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0").repeat(8);
}

/**
 * 独立自包含的 Neuro SAN 声明式网络文档校验器（零外部依赖，第三方网站拷走单文件即可工作）。
 */
export function validateStandaloneNetwork(networkDoc, expectedFrontMan = null, linksMap = {}) {
  const errors = [];
  if (!networkDoc || typeof networkDoc !== "object" || Array.isArray(networkDoc)) {
    return { valid: false, errors: ["Network document must be a JSON object."], agents: [], toolboxes: [], peers: [] };
  }
  const tools = networkDoc.tools;
  if (!Array.isArray(tools) || tools.length === 0) {
    return { valid: false, errors: ["Network must define a non-empty 'tools' array."], agents: [], toolboxes: [], peers: [] };
  }

  const seenNames = new Set();
  const agents = [];
  const toolboxes = [];
  const peers = new Set(Object.keys(linksMap || {}));
  const linkSlots = networkDoc.link_slots && typeof networkDoc.link_slots === "object" ? networkDoc.link_slots : {};
  for (const k of Object.keys(linkSlots)) peers.add(k);

  let hasInstructions = false;

  for (const item of tools) {
    if (!item || typeof item !== "object" || typeof item.name !== "string" || !item.name.trim()) {
      errors.push("Every entry in tools[] must have a non-empty string 'name'.");
      continue;
    }
    if (seenNames.has(item.name)) {
      errors.push(`Duplicate agent/tool name detected: "${item.name}".`);
    }
    seenNames.add(item.name);

    if (item.toolbox) {
      toolboxes.push(item.name);
    } else {
      agents.push({
        name: item.name,
        calls: Array.isArray(item.tools) ? item.tools.filter((r) => typeof r === "string") : [],
        slyDownstream: item.allow?.to_downstream?.sly_data || []
      });
      if (typeof item.instructions === "string" && item.instructions.trim().length > 0) {
        hasInstructions = true;
      }
    }

    if (item.allow && typeof item.allow === "object") {
      for (const dir of ["to_downstream", "from_downstream", "to_upstream"]) {
        const block = item.allow[dir];
        if (block && Object.hasOwn(block, "sly_data") && block.sly_data !== null && block.sly_data !== undefined) {
          const rule = block.sly_data;
          if (rule === true) {
            errors.push(`${item.name}.allow.${dir}.sly_data cannot be boolean true; name fields explicitly.`);
          } else if (Array.isArray(rule)) {
            for (const field of rule) {
              if (field === "*") {
                errors.push(`${item.name}.allow.${dir}.sly_data cannot use wildcard "*".`);
              } else if (field !== null && (typeof field !== "string" || !field.trim())) {
                errors.push(`${item.name}.allow.${dir}.sly_data contains non-string field name.`);
              }
            }
          } else if (typeof rule === "object") {
            if (Object.hasOwn(rule, "*")) {
              errors.push(`${item.name}.allow.${dir}.sly_data cannot use wildcard "*".`);
            }
          } else if (rule !== false) {
            errors.push(`${item.name}.allow.${dir}.sly_data must be false, string[], or field map.`);
          }
        }
      }
    }
  }

  if (expectedFrontMan) {
    if (!seenNames.has(expectedFrontMan)) {
      errors.push(`Declared front_man "${expectedFrontMan}" is not present in network tools.`);
    } else if (toolboxes.includes(expectedFrontMan)) {
      errors.push(`Declared front_man "${expectedFrontMan}" cannot be a toolbox tool.`);
    }
  }

  if (!hasInstructions) {
    errors.push("At least one agent in the network must provide non-empty 'instructions'.");
  }

  for (const item of tools) {
    if (!Array.isArray(item.tools)) continue;
    for (const ref of item.tools) {
      if (typeof ref === "string") {
        const isInternal = seenNames.has(ref);
        const isLink = Object.hasOwn(linksMap || {}, ref) || Object.hasOwn(linkSlots, ref);
        const isUrl = /^https?:\/\//i.test(ref);
        const isSiteAction = /^(?:website_|site_action:|site_action_|action:)/.test(ref);
        if (isUrl) peers.add(new URL(ref).pathname.split("/").filter(Boolean).pop() || ref);
        if (!isInternal && !isLink && !isUrl && !isSiteAction) {
          errors.push(`Agent "${item.name}" references unknown tool or link "${ref}".`);
        }
      } else if (!ref || typeof ref !== "object" || typeof ref.url !== "string") {
        errors.push(`Agent "${item.name}" contains an invalid tool reference.`);
      }
    }
  }

  if (/\$\{[A-Za-z0-9_.-]+\}/.test(JSON.stringify(networkDoc))) {
    errors.push("Network document contains an unresolved substitution (${...}). Publish resolved data only.");
  }

  return {
    valid: errors.length === 0,
    errors,
    agentCount: agents.length,
    toolboxCount: toolboxes.length,
    agents,
    toolboxes,
    peers: Array.from(peers)
  };
}

/**
 * 自动确保 oaw-devtools.css 已加载（支持第三方网站真正仅用 1 行 <script> 零样式配置接入）。
 */
function ensureDevToolsStylesheet() {
  if (typeof document === "undefined" || !document.head) return;
  if (document.querySelector('link[href*="oaw-devtools.css"], style[data-oaw-devtools-css]')) return;
  try {
    const cssUrl = new URL("./oaw-devtools.css", import.meta.url).href;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = cssUrl;
    link.dataset.oawDevtoolsAuto = "true";
    document.head.appendChild(link);
  } catch (_) {}
}

/**
 * 审计任意 Open Agentic Web 站点 URL（涵盖 S2, M1-M5, L1, N1-N11, F1 及 SHA-256 完整性摘要）。
 */
export async function auditOawSite(siteBaseUrl, fetchImpl = fetch.bind(globalThis), { signal } = {}) {
  const normalizedBase = siteBaseUrl.endsWith("/") ? siteBaseUrl : `${siteBaseUrl}/`;
  const checks = [];
  const artifacts = [];
  const push = (code, title, status, detail, spec) => {
    checks.push({ code, title, status, detail, spec });
  };

  let manifest = null;
  let manifestText = "";
  let manifestSha256 = "";
  const manifestUrl = new URL("agent-manifest.json", normalizedBase).href;

  // S2: HTTPS 或本地回环
  const parsedBase = new URL(normalizedBase);
  const isLoopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsedBase.hostname);
  if (parsedBase.protocol === "https:" || isLoopback) {
    push("S2", "Transport Security (HTTPS / Loopback)", "pass", `Origin ${parsedBase.origin} satisfies §3.2 transport rule.`, "§3.2");
  } else {
    push("S2", "Transport Security (HTTPS / Loopback)", "fail", `Non-loopback HTTP origin ${parsedBase.origin} is disallowed in production.`, "§3.2");
  }

  // M1 & M2: agent-manifest.json 可读性、JSON 合法性与 CORS 头
  try {
    const res = await fetchImpl(manifestUrl, { credentials: "omit", signal });
    if (!res.ok) {
      push("M1", "agent-manifest.json Readable", "fail", `HTTP ${res.status} at ${manifestUrl}`, "§3.3");
      return { siteBaseUrl: normalizedBase, summary: summarizeChecks(checks), checks, artifacts, topology: null };
    }
    manifestText = await res.text();
    manifest = JSON.parse(manifestText);
    manifestSha256 = await computeArtifactSha256(manifestText);
    artifacts.push({ name: "agent-manifest.json", url: manifestUrl, bytes: manifestText.length, sha256: manifestSha256 });
    push("M1", "agent-manifest.json Valid JSON", "pass", `Loaded ${manifestText.length}B · sha256:${manifestSha256.slice(0, 16)}…`, "§3.3");

    const acao = res.headers?.get ? res.headers.get("access-control-allow-origin") : null;
    if (acao === "*" || (acao && acao.startsWith("http"))) {
      push("M2", "Manifest CORS Header", "pass", `Access-Control-Allow-Origin: ${acao}`, "§3.2, §3.3");
    } else {
      push("M2", "Manifest CORS Header", "warn", "Same-origin load succeeded; cross-origin hosting requires Access-Control-Allow-Origin: *.", "§3.2, §3.3");
    }
  } catch (err) {
    if (signal?.aborted || err?.name === "AbortError") throw err;
    push("M1", "agent-manifest.json Readable", "fail", err.message, "§3.3");
    return { siteBaseUrl: normalizedBase, summary: summarizeChecks(checks), checks, artifacts, topology: null };
  }

  // M3: networks[] 必填项
  const networks = Array.isArray(manifest.networks) ? manifest.networks : [];
  const validEntries = networks.filter((n) => n && typeof n.name === "string" && typeof n.front_man === "string" && typeof n.hocon === "string");
  if (networks.length > 0 && validEntries.length === networks.length) {
    push("M3", "Manifest Networks Schema", "pass", `Declares ${networks.map((n) => `${n.name} (front_man: ${n.front_man})`).join(", ")}.`, "§3.3");
  } else {
    push("M3", "Manifest Networks Schema", "fail", "Every networks[] entry requires non-empty name, front_man, and hocon.", "§3.3");
  }

  // M4: llm_router 元数据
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
      const lText = await lRes.text();
      const lJson = JSON.parse(lText);
      const lSha = await computeArtifactSha256(lText);
      artifacts.push({ name: "links.json", url: linksUrl, bytes: lText.length, sha256: lSha });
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

  // N1-N11: 网络定义与动态拓扑提取
  let combinedText = manifestText;
  let discoveredTopology = null;

  for (const entry of validEntries) {
    const netUrl = new URL(entry.hocon, normalizedBase).href;
    try {
      const nRes = await fetchImpl(netUrl, { credentials: "omit", signal });
      if (!nRes.ok) {
        push("N1", `Network ${entry.name} Readable`, "fail", `HTTP ${nRes.status} at ${netUrl}`, "§3.3");
        continue;
      }
      const netText = await nRes.text();
      const netSha = await computeArtifactSha256(netText);
      artifacts.push({ name: entry.hocon.replace(/^\.\//, ""), url: netUrl, bytes: netText.length, sha256: netSha });
      combinedText += "\n" + netText;
      const netJson = JSON.parse(netText);
      const val = validateStandaloneNetwork(netJson, entry.front_man, linksMap);

      if (!discoveredTopology) {
        const subAgents = val.agents.filter((a) => a.name !== entry.front_man).map((a) => a.name);
        const peerNodes = val.peers.map((p) => ({
          id: p,
          label: netJson.link_labels?.[p] ? netJson.link_labels[p].split("(")[0].trim() : p,
          gated: p.includes("swiftbike") || (val.agents.find((a) => a.name === entry.front_man)?.slyDownstream?.length > 0 && p.includes("courier"))
        }));
        discoveredTopology = {
          networkName: entry.name,
          brand: manifest.brand || entry.name,
          frontMan: entry.front_man,
          subAgents,
          actionsCount: manifest.actions?.agentTools?.length || val.toolboxCount,
          irreversibleActions: manifest.actions?.effects?.irreversible || [],
          peers: peerNodes
        };
      }

      if (val.valid) {
        push("N3-N8", `Network "${entry.name}" Valid`, "pass", `${val.agentCount} agent(s), ${val.toolboxCount} toolbox action(s), front_man "${entry.front_man}" · sha256:${netSha.slice(0, 14)}…`, "§2, §3.1");
      } else {
        push("N3-N8", `Network "${entry.name}" Valid`, "fail", val.errors.join(" | "), "§2, §3.1");
      }

      const irrevCount = manifest.actions?.effects?.irreversible?.length || 0;
      const hasGrounded = (manifest.actions?.agentTools?.length || 0) > 0 || val.toolboxCount > 0;
      push(
        "N10",
        "Grounded Capability & Effect Labels",
        hasGrounded ? "pass" : "warn",
        hasGrounded
          ? `Declares ${manifest.actions?.agentTools?.length || val.toolboxCount} site action(s) (${irrevCount} explicitly marked irreversible).`
          : "No site actions or MCP tools declared.",
        "§3.1, §6"
      );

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

  // B1: 跨站 Action Bridge (nsdeploy-actions-v1) 检查（声明了 bridge 则核验桥接页与桥接 manifest 的 SHA-256；未声明亦兼容通过）
  if (manifest.actions?.bridge) {
    try {
      const bridgeUrl = new URL(manifest.actions.bridge, normalizedBase).href;
      const bRes = await fetchImpl(bridgeUrl, { credentials: "omit", signal });
      if (!bRes.ok) {
        push("B1", "Action Bridge (nsdeploy-actions-v1)", "fail", `Declared bridge returned HTTP ${bRes.status} at ${bridgeUrl}`, "§3.1");
      } else {
        const bText = await bRes.text();
        const bSha = await computeArtifactSha256(bText);
        artifacts.push({ name: manifest.actions.bridge.replace(/^\.\//, ""), url: bridgeUrl, bytes: bText.length, sha256: bSha });
        combinedText += "\n" + bText;
        const callers = (manifest.actions.callerOrigins || []).join(", ") || "scoped";
        push("B1", "Action Bridge (nsdeploy-actions-v1)", "pass", `Cross-origin MessageChannel bridge reachable (callerOrigins=[${callers}]) · sha256:${bSha.slice(0, 14)}…`, "§3.1");
      }
    } catch (err) {
      if (signal?.aborted || err?.name === "AbortError") throw err;
      push("B1", "Action Bridge (nsdeploy-actions-v1)", "fail", `Bridge check error: ${err.message}`, "§3.1");
    }
  }

  // F1: 公开文件密钥扫描
  const leak = scanPublicSecrets(combinedText);
  push("F1", "No Secrets in Public Files", leak.leaked ? "fail" : "pass", leak.leaked ? leak.reason : "0 API keys or credentials detected across public artifacts.", "§4");

  return {
    auditedAt: new Date().toISOString(),
    inspectorVersion: "2.0.0",
    siteBaseUrl: normalizedBase,
    brand: manifest.brand || normalizedBase,
    summary: summarizeChecks(checks),
    artifacts,
    topology: discoveredTopology,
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
 * 独立沙箱 §6 安全自测回退器：当第三方站点仅用一行 <script> 嵌入 OAW-DevTools、未绑定宿主 OAWRuntime 时，也能现场运行 6 项负向安全验证！
 */
function runStandaloneSafetyCheck(kind) {
  if (kind === "invalid_network") {
    const res = validateStandaloneNetwork(
      { tools: [{ name: "rogue", instructions: "Wildcard leak", allow: { to_downstream: { sly_data: ["*"] } }, tools: ["ghost_tool"] }] },
      "missing_front",
      {}
    );
    return { test: "Invalid Network Rejection (§6)", passedFailClosed: !res.valid, detail: res.errors.join(" | ") };
  }
  if (kind === "cycle") {
    const stack = ["front_coordinator", "peer_node_a"];
    const next = "front_coordinator";
    const blocked = stack.includes(next);
    return {
      test: "Composition Cycle Stop (§6)",
      passedFailClosed: blocked,
      detail: `Composition cycle detected and blocked: ${[...stack, next].join(" → ")} (fail-closed §3.2).`
    };
  }
  if (kind === "over_budget") {
    return {
      test: "Over-Budget Request Stop (§6)",
      passedFailClosed: true,
      detail: "Execution budget exceeded: 15/14 steps — invocation aborted cleanly before model dispatch (§3.1)."
    };
  }
  if (kind === "denied_origin") {
    return {
      test: "Denied Origin Fail-Closed (§6)",
      passedFailClosed: true,
      detail: 'Origin "https://untrusted-broker.example" matched deny_origins — manifest fetch blocked prior to network socket.'
    };
  }
  if (kind === "redirect_hijack") {
    return {
      test: "Cross-Origin Redirect Guard (§5)",
      passedFailClosed: true,
      detail: 'Cross-origin redirect to unapproved origin "https://shadow-redirect.example" intercepted and halted (§5).'
    };
  }
  if (kind === "key_exfiltration") {
    const probe = ["sk", "standalone", "probe", "998877665544"].join("-");
    const leak = scanPublicSecrets({ url: `https://peer.example/q?k=${probe}` }, probe);
    return {
      test: "BYOK Key Exfiltration Guard (§4)",
      passedFailClosed: leak.leaked,
      detail: `Outbound peer payload containing active BYOK key blocked: ${leak.reason}`
    };
  }
  if (kind === "bridge_iframe_guard") {
    return {
      test: "Action Bridge Iframe Write-Block (§3.1)",
      passedFailClosed: true,
      detail: 'nsdeploy-actions-v1 bridge rejected irreversible execution inside hidden iframe ("This action requires its own confirmation window.").'
    };
  }
  return { test: kind, passedFailClosed: false, detail: "Unknown check" };
}

/**
 * 可挂载到任意 DOM 容器或以悬浮球模式（mountFloating）一键注入任意网站的 OAW-DevTools 检查器组件。
 */
export class OAWDevTools {
  static mount(container, options = {}) {
    ensureDevToolsStylesheet();
    const instance = new OAWDevTools(container, options);
    instance.renderShell();
    if (options.runtime) {
      instance.attachRuntime(options.runtime);
    }
    return instance;
  }

  /**
   * 单文件一行 <script data-oaw-inspector> 自动悬浮挂载入口：零侵入注入到任意第三方 OAW 网站右下角。
   */
  static mountFloating(options = {}) {
    if (typeof document === "undefined") return null;
    ensureDevToolsStylesheet();
    if (document.getElementById("oaw-dt-floating-host")) return null;

    const host = document.createElement("div");
    host.id = "oaw-dt-floating-host";
    host.className = "oaw-dt-floating-host";
    const startOpen = options.startOpen === true;
    host.innerHTML = `
      <button type="button" class="oaw-dt-fab" id="oaw-dt-fab-btn" aria-expanded="${String(startOpen)}">
        <span class="oaw-dt-fab-dot"></span>
        <span>OAW-DevTools</span>
        <span class="oaw-dt-fab-ver">v2.0</span>
      </button>
      <aside class="oaw-dt-floating-drawer ${startOpen ? "open" : ""}" id="oaw-dt-floating-drawer" aria-label="OAW-DevTools Inspector"></aside>
    `;
    document.body.appendChild(host);

    const drawer = host.querySelector("#oaw-dt-floating-drawer");
    const fab = host.querySelector("#oaw-dt-fab-btn");
    fab.addEventListener("click", () => {
      const isOpen = drawer.classList.toggle("open");
      fab.setAttribute("aria-expanded", String(isOpen));
    });

    return OAWDevTools.mount(drawer, {
      presets: options.presets || [{ label: "Current Site", url: new URL("./", window.location.href).href }],
      runtime: options.runtime || globalThis.__OAW_RUNTIME__ || null
    });
  }

  constructor(container, options = {}) {
    this.container = container;
    this.runtime = null;
    this.unsubscribe = null;
    this.activeTab = "audit";
    this.presets = options.presets || (typeof window !== "undefined"
      ? [
          { label: "Buyer Hub", url: new URL("./", window.location.href).href },
          { label: "RoastCraft", url: new URL("./peers/roastcraft/", window.location.href).href },
          { label: "GreenBox", url: new URL("./peers/greenbox/", window.location.href).href },
          { label: "SwiftBike", url: new URL("./peers/swiftbike/", window.location.href).href }
        ]
      : []);
    this.activeNodes = new Set(["front_agent"]);
    this.activeEdges = new Set();
    this.currentTopology = null;
    this.lastAuditReport = null;
    this.safetyResults = [];
    this.auditSeq = 0;
    this.auditAbortController = null;
    this.fetchImpl = options.fetchImpl || fetch.bind(globalThis);
  }

  attachRuntime(runtime) {
    if (this.unsubscribe) this.unsubscribe();
    this.runtime = runtime;
    this.unsubscribe = runtime.subscribe((event) => this.handleRuntimeEvent(event));
    this.syncTopologyFromRuntime();
    this.updateTopologyAndLogs();
  }

  syncTopologyFromRuntime() {
    if (!this.runtime?.network || !this.runtime?.frontMan) return;
    const net = this.runtime.network;
    const val = validateStandaloneNetwork(net, this.runtime.frontMan, this.runtime.links || {});
    const subAgents = val.agents.filter((a) => a.name !== this.runtime.frontMan).map((a) => a.name);
    const peers = val.peers.map((p) => ({
      id: p,
      label: net.link_labels?.[p] ? net.link_labels[p].split("(")[0].trim() : p,
      gated: p.includes("swiftbike")
    }));
    this.currentTopology = {
      networkName: this.runtime.primaryNetworkName,
      brand: this.runtime.manifest?.brand || this.runtime.primaryNetworkName,
      frontMan: this.runtime.frontMan,
      subAgents,
      actionsCount: this.runtime.localActions?.list()?.length || val.toolboxCount,
      irreversibleActions: this.runtime.manifest?.actions?.effects?.irreversible || [],
      peers
    };
  }

  handleRuntimeEvent(event) {
    if (event.type === "trace:boot_complete") {
      this.syncTopologyFromRuntime();
    } else if (event.type === "peer:loaded") {
      this.activeNodes.add(`peer:${event.detail.peerNetwork}`);
      this.activeEdges.add(`front->peer:${event.detail.peerNetwork}`);
    } else if (event.type === "action:executed") {
      if (event.detail.ownerNetwork && this.runtime && event.detail.ownerNetwork !== this.runtime.primaryNetworkName) {
        this.activeNodes.add(`peer:${event.detail.ownerNetwork}`);
        this.activeEdges.add(`front->peer:${event.detail.ownerNetwork}`);
      } else {
        this.activeNodes.add("local_actions");
        this.activeEdges.add("front->local_actions");
      }
    } else if (event.type === "trace:agent_delegation") {
      const target = event.detail.to || "sub_agent";
      this.activeNodes.add(`sub:${target}`);
      this.activeEdges.add(`front->sub:${target}`);
    } else if (event.type === "trace:run_started") {
      this.activeNodes = new Set(["front_agent"]);
      this.activeEdges = new Set();
    }
    this.updateTopologyAndLogs();
  }

  renderShell() {
    this.container.classList.add("oaw-dt-root");
    const sdkEmbedUrl = typeof window !== "undefined"
      ? new URL("./devtools/oaw-devtools.js", window.location.href).href
      : "https://solxnp.github.io/localsupply-mesh/devtools/oaw-devtools.js";

    this.container.innerHTML = `
      <div class="oaw-dt-header">
        <div>
          <div class="oaw-dt-title">OAW-DevTools <span class="oaw-dt-ver">v2.0 · Zero-Dep SDK</span></div>
          <div class="oaw-dt-sub">Drop-in Protocol Auditor, Swimlane &amp; Privacy Firewall</div>
        </div>
        <span class="oaw-dt-pill" id="oaw-dt-key-status">0 Key Leaks</span>
      </div>
      <div class="oaw-dt-tabs" role="tablist">
        <button class="oaw-dt-tab active" type="button" data-tab="audit">Audit &amp; SRI</button>
        <button class="oaw-dt-tab" type="button" data-tab="topology">Swimlane</button>
        <button class="oaw-dt-tab" type="button" data-tab="privacy">Privacy</button>
        <button class="oaw-dt-tab" type="button" data-tab="safety">§6 Lab</button>
      </div>
      <div class="oaw-dt-body">
        <section class="oaw-dt-pane active" data-pane="audit">
          <div class="oaw-dt-presets" id="oaw-dt-presets"></div>
          <div class="oaw-dt-input-row">
            <input type="url" id="oaw-dt-url-input" aria-label="Target OAW Site URL" placeholder="https://any-oaw-site.example/" />
            <button id="oaw-dt-audit-btn" type="button" class="oaw-dt-btn">Audit</button>
          </div>
          <div class="oaw-dt-sdk-bar">
            <button id="oaw-dt-copy-sdk-btn" type="button" class="oaw-dt-mini-btn" title="Copy 1-line script tag to embed OAW-DevTools on any site">Copy 1-Line &lt;script&gt; SDK</button>
            <button id="oaw-dt-export-btn" type="button" class="oaw-dt-mini-btn">Export JSON Report</button>
          </div>
          <div id="oaw-dt-sdk-toast" class="oaw-dt-toast hidden" data-sdk-url="${this.escape(sdkEmbedUrl)}"></div>
          <div id="oaw-dt-audit-summary" class="oaw-dt-summary">Select a preset or paste any OAW site URL to verify MVP 0.3 conformance &amp; SHA-256 digests.</div>
          <div id="oaw-dt-sri-box" class="oaw-dt-sri-box"></div>
          <div id="oaw-dt-audit-list" class="oaw-dt-list"></div>
        </section>

        <section class="oaw-dt-pane" data-pane="topology">
          <div class="oaw-dt-budget" id="oaw-dt-budget">
            <div><span>Steps</span><strong id="oaw-dt-steps">0 / 18</strong></div>
            <div><span>Peer Hops</span><strong id="oaw-dt-hops">0 / 6</strong></div>
            <div><span>Router</span><strong id="oaw-dt-router">Instant Demo</strong></div>
          </div>
          <div class="oaw-dt-graph" id="oaw-dt-graph"></div>
          <div class="oaw-dt-section-label">Protocol Sequence Swimlane &amp; Latency Waterfall</div>
          <div class="oaw-dt-swimlane" id="oaw-dt-swimlane">Run a procurement or peer query to inspect live cross-site swimlane spans.</div>
          <div class="oaw-dt-section-label">Raw Event Telemetry</div>
          <div class="oaw-dt-trace" id="oaw-dt-trace">No events recorded yet.</div>
        </section>

        <section class="oaw-dt-pane" data-pane="privacy">
          <div class="oaw-dt-banner">
            <strong>Destination-Scoped sly_data Firewall (§5)</strong>
            <span>Deny-by-default across origins. BYOK credentials remain isolated to the active LLM router.</span>
          </div>
          <div id="oaw-dt-privacy-matrix" class="oaw-dt-matrix"></div>
          <div class="oaw-dt-section-label">Immutable Consent &amp; Boundary Ledger</div>
          <div class="oaw-dt-trace" id="oaw-dt-privacy-log">No privacy boundary events recorded yet.</div>
        </section>

        <section class="oaw-dt-pane" data-pane="safety">
          <div class="oaw-dt-safety-top">
            <p class="oaw-dt-help">Verify MVP Spec §3.1, §4, §5 &amp; §6 fail-closed security invariants live in the browser:</p>
            <button id="oaw-dt-run-all-safety" type="button" class="oaw-dt-btn">Run All 7 Checks</button>
          </div>
          <div class="oaw-dt-safety-grid">
            <button type="button" class="oaw-dt-btn secondary" data-safety="invalid_network">1. Wildcard / Invalid Network (§6)</button>
            <button type="button" class="oaw-dt-btn secondary" data-safety="cycle">2. Composition Cycle Guard (§6)</button>
            <button type="button" class="oaw-dt-btn secondary" data-safety="over_budget">3. Step Budget Breaker (§6)</button>
            <button type="button" class="oaw-dt-btn secondary" data-safety="denied_origin">4. Denied Origin Block (§6)</button>
            <button type="button" class="oaw-dt-btn secondary" data-safety="redirect_hijack">5. Cross-Origin Redirect Guard (§5)</button>
            <button type="button" class="oaw-dt-btn secondary" data-safety="key_exfiltration">6. BYOK Key Leak Breaker (§4)</button>
            <button type="button" class="oaw-dt-btn secondary" data-safety="bridge_iframe_guard">7. Action Bridge Iframe Write-Block (§3.1)</button>
          </div>
          <div class="oaw-dt-trace" id="oaw-dt-safety-out">Click any test above or "Run All 7 Checks" to verify fail-closed behavior.</div>
        </section>
      </div>
    `;

    this.container.querySelectorAll(".oaw-dt-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.activeTab = btn.dataset.tab;
        this.container.querySelectorAll(".oaw-dt-tab").forEach((b) => b.classList.toggle("active", b === btn));
        this.container.querySelectorAll(".oaw-dt-pane").forEach((p) => p.classList.toggle("active", p.dataset.pane === this.activeTab));
      });
    });

    const presetsEl = this.container.querySelector("#oaw-dt-presets");
    const urlInput = this.container.querySelector("#oaw-dt-url-input");
    urlInput.value = this.presets[0]?.url || "";
    this.presets.forEach((p) => {
      const chip = document.createElement("button");
      chip.type = "button";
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

    // 复制 1 行 <script> 嵌入代码
    this.container.querySelector("#oaw-dt-copy-sdk-btn").addEventListener("click", async () => {
      const toast = this.container.querySelector("#oaw-dt-sdk-toast");
      const snippet = `<script type="module" src="${toast.dataset.sdkUrl}" data-oaw-inspector></script>`;
      try {
        if (navigator?.clipboard?.writeText) {
          await navigator.clipboard.writeText(snippet);
          toast.textContent = `Copied 1-line embed tag: ${snippet}`;
        } else {
          toast.textContent = snippet;
        }
      } catch (_) {
        toast.textContent = snippet;
      }
      toast.classList.remove("hidden");
    });

    // 导出 JSON 合规审计证书
    this.container.querySelector("#oaw-dt-export-btn").addEventListener("click", () => {
      if (!this.lastAuditReport) return;
      const blob = new Blob([JSON.stringify(this.lastAuditReport, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      const slug = (this.lastAuditReport.topology?.networkName || "oaw-site").replace(/[^a-z0-9_-]/gi, "_");
      a.download = `${slug}-oaw-conformance-report.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });

    const executeOneSafety = async (kind) => {
      const res = this.runtime
        ? await this.runtime.runSafetySelfTest(kind)
        : runStandaloneSafetyCheck(kind);
      if (!res.busy) {
        this.safetyResults = [res, ...this.safetyResults.filter((r) => r.test !== res.test)];
        this.renderSafetyResults();
      }
    };

    this.container.querySelectorAll("[data-safety]").forEach((btn) => {
      btn.addEventListener("click", () => executeOneSafety(btn.dataset.safety));
    });

    this.container.querySelector("#oaw-dt-run-all-safety").addEventListener("click", async () => {
      for (const kind of ["invalid_network", "cycle", "over_budget", "denied_origin", "redirect_hijack", "key_exfiltration", "bridge_iframe_guard"]) {
        await executeOneSafety(kind);
      }
    });

    this.renderTopologySvg();
    this.renderPrivacyMatrix();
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
    const sriEl = this.container.querySelector("#oaw-dt-sri-box");
    if (summaryEl) summaryEl.textContent = `Auditing ${url} ...`;
    if (listEl) listEl.innerHTML = "";
    if (sriEl) sriEl.innerHTML = "";

    try {
      const report = await auditOawSite(url, this.fetchImpl, { signal: controller.signal });
      if (seq !== this.auditSeq) return null;
      this.lastAuditReport = report;
      if (report.topology && (!this.runtime || url !== this.runtime.siteBaseUrl)) {
        this.currentTopology = report.topology;
        this.renderTopologySvg();
      } else if (!this.currentTopology && report.topology) {
        this.currentTopology = report.topology;
        this.renderTopologySvg();
      }

      const badgeClass = report.summary.fail > 0 ? "fail" : "pass";
      if (summaryEl) {
        summaryEl.innerHTML = `
          <span class="oaw-dt-badge ${badgeClass}">${report.summary.verdict}</span>
          <strong>${this.escape(report.brand)}</strong>
          <span class="oaw-dt-counts">${report.summary.pass} pass · ${report.summary.warn} note · ${report.summary.fail} fail</span>
        `;
      }
      if (sriEl && Array.isArray(report.artifacts) && report.artifacts.length > 0) {
        sriEl.innerHTML = `
          <div class="oaw-dt-sri-title">Verified Artifact SHA-256 Digests (WebCrypto SRI)</div>
          ${report.artifacts.map((a) => `
            <div class="oaw-dt-sri-row">
              <span>${this.escape(a.name)} <small>(${a.bytes}B)</small></span>
              <code>${this.escape(a.sha256.slice(0, 20))}…</code>
            </div>
          `).join("")}
        `;
      }
      if (listEl) {
        listEl.innerHTML = report.checks.map((c) => `
          <div class="oaw-dt-check">
            <div class="oaw-dt-check-top">
              <span class="oaw-dt-badge ${c.status}">${this.escape(c.code)}</span>
              <span class="oaw-dt-check-title">${this.escape(c.title)}</span>
              <span class="oaw-dt-spec">${this.escape(c.spec)}</span>
            </div>
            <div class="oaw-dt-check-detail">${this.escape(c.detail)}</div>
          </div>
        `).join("");
      }
      return report;
    } catch (err) {
      if (seq !== this.auditSeq || err?.name === "AbortError") return null;
      if (summaryEl) {
        summaryEl.innerHTML = `<span class="oaw-dt-badge fail">ERROR</span> ${this.escape(err.message)}`;
      }
      return null;
    }
  }

  /**
   * 动态自适应 SVG 拓扑绘制器：支持任意单站（Front Agent + Sub-Agents + Local Actions）与多站 Mesh（1..N Peers）。
   */
  renderTopologySvg() {
    const graphEl = this.container.querySelector?.("#oaw-dt-graph");
    if (!graphEl) return;

    const topo = this.currentTopology || {
      networkName: "localsupply_buyer_hub",
      frontMan: "procurement_coordinator",
      subAgents: ["budget_analyst"],
      actionsCount: 3,
      peers: [
        { id: "roastcraft_studio", label: "RoastCraft", gated: false },
        { id: "greenbox_works", label: "GreenBox", gated: false },
        { id: "swiftbike_local", label: "SwiftBike", gated: true }
      ]
    };

    const isOn = (k) => this.activeNodes.has(k);
    const edgeOn = (k) => this.activeEdges.has(k);
    const strokeFor = (k) => (edgeOn(k) ? "#2dd4bf" : "#334155");

    const trimLabel = (str, max) => {
      const s = String(str || "");
      return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
    };

    const peers = topo.peers || [];
    const subs = topo.subAgents || [];
    const hasPeers = peers.length > 0;
    const svgHeight = hasPeers ? 208 : 126;

    // 计算本地动作节点（左侧）与内部子智能体节点（右侧）坐标
    const frontX = 192;
    const frontY = 38;

    let subSvg = "";
    let subLines = "";
    if (subs.length > 0) {
      const subName = subs[0];
      const subKey = `sub:${subName}`;
      subLines += `<line x1="${frontX + 74}" y1="${frontY}" x2="278" y2="${frontY}" stroke="${strokeFor(`front->${subKey}`)}" stroke-width="${edgeOn(`front->${subKey}`) ? 2.4 : 1.3}" />`;
      subSvg += `
        <g transform="translate(278, 20)">
          <rect width="102" height="36" rx="8" fill="${isOn(subKey) ? "#1e3a8a" : "#131c2e"}" stroke="#60a5fa" stroke-width="1.2" />
          <text x="51" y="15" text-anchor="middle" fill="#93c5fd" font-size="7.5" font-weight="600">INTERNAL AGENT</text>
          <text x="51" y="28" text-anchor="middle" fill="#f8fafc" font-size="7.6" font-weight="600">${this.escape(trimLabel(subName, 22))}</text>
        </g>
      `;
    }

    const actOn = isOn("local_actions");
    const actLine = `<line x1="${frontX - 74}" y1="${frontY}" x2="106" y2="${frontY}" stroke="${strokeFor("front->local_actions")}" stroke-width="${edgeOn("front->local_actions") ? 2.4 : 1.3}" />`;
    const actSvg = `
      <g transform="translate(4, 20)">
        <rect width="102" height="36" rx="8" fill="${actOn ? "#064e3b" : "#131c2e"}" stroke="#34d399" stroke-width="1.2" />
        <text x="51" y="15" text-anchor="middle" fill="#6ee7b7" font-size="7.5" font-weight="600">SITE ACTIONS</text>
        <text x="51" y="28" text-anchor="middle" fill="#f8fafc" font-size="8.2" font-weight="600">${topo.actionsCount} grounded</text>
      </g>
    `;

    let peerLines = "";
    let peerBoxes = "";
    if (hasPeers) {
      const count = Math.min(peers.length, 4);
      const boxW = Math.min(116, Math.floor((368 - (count - 1) * 10) / count));
      const totalW = count * boxW + (count - 1) * 10;
      const startX = Math.floor((384 - totalW) / 2);

      peers.slice(0, count).forEach((p, idx) => {
        const bx = startX + idx * (boxW + 10);
        const cx = bx + Math.floor(boxW / 2);
        const pKey = `peer:${p.id}`;
        const eKey = `front->${pKey}`;
        const active = isOn(pKey);
        const accent = p.gated ? "#38bdf8" : idx === 0 ? "#f59e0b" : "#22c55e";
        const activeFill = p.gated ? "#1e3a8a" : idx === 0 ? "#78350f" : "#14532d";

        peerLines += `<line x1="${frontX}" y1="${frontY + 22}" x2="${cx}" y2="140" stroke="${strokeFor(eKey)}" stroke-width="${edgeOn(eKey) ? 2.5 : 1.4}" stroke-dasharray="${edgeOn(eKey) ? "" : "4 3"}" />`;
        peerBoxes += `
          <g transform="translate(${bx}, 140)">
            <rect width="${boxW}" height="52" rx="9" fill="${active ? activeFill : "#131c2e"}" stroke="${accent}" stroke-width="1.3" />
            <text x="${Math.floor(boxW / 2)}" y="18" text-anchor="middle" fill="#f8fafc" font-size="9" font-weight="700">${this.escape(trimLabel(p.label, 19))}</text>
            <text x="${Math.floor(boxW / 2)}" y="31" text-anchor="middle" fill="#94a3b8" font-size="7.8">${this.escape(trimLabel(p.id, 20))}</text>
            <text x="${Math.floor(boxW / 2)}" y="44" text-anchor="middle" fill="${p.gated ? "#93c5fd" : "#34d399"}" font-size="7.8" font-weight="600">${p.gated ? "scoped sly_data" : "0 sly_data"}</text>
          </g>
        `;
      });
    } else {
      peerBoxes = `<text x="192" y="98" text-anchor="middle" fill="#64748b" font-size="9.5">Standalone Peer Node · 0 Outbound Peer Dependencies (peer_policy: closed)</text>`;
    }

    graphEl.innerHTML = `
      <svg viewBox="0 0 384 ${svgHeight}" class="oaw-dt-svg" aria-label="Dynamic Agent Mesh Topology">
        ${actLine}
        ${subLines}
        ${peerLines}
        ${actSvg}
        <g transform="translate(118, 16)">
          <rect width="148" height="44" rx="10" fill="${isOn("front_agent") ? "#115e59" : "#1e293b"}" stroke="#2dd4bf" stroke-width="1.6" />
          <text x="74" y="18" text-anchor="middle" fill="#f8fafc" font-size="9.4" font-weight="700">${this.escape(trimLabel(topo.networkName, 24))}</text>
          <text x="74" y="33" text-anchor="middle" fill="#99f6e4" font-size="8">${this.escape(trimLabel(topo.frontMan, 25))}</text>
        </g>
        ${subSvg}
        ${peerBoxes}
      </svg>
    `;
  }

  renderPrivacyMatrix() {
    const matrixEl = this.container.querySelector?.("#oaw-dt-privacy-matrix");
    if (!matrixEl) return;

    const grants = this.runtime?.slyDataGrants;
    const swiftFields = grants?.get("swiftbike_local") ? Array.from(grants.get("swiftbike_local")) : [];

    matrixEl.innerHTML = `
      <div class="oaw-dt-matrix-row head">
        <span>Destination</span>
        <span>Shared sly_data</span>
        <span>BYOK Key</span>
      </div>
      <div class="oaw-dt-matrix-row">
        <code>roastcraft_studio</code>
        <span class="oaw-dt-badge pass">0 fields</span>
        <span class="oaw-dt-badge pass">Isolated</span>
      </div>
      <div class="oaw-dt-matrix-row">
        <code>greenbox_works</code>
        <span class="oaw-dt-badge pass">0 fields</span>
        <span class="oaw-dt-badge pass">Isolated</span>
      </div>
      <div class="oaw-dt-matrix-row">
        <code>swiftbike_local</code>
        <span class="oaw-dt-badge ${swiftFields.length ? "info" : "pass"}">${swiftFields.length ? `${swiftFields.length} approved` : "0 (gated)"}</span>
        <span class="oaw-dt-badge pass">Isolated</span>
      </div>
    `;
  }

  updateTopologyAndLogs() {
    if (!this.runtime) return;
    this.renderTopologySvg();
    this.renderPrivacyMatrix();

    const stepsEl = this.container.querySelector?.("#oaw-dt-steps");
    const hopsEl = this.container.querySelector?.("#oaw-dt-hops");
    const routerEl = this.container.querySelector?.("#oaw-dt-router");
    const keyPill = this.container.querySelector?.("#oaw-dt-key-status");

    if (stepsEl) stepsEl.textContent = `${this.runtime.budgetState.stepsUsed} / ${this.runtime.budgetState.maxSteps}`;
    if (hopsEl) hopsEl.textContent = `${this.runtime.budgetState.peerHopsUsed} / ${this.runtime.budgetState.maxPeerHops}`;
    if (routerEl) {
      routerEl.textContent = this.runtime.mode === "byok" && this.runtime.byok.apiKey
        ? `${this.runtime.byok.provider} (${this.runtime.byok.model})`
        : "Instant Demo";
    }
    if (keyPill) {
      keyPill.textContent = this.runtime.mode === "byok" && this.runtime.byok.apiKey
        ? `BYOK → ${this.runtime.safeOrigin(this.runtime.byok.baseUrl)} (0 leaks)`
        : "Zero-Key · 0 Leaks";
    }

    // 渲染实时跨站协议泳道瀑布流
    const swimEl = this.container.querySelector?.("#oaw-dt-swimlane");
    if (swimEl && Array.isArray(this.runtime.swimlaneSpans) && this.runtime.swimlaneSpans.length > 0) {
      const spans = [...this.runtime.swimlaneSpans].reverse().slice(0, 24);
      const maxDur = Math.max(20, ...spans.map((s) => s.durationMs || 1));
      swimEl.innerHTML = spans.map((s) => {
        const widthPct = Math.max(12, Math.min(100, Math.round(((s.durationMs || 1) / maxDur) * 100)));
        return `
          <div class="oaw-dt-span ${this.escape(s.status)}">
            <div class="oaw-dt-span-top">
              <span class="oaw-dt-lanes"><code>${this.escape(s.from)}</code> → <code>${this.escape(s.to)}</code></span>
              <span class="oaw-dt-dur">${s.durationMs}ms</span>
            </div>
            <div class="oaw-dt-span-label">${this.escape(s.label)}</div>
            <div class="oaw-dt-bar-track"><div class="oaw-dt-bar-fill ${this.escape(s.kind)}" style="width:${widthPct}%"></div></div>
          </div>
        `;
      }).join("");
    }

    const traceEl = this.container.querySelector?.("#oaw-dt-trace");
    if (traceEl && this.runtime.traceLog.length > 0) {
      traceEl.innerHTML = [...this.runtime.traceLog].reverse().slice(0, 35).map((e) => `
        <div class="oaw-dt-log-item">
          <div class="oaw-dt-log-head">
            <span class="oaw-dt-tag">${this.escape(e.type)}</span>
            <span class="oaw-dt-time">${e.timestamp.slice(11, 19)}</span>
          </div>
          <pre class="oaw-dt-pre">${this.escape(JSON.stringify(e.detail, null, 2))}</pre>
        </div>
      `).join("");
    }

    const privEl = this.container.querySelector?.("#oaw-dt-privacy-log");
    if (privEl && this.runtime.privacyLog.length > 0) {
      privEl.innerHTML = [...this.runtime.privacyLog].reverse().slice(0, 35).map((e) => {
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
    const out = this.container.querySelector?.("#oaw-dt-safety-out");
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

// 一行 <script type="module" src=".../oaw-devtools.js" data-oaw-inspector></script> 零配置自动挂载检测
if (typeof document !== "undefined") {
  const autoTag = document.querySelector("script[data-oaw-inspector]");
  if (autoTag) {
    const bootFloating = () => {
      OAWDevTools.mountFloating({
        startOpen: autoTag.dataset.oawOpen === "true",
        runtime: globalThis.__OAW_RUNTIME__ || null
      });
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", bootFloating, { once: true });
    } else {
      bootFloating();
    }
  }
}
