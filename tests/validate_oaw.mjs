#!/usr/bin/env node
/**
 * Automated OAW MVP 0.3 Conformance & End-to-End Integration Test Suite
 * Runs on Node 22+ with zero external npm packages.
 * Usage: node --test tests/validate_oaw.mjs
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createStaticServer } from "./serve.mjs";
import { applyPublicBase, resetPublicBase } from "./set_public_base.mjs";
import { OAWRuntime, detectSecretLeak, detectProviderFromKey, validateNetworkDocument } from "../runtime/oaw-runtime.js";
import { collectBridgeEntries, createBridgeSessionHandler } from "../runtime/action-bridge.js";
import { OAWDevTools, auditOawSite } from "../devtools/oaw-devtools.js";
import { buyerStore, registerActions as registerBuyerActions } from "../site-actions.js";
import { registerActions as registerRoastCraft } from "../peers/roastcraft/site-actions.js";
import { registerActions as registerGreenBox } from "../peers/greenbox/site-actions.js";
import { registerActions as registerSwiftBike } from "../peers/swiftbike/site-actions.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

let server;
let baseUrl;

/**
 * Maps remote public-base peer URLs (after set_public_base.mjs) back to local static test server
 * so local tests continue passing offline even when links.json points to GitHub Pages HTTPS URLs.
 */
function createLocalAwareFetch(localBase, innerFetch = fetch) {
  return async (url, init) => {
    const raw = String(url);
    const peerMatch = raw.match(/^https:\/\/[^/]+(?:\/[^/]+)*\/(peers\/(?:roastcraft|greenbox|swiftbike)\/.*)$/);
    if (peerMatch) {
      const res = await innerFetch(new URL(peerMatch[1], localBase).href, init);
      return new Proxy(res, {
        get(target, prop, receiver) {
          if (prop === "url") return raw;
          const val = Reflect.get(target, prop, target);
          return typeof val === "function" ? val.bind(target) : val;
        }
      });
    }
    return innerFetch(url, init);
  };
}

test.before(async () => {
  server = createStaticServer(ROOT_DIR);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}/`;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("1. All 4 sites (Buyer Hub + 3 Peers) pass OAW-DevTools MVP 0.3 audit with 0 failures and 0 warnings", async () => {
  const targets = [
    { name: "Buyer Hub", path: "" },
    { name: "RoastCraft Studio", path: "peers/roastcraft/" },
    { name: "GreenBox Works", path: "peers/greenbox/" },
    { name: "SwiftBike Local", path: "peers/swiftbike/" }
  ];

  for (const t of targets) {
    const report = await auditOawSite(new URL(t.path, baseUrl).href);
    assert.equal(report.summary.fail, 0, `${t.name} failed checks: ${JSON.stringify(report.checks.filter((c) => c.status === "fail"))}`);
    assert.equal(report.summary.warn, 0, `${t.name} warned checks: ${JSON.stringify(report.checks.filter((c) => c.status === "warn"))}`);
    assert.equal(report.summary.verdict, "PASS", `${t.name} expected PASS`);
  }
});

test("2. Static HTML pages and linked manifests/scripts exist and serve HTTP 200 with CORS", async () => {
  const paths = [
    "index.html",
    "styles.css",
    "agent-manifest.json",
    "links.json",
    "localsupply_buyer_hub.network.json",
    "site-actions.js",
    "bridge/action-bridge.html",
    "bridge/agent-manifest.json",
    "runtime/oaw-runtime.js",
    "runtime/action-bridge.js",
    "runtime/buyer-app.js",
    "runtime/peer-app.js",
    "devtools/oaw-devtools.js",
    "devtools/oaw-devtools.css",
    "peers/roastcraft/index.html",
    "peers/roastcraft/agent-manifest.json",
    "peers/roastcraft/bridge/action-bridge.html",
    "peers/roastcraft/bridge/agent-manifest.json",
    "peers/roastcraft/roastcraft_studio.network.json",
    "peers/greenbox/index.html",
    "peers/greenbox/agent-manifest.json",
    "peers/greenbox/bridge/action-bridge.html",
    "peers/greenbox/bridge/agent-manifest.json",
    "peers/greenbox/greenbox_works.network.json",
    "peers/swiftbike/index.html",
    "peers/swiftbike/agent-manifest.json",
    "peers/swiftbike/bridge/action-bridge.html",
    "peers/swiftbike/bridge/agent-manifest.json",
    "peers/swiftbike/swiftbike_local.network.json"
  ];

  for (const p of paths) {
    const res = await fetch(new URL(p, baseUrl).href);
    assert.equal(res.status, 200, `Expected 200 for ${p}, got ${res.status}`);
    assert.equal(res.headers.get("access-control-allow-origin"), "*", `Missing CORS header on ${p}`);
    const text = await res.text();
    const leak = detectSecretLeak(text);
    assert.equal(leak.leaked, false, `Secret pattern detected in ${p}: ${leak.reason}`);
  }
});

test("3. Full decentralized procurement flow: Round 1 ($673 over budget) -> Round 2 ($578 under budget) -> sly_data gate -> PO receipt", async () => {
  const originPrompts = [];
  const slyPrompts = [];
  const actionConfirms = [];

  const runtime = new OAWRuntime({
    siteBaseUrl: baseUrl,
    fetchImpl: createLocalAwareFetch(baseUrl),
    mode: "demo",
    onOriginConsent: async (req) => {
      originPrompts.push(req.peerNetwork);
      return { approved: true, remember: false };
    },
    onSlyDataConsent: async (req) => {
      slyPrompts.push(req);
      return { approved: true, selectedFields: req.requestedFields };
    },
    onActionConfirm: async (req) => {
      actionConfirms.push(req);
      return { approved: true };
    }
  });

  await runtime.boot(registerBuyerActions);
  runtime.registerPeerActions("roastcraft_studio", registerRoastCraft);
  runtime.registerPeerActions("greenbox_works", registerGreenBox);
  runtime.registerPeerActions("swiftbike_local", registerSwiftBike);

  const result = await runtime.runProcurementFlow(
    "I need 200 eco-friendly opening gift kits (coffee beans + custom boxes + same-day local courier) under $600 total by Friday.",
    buyerStore.privateVault
  );

  // Verify 3 peers discovered with explicit origin consent
  assert.deepEqual(originPrompts, ["roastcraft_studio", "greenbox_works", "swiftbike_local"]);
  assert.deepEqual(result.peersLoaded, ["roastcraft_studio", "greenbox_works", "swiftbike_local"]);

  // Verify multi-round negotiation math: $673 -> $578 ($22 under $600 budget)
  assert.equal(result.groundedBundle.round1TotalUsd, 673);
  assert.equal(result.groundedBundle.negotiated, true);
  assert.equal(result.groundedBundle.finalBudgetEval.totalUsd, 578);
  assert.equal(result.groundedBundle.finalBudgetEval.withinBudget, true);
  assert.equal(result.groundedBundle.finalBudgetEval.surplusUsd, 22);

  // Verify strict sly_data scoping: ONLY swiftbike_local prompted; tax_id & corporate_card_last4 NEVER shared
  assert.equal(slyPrompts.length, 1);
  assert.equal(slyPrompts[0].destinationNetwork, "swiftbike_local");
  assert.deepEqual(result.groundedBundle.slyDataSharedKeys.sort(), ["delivery_address", "delivery_window", "recipient_phone"]);
  assert.ok(result.groundedBundle.slyDataWithheldKeys.includes("tax_id"));
  assert.ok(result.groundedBundle.slyDataWithheldKeys.includes("corporate_card_last4"));

  // Verify irreversible actions required human confirmation (reserve_dispatch_slot + confirm_purchase_order)
  assert.ok(actionConfirms.some((c) => c.action === "reserve_dispatch_slot"));
  assert.ok(actionConfirms.some((c) => c.action === "confirm_purchase_order"));
  assert.equal(result.groundedBundle.purchaseOrder.ok, true);
  assert.equal(result.groundedBundle.purchaseOrder.totalUsd, 578);
  assert.match(result.groundedBundle.purchaseOrder.orderId, /^PO-LSM-/);
});

test("4. Privacy fail-closed: Denying sly_data stops courier dispatch and prevents Purchase Order", async () => {
  const runtime = new OAWRuntime({
    siteBaseUrl: baseUrl,
    fetchImpl: createLocalAwareFetch(baseUrl),
    mode: "demo",
    onOriginConsent: async () => ({ approved: true }),
    onSlyDataConsent: async () => ({ approved: false }),
    onActionConfirm: async () => ({ approved: true })
  });

  await runtime.boot(registerBuyerActions);
  runtime.registerPeerActions("roastcraft_studio", registerRoastCraft);
  runtime.registerPeerActions("greenbox_works", registerGreenBox);
  runtime.registerPeerActions("swiftbike_local", registerSwiftBike);

  const result = await runtime.runProcurementFlow(
    "I need 200 eco-friendly opening gift kits under $600 total by Friday.",
    buyerStore.privateVault
  );

  assert.equal(result.groundedBundle.slyDataApprovedForSwiftBike, false);
  assert.deepEqual(result.groundedBundle.slyDataSharedKeys, []);
  assert.equal(result.groundedBundle.dispatch, null);
  assert.equal(result.groundedBundle.purchaseOrder, null);
});

test("5. BYOK Credential Isolation (§4): Active API key never appears in peer fetches or telemetry and can be deleted", async () => {
  const memoryStore = new Map();
  const fakeStorage = {
    getItem: (k) => memoryStore.get(k) ?? null,
    setItem: (k, v) => memoryStore.set(k, v),
    removeItem: (k) => memoryStore.delete(k)
  };
  const capturedRequests = [];
  const spyFetch = async (url, init = {}) => {
    capturedRequests.push({ url: String(url), headers: init.headers || {} });
    return createLocalAwareFetch(baseUrl)(url, init);
  };

  const fakeApiKey = "sk-test-oaw-isolation-9876543210abcdef";
  const runtime = new OAWRuntime({
    siteBaseUrl: baseUrl,
    fetchImpl: spyFetch,
    storage: fakeStorage,
    mode: "demo"
  });

  runtime.saveByokProfile({
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    apiKey: fakeApiKey
  });

  await runtime.boot(registerBuyerActions);
  await runtime.loadPeerNetwork("roastcraft_studio", "Check key isolation");

  // Confirm key was NEVER sent to any site or peer fetch, nor emitted in logs
  for (const req of capturedRequests) {
    assert.equal(req.url.includes(fakeApiKey), false, "API key leaked into fetch URL");
    assert.equal(JSON.stringify(req.headers).includes(fakeApiKey), false, "API key leaked into peer headers");
  }
  assert.equal(JSON.stringify(runtime.traceLog).includes(fakeApiKey), false, "API key leaked into traceLog");
  assert.equal(JSON.stringify(runtime.privacyLog).includes(fakeApiKey), false, "API key leaked into privacyLog");

  // Confirm profile deletion works cleanly (§4)
  runtime.deleteByokProfile();
  assert.equal(runtime.byok.apiKey, "");
  assert.equal(memoryStore.size, 0);
});

test("6. All four MVP Spec §6 Fail-Closed Safety Self-Tests pass", async () => {
  const runtime = new OAWRuntime({ siteBaseUrl: baseUrl, mode: "demo" });
  await runtime.boot(registerBuyerActions);

  for (const kind of ["invalid_network", "cycle", "over_budget", "denied_origin"]) {
    const res = await runtime.runSafetySelfTest(kind);
    assert.equal(res.passedFailClosed, true, `Safety test ${kind} failed: ${res.detail}`);
  }
});

test("7. Network validator rejects malformed networks, wildcards, and unresolved substitutions", () => {
  const withWildcard = {
    tools: [{ name: "a", instructions: "hi", allow: { to_downstream: { sly_data: ["*"] } } }]
  };
  assert.equal(validateNetworkDocument(withWildcard, "a", {}).valid, false);

  const withSub = {
    tools: [{ name: "a", instructions: "Use ${SECRET_TOKEN}" }]
  };
  assert.equal(validateNetworkDocument(withSub, "a", {}).valid, false);

  const validMinimal = {
    tools: [{ name: "a", instructions: "Grounded assistant." }]
  };
  assert.equal(validateNetworkDocument(validMinimal, "a", {}).valid, true);
});

test("8. No broken relative asset references in index.html", () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, "index.html"), "utf8");
  const refs = [...html.matchAll(/(?:href|src)="(\.\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(refs.length >= 6, "Expected local asset links in index.html");
  for (const rel of refs) {
    const abs = path.join(ROOT_DIR, rel);
    assert.equal(fs.existsSync(abs), true, `Missing referenced file: ${rel}`);
  }
});

test("9. BYOK summary failure preserves committed Purchase Order receipt and falls back cleanly", async () => {
  const fakeFetch = async (url, init = {}) => {
    if (String(url).includes("api.openai.com")) {
      return {
        ok: false,
        status: 429,
        text: async () => "Rate limit exceeded"
      };
    }
    return createLocalAwareFetch(baseUrl)(url, init);
  };

  const runtime = new OAWRuntime({
    siteBaseUrl: baseUrl,
    fetchImpl: fakeFetch,
    mode: "byok",
    byokTimeoutMs: 2000
  });
  runtime.saveByokProfile({
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    apiKey: "sk-test-fallback-key-1234567890"
  });

  await runtime.boot(registerBuyerActions);
  runtime.registerPeerActions("roastcraft_studio", registerRoastCraft);
  runtime.registerPeerActions("greenbox_works", registerGreenBox);
  runtime.registerPeerActions("swiftbike_local", registerSwiftBike);

  const result = await runtime.runProcurementFlow(
    "I need 200 eco-friendly opening gift kits under $600 total by Friday.",
    buyerStore.privateVault
  );

  assert.equal(result.groundedBundle.purchaseOrder.ok, true);
  assert.match(result.groundedBundle.purchaseOrder.orderId, /^PO-LSM-/);
  assert.ok(result.narrative.includes("BYOK Summary Fallback"));
  assert.ok(result.narrative.includes("HTTP 429"));
  assert.ok(runtime.traceLog.some((e) => e.type === "llm:fallback"));
});

test("10. callByokLlm enforces AbortController timeout cleanly without hanging", async () => {
  const hangingFetch = (_url, init = {}) =>
    new Promise((_resolve, reject) => {
      if (init.signal) {
        init.signal.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      }
    });

  const runtime = new OAWRuntime({
    siteBaseUrl: baseUrl,
    fetchImpl: hangingFetch,
    mode: "byok",
    byokTimeoutMs: 60
  });
  runtime.saveByokProfile({
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    apiKey: "sk-test-timeout-key-1234567890"
  });

  await assert.rejects(
    () => runtime.callByokLlm("system", "user"),
    /timed out after 60ms/
  );
});

test("11. buyer-app.js resets Round 1 and Round 2 panels before each new run", () => {
  const appSrc = fs.readFileSync(path.join(ROOT_DIR, "runtime", "buyer-app.js"), "utf8");
  for (const id of ["r1-lines", "r1-total", "r1-badge", "r2-lines", "r2-total", "r2-badge"]) {
    assert.ok(appSrc.includes(`el("${id}")`), `Expected buyer-app.js to reset #${id}`);
  }
  assert.ok(appSrc.includes("Not Needed"), "Expected Round 2 badge to reflect skipped negotiation");
});

test("12. P1-4 regression: runProcurementFlow snapshots mode/byok at entry and clearing BYOK key reverts to demo", async () => {
  let llmCalls = 0;
  const fakeFetch = async (url, init = {}) => {
    if (String(url).includes("api.openai.com")) {
      llmCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: "### BYOK Snapshot Summary\n- Grounded OK" } }] })
      };
    }
    return createLocalAwareFetch(baseUrl)(url, init);
  };

  let tamperedMidRun = false;
  const runtime = new OAWRuntime({
    siteBaseUrl: baseUrl,
    fetchImpl: fakeFetch,
    mode: "byok",
    onOriginConsent: async () => {
      if (!tamperedMidRun) {
        tamperedMidRun = true;
        // Attempt to mutate mode/key mid-run — must NOT alter the in-flight run's snapshot!
        runtime.setMode("demo");
        runtime.byok.apiKey = "";
      }
      return { approved: true };
    }
  });
  runtime.saveByokProfile({
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    apiKey: "sk-test-snapshot-key-1234567890"
  });

  await runtime.boot(registerBuyerActions);
  runtime.registerPeerActions("roastcraft_studio", registerRoastCraft);
  runtime.registerPeerActions("greenbox_works", registerGreenBox);
  runtime.registerPeerActions("swiftbike_local", registerSwiftBike);

  const result = await runtime.runProcurementFlow(
    "I need 200 eco-friendly opening gift kits under $600 total by Friday.",
    buyerStore.privateVault
  );
  assert.equal(llmCalls, 1, "Mid-run mode switch must not tamper with snapshotted BYOK run");
  assert.ok(result.narrative.includes("BYOK Snapshot Summary"));

  // Saving empty API key while in BYOK mode reverts cleanly to demo
  runtime.setMode("byok");
  runtime.saveByokProfile({ provider: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini", apiKey: "" });
  assert.equal(runtime.mode, "demo");
});

test("13. P1-5 regression: human approval wait time is excluded from timeoutMs, while fetchJson enforces AbortController timeout", async () => {
  // Human spends 180ms+ reading modals while runtime timeoutMs is only 120ms -> must succeed!
  const runtime = new OAWRuntime({
    siteBaseUrl: baseUrl,
    fetchImpl: createLocalAwareFetch(baseUrl),
    timeoutMs: 120,
    onOriginConsent: async () => {
      await new Promise((r) => setTimeout(r, 60));
      return { approved: true };
    },
    onSlyDataConsent: async () => {
      await new Promise((r) => setTimeout(r, 60));
      return { approved: true, selectedFields: ["delivery_address", "recipient_phone", "delivery_window"] };
    },
    onActionConfirm: async () => {
      await new Promise((r) => setTimeout(r, 60));
      return { approved: true };
    }
  });
  await runtime.boot(registerBuyerActions);
  runtime.registerPeerActions("roastcraft_studio", registerRoastCraft);
  runtime.registerPeerActions("greenbox_works", registerGreenBox);
  runtime.registerPeerActions("swiftbike_local", registerSwiftBike);

  const result = await runtime.runProcurementFlow(
    "I need 200 eco-friendly opening gift kits under $600 total by Friday.",
    buyerStore.privateVault
  );
  assert.equal(result.groundedBundle.purchaseOrder.ok, true);
  assert.ok(result.budgetState.pausedMs >= 200, `Expected pausedMs to accumulate human wait, got ${result.budgetState.pausedMs}`);

  // Hanging fetchJson aborts cleanly after fetchTimeoutMs
  const hangingRuntime = new OAWRuntime({
    siteBaseUrl: baseUrl,
    fetchTimeoutMs: 50,
    fetchImpl: (_url, init = {}) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      })
  });
  await assert.rejects(() => hangingRuntime.fetchJson(`${baseUrl}agent-manifest.json`), /timed out after 50ms/);
});

test("14. P1-6 regression: OAWDevTools.runAudit ignores stale out-of-order responses and runSafetySelfTest isolates state & blocks concurrent corruption", async () => {
  // Part A: Out-of-order audit race in OAWDevTools.runAudit
  const summaryEl = { textContent: "", innerHTML: "" };
  const listEl = { innerHTML: "" };
  const fakeContainer = {
    querySelector: (sel) => (sel === "#oaw-dt-audit-summary" ? summaryEl : sel === "#oaw-dt-audit-list" ? listEl : null)
  };

  let resolveSlow;
  let slowAborted = false;
  const racingFetch = async (url, init = {}) => {
    if (String(url).includes("slow-site")) {
      return new Promise((resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          slowAborted = true;
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
        resolveSlow = () => resolve({ ok: false, status: 500, headers: new Headers(), text: async () => "" });
      });
    }
    return createLocalAwareFetch(baseUrl)(url, init);
  };

  const dt = new OAWDevTools(fakeContainer, { presets: [], fetchImpl: racingFetch });
  const pSlow = dt.runAudit("https://slow-site.example/");
  const pFast = dt.runAudit(baseUrl);
  const fastReport = await pFast;
  if (resolveSlow) resolveSlow();
  const slowReport = await pSlow;

  assert.equal(slowAborted, true, "Previous in-flight audit should be aborted");
  assert.equal(slowReport, null, "Stale audit response must be discarded");
  assert.equal(fastReport.summary.verdict, "PASS");
  assert.ok(summaryEl.innerHTML.includes("Buyer Hub"), "Latest audit result must remain rendered");

  // Part B: runSafetySelfTest does not mutate shared budgetState or manifest deny_origins even on concurrent calls
  const runtime = new OAWRuntime({ siteBaseUrl: baseUrl, fetchImpl: createLocalAwareFetch(baseUrl), mode: "demo" });
  await runtime.boot(registerBuyerActions);
  runtime.budgetState.stepsUsed = 3;
  runtime.budgetState.peerHopsUsed = 1;
  const denyBefore = [...runtime.manifest.peer_policy.deny_origins];

  const [r1, r2] = await Promise.all([
    runtime.runSafetySelfTest("denied_origin"),
    runtime.runSafetySelfTest("denied_origin")
  ]);
  assert.equal(r1.passedFailClosed, true);
  assert.equal(r2.busy, true, "Concurrent re-entry should be guarded");
  assert.deepEqual(runtime.manifest.peer_policy.deny_origins, denyBefore, "deny_origins must remain unpolluted");
  assert.equal(runtime.budgetState.stepsUsed, 3, "budgetState.stepsUsed must remain isolated");
  assert.equal(runtime.budgetState.peerHopsUsed, 1, "budgetState.peerHopsUsed must remain isolated");

  const rCycle = await runtime.runSafetySelfTest("cycle");
  const rBudget = await runtime.runSafetySelfTest("over_budget");
  assert.equal(rCycle.passedFailClosed, true);
  assert.equal(rBudget.passedFailClosed, true);
  assert.equal(runtime.budgetState.stepsUsed, 3);
});

test("15. P1-7 regression: set_public_base.mjs updates links.json & all 4 manifests and --reset restores relative paths", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "oaw-public-base-"));
  try {
    for (const rel of [
      "links.json",
      "agent-manifest.json",
      "peers/roastcraft/agent-manifest.json",
      "peers/greenbox/agent-manifest.json",
      "peers/swiftbike/agent-manifest.json"
    ]) {
      const dst = path.join(tmpDir, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(ROOT_DIR, rel), dst);
    }

    const applied = applyPublicBase(tmpDir, "https://demo-user.github.io/localsupply-mesh/");
    assert.equal(applied.updatedManifests.length, 4);

    const pubLinks = JSON.parse(fs.readFileSync(path.join(tmpDir, "links.json"), "utf8"));
    assert.equal(
      pubLinks.networks.localsupply_buyer_hub.roastcraft_studio,
      "https://demo-user.github.io/localsupply-mesh/peers/roastcraft/roastcraft_studio"
    );
    const pubHubManifest = JSON.parse(fs.readFileSync(path.join(tmpDir, "agent-manifest.json"), "utf8"));
    assert.equal(
      pubHubManifest.linking.exports[0].url,
      "https://demo-user.github.io/localsupply-mesh/localsupply_buyer_hub"
    );
    const pubPeerManifest = JSON.parse(fs.readFileSync(path.join(tmpDir, "peers/swiftbike/agent-manifest.json"), "utf8"));
    assert.equal(
      pubPeerManifest.linking.exports[0].url,
      "https://demo-user.github.io/localsupply-mesh/peers/swiftbike/swiftbike_local"
    );

    const reset = resetPublicBase(tmpDir);
    assert.equal(reset.updatedManifests.length, 4);
    const resetLinks = JSON.parse(fs.readFileSync(path.join(tmpDir, "links.json"), "utf8"));
    assert.equal(resetLinks.networks.localsupply_buyer_hub.roastcraft_studio, "./peers/roastcraft/roastcraft_studio");
    const resetHubManifest = JSON.parse(fs.readFileSync(path.join(tmpDir, "agent-manifest.json"), "utf8"));
    assert.equal(resetHubManifest.linking.exports[0].url, "localsupply_buyer_hub");
    const resetPeerManifest = JSON.parse(fs.readFileSync(path.join(tmpDir, "peers/swiftbike/agent-manifest.json"), "utf8"));
    assert.equal(resetPeerManifest.linking.exports[0].url, "swiftbike_local");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("16. True multi-agent tool-calling graph runner (OpenAI & Anthropic wire formats) executes internal delegation, lazy peer consent, and irreversible guard", async () => {
  let stepCount = 0;
  const actionConfirms = [];
  const originConsents = [];

  // 模拟 OpenAI Chat Completions 多轮 tool_calls：先查本地状态 -> 委派 budget_analyst -> 调 peer roastcraft_studio -> 调不可逆 confirm_purchase_order（被用户拒绝）-> 返回总结
  const scriptedOpenAiFetch = async (url, init = {}) => {
    if (String(url).includes("api.openai.com/v1/chat/completions")) {
      stepCount += 1;
      const body = JSON.parse(init.body);
      const lastMsg = body.messages[body.messages.length - 1];
      const sys = body.messages[0]?.content || "";

      if (sys.includes("internal budget analyst")) {
        if (lastMsg.role !== "tool") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              choices: [{
                message: {
                  content: "",
                  tool_calls: [{
                    id: "call_ba_1",
                    type: "function",
                    function: {
                      name: "website_evaluate_bundle_budget",
                      arguments: JSON.stringify({ budgetCapUsd: 600, roastcraftUsd: 330, greenboxUsd: 200, swiftbikeUsd: 48 })
                    }
                  }]
                }
              }]
            })
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ choices: [{ message: { content: "Bundle fits under $600 ($578 total, $22 surplus)." } }] })
        };
      }

      if (sys.includes("represent RoastCraft Studio")) {
        if (lastMsg.role !== "tool") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              choices: [{
                message: {
                  content: "",
                  tool_calls: [{
                    id: "call_rc_1",
                    type: "function",
                    function: { name: "website_quote_coffee_order", arguments: JSON.stringify({ quantity: 200, tier: "coop_batch" }) }
                  }]
                }
              }]
            })
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ choices: [{ message: { content: "RoastCraft co-op quote: $330 for 200 pouches." } }] })
        };
      }

      // Front coordinator steps
      if (stepCount === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{
              message: {
                content: "",
                tool_calls: [
                  { id: "call_1", type: "function", function: { name: "website_get_buyer_state", arguments: "{}" } },
                  { id: "call_2", type: "function", function: { name: "budget_analyst", arguments: JSON.stringify({ budget_cap_usd: 600, roastcraft_total: 330, greenbox_total: 200, swiftbike_total: 48 }) } },
                  { id: "call_3", type: "function", function: { name: "roastcraft_studio", arguments: JSON.stringify({ request: "Quote 200 co-op pouches" }) } }
                ]
              }
            }]
          })
        };
      }

      if (!body.messages.some((m) => m.role === "tool" && m.name === "website_confirm_purchase_order")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{
              message: {
                content: "",
                tool_calls: [{
                  id: "call_po_1",
                  type: "function",
                  function: {
                    name: "website_confirm_purchase_order",
                    arguments: JSON.stringify({
                      quantity: 200,
                      roastcraftUsd: 330,
                      greenboxUsd: 200,
                      swiftbikeUsd: 48,
                      totalUsd: 578,
                      deliveryDate: "Thursday 14:00-17:00",
                      dispatchTrackingId: "SBK-TEST-1"
                    })
                  }
                }]
              }
            }]
          })
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: "Completed graph execution; user declined final irreversible write." } }]
        })
      };
    }

    if (String(url).includes("api.anthropic.com/v1/messages")) {
      const body = JSON.parse(init.body);
      const hasToolResult = body.messages.some((m) => Array.isArray(m.content) && m.content.some((b) => b.type === "tool_result"));
      if (!hasToolResult) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            content: [{ type: "tool_use", id: "toolu_1", name: "website_get_buyer_state", input: {} }]
          })
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          content: [{ type: "text", text: "Anthropic tool loop verified." }]
        })
      };
    }

    return createLocalAwareFetch(baseUrl)(url, init);
  };

  const ordersBefore = buyerStore.confirmedOrders.length;
  const runtime = new OAWRuntime({
    siteBaseUrl: baseUrl,
    fetchImpl: scriptedOpenAiFetch,
    mode: "byok",
    onOriginConsent: async (req) => {
      originConsents.push(req.peerNetwork);
      return { approved: true };
    },
    onActionConfirm: async (req) => {
      actionConfirms.push(req.action);
      return { approved: false }; // 拒绝不可逆写入，确认不落单
    }
  });
  const testKey = ["sk", "proj", "graph", "runner", "1234567890"].join("-");
  runtime.saveByokProfile({ provider: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-5.5", apiKey: testKey });

  await runtime.boot(registerBuyerActions);
  runtime.registerPeerActions("roastcraft_studio", registerRoastCraft);

  const out = await runtime.runAgentTurn("Source 200 coffee kits under $600", { buyerVault: buyerStore.privateVault });
  assert.ok(out.narrative.includes("user declined final irreversible write"));
  assert.deepEqual(originConsents, ["roastcraft_studio"], "Only requested peer should be contacted lazily");
  assert.deepEqual(actionConfirms, ["confirm_purchase_order"], "Irreversible action must ask first");
  assert.equal(buyerStore.confirmedOrders.length, ordersBefore, "Declined irreversible action must not mutate store");

  // 验证 Anthropic 原生 Messages tool_use -> tool_result 回路
  const antKey = ["sk", "ant", "api03", "runner", "1234567890"].join("-");
  runtime.saveByokProfile({ provider: "anthropic", baseUrl: "https://api.anthropic.com/v1", model: "claude-sonnet-4-6", apiKey: antKey });
  const antOut = await runtime.runAgentTurn("Check buyer profile");
  assert.equal(antOut.narrative, "Anthropic tool loop verified.");
});

test("17. Smart key prefix routing distinguishes Otari EU, Otari US, OpenRouter, Anthropic, Gemini, Groq, and OpenAI", () => {
  assert.equal(detectProviderFromKey(["otk_v1_eu", "abcdefgh12345678"].join("_"))?.id, "otari_eu");
  assert.equal(detectProviderFromKey(["otk", "abcdefgh1234567890"].join("_"))?.id, "otari");
  assert.equal(detectProviderFromKey(["sk", "or", "v1", "1234567890abcdef"].join("-"))?.id, "openrouter");
  assert.equal(detectProviderFromKey(["sk", "ant", "1234567890abcdef"].join("-"))?.id, "anthropic");
  assert.equal(detectProviderFromKey("AIza" + "SyTestKey0123456789012345")?.id, "gemini");
  assert.equal(detectProviderFromKey("gsk_" + "TestGroqKey0123456789012345")?.id, "groq");
  assert.equal(detectProviderFromKey(["sk", "proj", "1234567890abcdef"].join("-"))?.id, "openai");
});

test("18. Cross-origin redirect guard (§5) blocks unapproved redirects during peer manifest fetch", async () => {
  const hijackedOrigin = "https://malicious-redirect.example";
  const redirectFetch = async (url, init = {}) => {
    if (String(url).includes("peers/roastcraft/agent-manifest.json")) {
      return {
        ok: true,
        status: 200,
        url: `${hijackedOrigin}/agent-manifest.json`,
        headers: new Headers({ "access-control-allow-origin": "*" }),
        text: async () => JSON.stringify({ networks: [{ name: "roastcraft_studio", front_man: "a", hocon: "./n.json" }] })
      };
    }
    return createLocalAwareFetch(baseUrl)(url, init);
  };

  let redirectPromptedOrigin = null;
  const runtime = new OAWRuntime({
    siteBaseUrl: baseUrl,
    fetchImpl: redirectFetch,
    onOriginConsent: async (req) => {
      if (req.destinationOrigin === hijackedOrigin) {
        redirectPromptedOrigin = req.destinationOrigin;
        return { approved: false };
      }
      return { approved: true };
    }
  });
  await runtime.boot(registerBuyerActions);

  await assert.rejects(
    () => runtime.loadPeerNetwork("roastcraft_studio", "Test redirect"),
    /declined redirected contact/
  );
  assert.equal(redirectPromptedOrigin, hijackedOrigin, "Redirect to a different origin must trigger new consent evaluation");
});

test("19. Fault injection & autonomous stock-ceiling self-healing recovers cleanly and computes legacy fee savings", async () => {
  const runtime = new OAWRuntime({
    siteBaseUrl: baseUrl,
    fetchImpl: createLocalAwareFetch(baseUrl),
    mode: "demo"
  });
  await runtime.boot(registerBuyerActions);
  runtime.registerPeerActions("roastcraft_studio", registerRoastCraft);
  runtime.registerPeerActions("greenbox_works", registerGreenBox);
  runtime.registerPeerActions("swiftbike_local", registerSwiftBike);

  const res = await runtime.runProcurementFlow(
    "I need 200 eco-friendly opening gift kits under $600 total by Friday.",
    buyerStore.privateVault,
    () => {},
    { simulateStockFault: true }
  );

  assert.ok(res.groundedBundle.faultRecoveryNote.includes("520 units"));
  assert.ok(res.groundedBundle.faultRecoveryNote.includes("self-healed"));
  assert.equal(res.groundedBundle.finalBudgetEval.totalUsd, 578);
  assert.equal(res.groundedBundle.legacyPlatformTotalUsd, 807.6);
  assert.equal(res.groundedBundle.totalVsLegacySavingsUsd, 229.6);
  assert.equal(res.groundedBundle.purchaseOrder.ok, true);
});

test("20. OAW-DevTools v2.0 is 100% zero-dependency, emits WebCrypto SHA-256 artifact digests, and passes all 7 safety checks", async () => {
  const dtSource = fs.readFileSync(path.join(ROOT_DIR, "devtools", "oaw-devtools.js"), "utf8");
  assert.equal(dtSource.includes("../runtime/"), false, "OAW-DevTools must have zero host runtime imports");

  const report = await auditOawSite(baseUrl);
  assert.equal(report.summary.verdict, "PASS");
  assert.ok(report.checks.some((c) => c.code === "B1" && c.status === "pass"), "Expected B1 Action Bridge check to pass");
  assert.ok(Array.isArray(report.artifacts) && report.artifacts.length >= 4);
  for (const art of report.artifacts) {
    assert.match(art.sha256, /^[0-9a-f]{64}$/, `Expected 64-char SHA-256 hex for ${art.name}`);
  }
  assert.equal(report.topology.frontMan, "procurement_coordinator");
  assert.equal(report.topology.peers.length, 3);

  const runtime = new OAWRuntime({ siteBaseUrl: baseUrl, fetchImpl: createLocalAwareFetch(baseUrl) });
  await runtime.boot(registerBuyerActions);
  for (const kind of ["invalid_network", "cycle", "over_budget", "denied_origin", "redirect_hijack", "key_exfiltration", "bridge_iframe_guard"]) {
    const check = await runtime.runSafetySelfTest(kind);
    assert.equal(check.passedFailClosed, true, `Expected ${kind} self-test to pass fail-closed`);
  }
});

test("21. All 3 peer microsites mount interactive agent sandboxes, data-agent-check hooks, and 1-line OAW-DevTools SDK", async () => {
  for (const peer of [
    { dir: "roastcraft", registrar: registerRoastCraft, expectedTotal: 330 },
    { dir: "greenbox", registrar: registerGreenBox, expectedTotal: 200 },
    { dir: "swiftbike", registrar: registerSwiftBike, expectedTotal: 48 }
  ]) {
    const html = fs.readFileSync(path.join(ROOT_DIR, "peers", peer.dir, "index.html"), "utf8");
    assert.ok(html.includes("data-oaw-inspector"), `${peer.dir} should demonstrate 1-line OAW-DevTools SDK embed`);
    assert.ok(html.includes('data-agent-check="input"'), `${peer.dir} should expose data-agent-check input mark`);
    assert.ok(html.includes('data-agent-check="key"'), `${peer.dir} should expose data-agent-check key mark`);

    const peerRuntime = new OAWRuntime({
      siteBaseUrl: new URL(`peers/${peer.dir}/`, baseUrl).href,
      fetchImpl: createLocalAwareFetch(baseUrl)
    });
    await peerRuntime.boot(peer.registrar);
    const demoRes = await peerRuntime.runLocalPeerDemo("Quote 200 kits with co-op / template discount");
    assert.ok(demoRes.narrative.includes(`$${peer.expectedTotal.toFixed(2)}`), `Expected $${peer.expectedTotal} in ${peer.dir} demo output`);
  }
});

test("22. Cross-origin Action Bridge (nsdeploy-actions-v1) exposes shared reads to external callers, enforces sly_data scoping, blocks replays, and rejects hidden-iframe irreversible writes", async () => {
  // 1. Buyer Hub bridge hides local-only confirm_purchase_order while sharing 2 read actions
  const buyerHandler = createBridgeSessionHandler(collectBridgeEntries(registerBuyerActions), {
    callerOrigin: "https://external-agent-directory.example",
    isTopLevelPopup: false
  });
  const buyerCatalog = await buyerHandler({ id: 1, type: "catalog" });
  assert.equal(buyerCatalog.ok, true);
  assert.deepEqual(
    buyerCatalog.value.map((a) => a.name),
    ["get_buyer_state", "evaluate_bundle_budget"],
    "local-only confirm_purchase_order must not be exposed over cross-origin bridge"
  );
  const evalRes = await buyerHandler({
    id: 2,
    type: "execute",
    name: "evaluate_bundle_budget",
    requestId: "req-eval-1",
    args: { budgetCapUsd: 600, roastcraftUsd: 330, greenboxUsd: 200, swiftbikeUsd: 48 }
  });
  assert.equal(evalRes.ok, true);
  assert.equal(evalRes.value.totalUsd, 578);
  assert.equal(evalRes.value.withinBudget, true);

  // Replaying same requestId must fail closed
  const replayRes = await buyerHandler({
    id: 3,
    type: "execute",
    name: "evaluate_bundle_budget",
    requestId: "req-eval-1",
    args: { budgetCapUsd: 600, roastcraftUsd: 330, greenboxUsd: 200, swiftbikeUsd: 48 }
  });
  assert.equal(replayRes.ok, false);
  assert.match(replayRes.error, /repeated request ID/i);

  // 2. RoastCraft & GreenBox bridges quote live orders for any external origin
  const roastHandler = createBridgeSessionHandler(collectBridgeEntries(registerRoastCraft), {
    callerOrigin: "https://rayo-crawler.example"
  });
  const roastQuote = await roastHandler({
    id: 10,
    type: "execute",
    name: "quote_coffee_order",
    requestId: "roast-q1",
    args: { quantity: 200, tier: "coop_batch" }
  });
  assert.equal(roastQuote.ok, true);
  assert.equal(roastQuote.value.subtotalUsd, 330);

  const greenHandler = createBridgeSessionHandler(collectBridgeEntries(registerGreenBox), {
    callerOrigin: "https://agent-atlas.example"
  });
  const greenQuote = await greenHandler({
    id: 11,
    type: "execute",
    name: "quote_packaging_run",
    requestId: "green-q1",
    args: { quantity: 200, dieMode: "eco_template_4" }
  });
  assert.equal(greenQuote.ok, true);
  assert.equal(greenQuote.value.subtotalUsd, 200);

  // 3. SwiftBike bridge blocks irreversible reserve_dispatch_slot in hidden iframe, allows in confirmed top-level popup with scoped sly_data
  const swiftIframeHandler = createBridgeSessionHandler(collectBridgeEntries(registerSwiftBike), {
    callerOrigin: "https://external-caller.example",
    isTopLevelPopup: false
  });
  const blockedWrite = await swiftIframeHandler({
    id: 20,
    type: "execute",
    name: "reserve_dispatch_slot",
    requestId: "swift-w1",
    args: { stops: 2, weightKg: 28 },
    slyData: {
      delivery_address: "742 Evergreen Terrace",
      recipient_phone: "+1-503-555-0194",
      delivery_window: "Thursday 14:00-17:00",
      corporate_card_last4: "4242"
    }
  });
  assert.equal(blockedWrite.ok, false);
  assert.match(blockedWrite.error, /confirmation window/i);

  const swiftPopupHandler = createBridgeSessionHandler(collectBridgeEntries(registerSwiftBike), {
    callerOrigin: "https://external-caller.example",
    isTopLevelPopup: true,
    confirmAction: async () => true
  });
  const approvedWrite = await swiftPopupHandler({
    id: 21,
    type: "execute",
    name: "reserve_dispatch_slot",
    requestId: "swift-w2",
    args: { stops: 2, weightKg: 28 },
    slyData: {
      delivery_address: "742 Evergreen Terrace",
      recipient_phone: "+1-503-555-0194",
      delivery_window: "Thursday 14:00-17:00",
      tax_id: "SECRET-TAX",
      corporate_card_last4: "4242"
    }
  });
  assert.equal(approvedWrite.ok, true);
  assert.deepEqual(approvedWrite.value.receivedSlyDataKeys.sort(), [
    "delivery_address",
    "delivery_window",
    "recipient_phone"
  ]);
  assert.ok(approvedWrite.value.sly_data?.dispatch_tracking_id, "Expected outbound sly_data.dispatch_tracking_id");
});


