# OAW-DevTools v2.0

**A standalone, zero-dependency protocol inspector, SHA-256 artifact auditor, sequence swimlane visualizer, and §6 safety lab for any Open Agentic Web (MVP Profile 0.3) website.**

`OAW-DevTools` has **zero external runtime or host imports** — copy `oaw-devtools.js` and `oaw-devtools.css` into any project, or drop a single `<script>` tag onto any page to inspect its manifest, network topology, `sly_data` boundaries, and fail-closed safety invariants.

## 1-Line Auto-Floating Embed (Any Third-Party OAW Website)

Drop a single `<script>` tag before `</body>` — `OAW-DevTools` automatically injects its stylesheet, mounts a floating inspector launcher in the bottom-right corner, audits the current origin, and renders a dynamic SVG graph of your published Neuro SAN network:

```html
<script type="module" src="https://solxnp.github.io/localsupply-mesh/devtools/oaw-devtools.js" data-oaw-inspector></script>
```

*(Optional: expose `window.__OAW_RUNTIME__ = runtime` before the script loads to stream live swimlane spans, execution budgets, and `sly_data` firewall decisions into the floating drawer.)*

## Custom Drawer Mount (3 Lines)

```html
<link rel="stylesheet" href="./devtools/oaw-devtools.css" />
<aside id="oaw-devtools"></aside>
<script type="module">
  import { OAWDevTools } from "./devtools/oaw-devtools.js";

  const panel = OAWDevTools.mount(document.getElementById("oaw-devtools"), {
    runtime, // optional OAWRuntime instance for live swimlane & privacy telemetry
    presets: [{ label: "My Agentic Site", url: window.location.origin + "/" }]
  });
</script>
```

## Programmatic Conformance & SRI Audit API

```js
import { auditOawSite } from "./devtools/oaw-devtools.js";

const report = await auditOawSite("https://solxnp.github.io/localsupply-mesh/");
console.log(report.summary);   // { pass: 12, warn: 0, fail: 0, total: 12, verdict: "PASS" }
console.log(report.artifacts); // WebCrypto SHA-256 integrity digests for manifest, links.json & network JSON
console.log(report.topology);  // Auto-extracted front_man, internal sub-agents, actions & peer links
```

## Checks & Lab Capabilities Covered (MVP Profile 0.3)

| Code / Suite | Capability | Spec Ref |
| :--- | :--- | :--- |
| `S2` | HTTPS transport security (or loopback for local dev) | §3.2 |
| `M1–M2` | `agent-manifest.json` public JSON + cross-origin CORS verification + SHA-256 digest | §3.2, §3.3 |
| `M3–M5` | `networks[]` schema, `llm_router` / `byok_router`, and `peer_policy` declarations | §3.3, §4 |
| `L1` | `links.json` symbolic peer-network map & SHA-256 digest | §3.3 |
| `N3–N8` | Dynamic Neuro SAN graph validation (`front_man`, unique agents, instructions, references) | §2, §3.1 |
| `N10` | Grounded site actions & explicit `irreversible` effect labels | §3.1, §6 |
| `N11` | `sly_data` deny-by-default & named-field-only allow rules | §2.1, §5 |
| `B1` | Cross-origin `nsdeploy-actions-v1` `MessageChannel` Action Bridge & SHA-256 verification | §3.1 |
| `F1` | Public artifact API-key & secret leak scan | §4 |
| `§3.1/§4/§5/§6 Lab` | 7 live fail-closed checks: wildcard network, cycle, budget cap, denied origin, redirect hijack, BYOK exfiltration, Action Bridge iframe write-block | §3.1, §4, §5, §6 |

## License

MIT — free to embed, bundle, or adapt in any Open Agentic Web project.
