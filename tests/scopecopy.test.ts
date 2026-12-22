import { describe, expect, it, vi } from "vitest";
import type { Dynatrace } from "../src/api/dynatrace";
import { copyToScope, parseScopes } from "../src/api/scopecopy";
import { ApiError } from "../src/api/http";
import type { SettingsObject, SettingsWrite } from "../src/api/types";

const HOST = "HOST-0123456789ABCDEF";
const object = (summary: string, scope = HOST, schemaId = "s"): SettingsObject => ({ objectId: summary, schemaId, scope, summary, value: { name: summary } });

function fake(there: SettingsObject[], options: { multi?: boolean; invalid?: string; writeFails?: boolean } = {}) {
  const write = vi.fn(async (list: SettingsWrite[], validateOnly = false) =>
    list.map((o) => ((o.value as { name: string }).name === options.invalid && validateOnly) || (options.writeFails && !validateOnly) ? { code: 400, error: { code: 400, message: "no" } } : { code: 200 }),
  );
  return { write, client: { settings: async () => there, schema: async () => ({ multiObject: options.multi ?? true }), writeSettings: write } as unknown as Dynatrace };
}

describe("parseScopes", () => {
  it("takes IDs split by lines, commas or spaces, once each, in any case", () => {
    expect(parseScopes("HOST", `${HOST}\n${HOST.toLowerCase()}, HOST-AAAAAAAAAAAAAAAA `)).toEqual([HOST, "HOST-AAAAAAAAAAAAAAAA"]);
    expect(parseScopes("HOST_GROUP", "")).toEqual([]);
    expect(parseScopes("environment", "ignored")).toEqual(["environment"]);
  });
  it("refuses another kind of ID and names it", () => {
    expect(() => parseScopes("HOST", "HOST_GROUP-0123456789ABCDEF")).toThrow(/"HOST_GROUP-0123456789ABCDEF" is not a host ID/);
    expect(() => parseScopes("HOST_GROUP", HOST)).toThrow(/not a host group ID/);
    expect(() => parseScopes("KUBERNETES_CLUSTER", HOST)).toThrow(/not a Kubernetes cluster ID/);
    expect(() => parseScopes("HOST", "server01")).toThrow(/SERVER01/);
  });
});

describe("copyToScope", () => {
  it("validates, then writes to the new scope", async () => {
    const { client, write } = fake([]);
    expect(await copyToScope(client, [object("a")], "environment", true)).toEqual({ scope: "environment", created: 1, skipped: 0, failed: [] });
    expect(write.mock.calls.map((c) => c[1] ?? false)).toEqual([true, false]);
    expect(write.mock.calls[1]![0]).toEqual([{ schemaId: "s", scope: "environment", value: { name: "a" } }]);
  });
  it("skips existing names, but only those in the target scope", async () => {
    const { client } = fake([object("a", "environment"), object("b", HOST)]);
    expect(await copyToScope(client, [object("a"), object("b")], "environment", true)).toMatchObject({ created: 1, skipped: 1 });
    expect(await copyToScope(client, [object("a"), object("b")], "environment", false)).toMatchObject({ created: 2, skipped: 0 });
  });
  it("never copies an object onto its own scope", async () => {
    const { client, write } = fake([]);
    expect(await copyToScope(client, [object("a")], HOST, false)).toMatchObject({ created: 0, skipped: 1 });
    expect(write).not.toHaveBeenCalled();
  });
  it("never overwrites or doubles a single-object schema", async () => {
    expect(await copyToScope(fake([object("x", "environment")], { multi: false }).client, [object("a")], "environment", false)).toMatchObject({ created: 0, skipped: 1 });
    expect(await copyToScope(fake([], { multi: false }).client, [object("a"), object("b")], "environment", false)).toMatchObject({ created: 1, skipped: 1 });
  });
  it("copies an environment object to another environment's own scope", async () => {
    const { client } = fake([object("b", "environment")]);
    expect(await copyToScope(client, [object("a", "environment"), object("b", "environment")], "environment", true, false)).toMatchObject({ created: 1, skipped: 1 });
  });
  it("overwrites another environment's single object only when existing ones are not skipped", async () => {
    const there = [object("theirs", "environment")];
    expect(await copyToScope(fake(there, { multi: false }).client, [object("ours", "environment")], "environment", true, false)).toMatchObject({ created: 0, skipped: 1 });
    expect(await copyToScope(fake(there, { multi: false }).client, [object("ours", "environment")], "environment", false, false)).toMatchObject({ created: 1, skipped: 0 });
  });
  it("names each rejected object when Dynatrace fails the whole call", async () => {
    const { client } = fake([]);
    const rejected = { ...client, writeSettings: async (list: SettingsWrite[]) => { throw new ApiError("failed with 400", 400, list.map(() => ({ code: 400, error: { code: 400, message: "bad zone" } }))); } } as unknown as Dynatrace;
    expect(await copyToScope(rejected, [object("a"), object("b")], "environment", true)).toMatchObject({ created: 0, failed: ["a: bad zone", "b: bad zone"] });
  });
  it("writes only valid objects and reports the others by name", async () => {
    const { client, write } = fake([], { invalid: "b" });
    expect(await copyToScope(client, [object("a"), object("b")], "environment", true)).toEqual({ scope: "environment", created: 1, skipped: 0, failed: ["b: no"] });
    expect(write.mock.calls[1]![0]).toHaveLength(1);
  });
  it("reports a write that fails after validation, and a failed request", async () => {
    expect(await copyToScope(fake([], { writeFails: true }).client, [object("a")], "environment", true)).toMatchObject({ created: 0, failed: ["a: no"] });
    const broken = { settings: async () => { throw new Error("403"); } } as unknown as Dynatrace;
    expect(await copyToScope(broken, [object("a")], "environment", true)).toMatchObject({ created: 0, failed: ["403"] });
  });
});
