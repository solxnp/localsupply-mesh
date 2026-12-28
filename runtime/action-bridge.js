// Open Agentic Web Action Bridge (nsdeploy-actions-v1)
// Enables cross-origin Open Agentic Web runtimes (including Cognizant's official
// ActionBridgeClient) to discover and invoke shared site actions over a dedicated
// MessageChannel while enforcing callerOrigins, requestId replay protection,
// JSON Schema validation, scoped sly_data filtering, and top-level owning-origin
// confirmation windows for non-read / irreversible actions.

import { validateActionArguments } from "./oaw-runtime.js";

export const ACTION_BRIDGE_PROTOCOL = "nsdeploy-actions-v1";

function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

export function pickBridgeSlyData(slyData, allowedKeys = []) {
  const out = {};
  if (!isPlainObject(slyData)) return out;
  for (const key of allowedKeys || []) {
    if (Object.hasOwn(slyData, key) && slyData[key] !== null && slyData[key] !== undefined) {
      out[key] = slyData[key];
    }
  }
  return out;
}

function normalizeSlyPolicy(slyData) {
  return {
    reads: Array.isArray(slyData?.reads) ? [...slyData.reads] : [],
    writes: Array.isArray(slyData?.writes) ? [...slyData.writes] : []
  };
}

function reviewBridgeActionDialog(item, title) {
  if (typeof document === "undefined" || typeof document.createElement !== "function") {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.style.cssText =
      "max-width:620px;width:88%;max-height:85vh;overflow:auto;border:1px solid #334155;border-radius:12px;padding:22px;background:#0f172a;color:#f8fafc;font:15px/1.5 system-ui";
    const heading = document.createElement("h2");
    heading.textContent = title;
    heading.tabIndex = -1;
    heading.autofocus = true;
    heading.style.marginTop = "0";

    const details = document.createElement("pre");
    details.style.cssText =
      "white-space:pre-wrap;overflow-wrap:anywhere;background:#020617;padding:12px;border-radius:8px;border:1px solid #1e293b;font-size:13px";
    details.textContent = `${item.action} — ${item.origin} (${item.effect})\n${item.description || ""}\n${JSON.stringify(item.arguments, null, 2)}`;

    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:10px;justify-content:flex-end;margin-top:16px";
    const yes = document.createElement("button");
    yes.textContent = "Confirm action";
    yes.style.cssText = "padding:8px 16px;border-radius:8px;border:0;background:#0d9488;color:#fff;font-weight:600;cursor:pointer";
    const no = document.createElement("button");
    no.textContent = "Cancel";
    no.style.cssText = "padding:8px 16px;border-radius:8px;border:1px solid #475569;background:transparent;color:#e2e8f0;cursor:pointer";

    const finish = (approved) => {
      try {
        dialog.close();
      } catch (_) {}
      dialog.remove();
      resolve(approved);
    };
    yes.onclick = () => finish(true);
    no.onclick = () => finish(false);
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      finish(false);
    });
    row.append(no, yes);
    dialog.append(heading, details, row);
    document.body.append(dialog);
    dialog.showModal();
  });
}

/**
 * 构建可同时在真实浏览器 MessageChannel 与自动化单测中运行的 nsdeploy-actions-v1 桥接会话处理器。
 */
export function createBridgeSessionHandler(entries, {
  callerOrigin,
  ownOrigin = "https://localsupply.example",
  isTopLevelPopup = false,
  confirmAction = null
} = {}) {
  if (!callerOrigin || callerOrigin === "null") {
    throw new Error("Caller origin must be a valid serialized origin.");
  }

  const allowed = entries.filter(
    (e) =>
      e.availability !== "local-only" &&
      (e.callerOrigins.includes(callerOrigin) || e.callerOrigins.includes("*"))
  );
  const seenRequestIds = new Set();
  let busy = false;

  return async function handleBridgeRequest(rawRequest) {
    const id = rawRequest?.id;
    if (!Number.isSafeInteger(id)) return null;

    try {
      const request = structuredClone(rawRequest);
      if (request.type === "catalog") {
        const value = allowed.map(({ name, description, inputSchema, outputSchema, effect, availability, slyData }) => ({
          name,
          description,
          inputSchema,
          ...(outputSchema ? { outputSchema } : {}),
          effect,
          availability,
          slyData
        }));
        return { id, ok: true, value };
      }

      if (request.type !== "execute" || busy) {
        throw new Error("Invalid or concurrent action request.");
      }

      const entry = allowed.find((e) => e.name === request.name);
      if (!entry) {
        throw new Error("Action is not exposed to this caller.");
      }

      if (entry.effect !== "read" || entry.availability === "top-level") {
        if (!isTopLevelPopup) {
          throw new Error("This action requires its own confirmation window.");
        }
      }

      if (
        typeof request.requestId !== "string" ||
        request.requestId.length === 0 ||
        request.requestId.length > 200 ||
        seenRequestIds.has(request.requestId)
      ) {
        throw new Error("Invalid or repeated request ID.");
      }

      const args = isPlainObject(request.args) ? request.args : {};
      const argCheck = validateActionArguments(entry.inputSchema, args);
      if (!argCheck.valid) {
        throw new Error(`Action argument validation failed: ${argCheck.errors.join("; ")}`);
      }

      busy = true;
      try {
        if (entry.effect !== "read" && !entry.confirmsInWindow) {
          const approveFn =
            confirmAction ||
            ((item) => reviewBridgeActionDialog(item, `Request from ${callerOrigin}`));
          const approved = await approveFn({
            action: entry.name,
            description: entry.description,
            origin: ownOrigin,
            callerOrigin,
            effect: entry.effect,
            arguments: args
          });
          if (!approved) {
            throw new Error("User declined; action not started.");
          }
        }

        seenRequestIds.add(request.requestId);
        const scopedSly = pickBridgeSlyData(request.slyData, entry.slyData.reads);
        let value = structuredClone(
          await entry.execute(args, scopedSly, {
            requestId: request.requestId,
            callerOrigin,
            slyData: scopedSly
          })
        );

        if (isPlainObject(value)) {
          if (isPlainObject(value.slyDataOut) && !Object.hasOwn(value, "sly_data")) {
            value.sly_data = pickBridgeSlyData(value.slyDataOut, entry.slyData.writes);
            delete value.slyDataOut;
          } else if (Object.hasOwn(value, "sly_data")) {
            value.sly_data = pickBridgeSlyData(value.sly_data, entry.slyData.writes);
          }
        }

        return { id, ok: true, value };
      } finally {
        busy = false;
      }
    } catch (error) {
      return { id, ok: false, error: String(error?.message || error) };
    }
  };
}

export function collectBridgeEntries(registerActionsFn, defaultCallerOrigins = ["*"]) {
  const entries = [];
  const facade = {
    register(def) {
      const effect = def.effect || "read";
      const availability =
        def.availability || (effect === "read" ? "bridge" : "top-level");
      const callerOrigins = Array.isArray(def.callerOrigins)
        ? [...def.callerOrigins]
        : [...defaultCallerOrigins];
      entries.push({
        name: def.name,
        description: def.description || "",
        effect,
        availability,
        callerOrigins,
        confirmsInWindow: def.confirmsInWindow === true,
        slyData: normalizeSlyPolicy(def.slyData),
        inputSchema: def.inputSchema || { type: "object", properties: {}, additionalProperties: false },
        outputSchema: def.outputSchema || null,
        execute: def.execute
      });
    }
  };
  registerActionsFn(facade);
  return entries;
}

export async function serveActionBridge() {
  const base = new URL("./", location.href).href.replace(/\/$/, "");
  const res = await fetch(`${base}/agent-manifest.json`, { credentials: "omit" });
  if (!res.ok) throw new Error("Cannot load bridge action manifest.");
  const manifest = await res.json();
  if (manifest?.actions?.version !== 1 || !manifest.actions.module) {
    throw new Error("Unsupported bridge action manifest.");
  }

  const moduleUrl = new URL(manifest.actions.module, `${base}/`).href;
  if (new URL(moduleUrl).origin !== location.origin) {
    throw new Error("Bridge action module must belong to publishing origin.");
  }
  const mod = await import(moduleUrl);
  if (typeof mod.registerActions !== "function") {
    throw new Error("Action module must export registerActions.");
  }

  const entries = collectBridgeEntries(
    mod.registerActions,
    manifest.actions.callerOrigins || ["*"]
  );

  const peer = window.opener || (window.parent !== window ? window.parent : null);
  if (!peer) {
    document.body.textContent = `Open Agentic Web Action Bridge (${manifest.networks?.[0]?.name || "ready"}) — connect via nsdeploy-actions-v1 MessageChannel.`;
    return;
  }

  let connected = false;
  const announceReady = () => {
    if (!connected) {
      peer.postMessage({ protocol: ACTION_BRIDGE_PROTOCOL, type: "ready" }, "*");
    }
  };
  const interval = setInterval(announceReady, 250);
  announceReady();
  window.addEventListener("pagehide", () => clearInterval(interval), { once: true });

  window.addEventListener("message", (event) => {
    if (
      connected ||
      event.source !== peer ||
      !event.origin ||
      event.origin === "null" ||
      event.data?.protocol !== ACTION_BRIDGE_PROTOCOL ||
      event.data?.type !== "connect" ||
      event.ports.length !== 1
    ) {
      return;
    }
    connected = true;
    clearInterval(interval);

    const isTopLevelPopup = window.top === window && Boolean(window.opener);
    const handler = createBridgeSessionHandler(entries, {
      callerOrigin: event.origin,
      ownOrigin: location.origin,
      isTopLevelPopup
    });

    const port = event.ports[0];
    port.onmessage = async ({ data }) => {
      const reply = await handler(data);
      if (reply) port.postMessage(reply);
    };
    port.start();
  });
}

if (typeof window !== "undefined" && typeof document !== "undefined" && document.title === "Action bridge") {
  serveActionBridge().catch((err) => {
    document.body.textContent = `Action bridge error: ${err.message}`;
  });
}
