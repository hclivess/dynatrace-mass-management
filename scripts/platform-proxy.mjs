// Lets DMM in your browser call the Dynatrace Platform APIs (https://<tenant>.apps.dynatrace.com/platform/…),
// which refuse cross-site browser requests. Runs on your own machine, needs only Node.js, stores nothing.
//
//   node scripts/platform-proxy.mjs [--port 8790] [--origin https://my.host] [--allow https://abc.sprint.apps.dynatracelabs.com]
//
// What it forwards, and nothing else:
//   - requests from 127.0.0.1 only (it listens there), from a DMM page (--origin adds yours) or without an
//     Origin header (curl);
//   - to the origin in the X-DMM-Target header, which must be https://<tenant>.apps.dynatrace.com or one
//     given with --allow;
//   - paths under /platform/ only, with Authorization, Accept and Content-Type; never cookies.
// It logs method, host, path and status; never headers, tokens or bodies.

import { createServer } from "node:http";

export const DEFAULT_PORT = 8790;
export const DEFAULT_ORIGINS = ["https://hclivess.github.io", "http://localhost:4173", "http://localhost:5173", "http://127.0.0.1:4173", "http://127.0.0.1:5173"];
const SAAS_PLATFORM = /^https:\/\/[a-z0-9]+\.apps\.dynatrace\.com$/;
const MAX_BODY = 200 * 1024 * 1024;
const FORWARDED = ["authorization", "accept", "content-type"];

/** Checks one request; returns the upstream URL or the reason it is refused. */
export function upstreamUrl(target, path, allow = []) {
  if (!target) return { error: "X-DMM-Target header missing" };
  let origin;
  try {
    origin = new URL(target).origin;
  } catch {
    return { error: "X-DMM-Target is not a URL" };
  }
  const base = target.replace(/\/+$/, "");
  if (!(SAAS_PLATFORM.test(origin) || allow.includes(base))) return { error: `${origin} is not a Dynatrace platform domain (add it with --allow)` };
  const extra = base.slice(origin.length);
  if (extra && !allow.includes(base)) return { error: "X-DMM-Target must be an origin without a path" };
  // Checked after URL parsing, which resolves ../ and %2e%2e/ segments.
  const url = new URL(base + path);
  if (!path.startsWith("/platform/") || !url.pathname.startsWith(`${new URL(base).pathname.replace(/\/$/, "")}/platform/`)) return { error: "Only /platform/… paths are forwarded" };
  return { url: url.toString() };
}

/** The request handler; `fetchImpl` is replaceable for tests. */
export function createProxy({ origins = DEFAULT_ORIGINS, allow = [], fetchImpl = fetch, log = console.log } = {}) {
  return async (req, res) => {
    const origin = req.headers.origin;
    if (origin !== undefined && !origins.includes(origin)) {
      res.writeHead(403, { "Content-Type": "text/plain" });
      return res.end(`Origin ${origin} is not allowed (start the proxy with --origin ${origin})`);
    }
    const cors = origin ? { "Access-Control-Allow-Origin": origin, Vary: "Origin", "Access-Control-Expose-Headers": "*" } : {};
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        ...cors,
        "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE",
        "Access-Control-Allow-Headers": "authorization, accept, content-type, x-dmm-target",
        "Access-Control-Max-Age": "600",
        // Chrome's Private Network Access: a public page (GitHub Pages) calling 127.0.0.1.
        ...(req.headers["access-control-request-private-network"] === "true" ? { "Access-Control-Allow-Private-Network": "true" } : {}),
      });
      return res.end();
    }
    const checked = upstreamUrl(req.headers["x-dmm-target"], req.url ?? "", allow);
    if (checked.error) {
      res.writeHead(400, { ...cors, "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: { code: 400, message: `DMM platform proxy: ${checked.error}` } }));
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) {
        res.writeHead(413, { ...cors, "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: { code: 413, message: "DMM platform proxy: body larger than 200 MB" } }));
      }
      chunks.push(chunk);
    }
    const headers = Object.fromEntries(FORWARDED.filter((h) => req.headers[h]).map((h) => [h, String(req.headers[h])]));
    const url = new URL(checked.url);
    try {
      const upstream = await fetchImpl(checked.url, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined, redirect: "manual" });
      log(`${req.method} ${url.host}${url.pathname} → ${upstream.status}`);
      const pass = ["content-type", "content-disposition", "retry-after", "x-ratelimit-reset", "location"];
      const out = Object.fromEntries(pass.map((h) => [h, upstream.headers.get(h)]).filter(([, v]) => v !== null));
      res.writeHead(upstream.status, { ...out, ...cors });
      res.end(Buffer.from(await upstream.arrayBuffer()));
    } catch (error) {
      log(`${req.method} ${url.host}${url.pathname} → unreachable`);
      res.writeHead(502, { ...cors, "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 502, message: `DMM platform proxy cannot reach ${url.host}: ${error instanceof Error ? error.message : String(error)}` } }));
    }
  };
}

function parseArgs(argv) {
  const options = { port: DEFAULT_PORT, origins: [...DEFAULT_ORIGINS], allow: [] };
  for (let i = 0; i < argv.length; i++) {
    const value = argv[i + 1];
    if (argv[i] === "--port") options.port = Number(value);
    else if (argv[i] === "--origin") options.origins.push(String(value).replace(/\/+$/, ""));
    else if (argv[i] === "--allow") options.allow.push(String(value).replace(/\/+$/, ""));
    else throw new Error(`Unknown option ${argv[i]}`);
    i++;
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) throw new Error("--port must be 1-65535");
  return options;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  const options = parseArgs(process.argv.slice(2));
  createServer(createProxy(options)).listen(options.port, "127.0.0.1", () => {
    console.log(`DMM platform proxy on http://127.0.0.1:${options.port}`);
    console.log(`Pages allowed: ${options.origins.join(", ")}`);
    console.log(`Targets: https://<tenant>.apps.dynatrace.com${options.allow.length ? `, ${options.allow.join(", ")}` : ""}`);
  });
}
