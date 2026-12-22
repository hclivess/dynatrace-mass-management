import { describe, expect, it, vi } from "vitest";
import { parseBackup, planRestore, readSchemas, restoreObject } from "../src/api/backup";
import type { Dynatrace } from "../src/api/dynatrace";
import type { SettingsObject } from "../src/api/types";

const object = (objectId: string, value: Record<string, unknown> = { name: objectId }, summary = objectId, schemaId = "s"): SettingsObject => ({ objectId, schemaId, scope: "environment", summary, value, schemaVersion: "1.0" });

describe("readSchemas", () => {
  it("asks for many schemas at once and finds the one that fails", async () => {
    const ids = Array.from({ length: 25 }, (_, i) => `s${i}`);
    const settingsPage = vi.fn(async (list: string) => {
      if (list.split(",").includes("s3")) throw new Error("no access");
      return { items: list.split(",").map((id) => object(`o-${id}`, {}, id, id)), truncated: false };
    });
    const progress: number[] = [];
    const result = await readSchemas({ settingsPage } as unknown as Dynatrace, ids, (done) => progress.push(done));
    expect(result.objects).toHaveLength(24);
    expect(result.failed).toEqual([{ schemaId: "s3", message: "no access" }]);
    expect(settingsPage).toHaveBeenCalledTimes(2 + 20);
    expect(progress.at(-1)).toBe(25);
  });
  it("reports a list cut at the page cap, and keeps what was read once", async () => {
    const client = { settingsPage: async (list: string) => ({ items: [object("a", {}, "a", list)], truncated: list !== "s2" }) } as unknown as Dynatrace;
    const result = await readSchemas(client, ["s1", "s2"]);
    expect(result.objects.map((o) => o.schemaId)).toEqual(["s1", "s2"]);
    expect(result.failed).toEqual([{ schemaId: "s1", message: "only the first 1 objects were read" }]);
  });
  it("stops when cancelled instead of recording failures", async () => {
    const controller = new AbortController();
    const client = { settingsPage: async () => { controller.abort(); throw new Error("x"); } } as unknown as Dynatrace;
    await expect(readSchemas(client, ["s1"], undefined, controller.signal)).rejects.toThrow(/abort/i);
  });
});

describe("parseBackup", () => {
  it("refuses other files with a sentence", () => {
    expect(() => parseBackup("{")).toThrow(/not JSON/);
    expect(() => parseBackup("[]")).toThrow(/not a settings backup/);
    expect(() => parseBackup("null")).toThrow(/not a settings backup/);
    expect(() => parseBackup(JSON.stringify({ kind: "dmm-settings-backup", version: 2, objects: [] }))).toThrow(/version 2/);
    expect(() => parseBackup(JSON.stringify({ kind: "dmm-settings-backup", version: 1, objects: [{ schemaId: "s" }] }))).toThrow(/Object 1/);
  });
});

describe("planRestore", () => {
  it("tells unchanged, changed and missing apart, whatever the key order", () => {
    const plan = planRestore([object("a", { x: 1, y: { p: 1, q: 2 } }), object("b"), object("c")], [object("a", { y: { q: 2, p: 1 }, x: 1 }), object("b", { name: "new" }), object("extra")]);
    expect(plan.unchanged).toBe(1);
    expect(plan.items.map((i) => [i.saved.objectId, i.current?.objectId ?? null])).toEqual([["b", "b"], ["c", null]]);
  });
  it("matches a re-created object by its summary, but never guesses between two", () => {
    expect(planRestore([object("old", { v: 1 }, "Zone")], [object("new", { v: 2 }, "Zone")]).items[0]!.current?.objectId).toBe("new");
    expect(planRestore([object("old", { v: 1 }, "Zone")], [object("n1", { v: 2 }, "Zone"), object("n2", { v: 3 }, "Zone")]).items[0]!.current).toBeNull();
    // Both saved objects would claim the same one.
    expect(planRestore([object("o1", { v: 1 }, "Zone"), object("o2", { v: 1 }, "Zone")], [object("n", { v: 2 }, "Zone")]).items.map((i) => i.current)).toEqual([null, null]);
  });
  it("flags hidden secrets", () => {
    expect(planRestore([object("a", { auth: [{ password: "*****" }] }), object("b")], []).items.map((i) => i.masked)).toEqual([true, false]);
  });
});

describe("restoreObject", () => {
  it("updates what exists, creates what is gone, and throws the API's reason", async () => {
    const updateSetting = vi.fn(async () => ({}));
    const writeSettings = vi.fn(async () => [{ code: 400, error: { code: 400, message: "invalid", constraintViolations: [{ message: "name taken" }] } }]);
    const client = { updateSetting, writeSettings } as unknown as Dynatrace;
    await restoreObject(client, { saved: object("a"), current: object("now"), masked: false });
    expect(updateSetting).toHaveBeenCalledWith("now", { name: "a" }, "1.0");
    await expect(restoreObject(client, { saved: object("a"), current: null, masked: false })).rejects.toThrow("invalid · name taken");
  });
});
