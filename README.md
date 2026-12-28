# LocalSupply Mesh + OAW-DevTools

**A browser-native, decentralized small-business procurement network built strictly on Open Agentic Web (OAW) MVP Profile 0.3 — paired with a reusable, zero-dependency protocol inspector (`OAW-DevTools`).**

[![Spec](https://img.shields.io/badge/OAW_Spec-MVP_Profile_0.3-0d9488)](#oaw-mvp-03-conformance)
[![Stack](https://img.shields.io/badge/Runtime-Pure_Static_HTML%2FES_Modules-2563eb)](#architecture)
[![Demo](https://img.shields.io/badge/YouTube_Demo-1m46s_Walkthrough-dc2626)](https://youtu.be/taAB5zAFMMk)
[![License](https://img.shields.io/badge/License-MIT-22c55e)](./LICENSE)

**Live Agentic Hub:** [https://solxnp.github.io/localsupply-mesh/](https://solxnp.github.io/localsupply-mesh/) · **106s Video Demo:** [https://youtu.be/taAB5zAFMMk](https://youtu.be/taAB5zAFMMk)

---

## Why LocalSupply Mesh?

Independent local shops (cafés, studios, bakeries) lose 15–30% in platform fees or hours of manual email back-and-forth when sourcing from multiple nearby suppliers. Centralized B2B marketplaces lock vendors inside walled gardens and harvest buyer transaction data.

**LocalSupply Mesh** demonstrates how ordinary static websites on the **Open Agentic Web** solve this with **zero backend servers and zero SaaS middlemen**:

1. **1 Buyer Hub + 3 Independent Peer Supplier Microsites** — Every site publishes its own `agent-manifest.json`, resolved Neuro SAN `.network.json`, `links.json`, and local `site-actions.js`:
   - **Buyer Hub** (`localsupply_buyer_hub`) — *Harbor & Bean Cafe* (`procurement_coordinator` + `budget_analyst`)
   - **Peer 1: RoastCraft Studio** (`./peers/roastcraft/`) — Specialty coffee roastery
   - **Peer 2: GreenBox Works** (`./peers/greenbox/`) — FSC recycled kraft gift boxes & soy-ink print
   - **Peer 3: SwiftBike Local** (`./peers/swiftbike/`) — Zero-emission electric cargo-bike courier
2. **Multi-Round Autonomous Negotiation in the Browser** — Given *"200 eco-friendly opening gift kits under $600 by Friday"*, the Buyer Hub discovers all 3 peer networks (after human origin consent), collects Round 1 quotes (**$673.00** — $73 over budget), delegates to its internal `budget_analyst`, and autonomously negotiates Round 2 co-op & eco-template discounts down to **$578.00** (**$22 under budget**, delivered Thursday).
3. **Deny-by-Default `sly_data` Privacy Firewall** — `roastcraft_studio` and `greenbox_works` receive **0 private fields**. Only `swiftbike_local` requests `delivery_address`, `recipient_phone`, and `delivery_window` through a runtime-owned **Human Consent Card**. Sensitive vault fields (`tax_id`, `corporate_card_last4`) remain permanently withheld.
4. **Zero-Friction Dual Inference Mode**:
   - **BYOK True Multi-Agent Graph Mode (§4)**: Runs the published Neuro SAN graph via real LLM tool-calling loops across OpenAI, Mozilla Otari (US & EU auto-routed), OpenRouter, Google Gemini, Anthropic Claude, Groq, or Hugging Face. Keys live strictly in origin-scoped `localStorage` with automatic prefix detection, one-click deletion, and **0% exposure to peer sites**.
   - **Instant Live Demo Mode + Fault Self-Healing**: Judges can run the entire real protocol workflow (HTTP manifest fetches, WebCrypto SHA-256 verification, origin consent, multi-round negotiation, 520-unit stock-surge fault self-healing, `sly_data` firewall, irreversible action confirmation, and legacy 20%-commission savings comparison) with **zero API key setup**.
5. **Reusable Community SDK — `OAW-DevTools v2.0` (`/devtools/`)**: A 100% standalone, zero-dependency protocol inspector that any OAW developer can drop onto *any* third-party site with **1 `<script>` line** (`data-oaw-inspector`) to audit `agent-manifest.json` + `nsdeploy-actions-v1` Action Bridges + WebCrypto SHA-256 digests, auto-render dynamic SVG network topologies, inspect live protocol sequence swimlanes, audit destination-scoped `sly_data` matrices, export JSON conformance reports, and run 7 live §3.1/§4/§5/§6 fail-closed negative checks.

---

## Architecture

```text
localsupply-mesh/
├── index.html                           # Buyer Hub UI + collapsible OAW-DevTools drawer
├── agent-manifest.json                  # OAW MVP 0.3 manifest (localsupply_buyer_hub)
├── localsupply_buyer_hub.network.json   # Resolved Neuro SAN JSON network (2 agents, 3 site actions, 3 link_slots, explicit sly_data allow rules)
├── links.json                           # Peer-network link map resolving 3 supplier networks
├── site-actions.js                      # Grounded local actions (get_buyer_state, evaluate_bundle_budget, confirm_purchase_order [irreversible])
├── runtime/
│   ├── oaw-runtime.js                   # Browser-native OAW MVP 0.3 runtime (true multi-agent tool-calling runner, SHA-256 verifier, redirect guard, sly_data firewall, BYOK + Demo)
│   ├── buyer-app.js                     # Buyer Hub controller, fault-injection toggle & runtime-owned consent modals
│   └── peer-app.js                      # Standalone interactive controller powering all 3 peer supplier microsites
├── devtools/                            # 100% standalone zero-dependency MIT open-source SDK
│   ├── oaw-devtools.js                  # 1-line floating widget + Auditor/SRI + Dynamic SVG + Protocol Swimlane + Privacy Matrix + 6 Fail-Closed Checks
│   ├── oaw-devtools.css
│   └── README.md                        # 1-line <script data-oaw-inspector> embed guide & programmatic API
├── peers/
│   ├── roastcraft/                      # Standalone Peer #1 (index.html, agent-manifest.json, roastcraft_studio.network.json, links.json, site-actions.js)
│   ├── greenbox/                        # Standalone Peer #2 (index.html, agent-manifest.json, greenbox_works.network.json, links.json, site-actions.js)
│   └── swiftbike/                       # Standalone Peer #3 (index.html, agent-manifest.json, swiftbike_local.network.json, links.json, site-actions.js)
└── tests/
    ├── serve.mjs                        # Zero-dependency CORS static dev server
    ├── validate_oaw.mjs                 # Automated conformance & end-to-end integration test suite
    └── set_public_base.mjs              # Rewrites links.json to absolute HTTPS URLs for GitHub Pages
```

---

## Quick Start (Local & GitHub Pages)

### 1. Run Locally (Zero npm install required, Node 22+)

```bash
node tests/serve.mjs 4173
# Open http://127.0.0.1:4173/
```

### 2. Run Automated Conformance & Integration Tests

```bash
node --test tests/validate_oaw.mjs
```

### 3. Deploy to GitHub Pages (Static, Free, HTTPS + CORS)

```bash
# Optional: bind links.json to your live HTTPS GitHub Pages URL so Stage 1 check N9 passes with zero warnings
node tests/set_public_base.mjs https://<your-username>.github.io/<your-repo>

# Push to GitHub and enable Settings → Pages → Branch: main / (root)
```

---

## OAW MVP 0.3 Conformance

Verified with both our local integration suite (`node --test tests/validate_oaw.mjs`, 22/22 passing) and Cognizant AI Lab's official full Stage One browser & file conformance checker (`cognizant-ai-labs/agentic-web/conformance/check_site.mjs` across all 4 sites — `S1–S2, M1–M5, L1, N1–N12, F1, R1, P1–P6` passing):

| Area | Checks | Result |
| :--- | :--- | :--- |
| Publication & CORS (`S1`, `M1–M5`, `L1`, `N1–N2`) | Public `agent-manifest.json`, `links.json`, resolved `.network.json` with CORS | **PASS** |
| Declarative Network (`N3–N8`, `N10`, `N12`, `R1`) | Data-only JSON, valid `front_man`, grounded site actions, reference runtime loadable | **PASS** |
| Private Context (`N11`, §5) | Deny-by-default; explicit named fields only (`delivery_address`, `recipient_phone`, `delivery_window`) | **PASS** |
| Pluggable Inference & Secrets (`M4`, `F1`, §4) | BYOK isolated to selected LLM router; 0 secrets in public files; 1-click key deletion | **PASS** |
| Cross-Origin Action Bridge (`B1`, `nsdeploy-actions-v1`) | All 4 sites publish `MessageChannel` `./bridge/action-bridge.html` (`callerOrigins: ["*"]`) sharing grounded reads while blocking hidden-iframe irreversible writes | **PASS** |
| Fail-Closed Safety (§3.1, §4, §5, §6) | 7 live checks: invalid network rejection, cycle detection, over-budget stop, denied origin block, cross-origin redirect guard, BYOK leak breaker, Action Bridge iframe write-block | **PASS** |
| Interactive Page Checks (`P1–P6`) | All 4 sites (Buyer Hub + 3 interactive Peer Microsites) run published graphs on live models, ask before irreversible actions & partner contacts, and isolate keys | **PASS** |

---

## Reusing `OAW-DevTools` in Your Own Site (1 Line)

Drop a single `<script>` tag into *any* Open Agentic Web page to mount the floating protocol inspector, or see [`devtools/README.md`](./devtools/README.md) for custom drawer mounting and the `auditOawSite(url)` API:

```html
<script type="module" src="https://solxnp.github.io/localsupply-mesh/devtools/oaw-devtools.js" data-oaw-inspector></script>
```

---

## License

MIT License — see [LICENSE](./LICENSE).
