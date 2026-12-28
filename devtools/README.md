# OAW-DevTools

**A zero-dependency, drop-in browser inspector for Open Agentic Web (MVP Profile 0.3) websites.**

`OAW-DevTools` gives any Open Agentic Web builder an instant DevTools drawer that audits `agent-manifest.json`, visualizes cross-site peer agent meshes, tracks execution budgets, verifies `sly_data` privacy boundaries, and runs live §6 fail-closed safety tests.

## Quick Embed (3 Lines)

```html
<link rel="stylesheet" href="./devtools/oaw-devtools.css" />
<aside id="oaw-devtools"></aside>
<script type="module">
  import { OAWDevTools } from "./devtools/oaw-devtools.js";

  const panel = OAWDevTools.mount(document.getElementById("oaw-devtools"), {
    presets: [
      { label: "My Site", url: window.location.origin + "/" }
    ]
  });
  // Optional: attach to any EventEmitter-like OAW runtime for live topology & privacy telemetry
  // panel.attachRuntime(runtime);
</script>
```

## Programmatic Audit API

```js
import { auditOawSite } from "./devtools/oaw-devtools.js";

const report = await auditOawSite("https://example.github.io/my-agentic-site/");
console.log(report.summary); // { pass: 9, warn: 0, fail: 0, verdict: "PASS" }
```

## Checks Covered (MVP Profile 0.3)

| Code | Check | Spec Ref |
| :--- | :--- | :--- |
| `S2` | HTTPS transport (or loopback for dev) | §3.2 |
| `M1` | `agent-manifest.json` public valid JSON | §3.3 |
| `M2` | Cross-origin CORS header check | §3.2, §3.3 |
| `M3` | `networks[]` required fields (`name`, `front_man`, `hocon`) | §3.3 |
| `M4` | `llm_router` / `byok_router` pluggable inference metadata | §3.3, §4 |
| `M5` | `peer_policy` / `allowed_peers` declaration | §3.3 |
| `L1` | `links.json` peer-network link map validity | §3.3 |
| `N3–N8` | Resolved JSON graph, unique agents, valid `front_man`, instructions, references | §2, §3.1 |
| `N10` | Grounded capabilities (site actions / MCP) | §6 |
| `N11` | `sly_data` deny-by-default & named-field-only rules | §2.1, §5 |
| `F1` | Public artifact secret/API-key leak scan | §4 |

## License

MIT — free to copy, bundle, or adapt into any Open Agentic Web project.
