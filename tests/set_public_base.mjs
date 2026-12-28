#!/usr/bin/env node
/**
 * Updates links.json and all 4 agent-manifest.json linking.exports[].url entries to
 * absolute HTTPS URLs for GitHub Pages deployment (so Cognizant Stage 1 conformance
 * check N9 passes with zero warnings), or restores relative local paths via --reset.
 *
 * Usage:
 *   node tests/set_public_base.mjs https://<your-github-username>.github.io/localsupply-mesh
 *   node tests/set_public_base.mjs --reset
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, "..");

const MANIFEST_EXPORTS = [
  { relPath: "agent-manifest.json", relativeUrl: "localsupply_buyer_hub", publicSuffix: "localsupply_buyer_hub" },
  { relPath: "peers/roastcraft/agent-manifest.json", relativeUrl: "roastcraft_studio", publicSuffix: "peers/roastcraft/roastcraft_studio" },
  { relPath: "peers/greenbox/agent-manifest.json", relativeUrl: "greenbox_works", publicSuffix: "peers/greenbox/greenbox_works" },
  { relPath: "peers/swiftbike/agent-manifest.json", relativeUrl: "swiftbike_local", publicSuffix: "peers/swiftbike/swiftbike_local" }
];

const RELATIVE_LINKS = {
  version: 1,
  networks: {
    localsupply_buyer_hub: {
      roastcraft_studio: "./peers/roastcraft/roastcraft_studio",
      greenbox_works: "./peers/greenbox/greenbox_works",
      swiftbike_local: "./peers/swiftbike/swiftbike_local"
    }
  }
};

export function applyPublicBase(rootDir, baseArg) {
  if (!baseArg || !baseArg.startsWith("https://")) {
    throw new Error("Base URL must start with https://");
  }
  const base = baseArg.replace(/\/+$/, "");
  const linksPath = path.join(rootDir, "links.json");
  const updatedLinks = {
    version: 1,
    networks: {
      localsupply_buyer_hub: {
        roastcraft_studio: `${base}/peers/roastcraft/roastcraft_studio`,
        greenbox_works: `${base}/peers/greenbox/greenbox_works`,
        swiftbike_local: `${base}/peers/swiftbike/swiftbike_local`
      }
    }
  };
  fs.writeFileSync(linksPath, JSON.stringify(updatedLinks, null, 2) + "\n", "utf8");

  const updatedManifests = [];
  for (const item of MANIFEST_EXPORTS) {
    const manifestPath = path.join(rootDir, item.relPath);
    if (!fs.existsSync(manifestPath)) continue;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (Array.isArray(manifest?.linking?.exports) && manifest.linking.exports[0]) {
      manifest.linking.exports[0].url = `${base}/${item.publicSuffix}`;
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
      updatedManifests.push(item.relPath);
    }
  }

  return { linksPath, updatedManifests, base };
}

export function resetPublicBase(rootDir) {
  const linksPath = path.join(rootDir, "links.json");
  fs.writeFileSync(linksPath, JSON.stringify(RELATIVE_LINKS, null, 2) + "\n", "utf8");

  const updatedManifests = [];
  for (const item of MANIFEST_EXPORTS) {
    const manifestPath = path.join(rootDir, item.relPath);
    if (!fs.existsSync(manifestPath)) continue;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (Array.isArray(manifest?.linking?.exports) && manifest.linking.exports[0]) {
      manifest.linking.exports[0].url = item.relativeUrl;
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
      updatedManifests.push(item.relPath);
    }
  }

  return { linksPath, updatedManifests };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const arg = process.argv[2];
  if (arg === "--reset") {
    const res = resetPublicBase(DEFAULT_ROOT);
    console.log(`Reset ${res.linksPath} and ${res.updatedManifests.length} manifests to relative local URLs.`);
  } else if (arg && arg.startsWith("https://")) {
    const res = applyPublicBase(DEFAULT_ROOT, arg);
    console.log(`Updated ${res.linksPath} and ${res.updatedManifests.length} manifests to HTTPS URLs under ${res.base}`);
  } else {
    console.error("Usage:\n  node tests/set_public_base.mjs https://<user>.github.io/<repo>\n  node tests/set_public_base.mjs --reset");
    process.exit(1);
  }
}
