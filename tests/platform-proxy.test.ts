import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain JavaScript module without types
import { createProxy, upstreamUrl } from "../scripts/platform-proxy.mjs";

const T = "https://abc12345.apps.dynatrace.com";
let server: Server | undefined;

afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

async function start(fetchImpl: typeof fetch, extra: Record<string, unknown> = {}): Promise<string> {
  server = createServer(createProxy({ fetchImpl, log: () => undefined, ...extra }));
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

describe("upstreamUrl", () => {
  it("forwards /platform/ paths to SaaS platform domains", () => {
    expect(upstreamUrl(T, "/platform/document/v1/documents?page-size=5")).toEqual({ url: `${T}/platform/document/v1/documents?page-size=5` });
  });

  it("refuses other hosts, paths outside /platform/ and traversal", () => {
    expect(upstreamUrl(undefined, "/platform/x").error).toMatch(/missing/);
    expect(upstreamUrl("https://evil.example.com", "/platform/x").error).toMatch(/not a Dynatrace platform domain/);
    expect(upstreamUrl("https://abc.apps.dynatrace.com.evil.com", "/platform/x").error).toMatch(/not a Dynatrace/);
    expect(upstreamUrl("http://abc12345.apps.dynatrace.com", "/platform/x").error).toMatch(/not a Dynatrace/);
    expect(upstreamUrl(`${T}/e/1`, "/platform/x").error).toMatch(/without a path/);
    expect(upstreamUrl(T, "/api/v2/entities").error).toMatch(/Only \/platform/);
    expect(upstreamUrl(T, "/platform/../api/v2/entities").error).toMatch(/Only \/platform/);
    expect(upstreamUrl(T, "/platform/%2e%2e/api/v2/entities").error).toMatch(/Only \/platform/);
  });

  it("takes extra targets, with a path, only when allowed", () => {
    expect(upstreamUrl("http://localhost:8787/e/production", "/platform/x", ["http://localhost:8787/e/production"])).toEqual({ url: "http://localhost:8787/e/production/platform/x" });
    expect(upstreamUrl("http://localhost:8787/e/production", "/platform/../../staging/platform/x", ["http://localhost:8787/e/production"]).error).toMatch(/Only/);
  });
});

describe("proxy server", () => {
  it("forwards method, body and only the allowed headers; answers with CORS for DMM's origin", async () => {
    const fetchMock = vi.fn(async () => new Response('{"ok":true}', { status: 201, headers: { "Content-Type": "application/json", "Set-Cookie": "a=b" } }));
    const base = await start(fetchMock as unknown as typeof fetch);
    const res = await fetch(`${base}/platform/storage/query/v1/query:execute`, {
      method: "POST",
      headers: { Origin: "https://hclivess.github.io", "X-DMM-Target": T, Authorization: "Bearer dt0s16.X", "Content-Type": "application/json", Cookie: "secret=1", "X-Other": "1" },
      body: '{"query":"fetch logs"}',
    });
    expect(res.status).toBe(201);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://hclivess.github.io");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.json()).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string>; body: Buffer }];
    expect(url).toBe(`${T}/platform/storage/query/v1/query:execute`);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ authorization: "Bearer dt0s16.X", accept: "*/*", "content-type": "application/json" });
    expect(init.body.toString()).toBe('{"query":"fetch logs"}');
  });

  it("answers the preflight, including Chrome's private-network request", async () => {
    const base = await start(vi.fn() as unknown as typeof fetch);
    const res = await fetch(`${base}/platform/x`, { method: "OPTIONS", headers: { Origin: "http://localhost:4173", "Access-Control-Request-Private-Network": "true" } });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-headers")).toContain("x-dmm-target");
    expect(res.headers.get("access-control-allow-private-network")).toBe("true");
  });

  it("refuses unknown page origins and bad targets without calling out", async () => {
    const fetchMock = vi.fn();
    const base = await start(fetchMock as unknown as typeof fetch);
    expect((await fetch(`${base}/platform/x`, { headers: { Origin: "https://evil.example.com", "X-DMM-Target": T } })).status).toBe(403);
    const bad = await fetch(`${base}/platform/x`, { headers: { "X-DMM-Target": "https://evil.example.com" } });
    expect(bad.status).toBe(400);
    expect(await bad.text()).toMatch(/not a Dynatrace platform domain/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports an unreachable tenant as 502 without the token", async () => {
    const base = await start((async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    }) as unknown as typeof fetch);
    const res = await fetch(`${base}/platform/x`, { headers: { "X-DMM-Target": T, Authorization: "Bearer dt0s16.SECRET" } });
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("SECRET");
  });

  it("never logs headers or tokens", async () => {
    const log = vi.fn();
    const base = await start((async () => new Response("{}")) as unknown as typeof fetch, { log });
    await fetch(`${base}/platform/x?token=1`, { headers: { "X-DMM-Target": T, Authorization: "Bearer dt0s16.SECRET" } });
    expect(log).toHaveBeenCalledWith(`GET abc12345.apps.dynatrace.com/platform/x → 200`);
  });
});
