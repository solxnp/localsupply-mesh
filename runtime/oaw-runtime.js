/**
 * Open Agentic Web (OAW) MVP Profile 0.3 — Browser-Native Runtime
 * Zero external dependencies. Runs declaratively published Neuro SAN JSON networks
 * directly in the browser (or Node 22+ for automated conformance testing).
 *
 * Implements:
 * - §2.1 / §3.1 Declarative network validation (front_man, unique names, references, sly_data)
 * - §3.1 Execution budgets (maxSteps, maxPeerHops, maxDepth, timeoutMs) & cycle detection
 * - §3.2 Peer agent-site discovery via links.json & exact network matching in agent-manifest.json
 * - §3.1 Registered local site actions with schema validation & irreversible action confirmation
 * - §4 Pluggable inference: BYOK (OpenAI / Otari / OpenRouter / Gemini / Anthropic / Custom) + Instant Live Demo Mode
 * - §4 Strict BYOK key isolation (origin-scoped localStorage, never sent to peers/prompts/traces)
 * - §5 Cross-cutting security: Consent before peer contact, deny-by-default sly_data, fail-closed errors
 */

export const BYOK_PROVIDERS = {
  openai: {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1-mini",
    protocol: "openai"
  },
  otari: {
    id: "otari",
    label: "Mozilla Otari",
    baseUrl: "https://api.otari.ai/api/v1",
    defaultModel: "gpt-4o-mini",
    protocol: "openai"
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    protocol: "openai"
  },
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.5-flash",
    protocol: "openai"
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic Claude",
    baseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-sonnet-4-20250514",
    protocol: "anthropic"
  },
  custom: {
    id: "custom",
    label: "Custom OpenAI-Compatible Router",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1-mini",
    protocol: "openai"
  }
};

export const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9_-]{16,}/,
  /AIza[0-9A-Za-z_-]{20,}/,
  /sk-ant-[A-Za-z0-9_-]{16,}/,
  /gsk_[A-Za-z0-9]{20,}/
];

const STORAGE_KEY = "oaw_localsupply_byok_v1";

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
      inputSchema: def.inputSchema || { type: "object", properties: {} },
      execute: def.execute
    });
  }

  get(name) {
    const clean = name.startsWith("website_") ? name.slice("website_".length) : name;
    return this.map.get(clean) || null;
  }

  list() {
    return Array.from(this.map.values());
  }
}

/**
 * Validate a Neuro SAN declarative network document per MVP Spec §2 & §3.1.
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

    // Validate sly_data allow rules (§2.1, §5: deny-by-default, named fields only, no "*" or true)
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
              } else if (typeof field !== "string" || !field.trim()) {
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

  // Validate tool references
  for (const item of tools) {
    if (!Array.isArray(item.tools)) continue;
    for (const ref of item.tools) {
      if (typeof ref === "string") {
        const isInternal = seenNames.has(ref);
        const isLink = Object.hasOwn(linksMap, ref);
        const isUrl = /^https?:\/\//i.test(ref);
        const isSiteAction = ref.startsWith("website_");
        if (!isInternal && !isLink && !isUrl && !isSiteAction) {
          errors.push(`Agent "${item.name}" references unknown tool or link "${ref}".`);
        }
      } else if (!ref || typeof ref !== "object" || typeof ref.url !== "string") {
        errors.push(`Agent "${item.name}" contains an invalid tool reference.`);
      }
    }
  }

  // Detect unresolved HOCON substitutions (e.g., ${ENV_VAR})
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
 * Filter private context (sly_data) strictly per destination network allow-list (§5).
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
 * Scan any string or JSON payload for accidental API key leakage (§4).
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

export class OAWRuntime {
  constructor(options = {}) {
    this.siteBaseUrl = options.siteBaseUrl || (typeof window !== "undefined" ? new URL("./", window.location.href).href : "http://127.0.0.1:4173/");
    this.fetchImpl = options.fetchImpl || (typeof fetch !== "undefined" ? fetch.bind(globalThis) : null);
    this.storage = options.storage || (typeof localStorage !== "undefined" ? localStorage : null);

    // Execution budgets (§3.1)
    this.budgetConfig = {
      maxSteps: options.maxSteps || 14,
      maxPeerHops: options.maxPeerHops || 6,
      maxDepth: options.maxDepth || 3,
      timeoutMs: options.timeoutMs || 45000
    };
    this.byokTimeoutMs = Number.isFinite(options.byokTimeoutMs) && options.byokTimeoutMs > 0 ? options.byokTimeoutMs : 25000;
    this.fetchTimeoutMs = Number.isFinite(options.fetchTimeoutMs) && options.fetchTimeoutMs > 0 ? options.fetchTimeoutMs : 15000;
    this.isFlowRunning = false;
    this._safetyTestRunning = false;

    // Callbacks for human-in-the-loop gates (§3.1, §3.2, §5)
    this.onOriginConsent = options.onOriginConsent || (async () => ({ approved: true, remember: false }));
    this.onSlyDataConsent = options.onSlyDataConsent || (async () => ({ approved: true }));
    this.onActionConfirm = options.onActionConfirm || (async () => ({ approved: true }));

    // Telemetry listeners (consumed by OAW-DevTools)
    this.listeners = new Set();

    // Runtime state
    this.manifest = null;
    this.links = {};
    this.network = null;
    this.localActions = new ActionRegistry();
    this.peerActions = new Map(); // networkName -> ActionRegistry
    this.loadedPeers = new Map(); // networkName -> { url, baseUrl, manifest, network, frontMan }
    this.approvedOrigins = new Set();
    this.deniedOrigins = new Set();
    this.slyDataGrants = new Map(); // destinationNetworkName -> Set(fieldNames)

    this.traceLog = [];
    this.privacyLog = [];
    this.budgetState = this.createFreshBudgetState();

    // BYOK & mode configuration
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
        // Keep runtime isolated from UI listener failures.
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
    this.byok = {
      provider: profile.provider || "openai",
      baseUrl: (profile.baseUrl || BYOK_PROVIDERS.openai.baseUrl).trim().replace(/\/+$/, ""),
      model: (profile.model || BYOK_PROVIDERS.openai.defaultModel).trim(),
      apiKey: (profile.apiKey || "").trim()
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
   * Initialize caller site: load agent-manifest.json, links.json, network JSON, and register local actions.
   */
  async boot(localActionsRegistrar = null) {
    const manifestUrl = new URL("agent-manifest.json", this.siteBaseUrl).href;
    const manifestRes = await this.fetchJson(manifestUrl);
    this.manifest = manifestRes.data;

    const entry = this.manifest.networks?.[0];
    if (!entry) {
      throw new Error("Caller agent-manifest.json has no networks entry.");
    }

    // Load links.json (§3.3)
    try {
      const linksUrl = new URL("links.json", this.siteBaseUrl).href;
      const linksRes = await this.fetchJson(linksUrl);
      this.links = linksRes.data?.networks?.[entry.name] || {};
    } catch (_) {
      this.links = {};
    }

    // Load and validate primary network definition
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
    this.primaryNetworkName = entry.name;
    this.frontMan = entry.front_man;

    if (typeof localActionsRegistrar === "function") {
      localActionsRegistrar(this.localActions);
    }

    this.emit("trace:boot_complete", {
      network: entry.name,
      frontMan: entry.front_man,
      peerLinks: Object.keys(this.links),
      localActions: this.localActions.list().map((a) => a.name),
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
    // §4 Guarantee: Never attach visitor BYOK key to manifest/network/peer fetches!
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
      const data = await Promise.race([res.json(), abortPromise]);
      const corsHeader = res.headers?.get ? res.headers.get("access-control-allow-origin") : null;
      return { data, status: res.status, corsHeader, url };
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
   * Resolve and load a peer agent site per MVP Spec §3.2:
   * 1. Parse final path segment as exact network name, preceding path as site base.
   * 2. Check peer policy & obtain explicit user consent BEFORE contacting peer.
   * 3. Fetch peer agent-manifest.json and locate exact matching network entry.
   * 4. Fetch & validate peer network definition (reject malformed networks fail-closed).
   */
  async loadPeerNetwork(
    peerLinkOrUrl,
    purpose = "Discover peer capabilities and fetch quote",
    { extraDenyOrigins = [], budgetState = this.budgetState, skipCache = false } = {}
  ) {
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

    // Check peer policy deny_origins (§3.3) without mutating shared manifest
    const denyList = [...(this.manifest?.peer_policy?.deny_origins || []), ...extraDenyOrigins];
    if (denyList.includes(resolvedUrl.origin) || this.deniedOrigins.has(peerKey)) {
      const reason = `Peer origin/network "${requestedNetwork}" (${resolvedUrl.origin}) is denied by policy or user decision.`;
      this.emit("security:fail_closed", { code: "ORIGIN_DENIED", peer: requestedNetwork, origin: resolvedUrl.origin, reason });
      throw new Error(reason);
    }

    // Check peer hops budget
    budgetState.peerHopsUsed += 1;
    if (budgetState.peerHopsUsed > budgetState.maxPeerHops) {
      const reason = `Peer hop budget exceeded (${budgetState.peerHopsUsed}/${budgetState.maxPeerHops}).`;
      this.emit("security:fail_closed", { code: "PEER_HOP_LIMIT", peer: requestedNetwork, reason });
      throw new Error(reason);
    }

    if (!skipCache && this.loadedPeers.has(requestedNetwork)) {
      return this.loadedPeers.get(requestedNetwork);
    }

    // §3.2 / §5 Consent before contact (pause execution timeout while human reads modal)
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

    // Fetch peer agent-manifest.json (strictly without credentials or BYOK key)
    const peerManifestUrl = new URL("agent-manifest.json", peerBaseUrl).href;
    const peerManifestRes = await this.fetchJson(peerManifestUrl);
    const peerManifest = peerManifestRes.data;

    // Exact match required (§3.2 step 5)
    const entry = (peerManifest.networks || []).find((n) => n.name === requestedNetwork);
    if (!entry) {
      const reason = `Peer manifest at ${peerManifestUrl} does not publish exact network "${requestedNetwork}".`;
      this.emit("security:fail_closed", { code: "EXACT_MATCH_FAILED", peer: requestedNetwork, reason });
      throw new Error(reason);
    }

    // Fetch & validate peer network definition (§3.2 step 6)
    const peerNetworkUrl = new URL(entry.hocon, peerBaseUrl).href;
    const peerNetworkRes = await this.fetchJson(peerNetworkUrl);
    const validation = validateNetworkDocument(peerNetworkRes.data, entry.front_man, {});
    if (!validation.valid) {
      const reason = `Peer network "${requestedNetwork}" failed schema validation: ${validation.errors.join("; ")}`;
      this.emit("security:fail_closed", { code: "INVALID_PEER_NETWORK", peer: requestedNetwork, reason });
      throw new Error(reason);
    }

    // Note router inheritance (§4 Router-only disclosure)
    const peerRecord = {
      name: requestedNetwork,
      brand: peerManifest.brand || requestedNetwork,
      origin: resolvedUrl.origin,
      baseUrl: peerBaseUrl,
      manifestUrl: peerManifestUrl,
      networkUrl: peerNetworkUrl,
      manifest: peerManifest,
      network: peerNetworkRes.data,
      frontMan: entry.front_man,
      corsHeader: peerManifestRes.corsHeader
    };

    this.loadedPeers.set(requestedNetwork, peerRecord);
    this.emit("peer:loaded", {
      peerNetwork: requestedNetwork,
      brand: peerRecord.brand,
      frontMan: entry.front_man,
      origin: resolvedUrl.origin,
      agentCount: validation.agentCount,
      byokKeyTransmitted: false,
      routerOverrideBlocked: true
    });

    return peerRecord;
  }

  /**
   * Enforce destination-network-scoped sly_data privacy boundary (§5).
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

    // Check caller's declarative allow.to_downstream.sly_data rule first!
    const frontAgent = (this.network?.tools || []).find((t) => t.name === this.frontMan);
    const declaredAllowed = frontAgent?.allow?.to_downstream?.sly_data || [];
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
   * Execute a registered local or peer site action with user-owned confirmation on irreversible writes (§3.1, §5).
   */
  async invokeAction(registry, actionName, args = {}, slyData = {}, ownerNetwork = this.primaryNetworkName) {
    const action = registry.get(actionName);
    if (!action) {
      throw new Error(`Action "${actionName}" is not registered on "${ownerNetwork}".`);
    }
    this.checkBudgetAndCycle(`${ownerNetwork}:${action.name}`);

    // Leak check: ensure BYOK key never appears in action arguments
    const leak = detectSecretLeak(args, this.byok.apiKey);
    if (leak.leaked) {
      this.emit("security:fail_closed", { code: "KEY_LEAK_BLOCKED", action: action.name, reason: leak.reason });
      throw new Error("Blocked action invocation containing API key.");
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
        this.emit("consent:action_confirm_cancelled", {
          requestId,
          ownerNetwork,
          action: action.name
        });
        return { status: "cancelled", requestId, result: { ok: false, reason: "User cancelled irreversible action." } };
      }
      this.emit("consent:action_confirm_approved", {
        requestId,
        ownerNetwork,
        action: action.name
      });
    }

    try {
      const result = await action.execute(args, slyData);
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
      // §3.1: Disconnects/throws during an irreversible write must be reported as "unknown"
      const status = action.effect === "irreversible" ? "unknown" : "failed";
      this.emit("action:error", {
        ownerNetwork,
        action: action.name,
        status,
        error: err.message
      });
      return { status, error: err.message };
    }
  }

  /**
   * Call the active BYOK LLM Router directly from browser (§4 Static BYOK option).
   * Supports OpenAI-compatible routers (OpenAI, Otari, OpenRouter, Gemini, Custom) and Anthropic Claude.
   */
  async callByokLlm(systemPrompt, userPrompt, byokOverride = null) {
    const activeByok = byokOverride || this.byok;
    if (!activeByok.apiKey) {
      throw new Error("BYOK mode requires an API key. Enter a key in BYOK Settings or switch to Instant Live Demo Mode.");
    }
    const routerOrigin = this.safeOrigin(activeByok.baseUrl);
    this.emit("llm:request", {
      provider: activeByok.provider,
      routerOrigin,
      model: activeByok.model,
      keyIsolatedToRouter: true
    });

    const providerMeta = BYOK_PROVIDERS[activeByok.provider] || BYOK_PROVIDERS.custom;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.byokTimeoutMs);

    try {
      if (providerMeta.protocol === "anthropic") {
        const endpoint = `${activeByok.baseUrl}/messages`;
        const res = await this.fetchImpl(endpoint, {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            "x-api-key": activeByok.apiKey,
            "anthropic-version": "2023-06-01",
            "anthropic-dangerous-direct-browser-access": "true"
          },
          body: JSON.stringify({
            model: activeByok.model,
            max_tokens: 700,
            system: systemPrompt,
            messages: [{ role: "user", content: userPrompt }]
          })
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          throw new Error(`Anthropic router HTTP ${res.status}: ${errText.slice(0, 180)}`);
        }
        const json = await res.json();
        const text = (json.content || []).map((c) => c.text || "").join("\n").trim();
        this.emit("llm:response", { provider: activeByok.provider, routerOrigin, model: activeByok.model, chars: text.length });
        return text;
      }

      // OpenAI-compatible chat completions (OpenAI, Otari, OpenRouter, Gemini OpenAI endpoint, Custom)
      const endpoint = `${activeByok.baseUrl}/chat/completions`;
      const res = await this.fetchImpl(endpoint, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${activeByok.apiKey}`
        },
        body: JSON.stringify({
          model: activeByok.model,
          temperature: 0.2,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt }
          ]
        })
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`LLM router (${routerOrigin}) HTTP ${res.status}: ${errText.slice(0, 180)}`);
      }
      const json = await res.json();
      const text = json.choices?.[0]?.message?.content?.trim() || "";
      this.emit("llm:response", { provider: activeByok.provider, routerOrigin, model: activeByok.model, chars: text.length });
      return text;
    } catch (err) {
      if (err?.name === "AbortError") {
        throw new Error(`BYOK router timed out after ${this.byokTimeoutMs}ms (${routerOrigin}).`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Parse quantity and budget cap from natural-language user prompt (with sensible defaults).
   */
  parseRequestConstraints(prompt) {
    const qtyMatch = prompt.match(/\b(\d{2,4})\s*(?:eco|gift|kit|kits|box|boxes|pouch|pouches|units)/i);
    const budgetMatch = prompt.match(/\$\s*(\d{2,5}(?:\.\d{1,2})?)/);
    const quantity = qtyMatch ? Math.max(100, Math.min(450, parseInt(qtyMatch[1], 10))) : 200;
    const budgetCapUsd = budgetMatch ? parseFloat(budgetMatch[1]) : 600;
    const deadlineMatch = prompt.match(/\bby\s+(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i);
    const deadline = deadlineMatch ? deadlineMatch[1] : "Friday";
    return { quantity, budgetCapUsd, deadline };
  }

  /**
   * Run the complete decentralized procurement workflow across Buyer Hub + 3 Peer Sites.
   * Executes real HTTP manifest/network loading, validation, consent gates, sly_data filtering,
   * real site-actions, and either BYOK LLM synthesis or Instant Live Demo Mode narration.
   */
  async runProcurementFlow(userPrompt, buyerVault, onStepProgress = () => {}) {
    // Snapshot mode & BYOK profile at entry so mid-run UI changes cannot tamper with this run
    const runMode = this.mode;
    const runByok = { ...this.byok };
    this.isFlowRunning = true;
    this.budgetState = this.createFreshBudgetState();
    const { quantity, budgetCapUsd, deadline } = this.parseRequestConstraints(userPrompt);
    const weightKg = Number((quantity * 0.14).toFixed(1));

    try {
      this.emit("trace:run_started", {
        prompt: userPrompt,
        mode: runMode,
        quantity,
        budgetCapUsd,
        deadline
      });

    // Step 1: Read Buyer Hub state via registered local site action
    onStepProgress({ phase: "buyer_state", title: "Inspecting Buyer Hub state via local site action..." });
    const buyerState = await this.invokeAction(this.localActions, "get_buyer_state", {});

    // Step 2: Cross-site discovery & loading of all 3 peer networks (with Origin Consent!)
    onStepProgress({ phase: "discover_peers", title: "Discovering & validating 3 peer supplier agent sites..." });
    const roastPeer = await this.loadPeerNetwork("roastcraft_studio", `Request quote for ${quantity} eco coffee pouches`);
    const boxPeer = await this.loadPeerNetwork("greenbox_works", `Request quote for ${quantity} recycled kraft gift boxes`);
    const bikePeer = await this.loadPeerNetwork("swiftbike_local", `Request consolidated local courier quote (~${weightKg} kg)`);

    // Step 3: Round 1 Public Quoting (ZERO sly_data shared with any peer!)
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

    // Step 4: Round 2 Autonomous Negotiation if over budget (or optimizing savings)
    let finalRoast = r1Roast.result;
    let finalBox = r1Box.result;
    let finalBike = r1Bike.result;
    let finalEval = r1Eval.result;
    let negotiated = false;

    if (!r1Eval.result.withinBudget || quantity >= 150) {
      negotiated = true;
      onStepProgress({
        phase: "round2",
        title: `Over budget by $${r1Eval.result.overrunUsd.toFixed(2)} — negotiating co-op & eco-template discounts...`
      });

      this.emit("trace:agent_delegation", {
        from: "procurement_coordinator",
        to: "budget_analyst",
        message: `Round 1 bundle ($${r1Eval.result.totalUsd}) exceeds $${budgetCapUsd} cap. Triggering Round 2 peer negotiation.`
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
        title: `Negotiated total: $${finalEval.totalUsd.toFixed(2)} (${finalEval.withinBudget ? `$${finalEval.surplusUsd.toFixed(2)} under budget!` : "still over budget"})`,
        data: { finalRoast, finalBox, finalBike, finalEval }
      });
    }

    // Step 5: Privacy Gate — sly_data Human Consent Card for SwiftBike Local ONLY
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
      // Reserve courier dispatch slot with ONLY authorized sly_data fields
      const dispatchCall = await this.invokeAction(
        this.peerActions.get("swiftbike_local"),
        "reserve_dispatch_slot",
        { stops: 2, weightKg },
        slyDecision.slyData,
        "swiftbike_local"
      );
      dispatchResult = dispatchCall;

      if (dispatchCall.status === "succeeded" && dispatchCall.result?.ok) {
        // Step 6: Irreversible Local Site Action — Human-owned Purchase Order Confirmation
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

    // Step 7: Synthesize final human-readable summary (using real BYOK LLM if active, else grounded demo synthesis)
    let narrative = "";
    const groundedBundle = {
      buyer: buyerState.result.shopName,
      quantity,
      budgetCapUsd,
      deadline,
      round1TotalUsd: r1Eval.result.totalUsd,
      negotiated,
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

    const savingsTotal = Number((r1Eval.result.totalUsd - finalEval.totalUsd).toFixed(2));
    const buildGroundedNarrative = (byokFallbackError = null) =>
      [
        `### Procurement Summary — ${buyerState.result.shopName}`,
        `- **Goal**: ${quantity} eco-friendly opening gift kits under **$${budgetCapUsd.toFixed(2)}** by **${deadline}**.`,
        `- **Round 1 Quotes**: RoastCraft Studio ($${r1Roast.result.subtotalUsd.toFixed(2)}) + GreenBox Works ($${r1Box.result.subtotalUsd.toFixed(2)}) + SwiftBike Local ($${r1Bike.result.subtotalUsd.toFixed(2)}) = **$${r1Eval.result.totalUsd.toFixed(2)}** (${r1Eval.result.withinBudget ? "within budget" : `**$${r1Eval.result.overrunUsd.toFixed(2)} over budget**`}).`,
        negotiated
          ? `- **Round 2 Autonomous Negotiation**: Switched RoastCraft to **Community Co-op Batch** ($${finalRoast.unitPriceUsd.toFixed(2)}/unit → **$${finalRoast.subtotalUsd.toFixed(2)}**, saving $${finalRoast.savingsVsStandardUsd.toFixed(2)}) and GreenBox to **Eco-Template Die #4** ($0 plate fee → **$${finalBox.subtotalUsd.toFixed(2)}**, saving $${finalBox.savingsVsCustomUsd.toFixed(2)}). Total saved: **$${savingsTotal.toFixed(2)}**.`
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
   * Built-in §6 Negative Interoperability Self-Tests (callable live from OAW-DevTools!).
   * Uses strictly isolated temporary copies of budgetState and deny_origins + re-entrancy guard
   * so running tests never mutates or pollutes an active procurement run.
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

      throw new Error(`Unknown self-test kind: ${kind}`);
    } finally {
      this._safetyTestRunning = false;
    }
  }
}
