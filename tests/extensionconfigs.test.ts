import { describe, expect, it, vi } from "vitest";
import { demoFetch } from "../src/api/demo";
import { Dynatrace } from "../src/api/dynatrace";
import { compareVersions, configVersion, createdId, groupOf, moveConfig, newestVersion, secretFields, withSecrets, withVersion } from "../src/api/extensions";
import { limiter } from "../src/api/limiter";
import { ApiError } from "../src/api/http";

const SNMP = "com.dynatrace.extension.snmp-generic";
const client = new Dynatrace("https://demo.invalid/e/production", "dt0c01.MOCK.sample", demoFetch);

describe("versions", () => {
  it("compares number by number", () => {
    expect(compareVersions("2.10.0", "2.9.1")).toBeGreaterThan(0);
    expect(compareVersions("1.0", "1.0.0")).toBe(0);
    expect(newestVersion(["1.9.0", "1.10.0", ""])).toBe("1.10.0");
    expect(newestVersion([])).toBeNull();
  });

  it("drops feature sets the target version lacks and leaves the original alone", () => {
    const value = { version: "1.0.0", featureSets: ["a", "b"], x: 1 };
    expect(withVersion(value, "2.0.0", ["a", "c"], ["c"])).toEqual({ value: { version: "2.0.0", featureSets: ["a", "c"], x: 1 }, dropped: ["b"], added: ["c"] });
    expect(value.featureSets).toEqual(["a", "b"]);
    expect(withVersion(value, "2.0.0").value.featureSets).toEqual(["a", "b"]);
    expect(() => withVersion(undefined, "2.0.0")).toThrow(/no settings/);
  });
});

describe("secretFields", () => {
  const schema = {
    properties: { list: { type: "list", items: { type: { $ref: "#/types/login" } } } },
    types: { login: { type: "object", properties: { vault: { type: "boolean" }, code: { type: "secret", precondition: { type: "EQUALS", property: "vault", expectedValue: false } } } } },
  };

  it("finds secrets by schema, whatever they are called", () => {
    expect(secretFields({ list: [{ vault: false, code: "plain" }, { vault: false }, { vault: true }] }, schema)).toEqual([
      { path: ["list", 0, "code"], label: "list › #1 › code", required: true },
      { path: ["list", 1, "code"], label: "list › #2 › code", required: false },
    ]);
  });

  it("falls back to names and masks without a schema", () => {
    const found = secretFields({ auth: { password: "x", user: "me", other: "***169***", credentialVaultId: "V-1" } });
    expect(found.map((f) => f.path[f.path.length - 1])).toEqual(["password", "other"]);
  });

  it("puts typed passwords in a copy", () => {
    const value = { a: [{ password: "***" }] };
    expect(withSecrets(value, [{ path: ["a", 0, "password"], secret: "new" }])).toEqual({ a: [{ password: "new" }] });
    expect(withSecrets(value, [{ path: ["a", 0, "password"], secret: "" }])).toEqual(value);
    expect(value.a[0]!.password).toBe("***");
  });
});

describe("moveConfig", () => {
  const config = { objectId: "old", scope: "ag_group-default", value: {} };
  const api = (create: () => Promise<unknown>, remove: () => Promise<unknown> = async () => undefined) =>
    ({ createExtensionConfigs: vi.fn(create), deleteExtensionConfig: vi.fn(remove) }) as unknown as Pick<Dynatrace, "createExtensionConfigs" | "deleteExtensionConfig">;

  it("deletes the original only after the copy is confirmed", async () => {
    const good = api(async () => [{ code: 200, objectId: "new" }]);
    expect(await moveConfig(good, "ext", config, {}, "dc2")).toContain("moved to dc2 as new");
    expect(good.createExtensionConfigs).toHaveBeenCalledWith("ext", [{ scope: "ag_group-dc2", value: {} }]);
    expect(good.deleteExtensionConfig).toHaveBeenCalledWith("ext", "old");
  });

  const refused = async () => [{ error: { code: 400, message: "bad value" } }];
  const empty = async () => undefined;
  const rejected = async () => { throw new ApiError("failed with 400.", 400, [{ error: { message: "bad value" } }]); };
  const noAnswer = async () => { throw new ApiError("No answer", 0); };

  it("keeps the original when a 207 hides an error, when the answer is empty and when the call fails", async () => {
    for (const create of [refused, empty, rejected, noAnswer]) {
      const bad = api(create);
      await expect(moveConfig(bad, "ext", config, {}, "dc2")).rejects.toThrow(/original still runs/);
      expect(bad.deleteExtensionConfig).not.toHaveBeenCalled();
    }
    await expect(moveConfig(api(rejected), "ext", config, {}, "dc2")).rejects.toThrow(/bad value/);
    await expect(moveConfig(api(noAnswer), "ext", config, {}, "dc2")).rejects.toThrow(/may still have created/);
  });

  it("says both run when the original cannot be deleted", async () => {
    const stuck = api(async () => [{ objectId: "new" }], async () => { throw new Error("403"); });
    await expect(moveConfig(stuck, "ext", config, {}, "dc2")).rejects.toThrow(/both run now/);
  });

  it("reads the id only from a successful entry", () => {
    expect(createdId([{ code: 200, objectId: "x" }])).toBe("x");
    expect(() => createdId([{ code: 400, objectId: "x" }])).toThrow();
    expect(groupOf("ag_group-a-b")).toBe("a-b");
    expect(groupOf("HOST-1")).toBeNull();
  });
});

describe("against the sample data", () => {
  it("rejects an unknown feature set, upgrades without it, and moves with the typed password", async () => {
    const configs = await client.extensionConfigs(SNMP);
    const first = configs[0]!;
    expect(configVersion(first)).toBe("2.4.1");
    await expect(client.updateExtensionConfig(SNMP, first.objectId, { ...(first.value as object), version: "2.5.0" })).rejects.toThrow(/Unknown feature set if-mib/);
    const available = (await client.extension(SNMP, "2.5.0")).featureSets;
    await client.updateExtensionConfig(SNMP, first.objectId, withVersion(first.value, "2.5.0", available).value);
    const upgraded = (await client.extensionConfigs(SNMP)).find((c) => c.objectId === first.objectId)!;
    expect(configVersion(upgraded)).toBe("2.5.0");

    const fields = secretFields(upgraded.value, await client.extensionSchema(SNMP, "2.5.0"));
    expect(fields.map((f) => f.label)).toEqual(["snmp › authentication › authPassword"]);
    await moveConfig(client, SNMP, first, withSecrets(upgraded.value, [{ path: fields[0]!.path, secret: "typed" }]), "datacenter-2");
    const after = await client.extensionConfigs(SNMP);
    expect(after).toHaveLength(configs.length);
    expect(after.some((c) => c.objectId === first.objectId)).toBe(false);
    expect(after.filter((c) => c.scope === "ag_group-datacenter-2")).toHaveLength(1);
  });
});

it("limiter never runs more than its size, also after a failure", async () => {
  const limit = limiter(2);
  let running = 0;
  let most = 0;
  const results = await Promise.allSettled(Array.from({ length: 9 }, (_, i) => limit(async () => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 1));
    running--;
    if (i === 1) throw new Error("x");
  })));
  expect(most).toBe(2);
  expect(results).toHaveLength(9);
});
