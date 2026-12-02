// Builds src/api/catalog.ts from the endpoint tables in docs/api/*.md, which were read off
// docs.dynatrace.com page by page (one row per method + path, with the page's URL), and the Platform
// APIs from platform.md (every request of Dynatrace's generated @dynatrace-sdk/client-* packages).
//
//   node scripts/build-catalog.mjs          write src/api/catalog.ts
//   node scripts/build-catalog.mjs --check  fail if it is out of date (the unit tests run this)

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const SOURCE = join(ROOT, "docs/api");
const TARGET = join(ROOT, "src/api/catalog.ts");
const METHODS = new Set(["GET", "POST", "PUT", "DELETE", "PATCH"]);

export function buildCatalog() {
  const endpoints = new Map();
  for (const file of readdirSync(SOURCE).filter((f) => f.endsWith(".md")).sort()) {
    let header = null;
    for (const line of readFileSync(join(SOURCE, file), "utf8").split("\n")) {
      if (!line.startsWith("|")) {
        header = null;
        continue;
      }
      const cells = splitRow(line);
      if (!header) {
        header = cells.map((c) => c.toLowerCase());
        continue;
      }
      if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
      const cell = (...names) => {
        const i = header.findIndex((h) => names.some((n) => h.includes(n)));
        return i < 0 ? "" : clean(cells[i] ?? "");
      };
      const method = cell("method").toUpperCase();
      const path = normalizePath(cell("path"));
      if (!METHODS.has(method)) continue;
      // Platform APIs (/platform/…, the apps domain) come from platform.md only: it lists every
      // request of Dynatrace's generated clients, a superset of the few the docs pages mention.
      const platform = path.startsWith("/platform/");
      if (platform ? file !== "platform.md" : !path.startsWith("/api/")) continue;
      const key = `${method} ${path}`;
      const request = `${cell("request")} ${/multipart/i.test(cell("purpose")) ? "multipart" : ""}`;
      const response = cell("response");
      const prior = endpoints.get(key);
      if (prior) {
        // Two pages list the same endpoint (map A and B overlap): keep the first, widen what it accepts.
        const accept = acceptOptions(response);
        prior.accept = accept[0] !== "application/json" ? [...new Set([...accept, ...prior.accept])] : [...new Set([...prior.accept, ...accept])];
        continue;
      }
      endpoints.set(key, {
        api: platform ? "Platform API" : path.startsWith("/api/config/") ? "Configuration API" : path.startsWith("/api/v1/") ? "Environment API v1" : "Environment API v2",
        section: cell("section").replace(/^\(extra[^)]*\)\s*/i, ""),
        method,
        path,
        purpose: cell("purpose"),
        scope: cell("scope"),
        deprecated: deprecation(cell("deprecated")),
        request: requestKind(method, request),
        ...bodyType(request),
        accept: platform ? acceptHeader(response) : acceptOptions(response),
        docs: cell("docs", "url"),
      });
    }
  }
  return [...endpoints.values()].sort((a, b) => a.api.localeCompare(b.api) || a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

function splitRow(line) {
  // Pipes inside backticks (e.g. `a|b`) are rare in these tables; escaped \| is honoured.
  return line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

function clean(text) {
  return text.replace(/`/g, "").replace(/\*\*/g, "").replace(/<br\s*\/?>/gi, " ").replace(/\s+/g, " ").trim();
}

function normalizePath(text) {
  const platform = clean(text).match(/\/platform\/[^\s?)"']*/);
  if (platform) return platform[0];
  // The Settings permission pages print /v2/settings/… without the /api every other Settings page has.
  const match = clean(text).match(/(?:\/api(?:\/config)?|\/platform)?\/v\d\/[^\s?)"']*/);
  if (!match) return "";
  const path = match[0].replace(/\/+$/, "");
  return path.startsWith("/v") ? `/api${path}` : path;
}

function deprecation(text) {
  const t = text.trim();
  if (!t || /^(no|-|—|n\/a|none|not stated|not deprecated)\b/i.test(t)) return undefined;
  return t;
}

function requestKind(method, text) {
  if (method === "GET" || method === "DELETE") return /octet|zip|json/i.test(text) && method === "DELETE" ? "json" : "none";
  if (/multipart/i.test(text)) return "multipart";
  if (/octet-stream|x-protobuf|zip|binary|byte\[\]/i.test(text)) return "binary";
  if (/text\/plain/i.test(text) && !/json/i.test(text)) return "text";
  if (/^(none|no body|no request body|-|—)?$/i.test(text.trim())) return "none";
  return "json";
}

/** Content-Type for a binary body: protobuf (OTLP) or what a platform client sends, e.g. "binary (application/zip)". */
function bodyType(request) {
  if (/x-protobuf/i.test(request)) return { contentType: "application/x-protobuf" };
  const declared = request.match(/binary \(([^)]+)\)/)?.[1];
  return declared && declared !== "application/octet-stream" ? { contentType: declared } : {};
}

/** A platform client's Accept header, e.g. "application/octet-stream, application/json": its first type is the default. */
function acceptHeader(text) {
  const types = text.split(/,\s*(?=[\w*.+-]+\/)/).map((t) => t.replace(/;\s*charset=utf-8/i, "").trim()).filter(Boolean);
  return types.length ? [...new Set(types)] : ["application/json"];
}

function acceptOptions(text) {
  // A documented non-JSON answer is the default: installers refuse Accept: application/json.
  if (/NON-JSON download|ZIP file|tarball|installer of|signature of/i.test(text)) return ["application/octet-stream", "application/json"];
  if (/NON-JSON \(text\/plain\)|produces (a )?text\/plain|text\/plain payload/i.test(text)) return ["text/plain", "application/json"];
  const accept = ["application/json"];
  if (/csv/i.test(text)) accept.push("text/csv; header=present", "text/csv; header=absent");
  if (/octet-stream|zip|installer|binary|\bfile\b/i.test(text)) accept.push("application/octet-stream");
  if (/text\/plain/i.test(text)) accept.push("text/plain");
  if (/javascript/i.test(text)) accept.push("application/javascript");
  return accept;
}

export function render(endpoints) {
  return `// Generated by scripts/build-catalog.mjs from docs/api/*.md. Do not edit by hand.

export interface Endpoint {
  api: "Environment API v2" | "Environment API v1" | "Configuration API" | "Platform API";
  section: string;
  method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
  /** As on the docs page, path parameters in braces. */
  path: string;
  purpose: string;
  /** Token scope(s) the page or platform client names. */
  scope: string;
  /** The page's own words when it marks the endpoint deprecated. */
  deprecated?: string;
  request: "none" | "json" | "text" | "binary" | "multipart";
  /** Content-Type for a binary body when not application/octet-stream. */
  contentType?: string;
  /** Accept values the page documents; the first is the default. */
  accept: string[];
  docs: string;
}

export const ENDPOINTS: readonly Endpoint[] = ${JSON.stringify(endpoints, null, 1)};
`;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  const text = render(buildCatalog());
  if (process.argv.includes("--check")) {
    if (readFileSync(TARGET, "utf8") !== text) {
      console.error("src/api/catalog.ts is out of date: run node scripts/build-catalog.mjs");
      process.exit(1);
    }
  } else {
    writeFileSync(TARGET, text);
    console.log(`${JSON.parse(text.slice(text.indexOf("= [") + 2, text.lastIndexOf("]") + 1)).length} endpoints → src/api/catalog.ts`);
  }
}
