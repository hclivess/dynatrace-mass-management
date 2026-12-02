import { execFileSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { ENDPOINTS } from "../src/api/catalog";
import { Http } from "../src/api/http";
import { fillPath, parseQuery, pathParameters } from "../src/api/explorer";

const ROOT = "https://t.live.dynatrace.com";

function http(response: Response) {
  const fetchMock = vi.fn(async () => response);
  return { fetchMock, http: new Http(ROOT, "dt0c01.X", fetchMock as unknown as typeof fetch) };
}

function sent(fetchMock: ReturnType<typeof vi.fn>): [string, RequestInit & { headers: Record<string, string> }] {
  return fetchMock.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
}

describe("endpoint catalogue", () => {
  it("is generated from docs/api/*.md and up to date", () => {
    expect(() => execFileSync("node", ["scripts/build-catalog.mjs", "--check"], { stdio: "pipe" })).not.toThrow();
  });

  it("lists every method + path once, each with a docs page", () => {
    const keys = ENDPOINTS.map((e) => `${e.method} ${e.path}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const e of ENDPOINTS) {
      expect(e.path).toMatch(/^\/api\/(v1|v2|config\/v1)\//);
      expect(e.docs).toMatch(/^https:\/\/docs\.dynatrace\.com\//);
      expect(e.accept.length).toBeGreaterThan(0);
    }
  });

  it("takes every path verbatim from the docs tables (only /api added where a page omits it)", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const tables = readdirSync("docs/api").map((f) => readFileSync(`docs/api/${f}`, "utf8")).join("\n");
    const invented = ENDPOINTS.filter((e) => !tables.includes(e.path) && !tables.includes(e.path.replace(/^\/api/, "")));
    expect(invented.map((e) => e.path)).toEqual([]);
    expect(ENDPOINTS.some((e) => e.path.includes("/slos/evaluation"))).toBe(false);
  });

  it("covers what DMM's own screens call, downloads and the non-JSON bodies", () => {
    const has = (method: string, path: string) => ENDPOINTS.some((e) => e.method === method && e.path === path);
    expect(has("GET", "/api/v2/extensions/{extensionName}/{extensionVersion}")).toBe(true);
    expect(has("POST", "/api/v2/metrics/ingest")).toBe(true);
    const installer = ENDPOINTS.find((e) => e.path === "/api/v1/deployment/installer/agent/{osType}/{installerType}/latest");
    expect(installer?.accept[0]).toBe("application/octet-stream");
    expect(ENDPOINTS.find((e) => e.path === "/api/v2/otlp/v1/traces")?.contentType).toBe("application/x-protobuf");
    expect(ENDPOINTS.find((e) => e.path === "/api/v1/time")?.accept[0]).toBe("text/plain");
  });
});

describe("explorer form helpers", () => {
  it("fills and encodes path parameters", () => {
    expect(pathParameters("/api/v2/extensions/{extensionName}/{extensionVersion}")).toEqual(["extensionName", "extensionVersion"]);
    expect(fillPath("/api/v2/extensions/{extensionName}/{extensionVersion}", { extensionName: " custom:a.b ", extensionVersion: "1.0.0" })).toBe("/api/v2/extensions/custom%3Aa.b/1.0.0");
  });

  it("parses name=value lines, keeping = inside values", () => {
    expect(parseQuery("pageSize=10\n\n  entitySelector = type(\"HOST\"),tag(a=b)\n")).toEqual({ pageSize: "10", entitySelector: 'type("HOST"),tag(a=b)' });
    expect(() => parseQuery("broken")).toThrow(/name=value/);
    expect(() => parseQuery("a=1\na=2")).toThrow(/twice/);
  });
});

describe("Http.call", () => {
  it("parses JSON answers", async () => {
    const { http: h } = http(new Response('{"a":1}', { headers: { "Content-Type": "application/json;charset=utf-8" } }));
    expect(await h.call("GET", "/api/v2/x")).toEqual({ status: 200, contentType: "application/json;charset=utf-8", body: { a: 1 } });
  });

  it("returns text and CSV as text, with the chosen Accept", async () => {
    const { http: h, fetchMock } = http(new Response("a,b\n1,2", { headers: { "Content-Type": "text/csv" } }));
    expect((await h.call("GET", "/api/v2/metrics/query", { accept: "text/csv; header=present" })).body).toBe("a,b\n1,2");
    expect(sent(fetchMock)[1].headers.Accept).toBe("text/csv; header=present");
  });

  it("returns binaries as a Blob", async () => {
    const { http: h } = http(new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "application/octet-stream" } }));
    const result = await h.call("GET", "/api/v1/deployment/installer/agent/unix/default/latest", { accept: "application/octet-stream" });
    expect(result.body).toBeInstanceOf(Blob);
    expect((result.body as Blob).size).toBe(3);
  });

  it("sends a text body as-is with its content type", async () => {
    const { http: h, fetchMock } = http(new Response(null, { status: 202 }));
    await h.call("POST", "/api/v2/metrics/ingest", { body: "my.metric 1", contentType: "text/plain; charset=utf-8" });
    const [, init] = sent(fetchMock);
    expect(init.body).toBe("my.metric 1");
    expect(init.headers["Content-Type"]).toBe("text/plain; charset=utf-8");
  });

  it("sends protobuf with its content type and multipart with the browser's boundary", async () => {
    const proto = http(new Response(null, { status: 200 }));
    const bytes = new Blob([new Uint8Array([8, 1])]);
    await proto.http.call("POST", "/api/v2/otlp/v1/traces", { body: bytes, contentType: "application/x-protobuf" });
    expect(sent(proto.fetchMock)[1].headers["Content-Type"]).toBe("application/x-protobuf");

    const multi = http(new Response(null, { status: 204 }));
    const form = new FormData();
    form.append("file", bytes, "a.js.map");
    await multi.http.call("PUT", "/api/v2/jsMappingFiles/content", { body: form });
    const [, init] = sent(multi.fetchMock);
    expect(init.body).toBe(form);
    expect(init.headers["Content-Type"]).toBeUndefined();
  });

  it("throws the usual explained error on failure", async () => {
    const { http: h } = http(new Response(JSON.stringify({ error: { message: "Token is missing required scope" } }), { status: 403 }));
    await expect(h.call("GET", "/api/v2/x")).rejects.toThrow(/required scope/);
  });

  it("refuses changes in the read-only demo", async () => {
    const fetchMock = vi.fn();
    const h = new Http(ROOT, "x", fetchMock as unknown as typeof fetch, true);
    await expect(h.call("DELETE", "/api/v2/x")).rejects.toThrow(/read-only demo/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("catalogue coverage", () => {
  it("documents every path DMM's own screens call", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const files = (readdirSync("src", { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !f.endsWith("catalog.ts"));
    const source = files.map((f) => readFileSync(`src/${f}`, "utf8")).join("\n");
    const used = [...source.matchAll(/["`](\/api\/[^"`?]*)["`?]/g)].map((m) => (m[1] ?? "").replace(/\$\{[^}]+\}/g, "X").replace(/\/+$/, ""));
    const patterns = ENDPOINTS.map((e) => new RegExp(`^${e.path.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{[^}]+\}/g, "[^/]+")}(/.*)?$`));
    const missing = [...new Set(used)].filter((path) => !patterns.some((p) => p.test(path)));
    expect(used.length).toBeGreaterThan(30);
    expect(missing).toEqual([]);
  });
});
