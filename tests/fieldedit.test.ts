import { describe, expect, it } from "vitest";
import { cellValue, fieldKind, fieldPaths, getPath, parseField, replaceText, setPath, show } from "../src/api/fieldedit";

const profile = { name: "Payments", managementZone: null, severityRules: [{ severityLevel: "ERROR", delayInMinutes: 5 }], tags: ["a", "b"], options: { enabled: true } };

describe("fieldPaths", () => {
  it("lists scalar fields, scalar arrays, and fields inside arrays of objects", () => {
    expect(fieldPaths([profile])).toEqual(["managementZone", "name", "options.enabled", "severityRules[].delayInMinutes", "severityRules[].severityLevel", "tags"]);
  });
  it("merges fields across objects", () => {
    expect(fieldPaths([{ a: 1 }, { b: { c: "x" } }])).toEqual(["a", "b.c"]);
  });
});

describe("cellValue", () => {
  it("keeps numbers and booleans, joins lists, and is empty when nothing is set", () => {
    expect(cellValue(profile, "options.enabled")).toBe(true);
    expect(cellValue(profile, "severityRules[].delayInMinutes")).toBe(5);
    expect(cellValue(profile, "tags")).toBe("a, b");
    expect(cellValue(profile, "managementZone")).toBeUndefined();
    expect(cellValue(profile, "missing[].x")).toBeUndefined();
  });
});

describe("getPath / setPath", () => {
  it("reads nested values", () => {
    expect(getPath(profile, "options.enabled")).toBe(true);
    expect(getPath(profile, "options.missing.deep")).toBeUndefined();
  });
  it("sets without touching the original and keeps siblings", () => {
    const next = setPath(profile, "options.enabled", false);
    expect(next.options.enabled).toBe(false);
    expect(profile.options.enabled).toBe(true);
    expect(next.severityRules).toBe(profile.severityRules);
  });
  it("creates missing parents", () => {
    expect(setPath({}, "a.b", 1)).toEqual({ a: { b: 1 } });
  });
});

describe("fieldKind / parseField", () => {
  it("judges the kind from current values", () => {
    expect(fieldKind([true, undefined, false])).toBe("boolean");
    expect(fieldKind([1, 2])).toBe("number");
    expect(fieldKind(["x"])).toBe("string");
    expect(fieldKind([["a"], "b"])).toBe("json");
    expect(fieldKind([undefined])).toBe("string");
  });
  it("parses typed text and rejects what does not fit", () => {
    expect(parseField("false", "boolean")).toBe(false);
    expect(parseField("15", "number")).toBe(15);
    expect(() => parseField("abc", "number")).toThrow(/not a number/);
    expect(() => parseField("", "number")).toThrow();
    expect(parseField('["x"]', "json")).toEqual(["x"]);
    expect(() => parseField("[", "json")).toThrow(/JSON/);
  });
});

describe("replaceText / show", () => {
  it("replaces every occurrence in strings only", () => {
    expect(replaceText("team-a on-call team-a", "team-a", "team-b")).toBe("team-b on-call team-b");
    expect(replaceText(5, "5", "6")).toBe(5);
    expect(replaceText("x", "", "y")).toBe("x");
  });
  it("shows values briefly", () => {
    expect(show(undefined)).toBe("(not set)");
    expect(show("a")).toBe("“a”");
    expect(show("x".repeat(100)).length).toBe(58);
  });
});

describe("fields inside lists of objects", () => {
  const rules = { severityRules: [{ severityLevel: "ERROR", delayInMinutes: 5 }, { severityLevel: "AVAILABILITY", delayInMinutes: 0 }], name: "x" };
  it("offers list[].field paths", () => {
    expect(fieldPaths([rules])).toEqual(["name", "severityRules[].delayInMinutes", "severityRules[].severityLevel"]);
  });
  it("reads and sets every entry", () => {
    expect(getPath(rules, "severityRules[].delayInMinutes")).toEqual([5, 0]);
    const next = setPath(rules, "severityRules[].delayInMinutes", 10);
    expect(getPath(next, "severityRules[].delayInMinutes")).toEqual([10, 10]);
    expect(getPath(next, "severityRules[].severityLevel")).toEqual(["ERROR", "AVAILABILITY"]);
    expect(rules.severityRules[0]!.delayInMinutes).toBe(5);
  });
  it("leaves objects without the list alone", () => {
    expect(setPath({ name: "y" }, "severityRules[].delayInMinutes", 1)).toEqual({ name: "y" });
  });
});
