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
import { OAWRuntime, detectSecretLeak, validateNetworkDocument } from "../runtime/oaw-runtime.js";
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
  return (url, init) => {
    const raw = String(url);
    const peerMatch = raw.match(/^https:\/\/[^/]+(?:\/[^/]+)*\/(peers\/(?:roastcraft|greenbox|swiftbike)\/.*)$/);
    if (peerMatch) {
      return innerFetch(new URL(peerMatch[1], localBase).href, init);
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
    "runtime/oaw-runtime.js",
    "runtime/buyer-app.js",
    "devtools/oaw-devtools.js",
    "devtools/oaw-devtools.css",
    "peers/roastcraft/index.html",
    "peers/roastcraft/agent-manifest.json",
    "peers/roastcraft/roastcraft_studio.network.json",
    "peers/greenbox/index.html",
    "peers/greenbox/agent-manifest.json",
    "peers/greenbox/greenbox_works.network.json",
    "peers/swiftbike/index.html",
    "peers/swiftbike/agent-manifest.json",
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

