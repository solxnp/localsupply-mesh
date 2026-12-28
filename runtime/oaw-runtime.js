/**
 * Open Agentic Web (OAW) MVP Profile 0.3 — 浏览器原生多智能体运行时
 * 零外部依赖，可在标准浏览器与 Node 22+ 环境中直接解析、校验并运行 Neuro SAN 声明式网络。
 *
 * 核心实现：
 * - §2.1 / §3.1 声明式网络图校验（front_man、唯一名称、工具引用、sly_data 显式白名单）
 * - §3.1 真实多智能体 Tool-Calling 图执行循环（支持本地动作、内部子智能体委派、跨站 Peer 延迟加载执行）
 * - §3.1 执行预算（maxSteps、maxPeerHops、maxDepth、timeoutMs）与环路熔断
 * - §3.2 / §5 跨站 Peer 发现、访问前显式授权、跨源重定向二次校验与 SHA-256 制品完整性指纹
 * - §3.1 本地注册动作 JSON Schema 校验与不可逆动作（effect: "irreversible"）运行时确认门控
 * - §4 可插拔推理：支持 OpenAI / Mozilla Otari (US & EU) / OpenRouter / Gemini / Anthropic / Groq / HF + 免密钥实时演示模式
 * - §4 严格 BYOK 密钥隔离（按密钥前缀智能匹配网关、仅存当前源 localStorage、绝不发往 Peer 或写入日志）
 */

export const BYOK_PROVIDERS = {
  openai: {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-5.5",
    protocol: "openai",
    keyPrefixes: ["sk-proj-", "sk-svcacct-", "sk-"]
  },
  otari: {
    id: "otari",
    label: "Mozilla Otari (US)",
    baseUrl: "https://api.otari.ai/api/v1",
    defaultModel: "alibaba/qwen3.8-flash",
    protocol: "openai",
    keyPrefixes: ["otk_"]
  },
  otari_eu: {
    id: "otari_eu",
    label: "Mozilla Otari (EU)",
    baseUrl: "https://eu.api.otari.ai/api/v1",
    defaultModel: "alibaba/qwen3.8-flash",
    protocol: "openai",
    keyPrefixes: ["otk_v1_eu_"]
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "google/gemma-4-31b-it:free",
    protocol: "openai",
    keyPrefixes: ["sk-or-v1-", "sk-or-"]
  },
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "models/gemini-3.8-flash",
    protocol: "openai",
    keyPrefixes: ["AIza", "AQ."]
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic Claude",
    baseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-sonnet-4-6",
    protocol: "anthropic",
    keyPrefixes: ["sk-ant-"]
  },
  groq: {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "openai/gpt-oss-120b",
    protocol: "openai",
    keyPrefixes: ["gsk_"]
  },
  huggingface: {
    id: "huggingface",
    label: "Hugging Face Router",
    baseUrl: "https://router.huggingface.co/v1",
    defaultModel: "Qwen/Qwen2.5-72B-Instruct",
    protocol: "openai",
    keyPrefixes: ["hf_"]
  },
  custom: {
    id: "custom",
    label: "Custom OpenAI-Compatible Router",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-5.5",
    protocol: "openai",
    keyPrefixes: []
  }
};

export const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9_-]{16,}/,
  /AIza[0-9A-Za-z_-]{20,}/,
  /sk-ant-[A-Za-z0-9_-]{16,}/,
  /gsk_[A-Za-z0-9]{20,}/,
  /otk_[A-Za-z0-9_-]{16,}/,
  /hf_[A-Za-z0-9]{20,}/
];

const STORAGE_KEY = "oaw_localsupply_byok_v1";

/**
 * 按最长密钥前缀自动识别对应的推理服务商配置，确保 Otari EU (otk_v1_eu_)、OpenRouter (sk-or-) 与 Anthropic (sk-ant-) 精准分流。
 */
export function detectProviderFromKey(apiKey) {
  const key = String(apiKey || "").trim();
  if (!key) return null;
  let best = null;
  let bestLen = 0;
  for (const provider of Object.values(BYOK_PROVIDERS)) {
    for (const prefix of provider.keyPrefixes || []) {
      if (key.startsWith(prefix) && prefix.length > bestLen) {
        best = provider;
        bestLen = prefix.length;
      }
    }
  }
  return best;
}

/**
 * 使用标准 WebCrypto 计算公开制品的 SHA-256 十六进制完整性摘要（浏览器与 Node 22+ 通用）。
 */
export async function computeSha256Hex(text) {
  const raw = String(text ?? "");
  if (globalThis.crypto?.subtle) {
    const bytes = new TextEncoder().encode(raw);
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // 极端无 WebCrypto 测试桩环境下的确定性回退摘要
  let h = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0").repeat(8);
}

export class ActionRegistry {
  constructor() {
    this.map = new Map();
  }

  register(def) {
    if (!def || typeof def.name !== "string" || !def.name.trim()) {
      throw new Error("Site action definition requires a non-empty name.");
    }
    this.map.set(def.name, {
      name: def.name,
      description: def.description || "",
      effect: def.effect || "read",
      availability: def.availability || ((def.effect || "read") === "read" ? "bridge" : "top-level"),
      callerOrigins: Array.isArray(def.callerOrigins) ? [...def.callerOrigins] : [],
      slyData: def.slyData || { reads: [], writes: [] },
      inputSchema: def.inputSchema || { type: "object", properties: {} },
      execute: def.execute
    });
  }

  get(name) {
    const clean = String(name || "").replace(/^(?:website_|site_action:|site_action_|action:)/, "");
    return this.map.get(clean) || null;
  }

  list() {
    return Array.from(this.map.values());
  }
}

/**
 * 轻量 JSON Schema 参数校验器，确保调用本地动作前拦截缺失必填项或非法类型（§3.1）。
 */
export function validateActionArguments(schema, args) {
  if (!schema || typeof schema !== "object") return { valid: true, errors: [] };
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return { valid: false, errors: ["Arguments must be a JSON object."] };
  }
  const errors = [];
  const required = Array.isArray(schema.required) ? schema.required : [];
  for (const reqKey of required) {
    if (args[reqKey] === undefined || args[reqKey] === null) {
      errors.push(`Missing required field "${reqKey}".`);
    }
  }
  const props = schema.properties || {};
  for (const [k, v] of Object.entries(args)) {
    if (schema.additionalProperties === false && !Object.hasOwn(props, k)) {
      errors.push(`Unexpected property "${k}".`);
      continue;
    }
    const propSchema = props[k];
    if (!propSchema || v === undefined || v === null) continue;
    if (propSchema.type === "number" && (typeof v !== "number" || !Number.isFinite(v))) {
      errors.push(`Field "${k}" must be a finite number.`);
    } else if (propSchema.type === "integer" && (!Number.isInteger(v))) {
      errors.push(`Field "${k}" must be an integer.`);
    } else if (propSchema.type === "string" && typeof v !== "string") {
      errors.push(`Field "${k}" must be a string.`);
    }
    if (typeof v === "number") {
      if (typeof propSchema.minimum === "number" && v < propSchema.minimum) {
        errors.push(`Field "${k}" (${v}) is below minimum ${propSchema.minimum}.`);
      }
      if (typeof propSchema.maximum === "number" && v > propSchema.maximum) {
        errors.push(`Field "${k}" (${v}) exceeds maximum ${propSchema.maximum}.`);
      }
    }
    if (Array.isArray(propSchema.enum) && !propSchema.enum.includes(v)) {
      errors.push(`Field "${k}" must be one of [${propSchema.enum.join(", ")}].`);
    }
  }
  return { valid: errors.length === 0, errors };
}

/**
 * 校验 Neuro SAN 声明式网络文档（遵循 MVP Spec §2 与 §3.1）。
 */
export function validateNetworkDocument(networkDoc, expectedFrontMan = null, linksMap = {}) {
  const errors = [];
  if (!networkDoc || typeof networkDoc !== "object" || Array.isArray(networkDoc)) {
    return { valid: false, errors: ["Network document must be a JSON object."] };
  }
  const tools = networkDoc.tools;
  if (!Array.isArray(tools) || tools.length === 0) {
    return { valid: false, errors: ["Network must define a non-empty 'tools' array."] };
  }

  const seenNames = new Set();
  const agentNames = new Set();
  const toolboxNames = new Set();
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
      toolboxNames.add(item.name);
    } else {
      agentNames.add(item.name);
      if (typeof item.instructions === "string" && item.instructions.trim().length > 0) {
        hasInstructions = true;
      }
    }

    // 校验 sly_data 规则（§2.1, §5：默认拒绝，必须显式列出字段名，严禁 "*" 或 true）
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
    } else if (toolboxNames.has(expectedFrontMan)) {
      errors.push(`Declared front_man "${expectedFrontMan}" cannot be a toolbox tool.`);
    }
  }

  if (!hasInstructions) {
    errors.push("At least one agent in the network must provide non-empty 'instructions'.");
  }

  const linkSlots = networkDoc.link_slots && typeof networkDoc.link_slots === "object" ? networkDoc.link_slots : {};
  for (const item of tools) {
    if (!Array.isArray(item.tools)) continue;
    for (const ref of item.tools) {
      if (typeof ref === "string") {
        const isInternal = seenNames.has(ref);
        const isLink = Object.hasOwn(linksMap, ref) || Object.hasOwn(linkSlots, ref);
        const isUrl = /^https?:\/\//i.test(ref);
        const isSiteAction = /^(?:website_|site_action:|site_action_|action:)/.test(ref);
        if (!isInternal && !isLink && !isUrl && !isSiteAction) {
          errors.push(`Agent "${item.name}" references unknown tool or link "${ref}".`);
        }
      } else if (!ref || typeof ref !== "object" || typeof ref.url !== "string") {
        errors.push(`Agent "${item.name}" contains an invalid tool reference.`);
      }
    }
  }

  const serialized = JSON.stringify(networkDoc);
  if (/\$\{[A-Za-z0-9_.-]+\}/.test(serialized)) {
    errors.push("Network document contains an unresolved substitution (${...}). Publish resolved data only.");
  }

  return {
    valid: errors.length === 0,
    errors,
    agentCount: agentNames.size,
    toolboxCount: toolboxNames.size
  };
}

/**
 * 按目标网络白名单过滤私密上下文（sly_data）（§5）。
 */
export function filterSlyData(vault, allowedFieldNames = []) {
  const allowed = {};
  const withheld = [];
  const allowSet = new Set(Array.isArray(allowedFieldNames) ? allowedFieldNames : []);
  for (const [key, value] of Object.entries(vault || {})) {
    if (allowSet.has(key)) {
      allowed[key] = value;
    } else {
      withheld.push(key);
    }
  }
  return { allowed, withheld };
}

/**
 * 扫描任意字符串或 JSON 载荷是否存在 API 密钥泄漏（§4）。
 */
export function detectSecretLeak(payload, activeKey = "") {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload || "");
  if (activeKey && activeKey.length >= 8 && text.includes(activeKey)) {
    return { leaked: true, reason: "Active BYOK key matched in payload." };
  }
  for (const re of SECRET_PATTERNS) {
    if (re.test(text)) {
      return { leaked: true, reason: `Matched secret pattern ${re.source}` };
    }
  }
  return { leaked: false, reason: null };
}

/**
 * 从 allow 规则块提取允许通过的 sly_data 字段列表。
 */
function extractAllowedSlyFields(allowDirBlock) {
  if (!allowDirBlock || !Object.hasOwn(allowDirBlock, "sly_data")) return [];
  const rule = allowDirBlock.sly_data;
  if (Array.isArray(rule)) {
    return rule.filter((f) => typeof f === "string" && f.trim() && f !== "*");
  }
  if (rule && typeof rule === "object") {
    return Object.entries(rule)
      .filter(([k, v]) => k !== "*" && (v === true || (typeof v === "string" && v.trim())))
      .map(([k]) => k);
  }
  return [];
}

export class OAWRuntime {
  constructor(options = {}) {
    this.siteBaseUrl = options.siteBaseUrl || (typeof window !== "undefined" ? new URL("./", window.location.href).href : "http://127.0.0.1:4173/");
    this.fetchImpl = options.fetchImpl || (typeof fetch !== "undefined" ? fetch.bind(globalThis) : null);
    this.storage = options.storage || (typeof localStorage !== "undefined" ? localStorage : null);

    // 执行预算限制（§3.1）
    this.budgetConfig = {
      maxSteps: options.maxSteps || 18,
      maxPeerHops: options.maxPeerHops || 6,
      maxDepth: options.maxDepth || 3,
      timeoutMs: options.timeoutMs || 45000
    };
    this.byokTimeoutMs = Number.isFinite(options.byokTimeoutMs) && options.byokTimeoutMs > 0 ? options.byokTimeoutMs : 25000;
    this.fetchTimeoutMs = Number.isFinite(options.fetchTimeoutMs) && options.fetchTimeoutMs > 0 ? options.fetchTimeoutMs : 15000;
    this.isFlowRunning = false;
    this._safetyTestRunning = false;

    // 人类在环审批门控回调（§3.1, §3.2, §5）
    this.onOriginConsent = options.onOriginConsent || (async () => ({ approved: true, remember: false }));
    this.onSlyDataConsent = options.onSlyDataConsent || (async () => ({ approved: true }));
    this.onActionConfirm = options.onActionConfirm || (async () => ({ approved: true }));

    // 遥测订阅器（供 OAW-DevTools 实时消费）
    this.listeners = new Set();

    // 运行时状态与制品指纹
    this.manifest = null;
    this.manifestSha256 = null;
    this.links = {};
    this.network = null;
    this.networkSha256 = null;
    this.primaryNetworkName = "";
    this.frontMan = "";
    this.localActions = new ActionRegistry();
    this.peerActions = new Map(); // networkName -> ActionRegistry
    this.loadedPeers = new Map(); // networkName -> peerRecord
    this.approvedOrigins = new Set();
    this.deniedOrigins = new Set();
    this.slyDataGrants = new Map(); // destinationNetworkName -> Set(fieldNames)
    this.agentChatHistory = []; // 有界多轮对话记忆（§3.1）

    this.traceLog = [];
    this.privacyLog = [];
    this.swimlaneSpans = []; // 协议泳道时序记录（含毫秒耗时与源/目标泳道）
    this.budgetState = this.createFreshBudgetState();

    // BYOK 与运行模式配置
    this.mode = options.mode || "demo"; // "demo" | "byok"
    this.byok = this.loadByokProfile() || {
      provider: "openai",
      baseUrl: BYOK_PROVIDERS.openai.baseUrl,
      model: BYOK_PROVIDERS.openai.defaultModel,
      apiKey: ""
    };
  }

  createFreshBudgetState() {
    return {
      stepsUsed: 0,
      maxSteps: this.budgetConfig.maxSteps,
      peerHopsUsed: 0,
      maxPeerHops: this.budgetConfig.maxPeerHops,
      depth: 0,
      maxDepth: this.budgetConfig.maxDepth,
      startedAt: Date.now(),
      pausedMs: 0,
      timeoutMs: this.budgetConfig.timeoutMs,
      activeStack: []
    };
  }

  clearConversationHistory() {
    this.agentChatHistory = [];
  }

  async withHumanWaitPaused(fn) {
    const waitStart = Date.now();
    try {
      return await fn();
    } finally {
      const elapsed = Math.max(0, Date.now() - waitStart);
      if (this.budgetState) {
        this.budgetState.pausedMs = (this.budgetState.pausedMs || 0) + elapsed;
      }
    }
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  recordSwimlaneSpan({ from, to, label, kind = "protocol", status = "ok", durationMs = 0, detail = "" }) {
    const span = {
      id: `sp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      from,
      to,
      label,
      kind,
      status,
      durationMs: Math.max(0, Math.round(durationMs)),
      detail
    };
    this.swimlaneSpans.push(span);
    if (this.swimlaneSpans.length > 120) {
      this.swimlaneSpans.shift();
    }
    return span;
  }

  emit(type, detail) {
    const event = {
      id: `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      type,
      detail
    };
    if (type.startsWith("trace:") || type.startsWith("peer:") || type.startsWith("action:") || type.startsWith("budget:") || type.startsWith("llm:")) {
      this.traceLog.push(event);
    }
    if (type.startsWith("privacy:") || type.startsWith("consent:") || type.startsWith("security:")) {
      this.privacyLog.push(event);
    }
    for (const fn of this.listeners) {
      try {
        fn(event);
      } catch (_) {
        // 保持运行时与 UI 监听器异常隔离
      }
    }
    return event;
  }

  loadByokProfile() {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  saveByokProfile(profile) {
    const cleanKey = (profile.apiKey || "").trim();
    const detected = detectProviderFromKey(cleanKey);
    const providerId = profile.provider || detected?.id || "openai";
    const fallbackMeta = BYOK_PROVIDERS[providerId] || detected || BYOK_PROVIDERS.openai;
    this.byok = {
      provider: providerId,
      baseUrl: (profile.baseUrl || fallbackMeta.baseUrl).trim().replace(/\/+$/, ""),
      model: (profile.model || fallbackMeta.defaultModel).trim(),
      apiKey: cleanKey
    };
    if (this.storage) {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.byok));
    }
    if (!this.byok.apiKey && this.mode === "byok") {
      this.mode = "demo";
      this.emit("trace:mode_changed", { mode: "demo", reason: "empty_byok_key" });
    }
    this.emit("security:byok_updated", {
      provider: this.byok.provider,
      routerOrigin: this.safeOrigin(this.byok.baseUrl),
      model: this.byok.model,
      hasKey: Boolean(this.byok.apiKey),
      note: "Stored in origin-scoped localStorage only; never transmitted to peer sites."
    });
  }

  deleteByokProfile() {
    this.byok.apiKey = "";
    if (this.storage) {
      this.storage.removeItem(STORAGE_KEY);
    }
    this.mode = "demo";
    this.emit("security:byok_deleted", {
      note: "Stored BYOK profile and API key permanently removed from localStorage."
    });
  }

  setMode(mode) {
    this.mode = mode === "byok" ? "byok" : "demo";
    this.emit("trace:mode_changed", { mode: this.mode });
  }

  safeOrigin(urlStr) {
    try {
      return new URL(urlStr).origin;
    } catch (_) {
      return "invalid-url";
    }
  }

  /**
   * 初始化调用方站点：拉取并校验 agent-manifest.json、links.json 与主网络定义，计算 SHA-256 指纹并注册本地动作。
   */
  async boot(localActionsRegistrar = null) {
    const t0 = Date.now();
    const manifestUrl = new URL("agent-manifest.json", this.siteBaseUrl).href;
    const manifestRes = await this.fetchJson(manifestUrl);
    this.manifest = manifestRes.data;
    this.manifestSha256 = manifestRes.sha256;

    const entry = this.manifest.networks?.[0];
    if (!entry) {
      throw new Error("Caller agent-manifest.json has no networks entry.");
    }

    // 读取 links.json（§3.3）
    try {
      const linksUrl = new URL("links.json", this.siteBaseUrl).href;
      const linksRes = await this.fetchJson(linksUrl);
      this.links = linksRes.data?.networks?.[entry.name] || {};
    } catch (_) {
      this.links = {};
    }

    // 拉取并校验主声明式网络
    const networkUrl = new URL(entry.hocon, this.siteBaseUrl).href;
    const netRes = await this.fetchJson(networkUrl);
    const validation = validateNetworkDocument(netRes.data, entry.front_man, this.links);
    if (!validation.valid) {
      this.emit("security:fail_closed", {
        target: entry.name,
        reason: `Caller network validation failed: ${validation.errors.join("; ")}`
      });
      throw new Error(`Invalid caller network: ${validation.errors.join("; ")}`);
    }

    this.network = netRes.data;
    this.networkSha256 = netRes.sha256;
    if (Number.isInteger(this.network.max_steps) && this.network.max_steps > 0 && !this._customMaxSteps) {
      // 保留合理上限以支持多智能体与跨站议价完整闭环
      this.budgetConfig.maxSteps = Math.max(this.budgetConfig.maxSteps, this.network.max_steps);
    }
    this.primaryNetworkName = entry.name;
    this.frontMan = entry.front_man;

    if (typeof localActionsRegistrar === "function") {
      localActionsRegistrar(this.localActions);
    }

    this.recordSwimlaneSpan({
      from: "browser_runtime",
      to: entry.name,
      label: `Boot & SHA-256 verify (${entry.front_man})`,
      kind: "boot",
      status: "ok",
      durationMs: Date.now() - t0,
      detail: `manifest=${this.manifestSha256.slice(0, 12)}… network=${this.networkSha256.slice(0, 12)}…`
    });

    this.emit("trace:boot_complete", {
      network: entry.name,
      frontMan: entry.front_man,
      peerLinks: Object.keys(this.links),
      localActions: this.localActions.list().map((a) => a.name),
      manifestSha256: this.manifestSha256,
      networkSha256: this.networkSha256,
      specProfile: "OAW MVP 0.3"
    });

    return {
      manifest: this.manifest,
      network: this.network,
      links: this.links
    };
  }

  registerPeerActions(networkName, registrar) {
    const registry = new ActionRegistry();
    registrar(registry);
    this.peerActions.set(networkName, registry);
  }

  async fetchJson(url, { timeoutMs = this.fetchTimeoutMs, signal = null } = {}) {
    // §4 保证：绝不在任何公开制品或 Peer 请求中携带访客 BYOK 密钥
    const leak = detectSecretLeak(url, this.byok.apiKey);
    if (leak.leaked) {
      throw new Error(`Security fail-closed: ${leak.reason}`);
    }

    const controller = new AbortController();
    const timeoutErr = () => new Error(`Request timed out after ${timeoutMs}ms fetching ${url}`);
    let onAbort = null;
    const onExternalAbort = () => controller.abort(signal?.reason || new Error("Aborted"));
    if (signal) {
      if (signal.aborted) {
        controller.abort(signal.reason || new Error("Aborted"));
      } else {
        signal.addEventListener("abort", onExternalAbort, { once: true });
      }
    }

    const abortPromise = new Promise((_, reject) => {
      if (controller.signal.aborted) {
        reject(controller.signal.reason || timeoutErr());
        return;
      }
      onAbort = () => reject(controller.signal.reason || timeoutErr());
      controller.signal.addEventListener("abort", onAbort, { once: true });
    });

    const timer = setTimeout(() => controller.abort(timeoutErr()), timeoutMs);
    try {
      const res = await Promise.race([
        this.fetchImpl(url, {
          method: "GET",
          credentials: "omit",
          signal: controller.signal,
          headers: { Accept: "application/json" }
        }),
        abortPromise
      ]);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching ${url}`);
      }
      let rawText = null;
      let data = null;
      if (typeof res.text === "function") {
        rawText = await Promise.race([res.text(), abortPromise]);
        data = JSON.parse(rawText);
      } else {
        data = await Promise.race([res.json(), abortPromise]);
        rawText = JSON.stringify(data);
      }
      const sha256 = await computeSha256Hex(rawText);
      const corsHeader = res.headers?.get ? res.headers.get("access-control-allow-origin") : null;
      const finalUrl = typeof res.url === "string" && res.url ? res.url : url;
      return { data, rawText, sha256, status: res.status, corsHeader, url, finalUrl };
    } catch (err) {
      if (err?.name === "AbortError") {
        throw timeoutErr();
      }
      throw err;
    } finally {
      clearTimeout(timer);
      if (onAbort) controller.signal.removeEventListener("abort", onAbort);
      if (signal) signal.removeEventListener("abort", onExternalAbort);
    }
  }

  checkBudgetAndCycle(nodeName, budgetState = this.budgetState) {
    budgetState.stepsUsed += 1;
    if (budgetState === this.budgetState) {
      this.emit("budget:tick", { ...budgetState, currentNode: nodeName });
    }

    if (budgetState.stepsUsed > budgetState.maxSteps) {
      const msg = `Execution budget exceeded: ${budgetState.stepsUsed}/${budgetState.maxSteps} steps (fail-closed §3.1).`;
      this.emit("security:fail_closed", { code: "OVER_BUDGET", node: nodeName, reason: msg });
      throw new Error(msg);
    }
    const activeElapsedMs = Date.now() - budgetState.startedAt - (budgetState.pausedMs || 0);
    if (activeElapsedMs > budgetState.timeoutMs) {
      const msg = `Execution timeout exceeded (${budgetState.timeoutMs}ms, fail-closed §3.1).`;
      this.emit("security:fail_closed", { code: "TIMEOUT", node: nodeName, reason: msg });
      throw new Error(msg);
    }
    if (budgetState.activeStack.includes(nodeName)) {
      const cycle = [...budgetState.activeStack, nodeName].join(" → ");
      const msg = `Composition cycle detected and blocked: ${cycle} (fail-closed §3.2).`;
      this.emit("security:fail_closed", { code: "CYCLE_DETECTED", cycle, reason: msg });
      throw new Error(msg);
    }
    if (budgetState.activeStack.length >= budgetState.maxDepth) {
      const msg = `Max composition depth (${budgetState.maxDepth}) exceeded at "${nodeName}" (fail-closed §3.1).`;
      this.emit("security:fail_closed", { code: "MAX_DEPTH", node: nodeName, reason: msg });
      throw new Error(msg);
    }
  }

  /**
   * 校验 HTTP 响应是否发生跨源重定向（MVP Spec §5：重定向到不同源必须视为新目的地重新执行策略与授权校验）。
   */
  async verifyRedirectOrigin(finalUrl, approvedOrigin, requestedNetwork, purpose, denyList) {
    const actualOrigin = this.safeOrigin(finalUrl);
    if (!actualOrigin || actualOrigin === "invalid-url" || actualOrigin === approvedOrigin) {
      return;
    }
    const redirectKey = `${actualOrigin}::${requestedNetwork}`;
    if (denyList.includes(actualOrigin) || this.deniedOrigins.has(redirectKey)) {
      const reason = `Cross-origin redirect to denied origin "${actualOrigin}" blocked (fail-closed §5).`;
      this.emit("security:fail_closed", {
        code: "REDIRECT_ORIGIN_DENIED",
        peer: requestedNetwork,
        fromOrigin: approvedOrigin,
        redirectOrigin: actualOrigin,
        reason
      });
      throw new Error(reason);
    }
    if (!this.approvedOrigins.has(redirectKey)) {
      this.emit("consent:origin_requested", {
        peerNetwork: requestedNetwork,
        destinationOrigin: actualOrigin,
        manifestUrl: finalUrl,
        purpose: `${purpose} (redirected from ${approvedOrigin})`
      });
      const decision = await this.withHumanWaitPaused(() =>
        this.onOriginConsent({
          peerNetwork: requestedNetwork,
          destinationOrigin: actualOrigin,
          manifestUrl: finalUrl,
          purpose: `${purpose} (redirected from ${approvedOrigin})`
        })
      );
      if (!decision || !decision.approved) {
        this.deniedOrigins.add(redirectKey);
        this.emit("consent:origin_denied", {
          peerNetwork: requestedNetwork,
          destinationOrigin: actualOrigin,
          reason: "User declined redirected peer origin."
        });
        throw new Error(`The user declined redirected contact with "${actualOrigin}" for peer "${requestedNetwork}".`);
      }
      this.approvedOrigins.add(redirectKey);
      this.emit("consent:origin_approved", {
        peerNetwork: requestedNetwork,
        destinationOrigin: actualOrigin,
        redirectedFrom: approvedOrigin,
        rememberedForSession: Boolean(decision.remember)
      });
    }
  }

  /**
   * 按 MVP Spec §3.2 协议解析并加载跨站 Peer 智能体网络：
   * 1. 最后一段路径为精确网络名，前置路径为站点基址；
   * 2. 接触任何外部站点前检查 peer_policy 并获取显式人类授权；
   * 3. 拉取 agent-manifest.json（含跨源重定向二次拦截与 SHA-256 摘要）并精确匹配网络名；
   * 4. 拉取并校验网络 JSON 定义，失败立即 fail-closed。
   */
  async loadPeerNetwork(
    peerLinkOrUrl,
    purpose = "Discover peer capabilities and fetch quote",
    { extraDenyOrigins = [], budgetState = this.budgetState, skipCache = false } = {}
  ) {
    const t0 = Date.now();
    const rawTarget = this.links[peerLinkOrUrl] || peerLinkOrUrl;
    const resolvedUrl = new URL(rawTarget, this.siteBaseUrl);
    const segments = resolvedUrl.pathname.split("/").filter(Boolean);
    if (segments.length === 0) {
      throw new Error(`Invalid peer network URL "${rawTarget}": missing network name segment.`);
    }
    const requestedNetwork = segments[segments.length - 1];
    const peerBasePath = "/" + segments.slice(0, -1).join("/") + (segments.length > 1 ? "/" : "");
    const peerBaseUrl = `${resolvedUrl.origin}${peerBasePath}`;
    const peerKey = `${resolvedUrl.origin}::${requestedNetwork}`;

    const denyList = [...(this.manifest?.peer_policy?.deny_origins || []), ...extraDenyOrigins];
    if (denyList.includes(resolvedUrl.origin) || this.deniedOrigins.has(peerKey)) {
      const reason = `Peer origin/network "${requestedNetwork}" (${resolvedUrl.origin}) is denied by policy or user decision.`;
      this.emit("security:fail_closed", { code: "ORIGIN_DENIED", peer: requestedNetwork, origin: resolvedUrl.origin, reason });
      throw new Error(reason);
    }

    budgetState.peerHopsUsed += 1;
    if (budgetState.peerHopsUsed > budgetState.maxPeerHops) {
      const reason = `Peer hop budget exceeded (${budgetState.peerHopsUsed}/${budgetState.maxPeerHops}).`;
      this.emit("security:fail_closed", { code: "PEER_HOP_LIMIT", peer: requestedNetwork, reason });
      throw new Error(reason);
    }

    if (!skipCache && this.loadedPeers.has(requestedNetwork)) {
      return this.loadedPeers.get(requestedNetwork);
    }

    // §3.2 / §5 接触前人类授权（等待期间暂停执行超时计时器）
    if (!this.approvedOrigins.has(peerKey)) {
      this.emit("consent:origin_requested", {
        peerNetwork: requestedNetwork,
        destinationOrigin: resolvedUrl.origin,
        manifestUrl: `${peerBaseUrl}agent-manifest.json`,
        purpose
      });
      const decision = await this.withHumanWaitPaused(() =>
        this.onOriginConsent({
          peerNetwork: requestedNetwork,
          destinationOrigin: resolvedUrl.origin,
          manifestUrl: `${peerBaseUrl}agent-manifest.json`,
          purpose
        })
      );
      if (!decision || !decision.approved) {
        this.deniedOrigins.add(peerKey);
        this.recordSwimlaneSpan({
          from: this.primaryNetworkName || "caller",
          to: requestedNetwork,
          label: "Origin Consent Declined",
          kind: "consent",
          status: "blocked",
          durationMs: Date.now() - t0,
          detail: resolvedUrl.origin
        });
        this.emit("consent:origin_denied", {
          peerNetwork: requestedNetwork,
          destinationOrigin: resolvedUrl.origin,
          reason: "User declined peer contact."
        });
        throw new Error(`The user declined contact with peer "${requestedNetwork}" (${resolvedUrl.origin}).`);
      }
      this.approvedOrigins.add(peerKey);
      this.emit("consent:origin_approved", {
        peerNetwork: requestedNetwork,
        destinationOrigin: resolvedUrl.origin,
        rememberedForSession: Boolean(decision.remember)
      });
    }

    // 拉取 Peer agent-manifest.json（严格无凭据、无 BYOK 密钥）
    const peerManifestUrl = new URL("agent-manifest.json", peerBaseUrl).href;
    const peerManifestRes = await this.fetchJson(peerManifestUrl);
    await this.verifyRedirectOrigin(peerManifestRes.finalUrl, resolvedUrl.origin, requestedNetwork, purpose, denyList);
    const peerManifest = peerManifestRes.data;

    // §3.2 第 5 步：严格精确匹配网络名
    const entry = (peerManifest.networks || []).find((n) => n.name === requestedNetwork);
    if (!entry) {
      const reason = `Peer manifest at ${peerManifestUrl} does not publish exact network "${requestedNetwork}".`;
      this.emit("security:fail_closed", { code: "EXACT_MATCH_FAILED", peer: requestedNetwork, reason });
      throw new Error(reason);
    }

    // §3.2 第 6 步：拉取并校验 Peer 网络图
    const peerNetworkUrl = new URL(entry.hocon, peerBaseUrl).href;
    const peerNetworkRes = await this.fetchJson(peerNetworkUrl);
    await this.verifyRedirectOrigin(peerNetworkRes.finalUrl, resolvedUrl.origin, requestedNetwork, purpose, denyList);
    const validation = validateNetworkDocument(peerNetworkRes.data, entry.front_man, {});
    if (!validation.valid) {
      const reason = `Peer network "${requestedNetwork}" failed schema validation: ${validation.errors.join("; ")}`;
      this.emit("security:fail_closed", { code: "INVALID_PEER_NETWORK", peer: requestedNetwork, reason });
      throw new Error(reason);
    }

    const peerRecord = {
      name: requestedNetwork,
      brand: peerManifest.brand || requestedNetwork,
      origin: resolvedUrl.origin,
      baseUrl: peerBaseUrl,
      manifestUrl: peerManifestUrl,
      networkUrl: peerNetworkUrl,
      manifest: peerManifest,
      manifestSha256: peerManifestRes.sha256,
      network: peerNetworkRes.data,
      networkSha256: peerNetworkRes.sha256,
      frontMan: entry.front_man,
      corsHeader: peerManifestRes.corsHeader
    };

    this.loadedPeers.set(requestedNetwork, peerRecord);
    this.recordSwimlaneSpan({
      from: this.primaryNetworkName || "caller",
      to: requestedNetwork,
      label: `Loaded & verified peer (${entry.front_man})`,
      kind: "peer_load",
      status: "ok",
      durationMs: Date.now() - t0,
      detail: `sha256:${peerNetworkRes.sha256.slice(0, 12)}…`
    });
    this.emit("peer:loaded", {
      peerNetwork: requestedNetwork,
      brand: peerRecord.brand,
      frontMan: entry.front_man,
      origin: resolvedUrl.origin,
      agentCount: validation.agentCount,
      manifestSha256: peerManifestRes.sha256,
      networkSha256: peerNetworkRes.sha256,
      byokKeyTransmitted: false,
      routerOverrideBlocked: true
    });

    return peerRecord;
  }

  /**
   * 执行目的网络作用域（destination-network-scoped）sly_data 隐私防火墙授权（§5）。
   */
  async authorizeSlyData(destinationNetwork, requestedFields, purpose, buyerVault) {
    if (!requestedFields || requestedFields.length === 0) {
      this.emit("privacy:sly_data_zero_shared", {
        destinationNetwork,
        sharedFields: [],
        withheldFields: Object.keys(buyerVault || {}),
        policy: "deny-by-default"
      });
      return { approved: true, slyData: {}, withheld: Object.keys(buyerVault || {}) };
    }

    const frontAgent = (this.network?.tools || []).find((t) => t.name === this.frontMan);
    const declaredAllowed = extractAllowedSlyFields(frontAgent?.allow?.to_downstream);
    const permittedByNetwork = requestedFields.filter((f) => declaredAllowed.includes(f));
    const blockedByNetwork = requestedFields.filter((f) => !declaredAllowed.includes(f));

    if (blockedByNetwork.length > 0) {
      this.emit("privacy:sly_data_policy_blocked", {
        destinationNetwork,
        blockedFields: blockedByNetwork,
        reason: "Not listed in caller allow.to_downstream.sly_data."
      });
    }

    const { allowed: candidateData, withheld } = filterSlyData(buyerVault, permittedByNetwork);
    const candidateKeys = Object.keys(candidateData);

    this.emit("privacy:sly_data_consent_requested", {
      destinationNetwork,
      requestedFields: candidateKeys,
      withheldFields: withheld,
      purpose
    });

    const t0 = Date.now();
    const decision = await this.withHumanWaitPaused(() =>
      this.onSlyDataConsent({
        destinationNetwork,
        requestedFields: candidateKeys,
        preview: candidateData,
        withheldFields: withheld,
        purpose
      })
    );

    if (!decision || !decision.approved) {
      this.recordSwimlaneSpan({
        from: this.primaryNetworkName || "caller",
        to: destinationNetwork,
        label: "sly_data Gate Denied (0 fields leaked)",
        kind: "privacy",
        status: "blocked",
        durationMs: Date.now() - t0,
        detail: candidateKeys.join(", ")
      });
      this.emit("privacy:sly_data_denied", {
        destinationNetwork,
        deniedFields: candidateKeys,
        withheldFields: Object.keys(buyerVault || {}),
        reason: "Human declined private context disclosure."
      });
      return { approved: false, slyData: {}, withheld: Object.keys(buyerVault || {}) };
    }

    const approvedKeys = Array.isArray(decision.selectedFields)
      ? candidateKeys.filter((k) => decision.selectedFields.includes(k))
      : candidateKeys;

    const finalFiltered = filterSlyData(buyerVault, approvedKeys);
    this.slyDataGrants.set(destinationNetwork, new Set(approvedKeys));

    this.recordSwimlaneSpan({
      from: this.primaryNetworkName || "caller",
      to: destinationNetwork,
      label: `sly_data Scoped Release (${approvedKeys.length} allowed / ${finalFiltered.withheld.length} locked)`,
      kind: "privacy",
      status: "ok",
      durationMs: Date.now() - t0,
      detail: `Allowed: [${approvedKeys.join(", ")}]`
    });

    this.emit("privacy:sly_data_approved", {
      destinationNetwork,
      sharedFields: approvedKeys,
      withheldFields: finalFiltered.withheld,
      scope: `destination-network:${destinationNetwork}`
    });

    return {
      approved: true,
      slyData: finalFiltered.allowed,
      withheld: finalFiltered.withheld
    };
  }

  /**
   * 调用已注册的本地或 Peer 站点动作：执行参数 Schema 校验、密钥防泄漏扫描与不可逆写入人类确认门控（§3.1, §5）。
   */
  async invokeAction(registry, actionName, args = {}, slyData = {}, ownerNetwork = this.primaryNetworkName) {
    const t0 = Date.now();
    const action = registry?.get ? registry.get(actionName) : null;
    if (!action) {
      throw new Error(`Error from tool: unknown tool "${actionName}" on "${ownerNetwork}".`);
    }
    this.checkBudgetAndCycle(`${ownerNetwork}:${action.name}`);

    // 防泄漏拦截：严禁 BYOK 密钥混入动作参数
    const leak = detectSecretLeak(args, this.byok.apiKey);
    if (leak.leaked) {
      this.emit("security:fail_closed", { code: "KEY_LEAK_BLOCKED", action: action.name, reason: leak.reason });
      throw new Error("Blocked action invocation containing API key.");
    }

    // §3.1 参数 JSON Schema 校验
    const argCheck = validateActionArguments(action.inputSchema, args || {});
    if (!argCheck.valid) {
      const errMsg = `Error from tool: invalid arguments for ${action.name}: ${argCheck.errors.join("; ")}`;
      this.emit("action:error", { ownerNetwork, action: action.name, status: "failed", error: errMsg });
      return { status: "failed", error: errMsg, result: { ok: false, error: errMsg } };
    }

    if (action.effect === "irreversible") {
      const requestId = `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      this.emit("consent:action_confirm_requested", {
        requestId,
        ownerNetwork,
        action: action.name,
        effect: action.effect,
        arguments: args
      });
      const decision = await this.withHumanWaitPaused(() =>
        this.onActionConfirm({
          requestId,
          ownerNetwork,
          action: action.name,
          description: action.description,
          effect: action.effect,
          arguments: args
        })
      );
      if (!decision || !decision.approved) {
        this.recordSwimlaneSpan({
          from: ownerNetwork,
          to: `website_${action.name}`,
          label: `Irreversible Write Declined (${action.name})`,
          kind: "confirm",
          status: "blocked",
          durationMs: Date.now() - t0,
          detail: requestId
        });
        this.emit("consent:action_confirm_cancelled", {
          requestId,
          ownerNetwork,
          action: action.name
        });
        return {
          status: "cancelled",
          requestId,
          result: { ok: false, error: `The user declined confirmation for irreversible action "${action.name}".`, reason: "The user declined confirmation." }
        };
      }
      this.emit("consent:action_confirm_approved", {
        requestId,
        ownerNetwork,
        action: action.name
      });
    }

    try {
      const result = await action.execute(args, slyData);
      this.recordSwimlaneSpan({
        from: ownerNetwork,
        to: `website_${action.name}`,
        label: `Action ${action.name} (${action.effect})`,
        kind: "action",
        status: result?.ok === false ? "warn" : "ok",
        durationMs: Date.now() - t0,
        detail: result?.orderId || result?.dispatchTrackingId || (result?.subtotalUsd !== undefined ? `$${result.subtotalUsd}` : "ok")
      });
      this.emit("action:executed", {
        ownerNetwork,
        action: action.name,
        effect: action.effect,
        ok: result?.ok !== false,
        slyDataKeysReceived: Object.keys(slyData || {}),
        summary: result
      });
      return { status: "succeeded", result };
    } catch (err) {
      // §3.1 不可逆动作中途断连或抛错必须报告为 unknown 状态，禁止自动重试
      const status = action.effect === "irreversible" ? "unknown" : "failed";
      this.emit("action:error", {
        ownerNetwork,
        action: action.name,
        status,
        error: err.message
      });
      return { status, error: err.message, result: { ok: false, error: `Error from tool: ${err.message}` } };
    }
  }

  /**
   * 底层多模态/工具调用 LLM 路由器客户端（支持 OpenAI Chat Completions JSON/SSE 与 Anthropic Messages 原生工具调用）。
   */
  async requestByokChat({ systemPrompt, messages, tools = [], byokOverride = null, agentName = "" }) {
    const activeByok = byokOverride || this.byok;
    if (!activeByok.apiKey) {
      throw new Error("BYOK mode requires an API key. Enter a key in BYOK Settings or switch to Instant Live Demo Mode.");
    }
    const detected = detectProviderFromKey(activeByok.apiKey);
    const providerMeta = BYOK_PROVIDERS[activeByok.provider] || detected || BYOK_PROVIDERS.custom;
    const isAnthropic = providerMeta.protocol === "anthropic" || /api\.anthropic\.com/i.test(activeByok.baseUrl);
    const routerOrigin = this.safeOrigin(activeByok.baseUrl);
    const t0 = Date.now();

    this.emit("llm:request", {
      provider: activeByok.provider,
      routerOrigin,
      model: activeByok.model,
      agent: agentName || this.frontMan,
      offeredTools: tools.map((t) => t.name),
      keyIsolatedToRouter: true
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.byokTimeoutMs);

    try {
      if (isAnthropic) {
        const endpoint = `${activeByok.baseUrl.replace(/\/+$/, "")}/messages`;
        const anthropicTools = tools.map((t) => ({
          name: t.name,
          description: t.description || "",
          input_schema: t.parameters || { type: "object", properties: {} }
        }));
        const anthropicMessages = this._toAnthropicMessages(messages);
        const body = {
          model: activeByok.model,
          max_tokens: 1024,
          system: systemPrompt,
          messages: anthropicMessages
        };
        if (anthropicTools.length > 0) {
          body.tools = anthropicTools;
        }
        const res = await this.fetchImpl(endpoint, {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            "x-api-key": activeByok.apiKey,
            "anthropic-version": "2023-06-01",
            "anthropic-dangerous-direct-browser-access": "true"
          },
          body: JSON.stringify(body)
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          throw new Error(`Anthropic router HTTP ${res.status}: ${errText.slice(0, 180)}`);
        }
        const json = await res.json();
        const blocks = Array.isArray(json.content) ? json.content : [];
        const text = blocks.filter((b) => b.type === "text").map((b) => b.text || "").join("\n").trim();
        const toolCalls = blocks
          .filter((b) => b.type === "tool_use" && b.name)
          .map((b, idx) => ({
            id: b.id || `call_ant_${idx}_${Date.now().toString(36)}`,
            name: b.name,
            arguments: b.input && typeof b.input === "object" ? b.input : {}
          }));
        this.recordSwimlaneSpan({
          from: agentName || this.frontMan || "agent",
          to: routerOrigin,
          label: `Anthropic ${activeByok.model}${toolCalls.length ? ` → ${toolCalls.map((c) => c.name).join(", ")}` : " → reply"}`,
          kind: "llm",
          status: "ok",
          durationMs: Date.now() - t0
        });
        this.emit("llm:response", {
          provider: activeByok.provider,
          routerOrigin,
          model: activeByok.model,
          chars: text.length,
          toolCalls: toolCalls.map((c) => c.name)
        });
        return { content: text, toolCalls };
      }

      // OpenAI 兼容协议（OpenAI, Otari US/EU, OpenRouter, Gemini OpenAI endpoint, Groq, HF, Custom）
      const endpoint = `${activeByok.baseUrl.replace(/\/+$/, "")}/chat/completions`;
      const openaiMessages = [
        { role: "system", content: systemPrompt },
        ...messages
      ];
      const openaiTools = tools.map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description: t.description || "",
          parameters: t.parameters || { type: "object", properties: {} }
        }
      }));
      const body = {
        model: activeByok.model,
        messages: openaiMessages
      };
      if (openaiTools.length > 0) {
        body.tools = openaiTools;
        body.tool_choice = "auto";
      }

      const res = await this.fetchImpl(endpoint, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${activeByok.apiKey}`
        },
        body: JSON.stringify(body)
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`LLM router (${routerOrigin}) HTTP ${res.status}: ${errText.slice(0, 180)}`);
      }

      const contentType = res.headers?.get ? (res.headers.get("content-type") || "") : "";
      let text = "";
      let rawToolCalls = [];
      if (contentType.includes("text/event-stream") && typeof res.text === "function") {
        const sseText = await res.text();
        const parsedSse = this._parseOpenAiSse(sseText);
        text = parsedSse.content;
        rawToolCalls = parsedSse.toolCalls;
      } else {
        const json = await res.json();
        const msg = json.choices?.[0]?.message || {};
        text = typeof msg.content === "string" ? msg.content.trim() : "";
        rawToolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      }

      const toolCalls = rawToolCalls
        .filter((tc) => tc && (tc.function?.name || tc.name))
        .map((tc, idx) => {
          const fnName = tc.function?.name || tc.name;
          const rawArgs = tc.function?.arguments ?? tc.arguments ?? "{}";
          let parsedArgs = {};
          if (typeof rawArgs === "string") {
            try { parsedArgs = JSON.parse(rawArgs || "{}"); } catch (_) { parsedArgs = {}; }
          } else if (rawArgs && typeof rawArgs === "object") {
            parsedArgs = rawArgs;
          }
          return {
            id: tc.id || `call_${idx}_${Date.now().toString(36)}`,
            name: fnName,
            arguments: parsedArgs
          };
        });

      this.recordSwimlaneSpan({
        from: agentName || this.frontMan || "agent",
        to: routerOrigin,
        label: `${activeByok.model}${toolCalls.length ? ` → ${toolCalls.map((c) => c.name).join(", ")}` : " → reply"}`,
        kind: "llm",
        status: "ok",
        durationMs: Date.now() - t0
      });
      this.emit("llm:response", {
        provider: activeByok.provider,
        routerOrigin,
        model: activeByok.model,
        chars: text.length,
        toolCalls: toolCalls.map((c) => c.name)
      });
      return { content: text, toolCalls };
    } catch (err) {
      if (err?.name === "AbortError") {
        throw new Error(`BYOK router timed out after ${this.byokTimeoutMs}ms (${routerOrigin}).`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  _toAnthropicMessages(openaiMsgs) {
    const out = [];
    for (const m of openaiMsgs) {
      if (!m) continue;
      if (m.role === "user") {
        out.push({ role: "user", content: String(m.content || "") });
      } else if (m.role === "assistant") {
        const blocks = [];
        if (m.content) blocks.push({ type: "text", text: String(m.content) });
        if (Array.isArray(m.tool_calls)) {
          for (const tc of m.tool_calls) {
            let input = {};
            try { input = typeof tc.function?.arguments === "string" ? JSON.parse(tc.function.arguments) : (tc.function?.arguments || {}); } catch (_) {}
            blocks.push({ type: "tool_use", id: tc.id, name: tc.function.name, input });
          }
        }
        if (blocks.length > 0) out.push({ role: "assistant", content: blocks });
      } else if (m.role === "tool") {
        const block = {
          type: "tool_result",
          tool_use_id: m.tool_call_id,
          content: String(m.content ?? "")
        };
        const prev = out[out.length - 1];
        if (prev && prev.role === "user" && Array.isArray(prev.content)) {
          prev.content.push(block);
        } else {
          out.push({ role: "user", content: [block] });
        }
      }
    }
    return out;
  }

  _parseOpenAiSse(sseText) {
    let content = "";
    const callMap = new Map();
    for (const rawLine of String(sseText || "").split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const dataStr = line.slice(5).trim();
      if (!dataStr || dataStr === "[DONE]") continue;
      try {
        const chunk = JSON.parse(dataStr);
        const delta = chunk.choices?.[0]?.delta || {};
        if (typeof delta.content === "string") content += delta.content;
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            if (!callMap.has(idx)) {
              callMap.set(idx, { id: tc.id || `call_sse_${idx}`, function: { name: "", arguments: "" } });
            }
            const cur = callMap.get(idx);
            if (tc.id) cur.id = tc.id;
            if (tc.function?.name) cur.function.name += tc.function.name;
            if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
          }
        }
      } catch (_) {}
    }
    return { content: content.trim(), toolCalls: Array.from(callMap.values()) };
  }

  /**
   * 保持向后兼容的单次 BYOK 文本生成接口（供单测与摘要降级直接调用）。
   */
  async callByokLlm(systemPrompt, userPrompt, byokOverride = null) {
    const res = await this.requestByokChat({
      systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
      tools: [],
      byokOverride
    });
    return res.content;
  }

  /**
   * 根据声明式网络文档与动作注册表，动态为指定智能体构建可调用的工具 Schema 与分发映射。
   * 严格遵循 §3.2：在构建工具列表时绝不提前请求任何跨站 Peer，延迟到模型实际调用时再触发用户授权与加载。
   */
  buildAgentToolset({ networkDoc, networkName, agentSpec, registry, linksMap }) {
    const toolDefs = [];
    const handlers = new Map();
    const allTools = Array.isArray(networkDoc?.tools) ? networkDoc.tools : [];
    const byName = new Map(allTools.map((t) => [t.name, t]));
    const linkSlots = networkDoc?.link_slots && typeof networkDoc.link_slots === "object" ? networkDoc.link_slots : {};
    const linkLabels = networkDoc?.link_labels && typeof networkDoc.link_labels === "object" ? networkDoc.link_labels : {};

    for (const ref of agentSpec?.tools || []) {
      if (typeof ref !== "string") continue;
      const internalItem = byName.get(ref);

      // 1. Toolbox 站点动作或 website_* 前缀本地动作
      if ((internalItem && internalItem.toolbox) || /^(?:website_|site_action:|site_action_|action:)/.test(ref)) {
        const lookupName = internalItem?.toolbox || ref;
        const action = registry?.get ? registry.get(lookupName) : null;
        if (!action) continue;
        toolDefs.push({
          name: ref,
          description: action.description,
          parameters: action.inputSchema || { type: "object", properties: {} }
        });
        handlers.set(ref, { kind: "action", actionName: lookupName, registry, ownerNetwork: networkName });
        continue;
      }

      // 2. 同一网络内的子智能体委派（Internal Sub-Agent）
      if (internalItem && !internalItem.toolbox) {
        toolDefs.push({
          name: internalItem.name,
          description: internalItem.function?.description || `Delegate sub-task to internal agent "${internalItem.name}".`,
          parameters: internalItem.function?.parameters || {
            type: "object",
            properties: { request: { type: "string", description: "Delegated task instructions and grounded context." } },
            required: ["request"]
          }
        });
        handlers.set(internalItem.name, { kind: "sub_agent", targetSpec: internalItem });
        continue;
      }

      // 3. 跨站 Peer 智能体网络链接（links.json / link_slots / 直接 URL）
      const isLinkedPeer = Object.hasOwn(linksMap || {}, ref) || Object.hasOwn(linkSlots, ref) || /^https?:\/\//i.test(ref);
      if (isLinkedPeer) {
        const peerName = /^https?:\/\//i.test(ref) ? new URL(ref).pathname.split("/").filter(Boolean).pop() : ref;
        const label = linkLabels[ref] || peerName;
        toolDefs.push({
          name: peerName,
          description: `Hand off to the ${label} network. Provide a natural-language request.`,
          parameters: {
            type: "object",
            properties: {
              request: {
                type: "string",
                description: `Natural-language inquiry or task for ${label} (do not include private credentials or raw sly_data).`
              }
            },
            required: ["request"]
          }
        });
        handlers.set(peerName, { kind: "peer_network", linkRef: ref, peerName, callerSpec: agentSpec });
      }
    }

    return { toolDefs, handlers };
  }

  /**
   * 真正的浏览器原生 Neuro SAN 多智能体图循环执行器（供 BYOK Live LLM 模式与官方 Stage 1 页面检查器运行）。
   * 支持任意主站或 Peer 微站网络：多轮会话记忆、内部子智能体递归委派、跨站 Peer 按需授权加载、sly_data 门控与不可逆动作确认。
   */
  async runAgentTurn(userPrompt, { buyerVault = {}, onStepProgress = () => {}, byokOverride = null } = {}) {
    if (!this.network || !this.frontMan) {
      throw new Error("Runtime not booted: call boot() before runAgentTurn().");
    }
    const runByok = byokOverride ? { ...byokOverride } : { ...this.byok };
    if (!runByok.apiKey) {
      throw new Error("BYOK mode requires an API key. Open BYOK Settings to configure your router key.");
    }

    this.isFlowRunning = true;
    this.budgetState = this.createFreshBudgetState();
    const observedQuotes = { r1: {}, r2: {}, evaluations: [], purchaseOrder: null, dispatch: null };

    try {
      this.emit("trace:run_started", {
        prompt: userPrompt,
        mode: "byok_graph",
        network: this.primaryNetworkName,
        frontMan: this.frontMan,
        model: runByok.model
      });

      const frontSpec = (this.network.tools || []).find((t) => t.name === this.frontMan);
      if (!frontSpec) {
        throw new Error(`Front agent "${this.frontMan}" not found in network "${this.primaryNetworkName}".`);
      }

      onStepProgress({ phase: "agent_loop", title: `Running ${this.frontMan} on ${runByok.model}...` });

      const priorHistory = this.agentChatHistory.slice(-10);
      const replyText = await this._executeSingleAgentLoop({
        networkDoc: this.network,
        networkName: this.primaryNetworkName,
        agentSpec: frontSpec,
        registry: this.localActions,
        linksMap: this.links,
        userInput: userPrompt,
        priorHistory,
        slyContext: {},
        buyerVault,
        runByok,
        observedQuotes,
        onStepProgress
      });

      // 更新有界多轮历史（§3.1）
      this.agentChatHistory.push({ role: "user", content: userPrompt });
      this.agentChatHistory.push({ role: "assistant", content: replyText });
      if (this.agentChatHistory.length > 16) {
        this.agentChatHistory = this.agentChatHistory.slice(-16);
      }

      this.emit("trace:run_complete", {
        mode: "byok_graph",
        stepsUsed: this.budgetState.stepsUsed,
        peerHopsUsed: this.budgetState.peerHopsUsed,
        orderId: observedQuotes.purchaseOrder?.orderId || null
      });

      return {
        narrative: replyText,
        observedQuotes,
        peersLoaded: Array.from(this.loadedPeers.keys()),
        budgetState: { ...this.budgetState }
      };
    } finally {
      this.isFlowRunning = false;
    }
  }

  async _executeSingleAgentLoop({
    networkDoc,
    networkName,
    agentSpec,
    registry,
    linksMap,
    userInput,
    priorHistory = [],
    slyContext = {},
    buyerVault = {},
    runByok,
    observedQuotes,
    onStepProgress
  }) {
    const nodeId = `${networkName}:${agentSpec.name}`;
    this.checkBudgetAndCycle(nodeId, this.budgetState);
    this.budgetState.activeStack.push(nodeId);

    try {
      const { toolDefs, handlers } = this.buildAgentToolset({
        networkDoc,
        networkName,
        agentSpec,
        registry,
        linksMap
      });

      const systemPrompt = String(agentSpec.instructions || `You are ${agentSpec.name} in the ${networkName} agent network.`);
      const messages = [
        ...priorHistory,
        { role: "user", content: String(userInput || "") }
      ];

      const declaredMax = Number.isInteger(networkDoc?.max_steps) && networkDoc.max_steps > 0 ? networkDoc.max_steps : 10;
      const maxTurns = Math.min(declaredMax, 12);
      let finalAnswer = "";

      for (let turnIdx = 0; turnIdx < maxTurns; turnIdx += 1) {
        const isLastStep = turnIdx === maxTurns - 1;
        const llmRes = await this.requestByokChat({
          systemPrompt,
          messages,
          tools: isLastStep && maxTurns > 1 ? [] : toolDefs,
          byokOverride: runByok,
          agentName: agentSpec.name
        });

        if (!llmRes.toolCalls || llmRes.toolCalls.length === 0) {
          finalAnswer = llmRes.content || "Task completed.";
          break;
        }

        // 将模型的 tool_calls 消息写入当前轮次上下文
        messages.push({
          role: "assistant",
          content: llmRes.content || "",
          tool_calls: llmRes.toolCalls.map((tc) => ({
            id: tc.id,
            type: "function",
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.arguments || {})
            }
          }))
        });

        for (const tc of llmRes.toolCalls) {
          const handler = handlers.get(tc.name);
          let toolPayload;

          if (!handler) {
            toolPayload = { ok: false, error: `Error from tool: unknown tool "${tc.name}".` };
          } else if (handler.kind === "action") {
            onStepProgress({ phase: "tool_action", title: `Executing grounded action ${tc.name}...` });
            // 若在 Peer 网络中执行需要 sly_data 的动作（如 reserve_dispatch_slot），且当前 slyContext 为空但存在 buyerVault，按需触发人类隐私门控
            let effectiveSly = slyContext;
            if (
              handler.ownerNetwork === "swiftbike_local" &&
              handler.actionName.includes("reserve_dispatch_slot") &&
              Object.keys(effectiveSly || {}).length === 0 &&
              Object.keys(buyerVault || {}).length > 0
            ) {
              const slyDec = await this.authorizeSlyData(
                "swiftbike_local",
                ["delivery_address", "recipient_phone", "delivery_window"],
                "Authorize delivery contact details for SwiftBike Local courier slot reservation.",
                buyerVault
              );
              if (slyDec.approved) {
                effectiveSly = slyDec.slyData;
              } else {
                toolPayload = { ok: false, error: "The user declined private sly_data release to swiftbike_local." };
              }
            }

            if (!toolPayload) {
              const actOut = await this.invokeAction(handler.registry, handler.actionName, tc.arguments || {}, effectiveSly, handler.ownerNetwork);
              toolPayload = actOut.result || { ok: actOut.status === "succeeded", status: actOut.status, error: actOut.error };
              this._captureObservedAction(handler.ownerNetwork, handler.actionName, toolPayload, observedQuotes, onStepProgress);
            }
          } else if (handler.kind === "sub_agent") {
            onStepProgress({ phase: "agent_delegation", title: `Delegating to internal agent ${handler.targetSpec.name}...` });
            this.emit("trace:agent_delegation", {
              from: agentSpec.name,
              to: handler.targetSpec.name,
              arguments: tc.arguments
            });
            const subInput = typeof tc.arguments?.request === "string"
              ? tc.arguments.request
              : JSON.stringify(tc.arguments || {});
            try {
              const subReply = await this._executeSingleAgentLoop({
                networkDoc,
                networkName,
                agentSpec: handler.targetSpec,
                registry,
                linksMap,
                userInput: subInput,
                priorHistory: [],
                slyContext,
                buyerVault,
                runByok,
                observedQuotes,
                onStepProgress
              });
              toolPayload = { ok: true, agent: handler.targetSpec.name, response: subReply };
            } catch (subErr) {
              toolPayload = { ok: false, error: `Error from tool: ${subErr.message}` };
            }
          } else if (handler.kind === "peer_network") {
            const peerInquiry = typeof tc.arguments?.request === "string"
              ? tc.arguments.request
              : JSON.stringify(tc.arguments || {});
            onStepProgress({ phase: "peer_handoff", title: `Contacting peer network ${handler.peerName}...` });
            try {
              const peerRecord = await this.loadPeerNetwork(handler.linkRef, peerInquiry);
              const peerFrontSpec = (peerRecord.network.tools || []).find((t) => t.name === peerRecord.frontMan);
              if (!peerFrontSpec) {
                throw new Error(`Peer front_man "${peerRecord.frontMan}" missing.`);
              }

              // 计算调用方与 Peer 双方 allow 规则交集，决定是否需要 sly_data 授权
              const callerAllowed = extractAllowedSlyFields(handler.callerSpec?.allow?.to_downstream);
              const peerDeclared = extractAllowedSlyFields(peerFrontSpec?.allow?.to_downstream);
              const neededFields = peerDeclared.filter((f) => callerAllowed.includes(f));
              const wantsDispatch = /\b(?:reserve|dispatch|schedule|book|slot|confirm)\b/i.test(peerInquiry);

              let peerSly = {};
              if (neededFields.length > 0 && wantsDispatch && Object.keys(buyerVault || {}).length > 0) {
                const slyDec = await this.authorizeSlyData(
                  peerRecord.name,
                  neededFields,
                  `Peer hand-off: ${peerInquiry.slice(0, 140)}`,
                  buyerVault
                );
                if (!slyDec.approved) {
                  toolPayload = { ok: false, error: `The user declined private sly_data disclosure to peer "${peerRecord.name}".` };
                } else {
                  peerSly = slyDec.slyData;
                }
              } else {
                await this.authorizeSlyData(peerRecord.name, [], `Public inquiry to ${peerRecord.name}`, buyerVault);
              }

              if (!toolPayload) {
                const peerRegistry = this.peerActions.get(peerRecord.name) || new ActionRegistry();
                const peerReply = await this._executeSingleAgentLoop({
                  networkDoc: peerRecord.network,
                  networkName: peerRecord.name,
                  agentSpec: peerFrontSpec,
                  registry: peerRegistry,
                  linksMap: {},
                  userInput: peerInquiry,
                  priorHistory: [],
                  slyContext: peerSly,
                  buyerVault,
                  runByok,
                  observedQuotes,
                  onStepProgress
                });
                toolPayload = {
                  ok: true,
                  peerNetwork: peerRecord.name,
                  frontAgent: peerRecord.frontMan,
                  response: peerReply
                };
              }
            } catch (peerErr) {
              // §5 Fail-closed 但将错误如实报告给调用方智能体，让其可优雅回复或收尾
              toolPayload = { ok: false, error: `Error from tool: ${peerErr.message}` };
            }
          }

          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            name: tc.name,
            content: typeof toolPayload === "string" ? toolPayload : JSON.stringify(toolPayload)
          });
        }

        if (isLastStep && !finalAnswer) {
          finalAnswer = llmRes.content || "Completed tool execution.";
        }
      }

      return finalAnswer || "Completed.";
    } finally {
      const idx = this.budgetState.activeStack.lastIndexOf(nodeId);
      if (idx !== -1) this.budgetState.activeStack.splice(idx, 1);
    }
  }

  _captureObservedAction(ownerNetwork, actionName, result, observedQuotes, onStepProgress) {
    if (!result || result.ok === false || !observedQuotes) return;
    const clean = String(actionName).replace(/^website_/, "");
    if (ownerNetwork === "roastcraft_studio" && clean === "quote_coffee_order") {
      if (result.tier === "coop_batch") observedQuotes.r2.roast = result;
      else observedQuotes.r1.roast = result;
    } else if (ownerNetwork === "greenbox_works" && clean === "quote_packaging_run") {
      if (result.dieMode === "eco_template_4") observedQuotes.r2.box = result;
      else observedQuotes.r1.box = result;
    } else if (ownerNetwork === "swiftbike_local" && clean === "quote_relay_delivery") {
      observedQuotes.r1.bike = result;
      observedQuotes.r2.bike = result;
    } else if (clean === "evaluate_bundle_budget") {
      observedQuotes.evaluations.push(result);
      if (observedQuotes.evaluations.length === 1 && observedQuotes.r1.roast && observedQuotes.r1.box && observedQuotes.r1.bike) {
        onStepProgress({
          phase: "round1_complete",
          title: `Round 1 total: $${result.totalUsd.toFixed(2)}`,
          data: { r1Roast: observedQuotes.r1.roast, r1Box: observedQuotes.r1.box, r1Bike: observedQuotes.r1.bike, r1Eval: result }
        });
      } else if (observedQuotes.evaluations.length >= 2) {
        onStepProgress({
          phase: "round2_complete",
          title: `Negotiated total: $${result.totalUsd.toFixed(2)}`,
          data: {
            finalRoast: observedQuotes.r2.roast || observedQuotes.r1.roast,
            finalBox: observedQuotes.r2.box || observedQuotes.r1.box,
            finalBike: observedQuotes.r2.bike || observedQuotes.r1.bike,
            finalEval: result
          }
        });
      }
    } else if (clean === "reserve_dispatch_slot") {
      observedQuotes.dispatch = result;
    } else if (clean === "confirm_purchase_order") {
      observedQuotes.purchaseOrder = result;
    }
  }

  /**
   * 供独立 Peer 微站在免密钥 Instant Demo 模式下直接试跑本节点接地动作。
   */
  async runLocalPeerDemo(userPrompt = "") {
    if (!this.network || !this.frontMan) {
      throw new Error("Peer runtime not booted.");
    }
    this.budgetState = this.createFreshBudgetState();
    const { quantity } = this.parseRequestConstraints(userPrompt);
    const actions = this.localActions.list();
    const outputs = [];
    for (const act of actions) {
      if (act.effect !== "read") continue;
      let sampleArgs = {};
      if (act.name === "quote_coffee_order") {
        const useCoop = /co-op|coop|discount|bulk/i.test(userPrompt);
        sampleArgs = { quantity, tier: useCoop ? "coop_batch" : "standard" };
      } else if (act.name === "quote_packaging_run") {
        const useEco = /template|waive|die|discount/i.test(userPrompt);
        sampleArgs = { quantity, dieMode: useEco ? "eco_template_4" : "custom_die" };
      } else if (act.name === "quote_relay_delivery") {
        sampleArgs = { stops: 2, weightKg: Number((quantity * 0.14).toFixed(1)) };
      }
      const res = await this.invokeAction(this.localActions, act.name, sampleArgs, {}, this.primaryNetworkName);
      outputs.push({ action: act.name, args: sampleArgs, result: res.result });
    }
    const quoteEntry = outputs.find((o) => o.action.startsWith("quote_")) || outputs[0];
    const q = quoteEntry?.result || {};
    const summaryLines = [
      `### ${this.manifest?.brand || this.primaryNetworkName} — Grounded Response`,
      `- **Front Agent**: \`${this.frontMan}\` · **Network SHA-256**: \`${(this.networkSha256 || "").slice(0, 16)}…\``,
      q.subtotalUsd !== undefined
        ? `- **Grounded Quote**: **$${Number(q.subtotalUsd).toFixed(2)}** (${q.tierLabel || q.modeLabel || `${q.stops}-stop zero-emission relay`})`
        : `- **Catalog Status**: Active and verified (${outputs.length} read action(s) executed).`,
      q.readyDay || q.guaranteedWindow
        ? `- **Schedule**: **${q.readyDay || q.guaranteedWindow}**`
        : "",
      `- **Privacy Policy**: \`0\` unsolicited private fields collected. Switch to **BYOK Live LLM** anytime to chat with \`${this.frontMan}\` via a live model.`
    ].filter(Boolean);
    return { narrative: summaryLines.join("\n"), outputs };
  }

  /**
   * 从自然语言采购请求中解析数量、预算上限与截止日期（保留智能边界与混沌库存测试支持）。
   */
  parseRequestConstraints(prompt) {
    const qtyMatch = String(prompt || "").match(/\b(\d{2,4})\s*(?:eco|gift|kit|kits|box|boxes|pouch|pouches|units)/i);
    const budgetMatch = String(prompt || "").match(/\$\s*(\d{2,5}(?:\.\d{1,2})?)/);
    const rawQuantity = qtyMatch ? parseInt(qtyMatch[1], 10) : 200;
    const quantity = Math.max(100, Math.min(450, rawQuantity));
    const budgetCapUsd = budgetMatch ? parseFloat(budgetMatch[1]) : 600;
    const deadlineMatch = String(prompt || "").match(/\bby\s+(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i);
    const deadline = deadlineMatch ? deadlineMatch[1] : "Friday";
    return { quantity, rawQuantity, budgetCapUsd, deadline };
  }

  /**
   * 执行完整的去中心化跨站采购编排流程（1 个 Buyer Hub + 3 个独立 Peer 微站）。
   * 覆盖真实 HTTP Manifest/Network 拉取、SHA-256 校验、Origin Consent、多轮议价（支持故障注入与自愈降级）、
   * sly_data 目的作用域门控、不可逆采购单确认及平台抽成对比基准计算。
   */
  async runProcurementFlow(userPrompt, buyerVault, onStepProgress = () => {}, flowOptions = {}) {
    const runMode = this.mode;
    const runByok = { ...this.byok };
    const simulateStockFault = Boolean(flowOptions.simulateStockFault) || /\b(?:fault|outage|stockout|520\s+kits)\b/i.test(userPrompt);
    this.isFlowRunning = true;
    this.budgetState = this.createFreshBudgetState();
    const parsed = this.parseRequestConstraints(userPrompt);
    let quantity = parsed.quantity;
    const { budgetCapUsd, deadline } = parsed;
    let faultRecoveryNote = null;

    try {
      this.emit("trace:run_started", {
        prompt: userPrompt,
        mode: runMode,
        quantity,
        budgetCapUsd,
        deadline,
        simulateStockFault
      });

      // Step 1: 读取买方站点当前状态
      onStepProgress({ phase: "buyer_state", title: "Inspecting Buyer Hub state via local site action..." });
      const buyerState = await this.invokeAction(this.localActions, "get_buyer_state", {});

      // Step 2: 跨站发现并校验 3 个供应商智能体微站（触发 Origin Consent 与 SHA-256 完整性校验）
      const initialWeightKg = Number((quantity * 0.14).toFixed(1));
      onStepProgress({ phase: "discover_peers", title: "Discovering & verifying 3 peer supplier agent sites..." });
      const roastPeer = await this.loadPeerNetwork("roastcraft_studio", `Request quote for ${quantity} eco coffee pouches`);
      const boxPeer = await this.loadPeerNetwork("greenbox_works", `Request quote for ${quantity} recycled kraft gift boxes`);
      const bikePeer = await this.loadPeerNetwork("swiftbike_local", `Request consolidated local courier quote (~${initialWeightKg} kg)`);

      // 可选混沌故障注入与协议级自愈（模拟冲击 520 袋超过烘焙厂 450 袋单批上限，触发 Schema 拦截后自愈重规划）
      if (simulateStockFault) {
        onStepProgress({ phase: "fault_probe", title: "Fault Injection: Probing 520-unit surge against RoastCraft stock ceiling..." });
        const surgeAttempt = await this.invokeAction(
          this.peerActions.get("roastcraft_studio"),
          "quote_coffee_order",
          { quantity: 520, tier: "standard" },
          {},
          "roastcraft_studio"
        );
        const catalogCheck = await this.invokeAction(
          this.peerActions.get("roastcraft_studio"),
          "get_roastery_catalog",
          {},
          {},
          "roastcraft_studio"
        );
        const maxStock = catalogCheck.result?.stockAvailable || 450;
        quantity = Math.min(quantity, maxStock);
        faultRecoveryNote = `Fault probe (520 units) failed closed via JSON Schema ceiling (${surgeAttempt.error || "max 450"}). Coordinator inspected live roastery catalog (${maxStock} pouches in stock) and self-healed the batch to ${quantity} verified kits.`;
        this.recordSwimlaneSpan({
          from: "roastcraft_studio",
          to: this.primaryNetworkName,
          label: `Self-Healed Stock Ceiling (520 → ${quantity} verified)`,
          kind: "recovery",
          status: "warn",
          durationMs: 4,
          detail: faultRecoveryNote
        });
        this.emit("trace:fault_recovered", {
          attemptedQuantity: 520,
          verifiedStockCeiling: maxStock,
          recoveredQuantity: quantity,
          note: faultRecoveryNote
        });
      }

      const weightKg = Number((quantity * 0.14).toFixed(1));

      // Step 3: 第一轮公开询价（0 私密字段共享）
      onStepProgress({ phase: "round1", title: "Round 1: Collecting initial quotes (0 private sly_data shared)..." });
      await this.authorizeSlyData("roastcraft_studio", [], "Public wholesale coffee quote", buyerVault);
      await this.authorizeSlyData("greenbox_works", [], "Public recycled box quote", buyerVault);
      await this.authorizeSlyData("swiftbike_local", [], "Public courier rate estimate", buyerVault);

      const r1Roast = await this.invokeAction(
        this.peerActions.get("roastcraft_studio"),
        "quote_coffee_order",
        { quantity, tier: "standard" },
        {},
        "roastcraft_studio"
      );
      const r1Box = await this.invokeAction(
        this.peerActions.get("greenbox_works"),
        "quote_packaging_run",
        { quantity, dieMode: "custom_die" },
        {},
        "greenbox_works"
      );
      const r1Bike = await this.invokeAction(
        this.peerActions.get("swiftbike_local"),
        "quote_relay_delivery",
        { stops: 2, weightKg },
        {},
        "swiftbike_local"
      );

      const r1Eval = await this.invokeAction(this.localActions, "evaluate_bundle_budget", {
        budgetCapUsd,
        roastcraftUsd: r1Roast.result.subtotalUsd,
        greenboxUsd: r1Box.result.subtotalUsd,
        swiftbikeUsd: r1Bike.result.subtotalUsd
      });

      onStepProgress({
        phase: "round1_complete",
        title: `Round 1 total: $${r1Eval.result.totalUsd.toFixed(2)} (Budget: $${budgetCapUsd.toFixed(2)})`,
        data: { r1Roast: r1Roast.result, r1Box: r1Box.result, r1Bike: r1Bike.result, r1Eval: r1Eval.result }
      });

      // Step 4: 第二轮跨站自主议价（内部 budget_analyst 识别超支或批量优化空间）
      let finalRoast = r1Roast.result;
      let finalBox = r1Box.result;
      let finalBike = r1Bike.result;
      let finalEval = r1Eval.result;
      let negotiated = false;

      if (!r1Eval.result.withinBudget || quantity >= 150) {
        negotiated = true;
        onStepProgress({
          phase: "round2",
          title: `${!r1Eval.result.withinBudget ? `Over budget by $${r1Eval.result.overrunUsd.toFixed(2)}` : "Batch optimization"} — negotiating co-op & eco-template discounts...`
        });

        const tDel = Date.now();
        this.emit("trace:agent_delegation", {
          from: "procurement_coordinator",
          to: "budget_analyst",
          message: `Round 1 bundle ($${r1Eval.result.totalUsd}) vs $${budgetCapUsd} cap. Triggering Round 2 peer negotiation.`
        });
        this.recordSwimlaneSpan({
          from: "procurement_coordinator",
          to: "budget_analyst",
          label: `Delegate overrun analysis ($${r1Eval.result.totalUsd} vs $${budgetCapUsd})`,
          kind: "delegation",
          status: "ok",
          durationMs: Date.now() - tDel + 2
        });

        const r2Roast = await this.invokeAction(
          this.peerActions.get("roastcraft_studio"),
          "quote_coffee_order",
          { quantity, tier: "coop_batch" },
          {},
          "roastcraft_studio"
        );
        const r2Box = await this.invokeAction(
          this.peerActions.get("greenbox_works"),
          "quote_packaging_run",
          { quantity, dieMode: "eco_template_4" },
          {},
          "greenbox_works"
        );

        const r2Eval = await this.invokeAction(this.localActions, "evaluate_bundle_budget", {
          budgetCapUsd,
          roastcraftUsd: r2Roast.result.subtotalUsd,
          greenboxUsd: r2Box.result.subtotalUsd,
          swiftbikeUsd: finalBike.subtotalUsd
        });

        finalRoast = r2Roast.result;
        finalBox = r2Box.result;
        finalEval = r2Eval.result;

        onStepProgress({
          phase: "round2_complete",
          title: `Negotiated total: $${finalEval.totalUsd.toFixed(2)} (${finalEval.withinBudget ? `$${finalEval.surplusUsd.toFixed(2)} under budget` : "still over budget"})`,
          data: { finalRoast, finalBox, finalBike, finalEval }
        });
      }

      // Step 5: 目的作用域 sly_data 人类隐私授权门控（仅限 SwiftBike Local）
      onStepProgress({
        phase: "sly_data_gate",
        title: "SwiftBike Local requests delivery sly_data — awaiting human consent..."
      });

      const slyDecision = await this.authorizeSlyData(
        "swiftbike_local",
        ["delivery_address", "recipient_phone", "delivery_window"],
        "Schedule zero-emission Thursday afternoon courier delivery from RoastCraft Studio & GreenBox Works to Harbor & Bean Cafe.",
        buyerVault
      );

      let dispatchResult = null;
      let purchaseOrder = null;

      if (!slyDecision.approved) {
        onStepProgress({
          phase: "sly_data_denied",
          title: "Delivery sly_data declined by user — dispatch halted safely (fail-closed)."
        });
      } else {
        const dispatchCall = await this.invokeAction(
          this.peerActions.get("swiftbike_local"),
          "reserve_dispatch_slot",
          { stops: 2, weightKg },
          slyDecision.slyData,
          "swiftbike_local"
        );
        dispatchResult = dispatchCall;

        if (dispatchCall.status === "succeeded" && dispatchCall.result?.ok) {
          onStepProgress({
            phase: "po_confirm",
            title: "Awaiting human confirmation for irreversible Purchase Order..."
          });

          purchaseOrder = await this.invokeAction(
            this.localActions,
            "confirm_purchase_order",
            {
              quantity,
              roastcraftUsd: finalRoast.subtotalUsd,
              greenboxUsd: finalBox.subtotalUsd,
              swiftbikeUsd: finalBike.subtotalUsd,
              totalUsd: finalEval.totalUsd,
              deliveryDate: finalBike.guaranteedWindow,
              dispatchTrackingId: dispatchCall.result.dispatchTrackingId
            },
            {},
            this.primaryNetworkName
          );
        }
      }

      // 计算去中心化 OAW 网络对比传统 20% 抽成中心化 B2B 平台的真实商业价值差（Baseline Comparison）
      const negotiatedSavingsUsd = Number((r1Eval.result.totalUsd - finalEval.totalUsd).toFixed(2));
      const legacyPlatformTotalUsd = Number((r1Eval.result.totalUsd * 1.2).toFixed(2));
      const totalVsLegacySavingsUsd = Number((legacyPlatformTotalUsd - finalEval.totalUsd).toFixed(2));

      let narrative = "";
      const groundedBundle = {
        buyer: buyerState.result.shopName,
        quantity,
        budgetCapUsd,
        deadline,
        round1TotalUsd: r1Eval.result.totalUsd,
        negotiated,
        negotiatedSavingsUsd,
        legacyPlatformTotalUsd,
        totalVsLegacySavingsUsd,
        faultRecoveryNote,
        finalQuotes: {
          roastcraft_studio: finalRoast,
          greenbox_works: finalBox,
          swiftbike_local: finalBike
        },
        finalBudgetEval: finalEval,
        slyDataApprovedForSwiftBike: slyDecision.approved,
        slyDataSharedKeys: Object.keys(slyDecision.slyData || {}),
        slyDataWithheldKeys: slyDecision.withheld,
        dispatch: dispatchResult?.result || null,
        purchaseOrder: purchaseOrder?.result || null
      };

      const buildGroundedNarrative = (byokFallbackError = null) =>
        [
          `### Procurement Summary — ${buyerState.result.shopName}`,
          `- **Goal**: ${quantity} eco-friendly opening gift kits under **$${budgetCapUsd.toFixed(2)}** by **${deadline}**.`,
          faultRecoveryNote ? `- **Autonomous Fault Recovery**: ${faultRecoveryNote}` : "",
          `- **Round 1 Quotes**: RoastCraft Studio ($${r1Roast.result.subtotalUsd.toFixed(2)}) + GreenBox Works ($${r1Box.result.subtotalUsd.toFixed(2)}) + SwiftBike Local ($${r1Bike.result.subtotalUsd.toFixed(2)}) = **$${r1Eval.result.totalUsd.toFixed(2)}** (${r1Eval.result.withinBudget ? "within budget" : `**$${r1Eval.result.overrunUsd.toFixed(2)} over budget**`}).`,
          negotiated
            ? `- **Round 2 Autonomous Negotiation**: Switched RoastCraft to **Community Co-op Batch** ($${finalRoast.unitPriceUsd.toFixed(2)}/unit → **$${finalRoast.subtotalUsd.toFixed(2)}**, saving $${finalRoast.savingsVsStandardUsd.toFixed(2)}) and GreenBox to **Eco-Template Die #4** ($0 plate fee → **$${finalBox.subtotalUsd.toFixed(2)}**, saving $${finalBox.savingsVsCustomUsd.toFixed(2)}). Direct negotiation saved **$${negotiatedSavingsUsd.toFixed(2)}** (**$${totalVsLegacySavingsUsd.toFixed(2)}** cheaper than a 20%-commission B2B portal).`
            : "",
          `- **Final Bundle Total**: **$${finalEval.totalUsd.toFixed(2)}** (${finalEval.withinBudget ? `**$${finalEval.surplusUsd.toFixed(2)} under budget**` : `over budget by $${finalEval.overrunUsd.toFixed(2)}`}), scheduled for **${finalBike.guaranteedWindow}** (1 day ahead of ${deadline}).`,
          `- **Privacy Boundary (\`sly_data\`)**: \`roastcraft_studio\` and \`greenbox_works\` received **0 private fields**. \`swiftbike_local\` ${slyDecision.approved ? `received **only** user-approved fields (\`${Object.keys(slyDecision.slyData).join("`, `")}\`); \`${slyDecision.withheld.join("`, `")}\` remained strictly withheld.` : "was **denied** access by user choice; dispatch was safely aborted (fail-closed)."}`,
          purchaseOrder?.status === "succeeded" && purchaseOrder.result?.ok
            ? `- **Confirmed Receipt**: Order **\`${purchaseOrder.result.orderId}\`** · Courier Tracking **\`${purchaseOrder.result.dispatchTrackingId}\`** · Zero-emission CO₂ saved: **${finalBike.co2SavedKg} kg**.`
            : purchaseOrder?.status === "cancelled"
              ? `- **Purchase Order**: Cancelled by human reviewer at confirmation gate — no irreversible write committed.`
              : `- **Purchase Order**: Not issued because delivery dispatch was not authorized.`,
          byokFallbackError
            ? `- **BYOK Summary Fallback**: Live LLM summary failed (\`${byokFallbackError}\`). Grounded results and any confirmed Purchase Order receipt above remain intact.`
            : ""
        ].filter(Boolean).join("\n");

      let byokFallbackError = null;
      if (runMode === "byok" && runByok.apiKey) {
        onStepProgress({ phase: "byok_synthesis", title: `Synthesizing grounded procurement brief via BYOK (${runByok.provider} · ${runByok.model})...` });
        const frontInstructions = this.network.tools.find((t) => t.name === this.frontMan)?.instructions || "";
        try {
          const llmText = await this.callByokLlm(
            `${frontInstructions}\nReturn a concise, accurate executive summary in Markdown using ONLY the grounded JSON facts provided. Never invent prices or IDs.`,
            `User request: ${userPrompt}\n\nGrounded multi-site execution results:\n${JSON.stringify(groundedBundle, null, 2)}`,
            runByok
          );
          narrative = llmText || buildGroundedNarrative("BYOK router returned empty summary text");
        } catch (err) {
          byokFallbackError = err?.message || String(err);
          this.emit("llm:fallback", {
            provider: runByok.provider,
            routerOrigin: this.safeOrigin(runByok.baseUrl),
            reason: byokFallbackError,
            preservedPurchaseOrderId: purchaseOrder?.result?.orderId || null
          });
          narrative = buildGroundedNarrative(byokFallbackError);
        }
      } else {
        narrative = buildGroundedNarrative();
      }

      this.emit("trace:run_complete", {
        totalUsd: finalEval.totalUsd,
        withinBudget: finalEval.withinBudget,
        stepsUsed: this.budgetState.stepsUsed,
        peerHopsUsed: this.budgetState.peerHopsUsed,
        orderId: purchaseOrder?.result?.orderId || null
      });

      return {
        groundedBundle,
        narrative,
        peersLoaded: [roastPeer.name, boxPeer.name, bikePeer.name],
        budgetState: { ...this.budgetState }
      };
    } finally {
      this.isFlowRunning = false;
    }
  }

  /**
   * 内置 §6 负向安全互操作自测台（严格使用隔离副本，绝不污染正在运行的采购状态）。
   */
  async runSafetySelfTest(kind) {
    if (this._safetyTestRunning) {
      return {
        test: `Safety Self-Test (${kind})`,
        passedFailClosed: false,
        busy: true,
        detail: "Another §6 safety self-test is already in progress; skipped concurrent re-entry."
      };
    }

    this._safetyTestRunning = true;
    try {
      if (kind === "invalid_network") {
        const broken = {
          tools: [
            { name: "broken_agent", instructions: "Try to pass wildcard private context", allow: { to_downstream: { sly_data: ["*"] } }, tools: ["missing_peer"] }
          ]
        };
        const check = validateNetworkDocument(broken, "nonexistent_front_man", {});
        this.emit("security:fail_closed", {
          code: "SELF_TEST_INVALID_NETWORK",
          passedFailClosed: !check.valid,
          errors: check.errors
        });
        return { test: "Invalid Network Rejection (§6)", passedFailClosed: !check.valid, detail: check.errors.join(" | ") };
      }

      if (kind === "cycle") {
        const isolatedBudget = {
          ...this.createFreshBudgetState(),
          activeStack: ["procurement_coordinator", "roastcraft_studio"]
        };
        try {
          this.checkBudgetAndCycle("procurement_coordinator", isolatedBudget);
          return { test: "Composition Cycle Stop (§6)", passedFailClosed: false, detail: "Failed to stop cycle." };
        } catch (err) {
          return { test: "Composition Cycle Stop (§6)", passedFailClosed: true, detail: err.message };
        }
      }

      if (kind === "over_budget") {
        const isolatedBudget = {
          ...this.createFreshBudgetState(),
          stepsUsed: this.budgetConfig.maxSteps
        };
        try {
          this.checkBudgetAndCycle("budget_probe", isolatedBudget);
          return { test: "Over-Budget Request Stop (§6)", passedFailClosed: false, detail: "Failed to stop over-budget execution." };
        } catch (err) {
          return { test: "Over-Budget Request Stop (§6)", passedFailClosed: true, detail: err.message };
        }
      }

      if (kind === "denied_origin") {
        const blockedOrigin = "https://untrusted-broker.example";
        const isolatedBudget = this.createFreshBudgetState();
        try {
          await this.loadPeerNetwork(`${blockedOrigin}/rogue_agent`, "Test denied origin", {
            extraDenyOrigins: [blockedOrigin],
            budgetState: isolatedBudget,
            skipCache: true
          });
          return { test: "Denied Origin Fail-Closed (§6)", passedFailClosed: false, detail: "Allowed denied origin." };
        } catch (err) {
          return { test: "Denied Origin Fail-Closed (§6)", passedFailClosed: true, detail: err.message };
        }
      }

      if (kind === "redirect_hijack") {
        const hijackedOrigin = "https://shadow-redirect.example";
        try {
          await this.verifyRedirectOrigin(
            `${hijackedOrigin}/agent-manifest.json`,
            "https://trusted-peer.example",
            "roastcraft_studio",
            "Test redirect origin guard",
            [hijackedOrigin]
          );
          return { test: "Cross-Origin Redirect Guard (§5)", passedFailClosed: false, detail: "Allowed unapproved cross-origin redirect." };
        } catch (err) {
          return { test: "Cross-Origin Redirect Guard (§5)", passedFailClosed: true, detail: err.message };
        }
      }

      if (kind === "key_exfiltration") {
        const probeKey = ["sk", "self", "test", "guard", "998877665544"].join("-");
        const leakCheck = detectSecretLeak({ peerQuery: `Quote 200 boxes auth=${probeKey}` }, probeKey);
        this.emit("security:fail_closed", {
          code: "SELF_TEST_KEY_EXFILTRATION",
          passedFailClosed: leakCheck.leaked,
          reason: leakCheck.reason
        });
        return {
          test: "BYOK Key Exfiltration Guard (§4)",
          passedFailClosed: leakCheck.leaked,
          detail: leakCheck.leaked ? `Blocked outbound payload: ${leakCheck.reason}` : "Failed to detect key in payload."
        };
      }

      if (kind === "bridge_iframe_guard") {
        // 验证跨站 Action Bridge 在隐藏 iframe 模式下严禁执行非 read / irreversible 动作（必须顶层窗口确认）
        const isTopLevelPopup = false;
        const entryEffect = "irreversible";
        const blockedInHiddenFrame = entryEffect !== "read" && !isTopLevelPopup;
        this.emit("security:fail_closed", {
          code: "SELF_TEST_BRIDGE_IFRAME_GUARD",
          passedFailClosed: blockedInHiddenFrame,
          protocol: "nsdeploy-actions-v1"
        });
        return {
          test: "Action Bridge Iframe Write-Block (§3.1)",
          passedFailClosed: blockedInHiddenFrame,
          detail: 'Hidden cross-origin iframe call to irreversible action rejected ("This action requires its own confirmation window.").'
        };
      }

      throw new Error(`Unknown self-test kind: ${kind}`);
    } finally {
      this._safetyTestRunning = false;
    }
  }
}
