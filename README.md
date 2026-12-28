# LocalSupply Mesh + OAW-DevTools

**A browser-native, decentralized small-business procurement network built strictly on Open Agentic Web (OAW) MVP Profile 0.3 — paired with a reusable, zero-dependency protocol inspector (`OAW-DevTools`).**

[![Spec](https://img.shields.io/badge/OAW_Spec-MVP_Profile_0.3-0d9488)](#oaw-mvp-03-conformance)
[![Stack](https://img.shields.io/badge/Runtime-Pure_Static_HTML%2FES_Modules-2563eb)](#architecture)
[![License](https://img.shields.io/badge/License-MIT-22c55e)](./LICENSE)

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
   - **BYOK Live LLM Mode (§4)**: Supports OpenAI, Mozilla Otari, OpenRouter, Google Gemini, Anthropic Claude, or any custom OpenAI-compatible router. Keys live strictly in origin-scoped `localStorage` with one-click deletion and **0% exposure to peer sites**.
   - **Instant Live Demo Mode**: Judges can run the entire real protocol workflow (real manifest fetches, schema validation, origin consent, `sly_data` firewall, irreversible action confirmation, and DevTools telemetry) with **zero API key setup**.
5. **Reusable Community Tooling — `OAW-DevTools` (`/devtools/`)**: A drop-in, zero-dependency protocol inspector that any OAW developer can embed in 3 lines to audit any site's `agent-manifest.json`, visualize live cross-site agent topology & execution budgets, audit `sly_data` boundaries, and trigger §6 fail-closed negative tests.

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
│   ├── oaw-runtime.js                   # Browser-native OAW MVP 0.3 runtime (validator, peer loader, budget/cycle guard, sly_data firewall, BYOK + Demo)
│   └── buyer-app.js                     # Interactive workspace controller & runtime-owned consent modals
├── devtools/                            # Standalone reusable MIT open-source package
│   ├── oaw-devtools.js                  # Manifest Auditor + Mesh Topology SVG + Privacy Log + §6 Safety Tests
│   ├── oaw-devtools.css
│   └── README.md                        # 3-line embed guide for any OAW website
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

Verified with both our local integration suite (`node --test tests/validate_oaw.mjs`, 8/8 passing) and Cognizant AI Lab's official Stage One checker (`cognizant-ai-labs/agentic-web/conformance/check_site.mjs --files-only`):

| Area | Checks | Result |
| :--- | :--- | :--- |
| Publication & CORS (`S1`, `M1–M5`, `L1`, `N1–N2`) | Public `agent-manifest.json`, `links.json`, resolved `.network.json` with CORS | **PASS** |
| Declarative Network (`N3–N8`, `N10`, `N12`, `R1`) | Data-only JSON, valid `front_man`, grounded site actions, reference runtime loadable | **PASS** |
| Private Context (`N11`, §5) | Deny-by-default; explicit named fields only (`delivery_address`, `recipient_phone`, `delivery_window`) | **PASS** |
| Pluggable Inference & Secrets (`M4`, `F1`, §4) | BYOK isolated to selected LLM router; 0 secrets in public files; 1-click key deletion | **PASS** |
| Fail-Closed Safety (§6) | Invalid network rejection, cycle detection, over-budget stop, denied origin block | **PASS** |

---

## Reusing `OAW-DevTools` in Your Own Site

See [`devtools/README.md`](./devtools/README.md) for the 3-line embed snippet and programmatic `auditOawSite(url)` API.

---

## License

MIT License — see [LICENSE](./LICENSE).
