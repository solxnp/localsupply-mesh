#!/usr/bin/env node
/**
 * Zero-dependency local static HTTP server with CORS headers for LocalSupply Mesh.
 * Usage: node tests/serve.mjs [port]
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8"
};

export function createStaticServer(rootDir = ROOT_DIR) {
  return http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    let relPath = decodeURIComponent(reqUrl.pathname);
    if (relPath.endsWith("/")) relPath += "index.html";
    const safePath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, "");
    let fullPath = path.join(rootDir, safePath);

    if (!fullPath.startsWith(rootDir)) {
      res.writeHead(403, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
      res.end("Forbidden");
      return;
    }

    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isDirectory()) {
      fullPath = path.join(fullPath, "index.html");
    }

    if (!fs.existsSync(fullPath)) {
      res.writeHead(404, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
      res.end("Not Found: " + relPath);
      return;
    }

    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Cache-Control": "no-cache"
    });
    fs.createReadStream(fullPath).pipe(res);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] || 4173);
  const server = createStaticServer();
  server.listen(port, "127.0.0.1", () => {
    console.log(`LocalSupply Mesh serving at http://127.0.0.1:${port}/`);
    console.log(`Buyer Hub manifest: http://127.0.0.1:${port}/agent-manifest.json`);
  });
}
