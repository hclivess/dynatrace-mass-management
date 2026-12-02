import { describe, expect, it, vi } from "vitest";
import { demoFetch } from "../src/api/demo";
import { Dynatrace } from "../src/api/dynatrace";
import { Http } from "../src/api/http";

const ROOT = "https://demo.invalid/e/production";

describe("Extensions 2.0", () => {
  it("downloads a version's zip with Accept: application/octet-stream", async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([0x50, 0x4b, 5, 6]), { headers: { "Content-Type": "application/octet-stream" } }));
    const client = new Dynatrace("https://t.live.dynatrace.com", "dt0c01.X", fetchMock as unknown as typeof fetch);
    const zip = await client.downloadExtension("custom:my.ext", "1.2.0");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://t.live.dynatrace.com/api/v2/extensions/custom%3Amy.ext/1.2.0");
    expect((init.headers as Record<string, string>).Accept).toBe("application/octet-stream");
    expect(new Uint8Array(await zip.arrayBuffer()).slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b]));
  });

  it("explains a failed download like any other error", async () => {
    const http = new Http("https://t.live.dynatrace.com", "x", (async () => new Response(JSON.stringify({ error: { message: "Extension not found" } }), { status: 404 })) as unknown as typeof fetch);
    await expect(http.download("/api/v2/extensions/a/1")).rejects.toThrow(/Not found \(404.*Extension not found/);
  });

  it("uploads the zip as the raw request body", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ extensionName: "custom:x", version: "1.0.0" }), { status: 201 }));
    const client = new Dynatrace("https://t.live.dynatrace.com", "dt0c01.X", fetchMock as unknown as typeof fetch);
    const zip = new Blob([new Uint8Array([1, 2, 3])]);
    await client.uploadExtension(zip, true);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://t.live.dynatrace.com/api/v2/extensions?validateOnly=true");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(zip);
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/octet-stream");
  });

  it("round-trips against the sample data: upload, activate, download, remove", async () => {
    const client = new Dynatrace(ROOT, "dt0c01.MOCK.sample", demoFetch);
    const added = await client.uploadExtension(new Blob([new Uint8Array([1])]));
    expect((await client.extensions()).map((e) => e.extensionName)).toContain(added.extensionName);
    expect(await client.extensionEnvironmentConfig(added.extensionName)).toBeNull();
    await client.activateExtensionVersion(added.extensionName, added.version, false);
    expect(await client.extensionEnvironmentConfig(added.extensionName)).toEqual({ version: added.version });
    const zip = new Uint8Array(await (await client.downloadExtension(added.extensionName, added.version)).arrayBuffer());
    expect([...zip.slice(0, 4)]).toEqual([0x50, 0x4b, 5, 6]);
    expect((await client.extension(added.extensionName, added.version)).minDynatraceVersion).toBe("1.330");
    await client.deleteExtensionVersion(added.extensionName, added.version);
    expect((await client.extensions()).map((e) => e.extensionName)).not.toContain(added.extensionName);
  });
});
